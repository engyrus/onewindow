const MAIN_TAB_URL = chrome.runtime.getURL("main.html");
const EXEMPT_TAB_URL = chrome.runtime.getURL("exempt.html");
const MAIN_ICON_URL = "icons/icon32.png";
const EXEMPT_ICON_URL = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%231d4ed8'/%3E%3Cpath d='M9 23L23 9m0 0h-9.5M23 9v9.5' fill='none' stroke='%23ffffff' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E";

const manifest = chrome.runtime.getManifest();
document.getElementById("ext-version").textContent = `v${manifest.version}`;

function isIndicatorTab(tab) {
    return tab.url === MAIN_TAB_URL ||
        tab.pendingUrl === MAIN_TAB_URL ||
        tab.url === EXEMPT_TAB_URL ||
        tab.pendingUrl === EXEMPT_TAB_URL;
}

async function renderWindows() {
    const listEl = document.getElementById("window-list");
    listEl.textContent = "";

    const [windows, currentWin, state] = await Promise.all([
        chrome.windows.getAll({ populate: true }),
        chrome.windows.getCurrent(),
        chrome.storage.local.get(["main_window_id", "exempt_window_ids"])
    ]);

    const normalWindows = windows.filter(w => w.type === "normal");
    const byId = new Map(normalWindows.map(w => [w.id, w]));
    const mainWindowId = state.main_window_id;
    const exemptIds = state.exempt_window_ids || [];

    const ordered = [];
    const seen = new Set();

    // 1. Main window first
    if (mainWindowId !== undefined && byId.has(mainWindowId)) {
        ordered.push({ win: byId.get(mainWindowId), isMain: true });
        seen.add(mainWindowId);
    }

    // 2. Exempt windows in reverse open order (most recent first)
    for (let i = exemptIds.length - 1; i >= 0; i--) {
        const id = exemptIds[i];
        if (!seen.has(id) && byId.has(id)) {
            ordered.push({ win: byId.get(id), isMain: false });
            seen.add(id);
        }
    }

    // 3. Any other normal windows (fallback if main_window_id wasn't set yet)
    for (const w of normalWindows) {
        if (!seen.has(w.id)) {
            const isMain = ordered.length === 0;
            ordered.push({ win: w, isMain });
            seen.add(w.id);
        }
    }

    document.getElementById("merge-all-windows").disabled = ordered.length <= 1;

    for (const { win, isMain } of ordered) {
        const tabs = win.tabs || [];
        const realTabs = tabs.filter(t => !isIndicatorTab(t));
        const activeTab = tabs.find(t => t.active && !isIndicatorTab(t)) || realTabs[0] || tabs[0];
        const othersCount = Math.max(0, realTabs.length - 1);
        const roleLabel = isMain ? "Main Window" : "Satellite Window";
        const tabTitle = activeTab?.title || roleLabel;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "window-item" + (win.id === currentWin.id ? " current" : "");
        btn.title = othersCount > 0 ? `${tabTitle} (+${othersCount} more) — ${roleLabel}` : `${tabTitle} — ${roleLabel}`;

        const img = document.createElement("img");
        img.className = "window-icon";
        img.src = isMain ? MAIN_ICON_URL : EXEMPT_ICON_URL;
        img.alt = roleLabel;

        const info = document.createElement("span");
        info.className = "window-info";

        const title = document.createElement("span");
        title.className = "window-title";
        title.textContent = tabTitle;
        info.appendChild(title);

        if (othersCount > 0) {
            const more = document.createElement("span");
            more.className = "window-more";
            more.textContent = `+${othersCount} more`;
            info.appendChild(more);
        }

        btn.appendChild(img);
        btn.appendChild(info);

        btn.addEventListener("click", () => {
            chrome.runtime.sendMessage({ action: "focus-window", windowId: win.id }).catch(() => {});
            window.close();
        });

        listEl.appendChild(btn);
    }

    chrome.windows.onFocusChanged.addListener((winId) => {
        if (winId !== chrome.windows.WINDOW_ID_NONE && winId !== currentWin.id) {
            window.close();
        }
    });
}

document.getElementById("open-new-window").addEventListener("click", async () => {
    try {
        await chrome.runtime.sendMessage({ action: "open-separate-window" });
    } catch {
        // ignore
    }
    window.close();
});

document.getElementById("merge-all-windows").addEventListener("click", async () => {
    try {
        await chrome.runtime.sendMessage({ action: "merge-all-windows" });
    } catch {
        // ignore
    }
    window.close();
});

renderWindows();
