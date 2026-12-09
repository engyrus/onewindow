// OneWindow - force all tabs into one window
// Jerry Kindall <engyrus@gmail.com> v2.0.0

// Created for use with Kiwi Browser on Android, which inherited from Chrome for Android the ability
// to have multiple windows open. When exactly this happens is unclear to me and I hated having to go close
// and combine the windows. I figured I'd roll my own extension to move tabs that open in a new window to the
// already-existing one. There's some weirdness in this code based on occasional error messages I'd get
// about trying to move tabs while they were already being moved, which would leave windows open sometimes.
// The workaround of retrying after 100 ms when an error occurs moving tabs seems to have solved that.
// Works for Chrome-based browsers on the desktop too.

// our logging function for easy commenting out
function log(msg) {
  // console.log(msg);
}

async function get_default_settings() {
    let is_mobile = false;
    try {
        const info = await chrome.runtime.getPlatformInfo();
        is_mobile = info.os === "android";
    } catch {
        // fall back to desktop defaults
    }
    return {
        keepTabsInOneWindow: true,
        useBlankTab: true,
        allowExemptWindows: !is_mobile,
        useExemptIndicatorTab: true
    };
}

const EXEMPT_TAB_URL = chrome.runtime.getURL("exempt.html");

async function get_settings() {
    return await chrome.storage.sync.get(await get_default_settings());
}

async function get_exempt_window_ids() {
    const { exempt_window_ids = [] } = await chrome.storage.session.get("exempt_window_ids");
    return exempt_window_ids;
}

async function add_exempt_window_id(window_id) {
    const exempt_window_ids = await get_exempt_window_ids();
    if (!exempt_window_ids.includes(window_id)) {
        exempt_window_ids.push(window_id);
        await chrome.storage.session.set({ exempt_window_ids });
    }
}

async function remove_exempt_window_id(window_id) {
    const exempt_window_ids = await get_exempt_window_ids();
    const updated = exempt_window_ids.filter(id => id !== window_id);
    if (updated.length !== exempt_window_ids.length) {
        await chrome.storage.session.set({ exempt_window_ids: updated });
    }
}

async function get_dismissed_indicator_window_ids() {
    const { dismissed_indicator_window_ids = [] } = await chrome.storage.session.get("dismissed_indicator_window_ids");
    return dismissed_indicator_window_ids;
}

async function add_dismissed_indicator_window_id(window_id) {
    const ids = await get_dismissed_indicator_window_ids();
    if (!ids.includes(window_id)) {
        ids.push(window_id);
        await chrome.storage.session.set({ dismissed_indicator_window_ids: ids });
    }
}

async function remove_dismissed_indicator_window_id(window_id) {
    const ids = await get_dismissed_indicator_window_ids();
    const updated = ids.filter(id => id !== window_id);
    if (updated.length !== ids.length) {
        await chrome.storage.session.set({ dismissed_indicator_window_ids: updated });
    }
}

function is_exempt_indicator_tab(tab) {
    return tab.url === EXEMPT_TAB_URL || tab.pendingUrl === EXEMPT_TAB_URL;
}

const creating_indicator_windows = new Set();

