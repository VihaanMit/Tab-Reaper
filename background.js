// Tab Reaper – Background AI Agent
// Tracks tab activity and intelligently closes idle tabs

const DEFAULT_CONFIG = {
  enabled: true,
  idleThresholdMinutes: 30,
  maxTabs: 20,
  whitelistDomains: ["mail.google.com", "docs.google.com", "notion.so", "github.com"],
  protectPinnedTabs: true,
  protectAudibleTabs: true,
  protectActiveTab: true,
  aggressiveness: "moderate", // gentle | moderate | aggressive
  notifyBeforeClose: true,
  graceWindowSeconds: 10,
};

// In-memory tab activity map: tabId -> { lastActive, url, title, visits }
let tabActivity = {};
let pendingClosures = {}; // tabId -> timeout handle
let config = { ...DEFAULT_CONFIG };

// ─── Initialization ──────────────────────────────────────────────────────────

async function init() {
  const stored = await chrome.storage.local.get(["config", "tabActivity"]);
  if (stored.config) config = { ...DEFAULT_CONFIG, ...stored.config };
  if (stored.tabActivity) tabActivity = stored.tabActivity;

  // Seed all existing tabs
  const tabs = await chrome.tabs.query({});
  const now = Date.now();
  for (const tab of tabs) {
    if (!tabActivity[tab.id]) {
      tabActivity[tab.id] = {
        lastActive: now,
        url: tab.url,
        title: tab.title,
        visits: 1,
        created: now,
      };
    }
  }

  await saveActivity();
  scheduleAlarm();
  console.log("[Tab Reaper] Agent initialized. Monitoring", tabs.length, "tabs.");
}

// ─── Alarm-based scanning ────────────────────────────────────────────────────

function scheduleAlarm() {
  chrome.alarms.clearAll();
  chrome.alarms.create("scanTabs", { periodInMinutes: 1 });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === "scanTabs") {
    await runAgentScan();
  }
});

// ─── Core AI Agent Logic ─────────────────────────────────────────────────────

async function runAgentScan() {
  if (!config.enabled) return;

  const tabs = await chrome.tabs.query({});
  const now = Date.now();
  const threshold = config.idleThresholdMinutes * 60 * 1000;

  // Determine aggressiveness multiplier
  const multiplier =
    config.aggressiveness === "gentle" ? 2.0 :
    config.aggressiveness === "aggressive" ? 0.5 : 1.0;

  const effectiveThreshold = threshold * multiplier;

  let closedCount = 0;
  const candidates = [];

  for (const tab of tabs) {
    const activity = tabActivity[tab.id];
    if (!activity) continue;

    // Skip protected tabs
    if (config.protectPinnedTabs && tab.pinned) continue;
    if (config.protectAudibleTabs && tab.audible) continue;
    if (config.protectActiveTab && tab.active) continue;
    if (isWhitelisted(tab.url)) continue;
    if (tab.url?.startsWith("chrome://")) continue;
    if (tab.url?.startsWith("chrome-extension://")) continue;

    const idleTime = now - activity.lastActive;

    // Score: idle time normalized + low visit count boost
    const idleScore = idleTime / effectiveThreshold;
    const visitPenalty = Math.max(0, 1 - activity.visits / 10) * 0.3;
    const score = idleScore + visitPenalty;

    if (score >= 1.0) {
      candidates.push({ tab, activity, idleTime, score });
    }
  }

  // Also close tabs if over the max tab limit
  const overLimit = tabs.length - config.maxTabs;
  if (overLimit > 0) {
    // Sort all non-protected tabs by score and cull the lowest priority
    const allScored = tabs
      .filter(t =>
        !t.pinned &&
        !t.audible &&
        !t.active &&
        !isWhitelisted(t.url) &&
        !t.url?.startsWith("chrome://") &&
        tabActivity[t.id]
      )
      .map(t => {
        const a = tabActivity[t.id];
        const idle = (now - a.lastActive) / effectiveThreshold;
        return { tab: t, score: idle };
      })
      .sort((a, b) => b.score - a.score);

    for (let i = 0; i < overLimit; i++) {
      if (allScored[i] && !candidates.find(c => c.tab.id === allScored[i].tab.id)) {
        candidates.push({ tab: allScored[i].tab, activity: tabActivity[allScored[i].tab.id], forced: true });
      }
    }
  }

  // Close candidates
  for (const candidate of candidates) {
    if (pendingClosures[candidate.tab.id]) continue; // already scheduled

    if (config.notifyBeforeClose) {
      await notifyAndScheduleClose(candidate.tab, candidate.idleTime);
    } else {
      await closeTab(candidate.tab.id);
      closedCount++;
    }
  }

  // Persist stats
  await chrome.storage.local.set({
    lastScan: now,
    lastClosedCount: closedCount,
    totalTabsNow: tabs.length,
  });

  broadcastStatus();
}

// ─── Whitelist Helpers ───────────────────────────────────────────────────────

function isWhitelisted(url) {
  if (!url) return false;
  try {
    const hostname = new URL(url).hostname;
    return config.whitelistDomains.some(d => hostname === d || hostname.endsWith("." + d));
  } catch {
    return false;
  }
}

