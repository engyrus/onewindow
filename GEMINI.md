# OneWindow — Project Guidelines

## Overview & Scope
- Manifest V3 extension for Chromium-based browsers (desktop + Android/Kiwi Browser).
- Zero-build, zero-dependency vanilla JS/HTML/CSS; loads directly as an unpacked extension.
- Keep scope focused on window/tab management ("one extension per job"—do not add `chrome_url_overrides.newtab` or unrelated features).

## Non-Obvious Chrome Gotchas
- **Zero unhandled rejections:** Always `await` Chrome API calls inside `try / catch` in `service-worker.js` so no error badge appears in `chrome://extensions`.
- **Tab-strip drag lock:** `tabs.onMoved`, `tabs.onAttached`, and `tabs.onDetached` can fire while the mouse is held down; `tabs.create` / `tabs.remove` / `tabs.move` / `windows.remove` can reject with `"Tabs cannot be edited right now (user may be dragging a tab)"`. Retry on `/dragging|cannot be edited/i`.
- **Custom New Tab extensions:** Always open replacement New Tabs via `chrome.tabs.create({ windowId, active: true })` with no `url` (Chrome blocks cross-extension `tabs.update` into NTP extensions).
- **Exempt window race condition, reload & restart persistence:** Create exempt windows on `about:blank` (ignored by `gather_tabs`'s protocol filter), persist `window.id` to `exempt_window_ids` in `chrome.storage.local` (not `storage.session`, which is cleared on extension reload/update), then navigate or move the tab. On `chrome.runtime.onStartup`, discard stale window IDs from the previous session and rebuild `main_window_id` / `exempt_window_ids` by detecting restored `main.html` and `exempt.html` pinned tabs.
- **Cross-window `tabs.move`:** Moving tabs across windows unpins them and strips their tab groups—snapshot `pinned` and `chrome.tabGroups` metadata before moving, and restore them afterward (matching named groups by title, main window's color wins, never merging unnamed groups).
- **Mobile compatibility:** Detect Android via `chrome.runtime.getPlatformInfo()` (`os === "android"`), never via User-Agent sniffing. On mobile, only run core tab-gathering (`gather_tabs`); skip indicator tabs, context menus, keyboard commands, and tear-off exemption. Guard `chrome.contextMenus`, `chrome.commands`, and `chrome.tabGroups` in case a mobile fork omits them.

## UI & Release Conventions
- OneWindow is opinionated with zero settings; clicking the toolbar icon opens the compact window-switcher popup (`popup.html`).
- When bumping the version, update both `manifest.json` and the header comment in `service-worker.js` (`popup.js` reads the version from `manifest.json`).
- Update `README.md` for user-facing feature changes. Use LF line endings for all text files.
