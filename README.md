# OneWindow

*An extension for Chromium-based browsers that forces all tabs into a single window*

I wrote this extension for use with [Kiwi Browser](https://kiwibrowser.com/), an Android Chromium-based browser that supports extensions, but it should work with any [Chromium-based browser](https://en.wikipedia.org/wiki/Chromium_(web_browser)#Browsers_based_on_Chromium), including desktop browsers.

Chrome for Android opens links from external apps in new windows and Kiwi Browser inherited this behavior. Sometimes Kiwi doesn't show the right window, uBlock Origin's element picker doesn't work right because it's looking in the wrong window, etc. All in all, Kiwi doesn't seem too happy to support multiple windows at the moment.

Absent any chrome://flags (or native) setting to disable this feature, I wrote this extension that forces all tabs to open in a single window: one window is designated the main window, and any new tabs that are created in some other window are moved to that window.

Version 1.4.0 is more selective about which tabs it moves for better compatibility with desktop browsers. Specifically, only http://, https://, file:// and chrome:// tabs are moved. V1.4.1 and v1.4.2 fix bugs.

Version 1.5.0 adds a settings page (click the OneWindow toolbar icon or open it from the Extensions page), a proper extension icon, and an option to keep browser windows from closing when the last tab is closed by maintaining an inactive blank spare tab at the end of the tab strip. Switching to the spare tab replaces it with a new tab page, and opening another tab replaces it automatically.

Version 2.0.0 is an opinionated, zero-settings redesign ("One window to rule them all."):

- **Main Window:** Uses a pinned **Main Window** indicator tab (blue squircle **1** icon, locked at the start of the tab strip) with quick actions to open a new window or merge all windows, and automatically opens a fresh New Tab whenever the last unpinned tab is closed so your main window never accidentally closes.
- **Satellite Windows:** Drag a tab out of the main window, use Chrome's *Move tab to another window*, or use the right-click context menu on links / the OneWindow toolbar icon to open a **satellite** window. Satellite windows display a pinned **Satellite Window** indicator tab (blue flyout arrow **↗** icon) with actions to merge that window, merge all windows, or close the indicator tab, and they close normally when their last tab is closed. Closing the main window automatically saves and closes your regular satellite windows, recreating them when you reopen the main window.
- **Incognito Windows:** When *Allow in Incognito* is enabled in `chrome://extensions`, OneWindow keeps at most one Incognito window—automatically gathering any additional Incognito windows into it. Incognito windows stay isolated from regular windows (ignored by *Merge all windows*, never closed with the main window, and never saved to disk), and can be promoted via **Convert to satellite window** in the toolbar popup (copies only current tab URLs; prior Incognito history is not transferred).
- **Toolbar Popup & Window Switcher:** Clicking the OneWindow toolbar icon opens a compact popup listing your Main Window first, followed by Satellite Windows (most recent first) and any Incognito Window (**I** badge), showing each window's active tab title and `+X more`, plus one-click *Open new window* and *Merge all windows* buttons.
- **Smart Merging & Shortcuts:** Merging windows back into the main window preserves pinned tabs and merges tab groups by name (keeping the main window's group color). Optional keyboard shortcuts for *Open new satellite window* and *Merge all windows* can be bound in `chrome://extensions/shortcuts`.
- **Automatic Tab Grouping (Main Window):** Automatically groups 2+ unpinned tabs from the same site—preserving service subdomains (like `docs.google.com` vs. `mail.google.com`), separating Google Workspace apps (`Docs`, `Sheets`, `Slides`, `Forms`) and multiple signed-in Google accounts (`/u/N` URLs plus opener inheritance for Docs/Sheets/Slides/Forms, passively discovering account labels from Gmail tab titles—shortening `@gmail.com` to the username—or falling back to Unicode circled numbers like `Google Docs ③`), and grouping non-`http`/`https` tabs by URL scheme (`chrome`, `file`, etc., excluding New Tab pages). Infers a friendly name from common tab title suffixes/prefixes (falling back to the full domain or scheme), keeps existing groups intact even when narrowed down to 1 tab, and keeps tab groups neatly ordered before ungrouped tabs. Custom group names and colors you set are remembered permanently per domain; clearing a group's name resets both name and color to the auto-generated defaults. Moving a page into a custom task-based group remembers that specific URL (ignoring `#hash`) so reopening it puts it back in that group (moving it back to its default group or ungrouping it clears the memory), and the **Main Window** tab's *Domain Rules* section lets you route entire domains (from ungrouped or manually grouped tabs) straight into any custom group. Any group whose name ends with `-` (or toggled in the **Main Window** tab's *Tab Groups* list) automatically collapses when you switch to a tab outside it.
- **Internal Page Deduplication:** Opening an internal browser page (like `chrome://extensions/` or `chrome://settings/`) that is already open in the same window switches to and reloads the existing tab instead of leaving a duplicate open.
- **Mobile Chromium (Android / Kiwi):** Automatically sticks to the core "keep all tabs in one window" behavior without desktop indicator tabs or context menus.

To install it in a mobile browser:

- Download the OneWindow.crx file from Releases here
- In your browser, Menu > Extensions
- Click "+ (from .zip/.crx/.user.js)" button
- Choose the OneWindow.crx file you downloaded

To install it in a desktop browser (e.g. Chrome):

- Download the OneWindow.crx file from Releases here
- In your browser, Menu > Extensions
- Drag the OneWindow.crx file into the Extensions window

Reddit thread: https://www.reddit.com/r/kiwibrowser/comments/1861zpw/oc_extension_to_keep_all_your_tabs_in_one_window/
