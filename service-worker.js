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

// Detect mobile Android browsers (e.g. Kiwi) via Chromium's platform API.
// On mobile, OneWindow only keeps tabs in a single window (no desktop indicator tabs,
// context menus, or exempt-window tear-off).
let cached_is_mobile = null;
async function is_mobile() {
    if (cached_is_mobile !== null) {
        return cached_is_mobile;
    }
    try {
        const info = await chrome.runtime.getPlatformInfo();
        cached_is_mobile = info.os === "android";
    } catch {
        cached_is_mobile = false;
    }
    return cached_is_mobile;
}

const MAIN_TAB_URL = chrome.runtime.getURL("main.html");
const EXEMPT_TAB_URL = chrome.runtime.getURL("exempt.html");

function is_main_indicator_tab(tab) {
    return tab.url === MAIN_TAB_URL || tab.pendingUrl === MAIN_TAB_URL;
}

function is_exempt_indicator_tab(tab) {
    return tab.url === EXEMPT_TAB_URL || tab.pendingUrl === EXEMPT_TAB_URL;
}

async function get_exempt_window_ids() {
    const { exempt_window_ids = [] } = await chrome.storage.local.get("exempt_window_ids");
    return exempt_window_ids;
}

async function add_exempt_window_id(window_id) {
    const exempt_window_ids = await get_exempt_window_ids();
    if (!exempt_window_ids.includes(window_id)) {
        exempt_window_ids.push(window_id);
        await chrome.storage.local.set({ exempt_window_ids });
    }
}

async function remove_exempt_window_id(window_id) {
    const exempt_window_ids = await get_exempt_window_ids();
    const updated = exempt_window_ids.filter(id => id !== window_id);
    if (updated.length !== exempt_window_ids.length) {
        await chrome.storage.local.set({ exempt_window_ids: updated });
    }
}

async function get_dismissed_indicator_window_ids() {
    const { dismissed_indicator_window_ids = [] } = await chrome.storage.local.get("dismissed_indicator_window_ids");
    return dismissed_indicator_window_ids;
}

async function add_dismissed_indicator_window_id(window_id) {
    const ids = await get_dismissed_indicator_window_ids();
    if (!ids.includes(window_id)) {
        ids.push(window_id);
        await chrome.storage.local.set({ dismissed_indicator_window_ids: ids });
    }
}

async function remove_dismissed_indicator_window_id(window_id) {
    const ids = await get_dismissed_indicator_window_ids();
    const updated = ids.filter(id => id !== window_id);
    if (updated.length !== ids.length) {
        await chrome.storage.local.set({ dismissed_indicator_window_ids: updated });
    }
}

const creating_indicator_windows = new Set();

