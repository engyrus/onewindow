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

async function get_indicator_tab_ids() {
    const { indicator_tab_ids = {} } = await chrome.storage.local.get("indicator_tab_ids");
    return indicator_tab_ids;
}

async function track_indicator_tab(tab_id, kind) {
    if (tab_id === undefined) {
        return;
    }
    const map = await get_indicator_tab_ids();
    if (map[tab_id] !== kind) {
        map[tab_id] = kind;
        await chrome.storage.local.set({ indicator_tab_ids: map });
    }
}

async function untrack_indicator_tab(tab_id) {
    if (tab_id === undefined) {
        return;
    }
    const map = await get_indicator_tab_ids();
    if (tab_id in map) {
        delete map[tab_id];
        await chrome.storage.local.set({ indicator_tab_ids: map });
    }
}

const restoring_indicator_tabs = new Set();

// If a pinned indicator tab is navigated away to another URL (e.g. via address bar or bookmark),
// open that URL in a new unpinned active tab and restore the indicator tab back to its internal page.
async function guard_indicator_tab_navigation(tab_id, new_url, window_id) {
    if (!new_url || restoring_indicator_tabs.has(tab_id) || await is_mobile()) {
        return false;
    }
    try {
        const map = await get_indicator_tab_ids();
        const kind = map[tab_id];
        if (!kind) {
            return false;
        }
        const expected_url = kind === "main" ? MAIN_TAB_URL : EXEMPT_TAB_URL;
        if (new_url === expected_url) {
            return false;
        }
        restoring_indicator_tabs.add(tab_id);
        try {
            const is_newtab = /^[a-z][a-z0-9+.-]*:\/\/newtab\/?$/i.test(new_url);
            if (is_newtab) {
                await chrome.tabs.create({ windowId: window_id, active: true });
            } else {
                await chrome.tabs.create({ windowId: window_id, url: new_url, active: true });
            }
            await chrome.tabs.update(tab_id, { url: expected_url, pinned: true });
            await keep_indicator_tab_first(window_id);
        } finally {
            setTimeout(() => {
                restoring_indicator_tabs.delete(tab_id);
            }, 250);
        }
        return true;
    } catch (e) {
        log(`unable to restore indicator tab ${tab_id}: ${e}`);
        return false;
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
        const existing = tabs.find(is_exempt_indicator_tab);
        if (tabs.length === 0) {
            return;
        }
        if (existing) {
            await track_indicator_tab(existing.id, "exempt");
            return;
        }
        log(`creating pinned exempt indicator tab in window ${window_id}`);
        const created = await chrome.tabs.create({
            windowId: window_id,
            url: EXEMPT_TAB_URL,
            index: 0,
            pinned: true,
            active: false
        });
        await track_indicator_tab(created?.id, "exempt");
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
        schedule_auto_group(150);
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
            schedule_auto_group(150);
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
                case "set-group-autocollapse":
                    if (message.groupId !== undefined) {
                        await set_group_autocollapse(message.groupId, Boolean(message.enabled));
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
                await dedupe_internal_tab(this_tab);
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
            await dedupe_internal_tab(this_tab);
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
            const existing = tabs.find(is_main_indicator_tab);
            if (existing) {
                await track_indicator_tab(existing.id, "main");
            } else if (tabs.length > 0) {
                log(`creating pinned main indicator tab in window ${w.id}`);
                const created = await chrome.tabs.create({
                    windowId: w.id,
                    url: MAIN_TAB_URL,
                    index: 0,
                    pinned: true,
                    active: false
                });
                await track_indicator_tab(created?.id, "main");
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

// --- Heuristic auto-grouping by domain in the Main Window (desktop only) ---
// Groups 2+ unpinned http/https tabs sharing a domain key (stripping www/m/mobile/old,
// preserving service subdomains like docs.google.com vs mail.google.com).
// Uses common title suffix/prefix for a friendly group name, adjusts as tabs change,
// and permanently remembers user-edited group names per domain in chrome.storage.local.

const AUTO_GROUP_COLORS = ["blue", "cyan", "green", "orange", "pink", "purple", "red", "yellow"];
const TITLE_SEPARATOR_RE = /\s+(?:-|–|—|\||·|:)\s+|:\s+/;

function is_internal_browser_url(url) {
    if (!url || url === MAIN_TAB_URL || url === EXEMPT_TAB_URL) {
        return false;
    }
    try {
        const parsed = new URL(url);
        const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
        if (!scheme || scheme === "http" || scheme === "https" || scheme === "file") {
            return false;
        }
        if (parsed.hostname.toLowerCase() === "newtab" && (parsed.pathname === "" || parsed.pathname === "/")) {
            return false;
        }
        if (scheme === "about" && (parsed.pathname === "blank" || parsed.pathname === "newtab")) {
            return false;
        }
        return true;
    } catch {
        return false;
    }
}

const deduplicating_tabs = new Set();

// If a tab opens/navigates to an internal browser page URL that's already open in the same window,
// switch to and reload the existing tab, then close the duplicate tab.
async function dedupe_internal_tab(tab, tries = 0) {
    if (!tab || tab.id === undefined || await is_mobile()) {
        return;
    }
    const url = tab.pendingUrl || tab.url;
    if (!is_internal_browser_url(url)) {
        return;
    }
    if (tries === 0 && deduplicating_tabs.has(tab.id)) {
        return;
    }
    deduplicating_tabs.add(tab.id);
    let retrying = false;
    let existing_id;
    try {
        const current_tab = await chrome.tabs.get(tab.id);
        const current_url = current_tab.pendingUrl || current_tab.url;
        if (!is_internal_browser_url(current_url)) {
            return;
        }
        const tabs = await chrome.tabs.query({ windowId: current_tab.windowId });
        const existing = tabs.find(t =>
            t.id !== undefined &&
            t.id !== current_tab.id &&
            !deduplicating_tabs.has(t.id) &&
            (t.url === current_url || t.pendingUrl === current_url)
        );
        if (!existing) {
            return;
        }
        existing_id = existing.id;
        deduplicating_tabs.add(existing_id);

        await chrome.tabs.update(existing_id, { active: true });
        await chrome.tabs.reload(existing_id);
        await remove_tab_with_retry(current_tab.id);
    } catch (e) {
        log(`unable to dedupe internal tab ${tab.id} (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            retrying = true;
            setTimeout(() => {
                dedupe_internal_tab(tab, tries + 1);
            }, 100);
        }
    } finally {
        if (!retrying) {
            deduplicating_tabs.delete(tab.id);
            if (existing_id !== undefined) {
                deduplicating_tabs.delete(existing_id);
            }
        }
    }
}

function get_domain_key(url) {
    if (!url) {
        return null;
    }
    try {
        const parsed = new URL(url);
        const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
        if (!scheme) {
            return null;
        }
        if (scheme === "http" || scheme === "https") {
            let host = parsed.hostname.toLowerCase().replace(/^(www|m|mobile|old)\./, "");
            if (host === "docs.google.com") {
                const first_seg = parsed.pathname.split("/").filter(Boolean)[0]?.toLowerCase();
                if (first_seg && first_seg !== "u") {
                    host = `${first_seg}.google.com`;
                }
            }
            return host || null;
        }
        // Don't group blank / New Tab pages into a scheme group (any browser scheme)
        if (parsed.hostname.toLowerCase() === "newtab" && (parsed.pathname === "" || parsed.pathname === "/")) {
            return null;
        }
        if (scheme === "about" && (parsed.pathname === "blank" || parsed.pathname === "newtab")) {
            return null;
        }
        return scheme;
    } catch {
        return null;
    }
}

function domain_key_to_label(domain_key) {
    return domain_key;
}

function color_for_domain_key(domain_key) {
    let hash = 0;
    for (let i = 0; i < domain_key.length; i++) {
        hash = ((hash << 5) - hash + domain_key.charCodeAt(i)) | 0;
    }
    return AUTO_GROUP_COLORS[Math.abs(hash) % AUTO_GROUP_COLORS.length];
}

function clean_title_segment(seg) {
    return (seg || "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
}

function pick_consensus_segment(segments) {
    const cleaned = segments.map(clean_title_segment).filter(Boolean);
    if (cleaned.length < 2) {
        return null;
    }
    const counts = new Map();
    for (const seg of cleaned) {
        counts.set(seg, (counts.get(seg) || 0) + 1);
    }
    let best = null;
    let best_count = 0;
    for (const [seg, count] of counts) {
        if (count > best_count) {
            best = seg;
            best_count = count;
        }
    }
    if (best && best_count >= 2 && best_count * 2 >= cleaned.length && best.length >= 2 && best.length <= 24) {
        return best;
    }
    return null;
}

function infer_group_label(tabs, domain_key) {
    if (!domain_key.includes(".")) {
        return domain_key;
    }
    const usable_titles = tabs
        .map(t => clean_title_segment(t.title))
        .filter(title => title && !/^https?:\/\//i.test(title));

    if (usable_titles.length >= 2) {
        const split_titles = usable_titles
            .map(title => title.split(TITLE_SEPARATOR_RE).map(clean_title_segment).filter(Boolean))
            .filter(parts => parts.length >= 1);

        if (split_titles.length >= 2) {
            // Prefer common suffix (e.g. "Google Sheets" + "Budget - Google Sheets" -> "Google Sheets")
            const suffixes = split_titles.map(parts => parts[parts.length - 1]);
            const suffix = pick_consensus_segment(suffixes);
            if (suffix) {
                return suffix;
            }
            // Fall back to common prefix (e.g. "Amazon.com: ..."), stripping leading "(3) " counts
            const prefixes = split_titles
                .map(parts => clean_title_segment(parts[0].replace(/^\(\d+\+?\)\s*/, "")))
                .filter(Boolean);
            const prefix = pick_consensus_segment(prefixes);
            if (prefix) {
                return prefix;
            }
        }
    }
    return domain_key_to_label(domain_key);
}

async function get_auto_groups() {
    const { auto_groups = {} } = await chrome.storage.local.get("auto_groups");
    return auto_groups;
}

async function get_custom_group_names() {
    const { custom_group_names = {} } = await chrome.storage.local.get("custom_group_names");
    return custom_group_names;
}

async function get_custom_group_colors() {
    const { custom_group_colors = {} } = await chrome.storage.local.get("custom_group_colors");
    return custom_group_colors;
}

// Persistent URL -> { title, color } overrides for user/task-based groups (URL stripped of #hash)
function normalize_url_for_override(url) {
    if (!url || url === MAIN_TAB_URL || url === EXEMPT_TAB_URL) {
        return null;
    }
    try {
        const parsed = new URL(url);
        const scheme = parsed.protocol.replace(/:$/, "").toLowerCase();
        if (!scheme) {
            return null;
        }
        if (parsed.hostname.toLowerCase() === "newtab" && (parsed.pathname === "" || parsed.pathname === "/")) {
            return null;
        }
        if (scheme === "about" && (parsed.pathname === "blank" || parsed.pathname === "newtab")) {
            return null;
        }
        parsed.hash = "";
        return parsed.href;
    } catch {
        return null;
    }
}

async function get_url_group_overrides() {
    const { url_group_overrides = {} } = await chrome.storage.local.get("url_group_overrides");
    return url_group_overrides;
}

let auto_group_timer = null;
let auto_grouping_in_progress = false;
let auto_group_pending = false;
const programmatic_group_updates = new Set();
const programmatic_tab_group_moves = new Set();
const pending_new_task_groups = new Set();

async function group_tabs_programmatically(options) {
    const ids = Array.isArray(options.tabIds) ? options.tabIds : [options.tabIds];
    for (const id of ids) {
        programmatic_tab_group_moves.add(id);
    }
    try {
        return await chrome.tabs.group(options);
    } finally {
        setTimeout(() => {
            for (const id of ids) {
                programmatic_tab_group_moves.delete(id);
            }
        }, 150);
    }
}

async function ungroup_tabs_programmatically(tab_ids) {
    const ids = Array.isArray(tab_ids) ? tab_ids : [tab_ids];
    for (const id of ids) {
        programmatic_tab_group_moves.add(id);
    }
    try {
        await chrome.tabs.ungroup(tab_ids);
    } finally {
        setTimeout(() => {
            for (const id of ids) {
                programmatic_tab_group_moves.delete(id);
            }
        }, 150);
    }
}

async function update_tab_group_programmatically(group_id, props) {
    programmatic_group_updates.add(group_id);
    try {
        await chrome.tabGroups.update(group_id, props);
    } finally {
        setTimeout(() => {
            programmatic_group_updates.delete(group_id);
        }, 100);
    }
}

function schedule_auto_group(delay = 150) {
    if (auto_group_timer !== null) {
        clearTimeout(auto_group_timer);
    }
    auto_group_timer = setTimeout(() => {
        auto_group_timer = null;
        auto_group_main_window();
    }, delay);
}

async function auto_group_main_window(tries = 0) {
    if (!chrome.tabGroups || await is_mobile()) {
        return;
    }
    if (tries === 0 && auto_grouping_in_progress) {
        auto_group_pending = true;
        return;
    }
    auto_grouping_in_progress = true;
    let retrying = false;
    try {
        const { main_window_id } = await chrome.storage.local.get("main_window_id");
        if (main_window_id === undefined) {
            return;
        }
        const none_id = chrome.tabGroups.TAB_GROUP_ID_NONE ?? -1;
        const [tabs, existing_groups, auto_groups, custom_names, custom_colors, url_overrides] = await Promise.all([
            chrome.tabs.query({ windowId: main_window_id }),
            chrome.tabGroups.query({ windowId: main_window_id }),
            get_auto_groups(),
            get_custom_group_names(),
            get_custom_group_colors(),
            get_url_group_overrides()
        ]);

        const existing_group_by_id = new Map(existing_groups.map(g => [g.id, g]));
        let auto_groups_changed = false;

        // Prune auto_groups entries whose group no longer exists in main_window_id
        for (const [key, entry] of Object.entries(auto_groups)) {
            if (!existing_group_by_id.has(entry.groupId)) {
                delete auto_groups[key];
                auto_groups_changed = true;
            }
        }

        // Adopt any restored groups in main_window_id whose tabs all share one domain key
        // and whose title matches the domain's custom or inferred label
        const tracked_group_ids = new Set(Object.values(auto_groups).map(e => e.groupId));
        for (const g of existing_groups) {
            if (tracked_group_ids.has(g.id)) {
                continue;
            }
            const g_tabs = tabs.filter(t => t.groupId === g.id && !t.pinned);
            if (g_tabs.length < 1) {
                continue;
            }
            const keys = new Set(g_tabs.map(t => get_domain_key(t.pendingUrl || t.url)));
            if (keys.size === 1) {
                const [only_key] = keys;
                if (only_key && !auto_groups[only_key]) {
                    const expected_custom = custom_names[only_key];
                    const expected_inferred = infer_group_label(g_tabs, only_key);
                    const expected_domain = domain_key_to_label(only_key);
                    if (!g.title?.trim() || g.title === expected_custom || g.title === expected_inferred || g.title === expected_domain) {
                        auto_groups[only_key] = { groupId: g.id, lastAutoTitle: g.title, lastAutoColor: g.color };
                        tracked_group_ids.add(g.id);
                        auto_groups_changed = true;
                    }
                }
            }
        }

        // Reverse map: groupId -> domain_key for tracked auto-groups
        const auto_key_by_group_id = new Map();
        for (const [key, entry] of Object.entries(auto_groups)) {
            auto_key_by_group_id.set(entry.groupId, key);
        }

        // First, ungroup any tab in a tracked auto-group that navigated to a different domain (or non-web URL)
        for (const t of tabs) {
            if (t.pinned || t.id === undefined || t.groupId === none_id) {
                continue;
            }
            const owner_key = auto_key_by_group_id.get(t.groupId);
            if (owner_key === undefined) {
                continue; // user-created group, never touch
            }
            const tab_key = get_domain_key(t.pendingUrl || t.url);
            if (tab_key !== owner_key) {
                await ungroup_tabs_programmatically(t.id);
                t.groupId = none_id;
            }
        }

        // Apply persistent URL -> task-group overrides before domain auto-grouping
        const group_by_title = new Map();
        for (const g of existing_groups) {
            if (g.title && !group_by_title.has(g.title)) {
                group_by_title.set(g.title, g);
            }
        }
        const overridden_tab_ids = new Set();
        for (const t of tabs) {
            if (t.pinned || t.id === undefined || is_main_indicator_tab(t) || is_exempt_indicator_tab(t)) {
                continue;
            }
            const norm_url = normalize_url_for_override(t.pendingUrl || t.url);
            if (!norm_url || !(norm_url in url_overrides)) {
                continue;
            }
            // Only apply if tab is currently ungrouped or in a tracked auto-group (don't fight another manual group)
            const in_other_manual_group = t.groupId !== none_id && !auto_key_by_group_id.has(t.groupId);
            if (in_other_manual_group) {
                overridden_tab_ids.add(t.id);
                continue;
            }
            const override = url_overrides[norm_url];
            if (!override?.title) {
                continue;
            }
            overridden_tab_ids.add(t.id);
            let target_group = group_by_title.get(override.title);
            if (target_group) {
                if (t.groupId !== target_group.id) {
                    await group_tabs_programmatically({ groupId: target_group.id, tabIds: t.id });
                    t.groupId = target_group.id;
                }
            } else {
                const new_group_id = await group_tabs_programmatically({
                    createProperties: { windowId: main_window_id },
                    tabIds: t.id
                });
                const update_props = { title: override.title };
                if (override.color) {
                    update_props.color = override.color;
                }
                await update_tab_group_programmatically(new_group_id, update_props);
                const created = { id: new_group_id, title: override.title, color: override.color };
                existing_group_by_id.set(new_group_id, created);
                group_by_title.set(override.title, created);
                t.groupId = new_group_id;
            }
        }

        // Collect eligible unpinned tabs (either ungrouped or in a tracked auto-group) by domain key
        const tabs_by_key = new Map();
        for (const t of tabs) {
            if (t.pinned || t.id === undefined || overridden_tab_ids.has(t.id) ||
                is_main_indicator_tab(t) || is_exempt_indicator_tab(t)) {
                continue;
            }
            const in_user_group = t.groupId !== none_id && !auto_key_by_group_id.has(t.groupId);
            if (in_user_group) {
                continue;
            }
            const key = get_domain_key(t.pendingUrl || t.url);
            if (!key) {
                continue;
            }
            if (!tabs_by_key.has(key)) {
                tabs_by_key.set(key, []);
            }
            tabs_by_key.get(key).push(t);
        }

        // Create new auto-groups for domains with 2+ eligible tabs, and keep existing auto-groups updated
        // (existing auto-groups are never automatically dissolved when they drop down to 1 tab)
        for (const [key, domain_tabs] of tabs_by_key) {
            const entry = auto_groups[key];
            const has_existing = Boolean(entry && existing_group_by_id.has(entry.groupId));
            if (!has_existing && domain_tabs.length < 2) {
                continue;
            }

            if (has_existing) {
                const ungrouped_ids = domain_tabs
                    .filter(t => t.groupId !== entry.groupId)
                    .map(t => t.id);
                if (ungrouped_ids.length > 0) {
                    await group_tabs_programmatically({ groupId: entry.groupId, tabIds: ungrouped_ids });
                }
                const current_group = existing_group_by_id.get(entry.groupId);
                // Recompute label when 2+ tabs exist, a custom name is set, or the title is blank
                // (preserves an already-inferred label like "Google Sheets" if the group drops to 1 tab)
                if (current_group && (domain_tabs.length >= 2 || custom_names[key] || !current_group.title?.trim())) {
                    const desired_title = custom_names[key] || infer_group_label(domain_tabs, key);
                    if (current_group.title !== desired_title) {
                        entry.lastAutoTitle = desired_title;
                        auto_groups_changed = true;
                        await chrome.storage.local.set({ auto_groups });
                        await update_tab_group_programmatically(entry.groupId, { title: desired_title });
                    }
                }
            } else {
                const desired_title = custom_names[key] || infer_group_label(domain_tabs, key);
                const desired_color = custom_colors[key] || color_for_domain_key(key);
                const tab_ids = domain_tabs.map(t => t.id);
                const new_group_id = await group_tabs_programmatically({
                    createProperties: { windowId: main_window_id },
                    tabIds: tab_ids
                });
                auto_groups[key] = {
                    groupId: new_group_id,
                    lastAutoTitle: desired_title,
                    lastAutoColor: desired_color
                };
                auto_groups_changed = true;
                await chrome.storage.local.set({ auto_groups });
                await update_tab_group_programmatically(new_group_id, {
                    title: desired_title,
                    color: desired_color
                });
            }
        }

        if (auto_groups_changed) {
            await chrome.storage.local.set({ auto_groups });
        }

        // Keep layout tidy: pinned tabs -> tab groups (preserving relative order) -> ungrouped tabs
        await keep_groups_before_ungrouped(main_window_id);
    } catch (e) {
        log(`unable to auto-group tabs (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            retrying = true;
            setTimeout(() => {
                auto_group_main_window(tries + 1);
            }, 100);
        }
    } finally {
        if (!retrying) {
            auto_grouping_in_progress = false;
            if (auto_group_pending) {
                auto_group_pending = false;
                schedule_auto_group(100);
            }
        }
    }
}

// Keep all tab groups contiguous right after pinned tabs so ungrouped tabs stay together at the end.
// Preserves the relative order of groups, their collapsed state, and the relative order of ungrouped tabs.
async function keep_groups_before_ungrouped(window_id) {
    if (!chrome.tabGroups) {
        return;
    }
    const none_id = chrome.tabGroups.TAB_GROUP_ID_NONE ?? -1;
    const tabs = (await chrome.tabs.query({ windowId: window_id })).sort((a, b) => a.index - b.index);
    const pinned_count = tabs.filter(t => t.pinned).length;
    const unpinned = tabs.slice(pinned_count);

    // Quick check: if no ungrouped tab appears before a grouped tab, already in order
    let seen_ungrouped = false;
    let needs_reorder = false;
    for (const t of unpinned) {
        if (t.groupId === none_id) {
            seen_ungrouped = true;
        } else if (seen_ungrouped) {
            needs_reorder = true;
            break;
        }
    }
    if (!needs_reorder) {
        return;
    }

    // Collect distinct groups in their current relative order
    const group_order = [];
    const group_info = new Map();
    for (const t of unpinned) {
        if (t.groupId === none_id) {
            continue;
        }
        if (!group_info.has(t.groupId)) {
            group_order.push(t.groupId);
            group_info.set(t.groupId, { start: t.index, count: 0 });
        }
        group_info.get(t.groupId).count++;
    }

    let target_index = pinned_count;
    for (const group_id of group_order) {
        const info = group_info.get(group_id);
        if (info.start !== target_index) {
            await chrome.tabGroups.move(group_id, { index: target_index });
        }
        target_index += info.count;
    }
}

// Auto-collapse any Main Window group whose title ends with "-" when switching to a tab outside it
function is_autocollapse_title(title) {
    return (title || "").trim().endsWith("-");
}

async function set_group_autocollapse(group_id, enabled) {
    if (!chrome.tabGroups) {
        return;
    }
    try {
        const group = await chrome.tabGroups.get(group_id);
        const base = (group.title || "").trim().replace(/-+$/, "").trim();
        const new_title = enabled ? `${base}-` : base;
        if (new_title === group.title) {
            return;
        }
        const auto_groups = await get_auto_groups();
        for (const [key, entry] of Object.entries(auto_groups)) {
            if (entry.groupId === group_id) {
                entry.lastAutoTitle = new_title;
                await chrome.storage.local.set({ auto_groups });
                const custom_names = await get_custom_group_names();
                if (new_title) {
                    custom_names[key] = new_title;
                } else {
                    delete custom_names[key];
                }
                await chrome.storage.local.set({ custom_group_names: custom_names });
                break;
            }
        }
        await update_tab_group_programmatically(group_id, { title: new_title });
        if (enabled) {
            const [active_tab] = await chrome.tabs.query({ windowId: group.windowId, active: true });
            if (active_tab && active_tab.groupId !== group_id && !group.collapsed) {
                await update_tab_group_programmatically(group_id, { collapsed: true });
            }
        }
    } catch (e) {
        log(`unable to toggle auto-collapse for group ${group_id}: ${e}`);
    }
}

async function collapse_inactive_marked_groups(window_id, active_tab_id, tries = 0) {
    if (!chrome.tabGroups || await is_mobile()) {
        return;
    }
    try {
        const { main_window_id } = await chrome.storage.local.get("main_window_id");
        if (main_window_id === undefined || window_id !== main_window_id) {
            return;
        }
        const active_tab = await chrome.tabs.get(active_tab_id);
        const groups = await chrome.tabGroups.query({ windowId: window_id });
        for (const g of groups) {
            if (is_autocollapse_title(g.title) && g.id !== active_tab.groupId && !g.collapsed) {
                await update_tab_group_programmatically(g.id, { collapsed: true });
            }
        }
    } catch (e) {
        log(`unable to auto-collapse groups (try ${tries}): ${e}`);
        if (tries < 50 && /dragging|cannot be edited/i.test(String(e))) {
            setTimeout(() => {
                collapse_inactive_marked_groups(window_id, active_tab_id, tries + 1);
            }, 100);
        }
    }
}

chrome.tabs.onActivated.addListener((activeInfo) => {
    collapse_inactive_marked_groups(activeInfo.windowId, activeInfo.tabId);
});

// Remember when the user manually moves a specific URL into a task-based group,
// or forget that override when they move it back into its default auto-group or ungroup it.
async function handle_manual_tab_group_change(tab, new_group_id) {
    if (!chrome.tabGroups || await is_mobile() || !tab || tab.pinned) {
        return;
    }
    try {
        const { main_window_id } = await chrome.storage.local.get("main_window_id");
        if (main_window_id === undefined || tab.windowId !== main_window_id) {
            return;
        }
        const norm_url = normalize_url_for_override(tab.pendingUrl || tab.url);
        if (!norm_url) {
            return;
        }
        const none_id = chrome.tabGroups.TAB_GROUP_ID_NONE ?? -1;
        const [auto_groups, url_overrides] = await Promise.all([
            get_auto_groups(),
            get_url_group_overrides()
        ]);
        const domain_key = get_domain_key(tab.pendingUrl || tab.url);
        const default_auto_group_id = domain_key ? auto_groups[domain_key]?.groupId : undefined;

        if (new_group_id === none_id || new_group_id === default_auto_group_id) {
            // Moved back to default domain group or ungrouped -> forget any task-group override
            if (norm_url in url_overrides) {
                delete url_overrides[norm_url];
                await chrome.storage.local.set({ url_group_overrides: url_overrides });
            }
            return;
        }

        // Moved into a different (task-based or other) group
        const group = await chrome.tabGroups.get(new_group_id);
        const title = (group.title || "").trim();
        if (!title) {
            // Brand-new group whose name hasn't been typed yet; record its tabs once named
            pending_new_task_groups.add(new_group_id);
            return;
        }
        url_overrides[norm_url] = { title, color: group.color };
        await chrome.storage.local.set({ url_group_overrides: url_overrides });
    } catch (e) {
        log(`unable to record manual tab group change: ${e}`);
    }
}

// Remember user-edited group names and colors permanently per domain.
// Clearing an auto-group's name resets both its custom name and custom color to the auto-generated defaults.
// Also captures URL overrides when a newly created task group is given its first name,
// and keeps existing URL overrides in sync if a task group is renamed or recolored.
if (chrome.tabGroups) {
    chrome.tabGroups.onUpdated.addListener(async (group) => {
        if (programmatic_group_updates.has(group.id)) {
            return;
        }
        try {
            const auto_groups = await get_auto_groups();
            let is_auto_group = false;
            for (const [key, entry] of Object.entries(auto_groups)) {
                if (entry.groupId === group.id) {
                    is_auto_group = true;
                    let entry_changed = false;
                    let reset_triggered = false;
                    if (group.title !== entry.lastAutoTitle) {
                        entry.lastAutoTitle = group.title;
                        entry_changed = true;
                        const trimmed = (group.title || "").trim();
                        const custom_names = await get_custom_group_names();
                        if (trimmed) {
                            if (custom_names[key] !== trimmed) {
                                custom_names[key] = trimmed;
                                await chrome.storage.local.set({ custom_group_names: custom_names });
                            }
                        } else {
                            reset_triggered = true;
                            if (key in custom_names) {
                                delete custom_names[key];
                                await chrome.storage.local.set({ custom_group_names: custom_names });
                            }
                            const custom_colors = await get_custom_group_colors();
                            if (key in custom_colors) {
                                delete custom_colors[key];
                                await chrome.storage.local.set({ custom_group_colors: custom_colors });
                            }
                            const default_color = color_for_domain_key(key);
                            if (group.color !== default_color) {
                                entry.lastAutoColor = default_color;
                                await chrome.storage.local.set({ auto_groups });
                                await update_tab_group_programmatically(group.id, { color: default_color });
                            }
                            schedule_auto_group(0);
                        }
                    }
                    if (!reset_triggered && group.color && group.color !== entry.lastAutoColor) {
                        entry.lastAutoColor = group.color;
                        entry_changed = true;
                        const custom_colors = await get_custom_group_colors();
                        if (custom_colors[key] !== group.color) {
                            custom_colors[key] = group.color;
                            await chrome.storage.local.set({ custom_group_colors: custom_colors });
                        }
                    }
                    if (entry_changed) {
                        await chrome.storage.local.set({ auto_groups });
                    }
                    break;
                }
            }

            if (!is_auto_group) {
                const title = (group.title || "").trim();
                if (title) {
                    const tabs_in_group = await chrome.tabs.query({ windowId: group.windowId, groupId: group.id });
                    const url_overrides = await get_url_group_overrides();
                    let overrides_changed = false;
                    const is_pending_new = pending_new_task_groups.has(group.id);
                    for (const t of tabs_in_group) {
                        const norm_url = normalize_url_for_override(t.pendingUrl || t.url);
                        if (!norm_url) {
                            continue;
                        }
                        if (is_pending_new || norm_url in url_overrides) {
                            const prev = url_overrides[norm_url];
                            if (!prev || prev.title !== title || prev.color !== group.color) {
                                url_overrides[norm_url] = { title, color: group.color };
                                overrides_changed = true;
                            }
                        }
                    }
                    if (is_pending_new) {
                        pending_new_task_groups.delete(group.id);
                    }
                    if (overrides_changed) {
                        await chrome.storage.local.set({ url_group_overrides: url_overrides });
                    }
                }
            }
        } catch (e) {
            log(`unable to handle tabGroups.onUpdated: ${e}`);
        }
    });

    chrome.tabGroups.onRemoved.addListener(async (group) => {
        try {
            pending_new_task_groups.delete(group.id);
            const auto_groups = await get_auto_groups();
            let changed = false;
            for (const [key, entry] of Object.entries(auto_groups)) {
                if (entry.groupId === group.id) {
                    delete auto_groups[key];
                    changed = true;
                }
            }
            if (changed) {
                await chrome.storage.local.set({ auto_groups });
            }
        } catch (e) {
            log(`unable to handle tabGroups.onRemoved: ${e}`);
        }
    });
}

chrome.tabs.onUpdated.addListener(
    async (tabId, changeInfo, tab) => {
        if (changeInfo.url) {
            const redirected = await guard_indicator_tab_navigation(tabId, changeInfo.url, tab.windowId);
            if (redirected) {
                return;
            }
        }
        if (changeInfo.pinned === false && (is_main_indicator_tab(tab) || is_exempt_indicator_tab(tab))) {
            keep_indicator_tab_first(tab.windowId);
            return;
        }
        if (changeInfo.groupId !== undefined && !programmatic_tab_group_moves.has(tabId)) {
            handle_manual_tab_group_change(tab, changeInfo.groupId);
        }
        if (changeInfo.url && is_internal_browser_url(changeInfo.url)) {
            dedupe_internal_tab(tab);
        }
        if (changeInfo.url || changeInfo.title || changeInfo.status === "complete" || changeInfo.pinned !== undefined) {
            schedule_auto_group(150);
        }
    }
);

// When a tab is dragged out of a window (desktop only):
// - from an exempt window: close the exempt window if only its indicator tab remains
// - from the main window: open a new tab if no unpinned tabs remain and update auto-groups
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
                schedule_auto_group(150);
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
            } else if (main_window_id !== undefined && attachInfo.newWindowId === main_window_id) {
                schedule_auto_group(150);
            }
        } catch (e) {
            log(`unable to handle tabs.onAttached: ${e}`);
        }
    }
);

// When a tab is closed (desktop only):
// - in an exempt window: close the window if only the indicator tab remains, or restore the indicator tab if it was closed manually
// - in the main window: restore the pinned indicator tab if closed manually, open a new tab if the last unpinned tab was closed, and update auto-groups
chrome.tabs.onRemoved.addListener(
    async (tabId, removeInfo) => {
        log("tabs.onRemoved");
        await untrack_indicator_tab(tabId);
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
        schedule_auto_group(150);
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
        // and rebuild the live indicator_tab_ids map from currently open indicator tabs
        const exempt_window_ids = [...stored_exempt];
        const indicator_tab_ids = {};
        let detected_main_id;
        for (const w of normal_windows) {
            const tabs = w.tabs || [];
            const exempt_tab = tabs.find(is_exempt_indicator_tab);
            const main_tab = tabs.find(is_main_indicator_tab);
            if (exempt_tab) {
                indicator_tab_ids[exempt_tab.id] = "exempt";
                if (!exempt_window_ids.includes(w.id)) {
                    exempt_window_ids.push(w.id);
                }
            } else if (main_tab) {
                indicator_tab_ids[main_tab.id] = "main";
                if (detected_main_id === undefined) {
                    detected_main_id = w.id;
                }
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
            dismissed_indicator_window_ids: dismissed_ids,
            indicator_tab_ids
        };
        if (is_fresh_startup) {
            updates.auto_groups = {};
        }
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
        schedule_auto_group(250);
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
