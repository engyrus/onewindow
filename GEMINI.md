# OneWindow — Project Guidelines

## Overview & Scope
- Manifest V3 extension for Chromium-based browsers (desktop + Android/Kiwi Browser).
- Zero-build, zero-dependency vanilla JS/HTML/CSS; loads directly as an unpacked extension.
- Keep scope focused on window/tab management ("one extension per job"—do not add `chrome_url_overrides.newtab` or unrelated features).

## Non-Obvious Chrome Gotchas
- **Zero unhandled rejections:** Always `await` Chrome API calls inside `try / catch` in `service-worker.js` so no error badge appears in `chrome://extensions`.
- **Tab-strip drag lock:** `tabs.onActivated` fires on mouse-down; `tabs.create` / `tabs.remove` / `tabs.move` can reject with `"Tabs cannot be edited right now (user may be dragging a tab)"`. Retry on `/dragging|cannot be edited/i`.
- **Custom New Tab extensions:** Do not use `chrome.tabs.update(id, { url: "chrome://newtab" })` on `blank.html` (Chrome blocks cross-extension navigation into NTP extensions). Replace the spare tab by calling `chrome.tabs.create` with no `url`, then removing `blank.html`.
- **Exempt window race condition:** Create exempt windows on `about:blank` (ignored by `gather_tabs`'s protocol filter), persist `window.id` to `exempt_window_ids` in `chrome.storage.session`, then navigate or move the tab.
- **Mobile compatibility:** Detect Android via `chrome.runtime.getPlatformInfo()` (`os === "android"`), never via User-Agent sniffing. Guard `chrome.contextMenus` in case a mobile fork omits it.

## UI & Release Conventions
- `options_ui` uses `open_in_tab: false`, so Chrome renders the modal's title bar and icon—do not duplicate them inside `options.html`. Keep the version in the footer and keep bullet lines short enough not to wrap at `min-width: 550px`.
- When bumping the version, update both `manifest.json` and the header comment in `service-worker.js` (`options.js` reads the version from `manifest.json`).
- Update `README.md` for user-facing feature changes. Use LF line endings for all text files.