async function ensure_exempt_indicator_tab(window_id, tries = 0) {
    if (tries === 0 && creating_indicator_windows.has(window_id)) {
        return;
    }
    creating_indicator_windows.add(window_id);
    let retrying = false;
    try {
        const settings = await get_settings();
        if (!settings.useExemptIndicatorTab) {
            return;
        }
        const exempt_window_ids = await get_exempt_window_ids();
        const dismissed_ids = await get_dismissed_indicator_window_ids();
        if (!exempt_window_ids.includes(window_id) || dismissed_ids.includes(window_id)) {
            return;
        }
        const tabs = await chrome.tabs.query({ windowId: window_id });
        if (tabs.length === 0 || tabs.some(is_exempt_indicator_tab)) {
            return;
        }
        log(`creating pinned exempt indicator tab in window ${window_id}`);
        await chrome.tabs.create({
            windowId: window_id,
            url: EXEMPT_TAB_URL,
            index: 0,
            pinned: true,
            active: false
        });
    } catch (e) {
        log(`unable to create exempt indicator tab (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            retrying = true;
            setTimeout(() => {
                ensure_exempt_indicator_tab(window_id, tries + 1);
            }, 100);
        }
    } finally {
        if (!retrying) {
            creating_indicator_windows.delete(window_id);
        }
    }
}

async function remove_exempt_indicator_tabs(window_id, close_if_only_tab = false) {
    try {
        const query = window_id !== undefined ? { windowId: window_id } : {};
        const tabs = await chrome.tabs.query(query);
        const by_window = new Map();
        for (const t of tabs) {
            if (!by_window.has(t.windowId)) {
                by_window.set(t.windowId, []);
            }
            by_window.get(t.windowId).push(t);
        }
        for (const [, win_tabs] of by_window) {
            const indicator_tabs = win_tabs.filter(is_exempt_indicator_tab);
            if (indicator_tabs.length === 0) {
                continue;
            }
            if (!close_if_only_tab && indicator_tabs.length >= win_tabs.length) {
                continue;
            }
            for (const t of indicator_tabs) {
                await remove_tab_with_retry(t.id);
            }
        }
    } catch (e) {
        log(`unable to remove exempt indicator tabs: ${e}`);
    }
}

async function close_if_only_indicator_tab(window_id, tries = 0) {
    try {
        const tabs = await chrome.tabs.query({ windowId: window_id });
        if (tabs.length === 1 && is_exempt_indicator_tab(tabs[0])) {
            log(`only exempt indicator tab remains in window ${window_id}, closing window`);
            await chrome.windows.remove(window_id);
        }
    } catch (e) {
        log(`unable to close empty exempt window (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            setTimeout(() => {
                close_if_only_indicator_tab(window_id, tries + 1);
            }, 100);
        }
    }
}

// Open a URL (or a fresh New Tab page if url is omitted) in a new window exempt from OneWindow
async function open_in_separate_window(url) {
    try {
        // Start on about:blank (ignored by gather_tabs) so tabs.onCreated cannot yank it
        // before win.id is persisted to exempt_window_ids in chrome.storage.session.
        const win = await chrome.windows.create({ url: "about:blank", type: "normal", focused: true });
        await add_exempt_window_id(win.id);
        const blank_tab_id = win.tabs?.[0]?.id;
        if (url) {
            if (blank_tab_id !== undefined) {
                await chrome.tabs.update(blank_tab_id, { url });
            }
        } else {
            await chrome.tabs.create({ windowId: win.id, active: true });
            if (blank_tab_id !== undefined) {
                await remove_tab_with_retry(blank_tab_id);
            }
        }
        await ensure_exempt_indicator_tab(win.id);
    } catch (e) {
        log(`unable to open separate window: ${e}`);
    }
}

// Merge a single exempt window back into the main window (or promote it if no other normal window exists)
async function merge_single_window(window_id) {
    try {
        await remove_exempt_window_id(window_id);
        await remove_dismissed_indicator_window_id(window_id);
        const exempt_window_ids = await get_exempt_window_ids();
        const normal_windows = (await chrome.windows.getAll()).filter(w => w.type === "normal");
        let { main_window_id } = await chrome.storage.session.get("main_window_id");
        if (main_window_id === undefined ||
            main_window_id === window_id ||
            !normal_windows.some(w => w.id === main_window_id)) {
            const other_non_exempt = normal_windows.find(
                w => w.id !== window_id && !exempt_window_ids.includes(w.id)
            );
            const other_normal = normal_windows.find(w => w.id !== window_id);
            main_window_id = (other_non_exempt || other_normal)?.id;
        }

        if (main_window_id === undefined) {
            // No other normal window exists; promote this window to main
            await chrome.storage.session.set({ main_window_id: window_id });
            await remove_exempt_indicator_tabs(window_id, false);
            await ensure_spare_tab(window_id);
            return;
        }

        const tabs = await chrome.tabs.query({ windowId: window_id });
        const real_tabs = tabs.filter(t => t.id !== undefined && !is_exempt_indicator_tab(t));
        const real_tab_ids = real_tabs.map(t => t.id);
        const pinned_tab_ids = real_tabs.filter(t => t.pinned).map(t => t.id);
        if (real_tab_ids.length > 0) {
            await chrome.tabs.move(real_tab_ids, { index: -1, windowId: main_window_id });
            for (const id of pinned_tab_ids) {
                try {
                    await chrome.tabs.update(id, { pinned: true });
                } catch (e) {
                    log(`unable to restore pinned state for tab ${id}: ${e}`);
                }
            }
        }
        await remove_exempt_indicator_tabs(window_id, true);
        await remove_spare_tabs(main_window_id);
        await chrome.windows.update(main_window_id, { focused: true });
    } catch (e) {
        log(`unable to merge window ${window_id}: ${e}`);
    }
}

// Clear all exempt windows and gather all normal windows back into the main window
async function merge_all_windows() {
    try {
        await chrome.storage.session.remove(["exempt_window_ids", "dismissed_indicator_window_ids"]);
        let { main_window_id } = await chrome.storage.session.get("main_window_id");
        const normal_windows = (await chrome.windows.getAll()).filter(w => w.type === "normal");
        if (main_window_id === undefined || !normal_windows.some(w => w.id === main_window_id)) {
            let fallback_id;
            try {
                const focused = await chrome.windows.getLastFocused();
                if (focused && focused.type === "normal") {
                    fallback_id = focused.id;
                }
            } catch {
                // ignore
            }
            main_window_id = fallback_id ?? normal_windows[0]?.id;
        }
        if (main_window_id !== undefined) {
            await gather_tabs(main_window_id, 0, undefined, true);
            await remove_exempt_indicator_tabs(undefined, true);
            await chrome.windows.update(main_window_id, { focused: true });
        }
    } catch (e) {
        log(`unable to merge all windows: ${e}`);
    }
}

async function sync_context_menus() {
    if (!chrome.contextMenus) {
        return;
    }
    const settings = await get_settings();
    chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
            id: "merge-all-windows",
            title: "Merge all windows",
            contexts: ["action"]
        });
        if (!settings.allowExemptWindows) {
            return;
        }
        chrome.contextMenus.create({
            id: "open-link-separate-window",
            title: "Open link in separate window",
            contexts: ["link"]
        });
        chrome.contextMenus.create({
            id: "open-new-separate-window",
            title: "Open new separate window",
            contexts: ["action"]
        });
    });
}