// ─── Notifications & Grace Period ────────────────────────────────────────────

async function notifyAndScheduleClose(tab, idleTime) {
  const idleMinutes = Math.round((idleTime || 0) / 60000);
  const notifId = `close-${tab.id}`;

  chrome.notifications.create(notifId, {
    type: "basic",
    iconUrl: "icons/icon48.png",
    title: "Tab Reaper – Closing Idle Tab",
    message: `"${truncate(tab.title, 40)}" has been idle for ${idleMinutes}m. Closing in ${config.graceWindowSeconds}s…`,
    buttons: [{ title: "Keep Tab" }],
    requireInteraction: false,
  });

  // Schedule actual close
  const handle = setTimeout(async () => {
    delete pendingClosures[tab.id];
    await closeTab(tab.id);
  }, config.graceWindowSeconds * 1000);

  pendingClosures[tab.id] = handle;
}

chrome.notifications.onButtonClicked.addListener((notifId, btnIndex) => {
  const tabId = parseInt(notifId.replace("close-", ""));
  if (!isNaN(tabId) && pendingClosures[tabId]) {
    clearTimeout(pendingClosures[tabId]);
    delete pendingClosures[tabId];
    // Refresh activity so it won't immediately re-trigger
    if (tabActivity[tabId]) tabActivity[tabId].lastActive = Date.now();
    saveActivity();
    chrome.notifications.clear(notifId);
  }
});

// ─── Tab Lifecycle Tracking ──────────────────────────────────────────────────

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const now = Date.now();
  if (!tabActivity[tabId]) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    tabActivity[tabId] = {
      lastActive: now,
      url: tab?.url || "",
      title: tab?.title || "",
      visits: 1,
      created: now,
    };
  } else {
    tabActivity[tabId].lastActive = now;
    tabActivity[tabId].visits = (tabActivity[tabId].visits || 0) + 1;
  }
  // Cancel any pending close
  if (pendingClosures[tabId]) {
    clearTimeout(pendingClosures[tabId]);
    delete pendingClosures[tabId];
    chrome.notifications.clear(`close-${tabId}`);
  }
  await saveActivity();
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete") {
    const now = Date.now();
    if (!tabActivity[tabId]) {
      tabActivity[tabId] = { lastActive: now, url: tab.url, title: tab.title, visits: 1, created: now };
    } else {
      tabActivity[tabId].url = tab.url;
      tabActivity[tabId].title = tab.title;
      if (tab.active) {
        tabActivity[tabId].lastActive = now;
        tabActivity[tabId].visits = (tabActivity[tabId].visits || 0) + 1;
      }
    }
    await saveActivity();
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  delete tabActivity[tabId];
  if (pendingClosures[tabId]) {
    clearTimeout(pendingClosures[tabId]);
    delete pendingClosures[tabId];
  }
  await saveActivity();
});

chrome.tabs.onCreated.addListener(async (tab) => {
  tabActivity[tab.id] = {
    lastActive: Date.now(),
    url: tab.url || "",
    title: tab.title || "New Tab",
    visits: 1,
    created: Date.now(),
  };
  await saveActivity();
});

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function closeTab(tabId) {
  try {
    await chrome.tabs.remove(tabId);
    console.log("[Tab Reaper] Closed tab", tabId);
  } catch (e) {
    // Tab may already be gone
  }
}

async function saveActivity() {
  await chrome.storage.local.set({ tabActivity });
}

function truncate(str, max) {
  if (!str) return "Untitled";
  return str.length > max ? str.slice(0, max) + "…" : str;
}

// Broadcast status to popup if open
function broadcastStatus() {
  chrome.runtime.sendMessage({ type: "STATUS_UPDATE" }).catch(() => {});
}

// ─── Message Handler (from popup) ───────────────────────────────────────────

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "GET_STATE") {
    chrome.tabs.query({}).then(tabs => {
      sendResponse({
        config,
        tabActivity,
        tabs: tabs.map(t => ({
          id: t.id,
          title: t.title,
          url: t.url,
          pinned: t.pinned,
          active: t.active,
          audible: t.audible,
          favIconUrl: t.favIconUrl,
          lastActive: tabActivity[t.id]?.lastActive || Date.now(),
          visits: tabActivity[t.id]?.visits || 0,
        })),
        pendingClosures: Object.keys(pendingClosures).map(Number),
      });
    });
    return true;
  }

  if (msg.type === "UPDATE_CONFIG") {
    config = { ...config, ...msg.config };
    chrome.storage.local.set({ config });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "FORCE_SCAN") {
    runAgentScan().then(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "KEEP_TAB") {
    const tabId = msg.tabId;
    if (pendingClosures[tabId]) {
      clearTimeout(pendingClosures[tabId]);
      delete pendingClosures[tabId];
    }
    if (tabActivity[tabId]) tabActivity[tabId].lastActive = Date.now();
    saveActivity();
    sendResponse({ ok: true });
    return true;
  }
});

// ─── Boot ────────────────────────────────────────────────────────────────────
init();
