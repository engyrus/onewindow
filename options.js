const DEFAULT_SETTINGS = {
    keepTabsInOneWindow: true,
    useBlankTab: true
};

const manifest = chrome.runtime.getManifest();
document.getElementById("ext-name").textContent = manifest.name;
document.getElementById("ext-version").textContent = `v${manifest.version}`;

const keepTabsCheckbox = document.getElementById("keepTabsInOneWindow");
const useBlankTabCheckbox = document.getElementById("useBlankTab");

async function loadSettings() {
    const settings = await chrome.storage.sync.get(DEFAULT_SETTINGS);
    keepTabsCheckbox.checked = Boolean(settings.keepTabsInOneWindow);
    useBlankTabCheckbox.checked = Boolean(settings.useBlankTab);
}

keepTabsCheckbox.addEventListener("change", () => {
    chrome.storage.sync.set({ keepTabsInOneWindow: keepTabsCheckbox.checked });
});

useBlankTabCheckbox.addEventListener("change", () => {
    chrome.storage.sync.set({ useBlankTab: useBlankTabCheckbox.checked });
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
});

loadSettings();
