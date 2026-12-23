const MAIN_TAB_URL = chrome.runtime.getURL("main.html");
const EXEMPT_TAB_URL = chrome.runtime.getURL("exempt.html");
const MAIN_ICON_URL = "icons/icon32.png";
const EXEMPT_ICON_URL = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%231d4ed8'/%3E%3Cpath d='M9 23L23 9m0 0h-9.5M23 9v9.5' fill='none' stroke='%23ffffff' stroke-width='3.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E";
const INCOGNITO_ICON_URL = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%231d4ed8'/%3E%3Cpath d='M11 7.5h10v3.3h-3.1v10.4H21v3.3H11v-3.3h3.1V10.8H11z' fill='%23ffffff'/%3E%3C/svg%3E";

const manifest = chrome.runtime.getManifest();
document.getElementById("ext-version").textContent = `v${manifest.version}`;

async function hideDesktopActionsOnMobile() {
    try {
        const info = await chrome.runtime.getPlatformInfo();
        if (info.os === "android") {
            document.getElementById("open-new-window").hidden = true;
            document.getElementById("incognito-convert").hidden = true;
        }
    } catch {
        // ignore
    }
}
hideDesktopActionsOnMobile();

function isIndicatorTab(tab) {
    return tab.url === MAIN_TAB_URL ||
        tab.pendingUrl === MAIN_TAB_URL ||
        tab.url === EXEMPT_TAB_URL ||
        tab.pendingUrl === EXEMPT_TAB_URL;
}

let currentWindowId;

async function renderWindows() {
    const listEl = document.getElementById("window-list");
    listEl.textContent = "";

    const [windows, currentWin, state] = await Promise.all([
        chrome.windows.getAll({ populate: true }),
        chrome.windows.getCurrent(),
        chrome.storage.local.get(["main_window_id", "exempt_window_ids"])
    ]);
    currentWindowId = currentWin.id;

    if (currentWin.incognito) {
        try {
            const info = await chrome.runtime.getPlatformInfo();
            if (info.os !== "android") {
                document.getElementById("incognito-convert").hidden = false;
            }
        } catch {
            document.getElementById("incognito-convert").hidden = false;
        }
    }

    const normalWindows = windows.filter(w => w.type === "normal");
    const regularWindows = normalWindows.filter(w => !w.incognito);
    const incognitoWindows = normalWindows.filter(w => w.incognito);
    const byId = new Map(regularWindows.map(w => [w.id, w]));
    const mainWindowId = state.main_window_id;
    const exemptIds = state.exempt_window_ids || [];

    const ordered = [];
    const seen = new Set();

    // 1. Main window first
    if (mainWindowId !== undefined && byId.has(mainWindowId)) {
        ordered.push({ win: byId.get(mainWindowId), kind: "main" });
        seen.add(mainWindowId);
    }

    // 2. Satellite windows in reverse open order (most recent first)
    for (let i = exemptIds.length - 1; i >= 0; i--) {
        const id = exemptIds[i];
        if (!seen.has(id) && byId.has(id)) {
            ordered.push({ win: byId.get(id), kind: "satellite" });
            seen.add(id);
        }
    }

    // 3. Any other regular normal windows (fallback if main_window_id wasn't set yet)
    for (const w of regularWindows) {
        if (!seen.has(w.id)) {
            const kind = ordered.length === 0 ? "main" : "satellite";
            ordered.push({ win: w, kind });
            seen.add(w.id);
        }
    }

    // 4. Incognito windows (treated as non-mergeable satellites)
    for (const w of incognitoWindows) {
        ordered.push({ win: w, kind: "incognito" });
    }

    document.getElementById("merge-all-windows").disabled = regularWindows.length <= 1;

    for (const { win, kind } of ordered) {
        const tabs = win.tabs || [];
        const realTabs = tabs.filter(t => !isIndicatorTab(t));
        const activeTab = tabs.find(t => t.active && !isIndicatorTab(t)) || realTabs[0] || tabs[0];
        const othersCount = Math.max(0, realTabs.length - 1);
        const roleLabel = kind === "main"
            ? "Main Window"
            : kind === "incognito"
                ? "Incognito Window"
                : "Satellite Window";
        const iconUrl = kind === "main"
            ? MAIN_ICON_URL
            : kind === "incognito"
                ? INCOGNITO_ICON_URL
                : EXEMPT_ICON_URL;
        const tabTitle = activeTab?.title || roleLabel;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "window-item" + (win.id === currentWin.id ? " current" : "");
        btn.title = othersCount > 0 ? `${tabTitle} (+${othersCount} more) — ${roleLabel}` : `${tabTitle} — ${roleLabel}`;

        const img = document.createElement("img");
        img.className = "window-icon";
        img.src = iconUrl;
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

document.getElementById("convert-to-satellite").addEventListener("click", async () => {
    if (currentWindowId !== undefined) {
        try {
            await chrome.runtime.sendMessage({
                action: "convert-incognito-to-satellite",
                windowId: currentWindowId
            });
        } catch {
            // ignore
        }
    }
    window.close();
});

renderWindows();
