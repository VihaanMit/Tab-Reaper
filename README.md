# 🌿 Tab Reaper – AI Tab Agent

An intelligent Chrome extension that automatically monitors and closes unused browser tabs.

---

## Installation

1. **Unzip** the `tab-reaper.zip` file to a folder on your computer.
2. Open Chrome and go to: `chrome://extensions`
3. Enable **Developer Mode** (toggle in the top-right corner).
4. Click **"Load unpacked"** and select the `tab-reaper` folder.
5. The 🌿 icon will appear in your toolbar — click it to configure.

---

## How the AI Agent Works

The agent runs a background scan **every minute** and scores each tab using:

- **Idle time** — how long since you last visited the tab
- **Visit frequency** — how often you use the tab (frequent tabs are protected)
- **Tab count** — if you're over your max, the least-used tabs are culled first

### Scoring Formula
```
score = (idle_time / threshold × aggressiveness) + low_visit_penalty
```
Tabs with `score ≥ 1.0` are flagged for closure.

---

## Settings

| Setting | Default | Description |
|---|---|---|
| Idle Threshold | 30 min | Close tabs inactive longer than this |
| Max Open Tabs | 20 | Force-close oldest tabs when exceeded |
| Aggressiveness | Moderate | Gentle (2× threshold), Moderate (1×), Aggressive (0.5×) |
| Protect Pinned | ✅ | Never close pinned tabs |
| Protect Audible | ✅ | Never close tabs playing audio |
| Notify Before Close | ✅ | Show a 10-second warning with an undo button |

---

## Whitelist

Add domains you never want closed (e.g. `notion.so`, `docs.google.com`). The agent will always skip these tabs regardless of idle time.

---

## Permissions Used

- `tabs` — read tab list and close tabs
- `storage` — save your config and activity data
- `alarms` — run background scan every minute
- `notifications` — show "closing soon" alerts
- `scripting` — track tab activity

---

Built with ❤️ by Tab Reaper