async function ensure_exempt_indicator_tab(window_id, tries = 0) {
    if (tries === 0 && creating_indicator_windows.has(window_id)) {
        return;
    }
    creating_indicator_windows.add(window_id);
    let retrying = false;
    try {
        if (await is_mobile()) {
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
        // before win.id is persisted to exempt_window_ids in chrome.storage.local.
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

// Snapshot tab group metadata for a set of tabs about to be moved out of window_id
async function capture_tab_groups(window_id, moving_tabs) {
    if (!chrome.tabGroups) {
        return [];
    }
    const none_id = chrome.tabGroups.TAB_GROUP_ID_NONE ?? -1;
    const grouped_ids = new Map();
    for (const t of moving_tabs) {
        if (t.id !== undefined && t.groupId !== undefined && t.groupId !== none_id) {
            if (!grouped_ids.has(t.groupId)) {
                grouped_ids.set(t.groupId, []);
            }
            grouped_ids.get(t.groupId).push(t.id);
        }
    }
    if (grouped_ids.size === 0) {
        return [];
    }
    const entries = [];
    try {
        const source_groups = await chrome.tabGroups.query({ windowId: window_id });
        const group_by_id = new Map(source_groups.map(g => [g.id, g]));
        for (const [group_id, tab_ids] of grouped_ids) {
            const g = group_by_id.get(group_id);
            if (g) {
                entries.push({
                    title: g.title || "",
                    color: g.color,
                    tab_ids
                });
            }
        }
    } catch (e) {
        log(`unable to capture tab groups from window ${window_id}: ${e}`);
    }
    return entries;
}

// Recreate or merge tab groups in main_window_id after moving tabs into it.
// Matches existing groups by exact non-empty title; main window's group color wins.
async function restore_tab_groups(main_window_id, group_entries) {
    if (!chrome.tabGroups || group_entries.length === 0) {
        return;
    }
    try {
        const main_groups = await chrome.tabGroups.query({ windowId: main_window_id });
        const main_group_by_title = new Map();
        for (const g of main_groups) {
            if (g.title && !main_group_by_title.has(g.title)) {
                main_group_by_title.set(g.title, g.id);
            }
        }
        for (const entry of group_entries) {
            const existing_group_id = entry.title ? main_group_by_title.get(entry.title) : undefined;
            if (existing_group_id !== undefined) {
                // Move to end of window first so chrome.tabs.group appends them to the end of the existing group
                await chrome.tabs.move(entry.tab_ids, { windowId: main_window_id, index: -1 });
                await chrome.tabs.group({ groupId: existing_group_id, tabIds: entry.tab_ids });
            } else {
                const new_group_id = await chrome.tabs.group({
                    createProperties: { windowId: main_window_id },
                    tabIds: entry.tab_ids
                });
                const update_props = {};
                if (entry.title) {
                    update_props.title = entry.title;
                }
                if (entry.color) {
                    update_props.color = entry.color;
                }
                if (Object.keys(update_props).length > 0) {
                    await chrome.tabGroups.update(new_group_id, update_props);
                }
                if (entry.title) {
                    main_group_by_title.set(entry.title, new_group_id);
                }
            }
        }
    } catch (e) {
        log(`unable to restore tab groups in window ${main_window_id}: ${e}`);
    }
}

// Merge a single exempt window back into the main window (or promote it if no other normal window exists)
async function merge_single_window(window_id) {
    try {
        await remove_exempt_window_id(window_id);
        await remove_dismissed_indicator_window_id(window_id);
        const exempt_window_ids = await get_exempt_window_ids();
        const normal_windows = (await chrome.windows.getAll()).filter(w => w.type === "normal");
        let { main_window_id } = await chrome.storage.local.get("main_window_id");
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
            await chrome.storage.local.set({ main_window_id: window_id });
            await remove_exempt_indicator_tabs(window_id, false);
            await ensure_main_indicator_tab(window_id);
            return;
        }

        const tabs = await chrome.tabs.query({ windowId: window_id });
        const real_tabs = tabs.filter(t => t.id !== undefined && !is_exempt_indicator_tab(t));
        const real_tab_ids = real_tabs.map(t => t.id);
        const pinned_tab_ids = real_tabs.filter(t => t.pinned).map(t => t.id);
        const group_entries = await capture_tab_groups(window_id, real_tabs);
        if (real_tab_ids.length > 0) {
            await chrome.tabs.move(real_tab_ids, { index: -1, windowId: main_window_id });
            for (const id of pinned_tab_ids) {
                try {
                    await chrome.tabs.update(id, { pinned: true });
                } catch (e) {
                    log(`unable to restore pinned state for tab ${id}: ${e}`);
                }
            }
            await restore_tab_groups(main_window_id, group_entries);
        }
        await remove_exempt_indicator_tabs(window_id, true);
        await ensure_main_indicator_tab(main_window_id);
        await chrome.windows.update(main_window_id, { focused: true });
    } catch (e) {
        log(`unable to merge window ${window_id}: ${e}`);
    }
}

// Clear all exempt windows and gather all normal windows back into the main window
async function merge_all_windows() {
    try {
        await chrome.storage.local.remove(["exempt_window_ids", "dismissed_indicator_window_ids"]);
        let { main_window_id } = await chrome.storage.local.get("main_window_id");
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
            await gather_tabs(main_window_id, 0);
            await remove_exempt_indicator_tabs(undefined, true);
            await ensure_main_indicator_tab(main_window_id);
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
    const mobile = await is_mobile();
    chrome.contextMenus.removeAll(() => {
        if (mobile) {
            return;
        }
        chrome.contextMenus.create({
            id: "merge-all-windows",
            title: "Merge all windows",
            contexts: ["action"]
        });
        chrome.contextMenus.create({
            id: "open-link-separate-window",
            title: "Open link in satellite window",
            contexts: ["link"]
        });
        chrome.contextMenus.create({
            id: "open-new-separate-window",
            title: "Open new satellite window",
            contexts: ["action"]
        });
    });
}

chrome.runtime.onInstalled.addListener(() => {
    sync_context_menus();
});

if (chrome.contextMenus) {
    chrome.contextMenus.onClicked.addListener(async (info) => {
        if (await is_mobile()) {
            return;
        }
        switch (info.menuItemId) {
            case "merge-all-windows":
                await merge_all_windows();
                break;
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
        if (await is_mobile()) {
            return;
        }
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

// Handle button actions sent from popup.html, main.html, and exempt.html
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    (async () => {
        try {
            const window_id = sender.tab?.windowId;
            const tab_id = sender.tab?.id;
            switch (message?.action) {
                case "focus-window":
                    if (message.windowId !== undefined) {
                        await chrome.windows.update(message.windowId, { focused: true });
                    }
                    break;
                case "open-separate-window":
                    await open_in_separate_window();
                    break;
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
            }
            sendResponse({ ok: true });
        } catch (e) {
            log(`unable to handle message ${message?.action}: ${e}`);
            sendResponse({ ok: false });
        }
    })();
    return true;
});

// gather tabs to the main window. if no main window is established, use window ID passed in
async function gather_tabs(a_window_id, tries, post_func) {
    tries = tries || 0;
    log(`gather tabs given window ${a_window_id}`);
    let windows = await chrome.windows.getAll();
    const exempt_window_ids = await get_exempt_window_ids();
    let { main_window_id } = await chrome.storage.local.get("main_window_id");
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
            await chrome.storage.local.set({ main_window_id: main_window_id });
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
                let group_entries = await capture_tab_groups(w.id, matching_tabs);
                if (w_tabs.length > 0) {
                    log(`moving tabs ${w_tabs} to window ${main_window_id}`);
                    try {
                        await chrome.tabs.move(w_tabs, {index: index, windowId: main_window_id});
                    } catch (e) {
                        log(`unable to gather tabs, will try again in 100ms; try ${tries}`);
                        if (tries < 5) {
                            setTimeout(() => {
                                gather_tabs(main_window_id, tries + 1, post_func);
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
                    await restore_tab_groups(main_window_id, group_entries);
                    if (post_func) {
                        await post_func();
                    }
                }
            } else {
                log(`... this is the main window or exempt`);
            }
        }
    }
}

// When a window is closed, invalidate main_window_id or remove from exempt list as needed
chrome.windows.onRemoved.addListener(
    async (this_window_id) => {
        log("windows.onRemoved");
        await remove_exempt_window_id(this_window_id);
        await remove_dismissed_indicator_window_id(this_window_id);
        const { main_window_id } = await chrome.storage.local.get("main_window_id");
        if (this_window_id === main_window_id) {
            await chrome.storage.local.remove("main_window_id");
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
            await gather_tabs(this_window_id, 0, async () => {
                log(`focusing current tab in main window`);
                try {
                    const current_window = await chrome.windows.getLastFocused();
                    let { main_window_id } = await chrome.storage.local.get("main_window_id");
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
        }, 1);
    }
);

async function remove_tab_with_retry(tab_id, tries = 0) {
    try {
        await chrome.tabs.remove(tab_id);
    } catch (e) {
        log(`unable to remove tab (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            setTimeout(() => {
                remove_tab_with_retry(tab_id, tries + 1);
            }, 100);
        }
    }
}

// Keep a pinned "Main Window" indicator tab at index 0 in the main window (desktop only)
// so closing the last unpinned tab never closes the window
let creating_main_indicator = false;
async function ensure_main_indicator_tab(window_id, tries = 0) {
    if (tries === 0 && creating_main_indicator) {
        return;
    }
    creating_main_indicator = true;
    let retrying = false;
    try {
        if (await is_mobile()) {
            return;
        }
        const exempt_window_ids = await get_exempt_window_ids();
        const normal_windows = (await chrome.windows.getAll()).filter(
            w => w.type === "normal" && !exempt_window_ids.includes(w.id)
        );
        const target_windows = (normal_windows.length === 1 && (window_id === undefined || normal_windows[0].id === window_id))
            ? normal_windows
            : [];

        for (const w of target_windows) {
            const tabs = await chrome.tabs.query({ windowId: w.id });
            if (tabs.length > 0 && !tabs.some(is_main_indicator_tab)) {
                log(`creating pinned main indicator tab in window ${w.id}`);
                await chrome.tabs.create({
                    windowId: w.id,
                    url: MAIN_TAB_URL,
                    index: 0,
                    pinned: true,
                    active: false
                });
            }
        }
    } catch (e) {
        log(`unable to create main indicator tab (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            retrying = true;
            setTimeout(() => {
                ensure_main_indicator_tab(window_id, tries + 1);
            }, 100);
        }
    } finally {
        if (!retrying) {
            creating_main_indicator = false;
        }
    }
}

// When the last non-pinned tab in the main window is closed or detached (desktop only),
// open a fresh New Tab to replace it (without specifying a URL so custom NTP extensions work)
const creating_unpinned_windows = new Set();
async function ensure_unpinned_tab(window_id, tries = 0) {
    if (tries === 0 && creating_unpinned_windows.has(window_id)) {
        return;
    }
    creating_unpinned_windows.add(window_id);
    let retrying = false;
    try {
        if (await is_mobile()) {
            return;
        }
        const exempt_window_ids = await get_exempt_window_ids();
        if (exempt_window_ids.includes(window_id)) {
            return;
        }
        const win = await chrome.windows.get(window_id);
        if (win.type !== "normal") {
            return;
        }
        const tabs = await chrome.tabs.query({ windowId: window_id });
        if (tabs.length > 0 && tabs.every(t => t.pinned)) {
            log(`no unpinned tabs remain in window ${window_id}, opening a new tab`);
            await chrome.tabs.create({
                windowId: window_id,
                active: true
            });
        }
    } catch (e) {
        log(`unable to open replacement new tab (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            retrying = true;
            setTimeout(() => {
                ensure_unpinned_tab(window_id, tries + 1);
            }, 100);
        }
    } finally {
        if (!retrying) {
            creating_unpinned_windows.delete(window_id);
        }
    }
}

// Keep any Main Window or Exempt Window indicator tab pinned at index 0
const locking_indicator_windows = new Set();
async function keep_indicator_tab_first(window_id, tries = 0) {
    if (tries === 0 && locking_indicator_windows.has(window_id)) {
        return;
    }
    locking_indicator_windows.add(window_id);
    let retrying = false;
    try {
        const tabs = await chrome.tabs.query({ windowId: window_id });
        const indicator = tabs.find(t => is_main_indicator_tab(t) || is_exempt_indicator_tab(t));
        if (!indicator) {
            return;
        }
        if (!indicator.pinned) {
            await chrome.tabs.update(indicator.id, { pinned: true });
        }
        if (indicator.index !== 0) {
            await chrome.tabs.move(indicator.id, { index: 0 });
        }
    } catch (e) {
        log(`unable to keep indicator tab first (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            retrying = true;
            setTimeout(() => {
                keep_indicator_tab_first(window_id, tries + 1);
            }, 100);
        }
    } finally {
        if (!retrying) {
            locking_indicator_windows.delete(window_id);
        }
    }
}

chrome.tabs.onMoved.addListener(
    (tabId, moveInfo) => {
        if (moveInfo.fromIndex === 0 || moveInfo.toIndex === 0) {
            keep_indicator_tab_first(moveInfo.windowId);
        }
    }
);

chrome.tabs.onUpdated.addListener(
    (tabId, changeInfo, tab) => {
        if (changeInfo.pinned === false && (is_main_indicator_tab(tab) || is_exempt_indicator_tab(tab))) {
            keep_indicator_tab_first(tab.windowId);
        }
    }
);

// When a tab is dragged out of a window (desktop only):
// - from an exempt window: close the exempt window if only its indicator tab remains
// - from the main window: open a new tab if no unpinned tabs remain
chrome.tabs.onDetached.addListener(
    async (tabId, detachInfo) => {
        log(`tabs.onDetached from window ${detachInfo.oldWindowId}`);
        if (await is_mobile()) {
            return;
        }
        try {
            const exempt_window_ids = await get_exempt_window_ids();
            if (exempt_window_ids.includes(detachInfo.oldWindowId)) {
                await close_if_only_indicator_tab(detachInfo.oldWindowId);
            } else {
                await ensure_unpinned_tab(detachInfo.oldWindowId);
            }
        } catch (e) {
            log(`unable to handle tabs.onDetached: ${e}`);
        }
    }
);

// When a tab is dragged out of a window (or moved via Chrome's "Move tab to another window"),
// automatically exempt the destination window if it isn't the main window (desktop only)
chrome.tabs.onAttached.addListener(
    async (tabId, attachInfo) => {
        log(`tabs.onAttached to window ${attachInfo.newWindowId}`);
        if (await is_mobile()) {
            return;
        }
        try {
            const attached_tab = await chrome.tabs.get(tabId);
            if (is_exempt_indicator_tab(attached_tab) || is_main_indicator_tab(attached_tab)) {
                return;
            }
            const { main_window_id } = await chrome.storage.local.get("main_window_id");
            if (main_window_id !== undefined && attachInfo.newWindowId !== main_window_id) {
                const win = await chrome.windows.get(attachInfo.newWindowId);
                if (win.type === "normal") {
                    await add_exempt_window_id(attachInfo.newWindowId);
                    await ensure_exempt_indicator_tab(attachInfo.newWindowId);
                }
            }
        } catch (e) {
            log(`unable to handle tabs.onAttached: ${e}`);
        }
    }
);

// When a tab is closed (desktop only):
// - in an exempt window: close the window if only the indicator tab remains, or restore the indicator tab if it was closed manually
// - in the main window: restore the pinned indicator tab if closed manually, and open a new tab if the last unpinned tab was closed
chrome.tabs.onRemoved.addListener(
    async (tabId, removeInfo) => {
        log("tabs.onRemoved");
        if (removeInfo.isWindowClosing || await is_mobile()) {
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
        await ensure_main_indicator_tab(removeInfo.windowId);
        await ensure_unpinned_tab(removeInfo.windowId);
    }
);

// Reconcile stored window IDs with currently open windows and any restored indicator tabs.
// - On fresh browser launch (onStartup): discards previous session's window IDs and rebuilds
//   main_window_id and exempt_window_ids from any restored main.html / exempt.html pinned tabs.
// - On extension reload/wake: preserves surviving IDs from chrome.storage.local and also
//   recognizes any windows carrying restored exempt.html / main.html pinned tabs.
async function reconcile_windows(is_fresh_startup = false) {
    try {
        const normal_windows = (await chrome.windows.getAll({ populate: true }))
            .filter(w => w.type === "normal");
        const open_normal_ids = new Set(normal_windows.map(w => w.id));

        const stored_exempt = is_fresh_startup
            ? []
            : (await get_exempt_window_ids()).filter(id => open_normal_ids.has(id));
        const dismissed_ids = is_fresh_startup
            ? []
            : (await get_dismissed_indicator_window_ids()).filter(id => open_normal_ids.has(id));

        // Detect any restored exempt windows via their pinned exempt.html indicator tab
        const exempt_window_ids = [...stored_exempt];
        let detected_main_id;
        for (const w of normal_windows) {
            const tabs = w.tabs || [];
            if (tabs.some(is_exempt_indicator_tab)) {
                if (!exempt_window_ids.includes(w.id)) {
                    exempt_window_ids.push(w.id);
                }
            } else if (detected_main_id === undefined && tabs.some(is_main_indicator_tab)) {
                detected_main_id = w.id;
            }
        }

        let main_window_id;
        if (!is_fresh_startup) {
            const stored = await chrome.storage.local.get("main_window_id");
            if (stored.main_window_id !== undefined &&
                open_normal_ids.has(stored.main_window_id) &&
                !exempt_window_ids.includes(stored.main_window_id)) {
                main_window_id = stored.main_window_id;
            }
        }
        if (main_window_id === undefined && detected_main_id !== undefined) {
            main_window_id = detected_main_id;
        }

        const updates = {
            exempt_window_ids,
            dismissed_indicator_window_ids: dismissed_ids
        };
        if (main_window_id !== undefined) {
            updates.main_window_id = main_window_id;
        } else {
            await chrome.storage.local.remove("main_window_id");
        }
        await chrome.storage.local.set(updates);

        let fallback_window_id = main_window_id;
        if (fallback_window_id === undefined) {
            try {
                const current_window = await chrome.windows.getLastFocused();
                if (current_window &&
                    current_window.type === "normal" &&
                    !exempt_window_ids.includes(current_window.id)) {
                    fallback_window_id = current_window.id;
                }
            } catch {
                // ignore
            }
            if (fallback_window_id === undefined) {
                fallback_window_id = normal_windows.find(w => !exempt_window_ids.includes(w.id))?.id;
            }
        }

        if (fallback_window_id !== undefined) {
            await gather_tabs(fallback_window_id);
        }
        await ensure_main_indicator_tab();
        for (const wid of exempt_window_ids) {
            await ensure_exempt_indicator_tab(wid);
        }
    } catch (e) {
        log(`unable to reconcile windows: ${e}`);
    }
}

// Wake service worker on fresh browser startup
chrome.runtime.onStartup.addListener(
    async () => {
        log("runtime.onStartup");
        await sync_context_menus();
        await reconcile_windows(true);
    }
);

log("loaded OneWindow");

// On extension load/reload, reconcile surviving/restored windows and indicator tabs
(async () => {
    log("gather windows at init");
    await reconcile_windows(false);
})();
