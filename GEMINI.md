# OneWindow — Project Guidelines

## Overview & Scope
- Manifest V3 extension for Chromium-based browsers (desktop + Android/Kiwi Browser).
- Zero-build, zero-dependency vanilla JS/HTML/CSS; loads directly as an unpacked extension.
- Keep scope focused on window/tab management ("one extension per job"—do not add `chrome_url_overrides.newtab` or unrelated features).

## Non-Obvious Chrome Gotchas
- **Zero unhandled rejections:** Always `await` Chrome API calls inside `try / catch` in `service-worker.js` so no error badge appears in `chrome://extensions`.
- **Tab-strip drag lock:** `tabs.onMoved`, `tabs.onAttached`, and `tabs.onDetached` can fire while the mouse is held down; `tabs.create` / `tabs.remove` / `tabs.move` / `windows.remove` can reject with `"Tabs cannot be edited right now (user may be dragging a tab)"`. Retry on `/dragging|cannot be edited/i`.
- **Custom New Tab extensions:** Always open replacement New Tabs via `chrome.tabs.create({ windowId, active: true })` with no `url` (Chrome blocks cross-extension `tabs.update` into NTP extensions).
- **Exempt window race condition:** Create exempt windows on `about:blank` (ignored by `gather_tabs`'s protocol filter), persist `window.id` to `exempt_window_ids` in `chrome.storage.session`, then navigate or move the tab.
- **Cross-window `tabs.move`:** Moving tabs across windows unpins them and strips their tab groups—snapshot `pinned` and `chrome.tabGroups` metadata before moving, and restore them afterward (matching named groups by title, main window's color wins, never merging unnamed groups).
- **Mobile compatibility:** Detect Android via `chrome.runtime.getPlatformInfo()` (`os === "android"`), never via User-Agent sniffing. Guard `chrome.contextMenus`, `chrome.commands`, and `chrome.tabGroups` in case a mobile fork omits them.

## UI & Release Conventions
- `options_ui` uses `open_in_tab: false`, so Chrome renders the modal's title bar and icon—do not duplicate them inside `options.html`. Keep the version in the footer and keep bullet lines short enough not to wrap at `min-width: 550px`.
- When bumping the version, update both `manifest.json` and the header comment in `service-worker.js` (`options.js` reads the version from `manifest.json`).
- Update `README.md` for user-facing feature changes. Use LF line endings for all text files.