chrome.runtime.onInstalled.addListener(() => {
    sync_context_menus();
});

if (chrome.contextMenus) {
    chrome.contextMenus.onClicked.addListener(async (info) => {
        if (info.menuItemId === "merge-all-windows") {
            await merge_all_windows();
            return;
        }
        const settings = await get_settings();
        if (!settings.allowExemptWindows) {
            return;
        }
        switch (info.menuItemId) {
            case "open-link-separate-window":
                if (info.linkUrl) {
                    await open_in_separate_window(info.linkUrl);
                }
                break;
            case "open-new-separate-window":
                await open_in_separate_window();
                break;
        }
    });
}

if (chrome.commands) {
    chrome.commands.onCommand.addListener(async (command) => {
        log(`commands.onCommand: ${command}`);
        switch (command) {
            case "open-separate-window":
                await open_in_separate_window();
                break;
            case "merge-all-windows":
                await merge_all_windows();
                break;
        }
    });
}

// Handle button actions sent from exempt.html indicator tabs
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    (async () => {
        try {
            const window_id = sender.tab?.windowId;
            const tab_id = sender.tab?.id;
            switch (message?.action) {
                case "merge-this-window":
                    if (window_id !== undefined) {
                        await merge_single_window(window_id);
                    }
                    break;
                case "merge-all-windows":
                    await merge_all_windows();
                    break;
                case "close-indicator-tab":
                    if (window_id !== undefined) {
                        await add_dismissed_indicator_window_id(window_id);
                    }
                    if (tab_id !== undefined) {
                        await remove_tab_with_retry(tab_id);
                    }
                    break;
                case "disable-indicator-tabs":
                    await chrome.storage.sync.set({ useExemptIndicatorTab: false });
                    await remove_exempt_indicator_tabs(undefined, false);
                    break;
            }
            sendResponse({ ok: true });
        } catch (e) {
            log(`unable to handle message ${message?.action}: ${e}`);
            sendResponse({ ok: false });
        }
    })();
    return true;
});

