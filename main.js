async function sendAction(action) {
    try {
        await chrome.runtime.sendMessage({ action });
    } catch {
        // Window or tab may already be closing
    }
}

document.getElementById("open-new-window").addEventListener("click", () => {
    sendAction("open-separate-window");
});

document.getElementById("merge-all-windows").addEventListener("click", () => {
    sendAction("merge-all-windows");
});

document.getElementById("open-settings").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
});
