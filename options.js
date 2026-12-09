async function getDefaultSettings() {
    let isMobile = false;
    try {
        const info = await chrome.runtime.getPlatformInfo();
        isMobile = info.os === "android";
    } catch {
        // fall back to desktop defaults
    }
    return {
        keepTabsInOneWindow: true,
        useBlankTab: true,
        allowExemptWindows: !isMobile,
        useExemptIndicatorTab: true
    };
}

const manifest = chrome.runtime.getManifest();
document.title = `${manifest.name} (v${manifest.version})`;
document.getElementById("ext-version").textContent = `v${manifest.version}`;

const keepTabsCheckbox = document.getElementById("keepTabsInOneWindow");
const useBlankTabCheckbox = document.getElementById("useBlankTab");
const allowExemptWindowsCheckbox = document.getElementById("allowExemptWindows");
const useExemptIndicatorTabCheckbox = document.getElementById("useExemptIndicatorTab");

async function loadSettings() {
    const settings = await chrome.storage.sync.get(await getDefaultSettings());
    keepTabsCheckbox.checked = Boolean(settings.keepTabsInOneWindow);
    useBlankTabCheckbox.checked = Boolean(settings.useBlankTab);
    allowExemptWindowsCheckbox.checked = Boolean(settings.allowExemptWindows);
    useExemptIndicatorTabCheckbox.checked = Boolean(settings.useExemptIndicatorTab);
}

keepTabsCheckbox.addEventListener("change", () => {
    chrome.storage.sync.set({ keepTabsInOneWindow: keepTabsCheckbox.checked });
});

useBlankTabCheckbox.addEventListener("change", () => {
    chrome.storage.sync.set({ useBlankTab: useBlankTabCheckbox.checked });
});

allowExemptWindowsCheckbox.addEventListener("change", () => {
    chrome.storage.sync.set({ allowExemptWindows: allowExemptWindowsCheckbox.checked });
});

useExemptIndicatorTabCheckbox.addEventListener("change", () => {
    chrome.storage.sync.set({ useExemptIndicatorTab: useExemptIndicatorTabCheckbox.checked });
});

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") {
        return;
    }
    if (changes.keepTabsInOneWindow) {
        keepTabsCheckbox.checked = Boolean(changes.keepTabsInOneWindow.newValue);
    }
    if (changes.useBlankTab) {
        useBlankTabCheckbox.checked = Boolean(changes.useBlankTab.newValue);
    }
    if (changes.allowExemptWindows) {
        allowExemptWindowsCheckbox.checked = Boolean(changes.allowExemptWindows.newValue);
    }
    if (changes.useExemptIndicatorTab) {
        useExemptIndicatorTabCheckbox.checked = Boolean(changes.useExemptIndicatorTab.newValue);
    }
});

loadSettings();