// Clicking the extension toolbar icon opens the same settings UI as the Extensions page
chrome.action.onClicked.addListener(() => {
    chrome.runtime.openOptionsPage();
});

// gather tabs to the main window. if no main window is established, use window ID passed in
async function gather_tabs(a_window_id, tries, post_func, force = false) {
    const settings = await get_settings();
    if (!force && !settings.keepTabsInOneWindow) {
        return;
    }
    tries = tries || 0;
    log(`gather tabs given window ${a_window_id}`);
    let windows = await chrome.windows.getAll();
    const exempt_window_ids = await get_exempt_window_ids();
    let { main_window_id } = await chrome.storage.session.get("main_window_id");
    if (main_window_id !== undefined &&
        (!windows.some(w => w.id === main_window_id && w.type === "normal") ||
         exempt_window_ids.includes(main_window_id))) {
        main_window_id = undefined;
    }
    if (main_window_id === undefined) {
        log("main window not defined");
        if (a_window_id !== undefined &&
            !exempt_window_ids.includes(a_window_id) &&
            windows.some(w => w.id === a_window_id && w.type === "normal")) {
            log(`using window ${a_window_id} as main window`);
            main_window_id = a_window_id;
            await chrome.storage.session.set({ main_window_id: main_window_id });
        } else {
            log(`no main window has been set`);
        }
    }
    if (main_window_id !== undefined) {
        log(`gathering tabs from other windows to main window`);
        let index = a_window_id === main_window_id ? 0 : -1;
        let protocols = /^(https?|chrome|file):/;   // only tabs that use these protocols (not extension windows)
        for (let w of windows) {
            log(`looking at window ${w.id}`);
            if (w.id !== main_window_id && w.type === "normal" && !exempt_window_ids.includes(w.id)) {
                let matching_tabs = (await chrome.tabs.query({windowId: w.id})).filter(
                    t => t.id !== undefined && protocols.test(t.pendingUrl || t.url));
                let w_tabs = matching_tabs.map(t => t.id);
                let pinned_tab_ids = matching_tabs.filter(t => t.pinned).map(t => t.id);
                if (w_tabs.length > 0) {
                    log(`moving tabs ${w_tabs} to window ${main_window_id}`);
                    try {
                        await chrome.tabs.move(w_tabs, {index: index, windowId: main_window_id});
                    } catch (e) {
                        log(`unable to gather tabs, will try again in 100ms; try ${tries}`);
                        if (tries < 5) {
                            setTimeout(() => {
                                gather_tabs(main_window_id, tries + 1, post_func, force);
                            }, 100);
                        }
                        return;
                    }
                    for (const id of pinned_tab_ids) {
                        try {
                            await chrome.tabs.update(id, { pinned: true });
                        } catch (e) {
                            log(`unable to restore pinned state for tab ${id}: ${e}`);
                        }
                    }
                    if (post_func) {
                        await post_func();
                    }
                }
            } else {
                log(`... this is the main window or exempt`);
            }
        }
        await remove_spare_tabs(main_window_id);
    }
}

