// Tab Reaper – Popup Controller

let state = null;

function $(id) { return document.getElementById(id); }

function formatIdleTime(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "< 1m idle";
  if (m < 60) return `${m}m idle`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m idle` : `${h}h idle`;
}

function idleClass(ms, threshold) {
  const ratio = ms / threshold;
  if (ratio >= 1) return "danger";
  if (ratio >= 0.6) return "warn";
  return "";
}

function getFavicon(tab) {
  if (tab.favIconUrl && !tab.favIconUrl.startsWith("chrome://")) return tab.favIconUrl;
  try {
    const url = new URL(tab.url);
    return `https://www.google.com/s2/favicons?sz=16&domain=${url.hostname}`;
  } catch { return null; }
}

function renderTabs(tabs, pendingClosures, config) {
  const list = $("tab-list");
  const now = Date.now();
  const threshold = config.idleThresholdMinutes * 60 * 1000;

  const sorted = [...tabs]
    .filter(t => !t.url?.startsWith("chrome://") && !t.url?.startsWith("chrome-extension://"))
    .sort((a, b) => (a.lastActive || 0) - (b.lastActive || 0));

  if (!sorted.length) {
    list.innerHTML = '<div class="empty">No trackable tabs found.</div>';
    return;
  }

  list.innerHTML = "";
  for (const tab of sorted) {
    const idle = now - (tab.lastActive || now);
    const isPending = pendingClosures.includes(tab.id);
    const cls = idleClass(idle, threshold);
    const fav = getFavicon(tab);

    const row = document.createElement("div");
    row.className = `tab-row${isPending ? " pending" : ""}`;
    row.innerHTML = `
      ${fav ? `<img class="tab-favicon" src="${fav}" onerror="this.style.display='none'" />` : ""}
      <div class="tab-info">
        <div class="tab-name" title="${escHtml(tab.title)}">${escHtml(truncate(tab.title || "Untitled", 38))}</div>
        <div class="tab-idle ${cls}">${isPending ? "⚠️ Closing soon…" : formatIdleTime(idle)} · ${tab.visits || 1} visit${tab.visits !== 1 ? "s" : ""}</div>
      </div>
      <button class="keep-btn" data-id="${tab.id}">Keep</button>
    `;
    list.appendChild(row);
  }

  list.querySelectorAll(".keep-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const tabId = parseInt(btn.dataset.id);
      chrome.runtime.sendMessage({ type: "KEEP_TAB", tabId }, () => loadState());
    });
  });
}

function renderWhitelist(domains) {
  const wrap = $("wl-tags");
  wrap.innerHTML = "";
  for (const d of domains) {
    const tag = document.createElement("div");
    tag.className = "wl-tag";
    tag.innerHTML = `${escHtml(d)} <span class="wl-remove" data-domain="${escHtml(d)}">✕</span>`;
    wrap.appendChild(tag);
  }
  wrap.querySelectorAll(".wl-remove").forEach(btn => {
    btn.addEventListener("click", () => {
      const newList = state.config.whitelistDomains.filter(d => d !== btn.dataset.domain);
      updateConfig({ whitelistDomains: newList });
    });
  });
}

function updateStats(tabs, pendingClosures, config) {
  const now = Date.now();
  const threshold = config.idleThresholdMinutes * 60 * 1000;
  const idleCount = tabs.filter(t =>
    !t.active && !t.pinned && !t.audible && (now - (t.lastActive || 0)) >= threshold
  ).length;

  $("stat-total").textContent = tabs.length;
  $("stat-idle").textContent = idleCount;
  $("stat-pending").textContent = pendingClosures.length;

  const total = parseInt($("stat-total").textContent);
  const maxTabs = config.maxTabs;
  $("stat-total").className = "stat-num" + (total >= maxTabs ? " danger" : total >= maxTabs * 0.8 ? " warn" : "");
}

function loadState() {
  chrome.runtime.sendMessage({ type: "GET_STATE" }, (resp) => {
    if (!resp) return;
    state = resp;
    const { config, tabs, pendingClosures } = resp;

    // Update toggle
    $("master-toggle").checked = config.enabled;
    $("status-text").textContent = config.enabled ? "Agent active" : "Agent paused";

    // Update settings UI
    $("idle-threshold").value = config.idleThresholdMinutes;
    $("max-tabs").value = config.maxTabs;
    $("aggressiveness").value = config.aggressiveness;
    $("protect-pinned").checked = config.protectPinnedTabs;
    $("protect-audible").checked = config.protectAudibleTabs;
    $("notify-before").checked = config.notifyBeforeClose;

    updateStats(tabs, pendingClosures, config);
    renderTabs(tabs, pendingClosures, config);
    renderWhitelist(config.whitelistDomains || []);
  });
}

function updateConfig(partial) {
  if (!state) return;
  const newConfig = { ...state.config, ...partial };
  chrome.runtime.sendMessage({ type: "UPDATE_CONFIG", config: newConfig }, () => loadState());
}

// ─── Event Listeners ──────────────────────────────────────────────────────────

$("master-toggle").addEventListener("change", e => {
  updateConfig({ enabled: e.target.checked });
});

$("scan-now-btn").addEventListener("click", () => {
  $("scan-now-btn").textContent = "Scanning…";
  chrome.runtime.sendMessage({ type: "FORCE_SCAN" }, () => {
    loadState();
    $("scan-now-btn").textContent = "⚡ Scan Now";
  });
});

// Debounced settings saves
let saveTimer = null;
function debouncedSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    updateConfig({
      idleThresholdMinutes: parseInt($("idle-threshold").value) || 30,
      maxTabs: parseInt($("max-tabs").value) || 20,
      aggressiveness: $("aggressiveness").value,
      protectPinnedTabs: $("protect-pinned").checked,
      protectAudibleTabs: $("protect-audible").checked,
      notifyBeforeClose: $("notify-before").checked,
    });
  }, 600);
}

["idle-threshold", "max-tabs", "aggressiveness", "protect-pinned", "protect-audible", "notify-before"]
  .forEach(id => $(id).addEventListener("change", debouncedSave));

// Whitelist add
$("wl-add").addEventListener("click", () => {
  const val = $("wl-input").value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  if (!val || !state) return;
  const newList = [...new Set([...(state.config.whitelistDomains || []), val])];
  $("wl-input").value = "";
  updateConfig({ whitelistDomains: newList });
});
$("wl-input").addEventListener("keydown", e => {
  if (e.key === "Enter") $("wl-add").click();
});

// Listen for background updates
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "STATUS_UPDATE") loadState();
});

// ─── Utils ────────────────────────────────────────────────────────────────────
function truncate(str, max) {
  return str.length > max ? str.slice(0, max) + "…" : str;
}
function escHtml(s) {
  if (!s) return "";
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// Boot
loadState();
