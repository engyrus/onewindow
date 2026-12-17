# OneWindow

*An extension for Chromium-based browsers that forces all tabs into a single window*

I wrote this extension for use with [Kiwi Browser](https://kiwibrowser.com/), an Android Chromium-based browser that supports extensions, but it should work with any [Chromium-based browser](https://en.wikipedia.org/wiki/Chromium_(web_browser)#Browsers_based_on_Chromium), including desktop browsers.

Chrome for Android opens links from external apps in new windows and Kiwi Browser inherited this behavior. Sometimes Kiwi doesn't show the right window, uBlock Origin's element picker doesn't work right because it's looking in the wrong window, etc. All in all, Kiwi doesn't seem too happy to support multiple windows at the moment.

Absent any chrome://flags (or native) setting to disable this feature, I wrote this extension that forces all tabs to open in a single window: one window is designated the main window, and any new tabs that are created in some other window are moved to that window.

Version 1.4.0 is more selective about which tabs it moves for better compatibility with desktop browsers. Specifically, only http://, https://, file:// and chrome:// tabs are moved. V1.4.1 and v1.4.2 fix bugs.

Version 1.5.0 adds a settings page (click the OneWindow toolbar icon or open it from the Extensions page), a proper extension icon, and an option to keep browser windows from closing when the last tab is closed by maintaining an inactive blank spare tab at the end of the tab strip. Switching to the spare tab replaces it with a new tab page, and opening another tab replaces it automatically.

Version 2.0.0 adds support for **exempt** separate windows that OneWindow will not gather and will let close normally with their last tab—either by dragging a tab out of the main window (or using Chrome's *Move tab to another window*), or via context menu options on links and the OneWindow toolbar icon. The main window now uses a pinned **Main Window** indicator tab (locked at the start of the tab strip, with quick actions to open a new window, merge all windows, or open Settings) instead of a blank spare tab, automatically opening a fresh New Tab whenever the last unpinned tab is closed. Exempt windows likewise display a pinned **Exempt Window** indicator tab with quick actions to merge that window, merge all windows, or hide the indicator tab. Merging windows back into the main window preserves pinned tabs and merges tab groups by name (keeping the main window's group color). You can also right-click the OneWindow toolbar icon to **Merge all windows**, and optionally bind keyboard shortcuts for *Open new separate window* and *Merge all windows* in `chrome://extensions/shortcuts`. All features can be toggled independently in Settings (exempt windows via context menu defaults to off on Android).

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