// When a window is closed, invalidate main_window_id or remove from exempt list as needed
chrome.windows.onRemoved.addListener(
    async (this_window_id) => {
        log("windows.onRemoved");
        await remove_exempt_window_id(this_window_id);
        await remove_dismissed_indicator_window_id(this_window_id);
        const { main_window_id } = await chrome.storage.session.get("main_window_id");
        if (this_window_id === main_window_id) {
            await chrome.storage.session.remove("main_window_id");
        }
    }
);

// When new tab is opened, gather it and all other tabs to main window
chrome.tabs.onCreated.addListener(
    (this_tab) => {
        log("tabs.onCreated");
        const this_window_id = this_tab.windowId;
        setTimeout(async () => {
            const exempt_window_ids = await get_exempt_window_ids();
            if (exempt_window_ids.includes(this_window_id)) {
                return;
            }
            const settings = await get_settings();
            if (settings.keepTabsInOneWindow) {
                await gather_tabs(this_window_id, 0, async () => {
                    log(`focusing current tab in main window`);
                    try {
                        const current_window = await chrome.windows.getLastFocused();
                        let { main_window_id } = await chrome.storage.session.get("main_window_id");
                        if (main_window_id !== undefined) {
                            if (current_window.id !== main_window_id) {
                                await chrome.windows.update(main_window_id, {focused: true});
                            }
                            const [current_tab] = await chrome.tabs.query({active: true, windowId: main_window_id});
                            if (current_tab?.id !== this_tab.id) {
                                await chrome.tabs.update(this_tab.id, {active: true});
                            }
                        }
                    } catch (e) {
                        log(`unable to focus tab in main window: ${e}`);
                    }
                });
            } else if (settings.useBlankTab) {
                await remove_spare_tabs(this_window_id);
            }
        }, 1);
    }
);

// If only one tab remains in a non-exempt normal window, open an inactive blank tab at the end
// so closing the last tab won't close the window
const SPARE_TAB_URL = chrome.runtime.getURL("blank.html");
let creating_spare_tab = false;
async function ensure_spare_tab(window_id, tries = 0) {
    if (tries === 0 && creating_spare_tab) {
        return;
    }
    creating_spare_tab = true;
    let retrying = false;
    try {
        const settings = await get_settings();
        if (!settings.useBlankTab) {
            return;
        }
        const exempt_window_ids = await get_exempt_window_ids();
        const normal_windows = (await chrome.windows.getAll()).filter(
            w => w.type === "normal" && !exempt_window_ids.includes(w.id)
        );
        const target_windows = settings.keepTabsInOneWindow
            ? (normal_windows.length === 1 && (window_id === undefined || normal_windows[0].id === window_id)
                ? normal_windows
                : [])
            : normal_windows.filter(w => window_id === undefined || w.id === window_id);

        for (const w of target_windows) {
            const tabs = await chrome.tabs.query({ windowId: w.id });
            if (tabs.length === 1) {
                log(`only one tab remaining in window ${w.id}, creating background blank tab`);
                await chrome.tabs.create({
                    windowId: w.id,
                    url: SPARE_TAB_URL,
                    index: tabs.length,
                    active: false
                });
            }
        }
    } catch (e) {
        log(`unable to create replacement tab (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            retrying = true;
            setTimeout(() => {
                ensure_spare_tab(window_id, tries + 1);
            }, 100);
        }
    } finally {
        if (!retrying) {
            creating_spare_tab = false;
        }
    }
}

// Remove any blank spare tabs in a window once there are at least 2 real tabs
// (or all inactive spare tabs when force_all is true, as long as at least 1 other tab exists)
async function remove_spare_tabs(window_id, force_all = false) {
    try {
        const tabs = await chrome.tabs.query({ windowId: window_id });
        const non_spare_tabs = tabs.filter(
            t => t.url !== SPARE_TAB_URL && t.pendingUrl !== SPARE_TAB_URL
        );
        const min_real_tabs = force_all ? 1 : 2;
        if (non_spare_tabs.length >= min_real_tabs) {
            for (const t of tabs) {
                if ((t.url === SPARE_TAB_URL || t.pendingUrl === SPARE_TAB_URL) &&
                    !replacing_spare_tabs.has(t.id)) {
                    log(`removing unneeded spare tab ${t.id} in window ${window_id}`);
                    await remove_tab_with_retry(t.id);
                }
            }
        }
    } catch (e) {
        log(`unable to remove spare tabs: ${e}`);
    }
}

// When the user switches to a blank spare tab, replace it with a real new tab.
// Creating a new tab without a URL lets Chrome load custom New Tab extensions
// without hitting cross-extension navigation blocks, focuses the omnibox,
// and avoids leaving blank.html in tab history.
// Retries if Chrome rejects tab edits while the mouse button is still down on the tab strip.
const replacing_spare_tabs = new Set();

async function remove_tab_with_retry(tab_id, tries = 0) {
    try {
        await chrome.tabs.remove(tab_id);
    } catch (e) {
        log(`unable to remove spare tab (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            setTimeout(() => {
                remove_tab_with_retry(tab_id, tries + 1);
            }, 100);
        }
    }
}

async function replace_spare_tab(tab_id, tries = 0) {
    let retrying = false;
    try {
        const tab = await chrome.tabs.get(tab_id);
        if (!tab.active || (tab.url !== SPARE_TAB_URL && tab.pendingUrl !== SPARE_TAB_URL)) {
            return;
        }
        log(`replacing spare tab ${tab.id} with new tab page`);
        await chrome.tabs.create({
            windowId: tab.windowId,
            index: tab.index,
            active: true
        });
        await remove_tab_with_retry(tab.id);
    } catch (e) {
        log(`unable to replace spare tab (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            retrying = true;
            setTimeout(() => {
                replace_spare_tab(tab_id, tries + 1);
            }, 100);
        }
    } finally {
        if (!retrying) {
            replacing_spare_tabs.delete(tab_id);
        }
    }
}

chrome.tabs.onActivated.addListener(
    (activeInfo) => {
        log("tabs.onActivated");
        if (replacing_spare_tabs.has(activeInfo.tabId)) {
            return;
        }
        replacing_spare_tabs.add(activeInfo.tabId);
        replace_spare_tab(activeInfo.tabId);
    }
);

// When a tab is dragged out of an exempt window, close the exempt window if only its indicator tab remains
chrome.tabs.onDetached.addListener(
    async (tabId, detachInfo) => {
        log(`tabs.onDetached from window ${detachInfo.oldWindowId}`);
        try {
            const exempt_window_ids = await get_exempt_window_ids();
            if (exempt_window_ids.includes(detachInfo.oldWindowId)) {
                await close_if_only_indicator_tab(detachInfo.oldWindowId);
            }
        } catch (e) {
            log(`unable to handle tabs.onDetached: ${e}`);
        }
    }
);

// When a tab is dragged out of a window (or moved via Chrome's "Move tab to another window"),
// automatically exempt the destination window if it isn't the main window, and update spare/indicator tabs
chrome.tabs.onAttached.addListener(
    async (tabId, attachInfo) => {
        log(`tabs.onAttached to window ${attachInfo.newWindowId}`);
        try {
            const attached_tab = await chrome.tabs.get(tabId);
            if (is_exempt_indicator_tab(attached_tab)) {
                return;
            }
            const settings = await get_settings();
            const { main_window_id } = await chrome.storage.session.get("main_window_id");
            if (settings.keepTabsInOneWindow &&
                main_window_id !== undefined &&
                attachInfo.newWindowId !== main_window_id) {
                const win = await chrome.windows.get(attachInfo.newWindowId);
                if (win.type === "normal") {
                    await add_exempt_window_id(attachInfo.newWindowId);
                    await ensure_exempt_indicator_tab(attachInfo.newWindowId);
                }
            }
            if (settings.useBlankTab) {
                const exempt_window_ids = await get_exempt_window_ids();
                if (!exempt_window_ids.includes(attachInfo.newWindowId)) {
                    await remove_spare_tabs(attachInfo.newWindowId);
                }
                await ensure_spare_tab();
            }
        } catch (e) {
            log(`unable to handle tabs.onAttached: ${e}`);
        }
    }
);

// When a tab is closed:
// - in an exempt window: close the window if only the indicator tab remains, or restore the indicator tab if it was closed manually
// - otherwise: ensure a spare tab exists if only one tab remains
chrome.tabs.onRemoved.addListener(
    async (tabId, removeInfo) => {
        log("tabs.onRemoved");
        if (removeInfo.isWindowClosing) {
            return;
        }
        try {
            const exempt_window_ids = await get_exempt_window_ids();
            if (exempt_window_ids.includes(removeInfo.windowId)) {
                const tabs = await chrome.tabs.query({ windowId: removeInfo.windowId });
                if (tabs.length === 1 && is_exempt_indicator_tab(tabs[0])) {
                    await close_if_only_indicator_tab(removeInfo.windowId);
                } else if (tabs.length > 0 && !tabs.some(is_exempt_indicator_tab)) {
                    await ensure_exempt_indicator_tab(removeInfo.windowId);
                }
                return;
            }
        } catch (e) {
            log(`unable to handle tabs.onRemoved for exempt window: ${e}`);
        }
        await ensure_spare_tab(removeInfo.windowId);
    }
);

// Wake service worker on browser startup and ensure a spare tab exists
chrome.runtime.onStartup.addListener(
    async () => {
        log("runtime.onStartup");
        await sync_context_menus();
        await ensure_spare_tab();
    }
);

// React immediately when the user toggles settings
chrome.storage.onChanged.addListener(
    async (changes, areaName) => {
        if (areaName !== "sync") {
            return;
        }
        if (changes.allowExemptWindows) {
            await sync_context_menus();
        }
        if (changes.keepTabsInOneWindow?.newValue === true) {
            try {
                const current_window = await chrome.windows.getLastFocused();
                await gather_tabs(current_window.id);
            } catch (e) {
                log(`unable to gather windows after enabling setting: ${e}`);
            }
        }
        if (changes.useBlankTab?.newValue === true) {
            await ensure_spare_tab();
        } else if (changes.useBlankTab?.newValue === false) {
            try {
                const normal_windows = (await chrome.windows.getAll()).filter(w => w.type === "normal");
                for (const w of normal_windows) {
                    await remove_spare_tabs(w.id, true);
                }
            } catch (e) {
                log(`unable to clean up spare tabs after disabling setting: ${e}`);
            }
        }
        if (changes.useExemptIndicatorTab?.newValue === true) {
            try {
                await chrome.storage.session.remove("dismissed_indicator_window_ids");
                const exempt_window_ids = await get_exempt_window_ids();
                for (const wid of exempt_window_ids) {
                    await ensure_exempt_indicator_tab(wid);
                }
            } catch (e) {
                log(`unable to add indicator tabs after enabling setting: ${e}`);
            }
        } else if (changes.useExemptIndicatorTab?.newValue === false) {
            await remove_exempt_indicator_tabs(undefined, false);
        }
    }
);

log("loaded OneWindow");

// Gather tabs from other windows into the main window when extension is loaded/enabled
(async () => {
    log("gather windows at init");
    try {
        const current_window = await chrome.windows.getLastFocused();
        await gather_tabs(current_window.id);
    } catch (e) {
        log(`unable to gather windows at init: ${e}`);
    }
    await ensure_spare_tab();
})();
