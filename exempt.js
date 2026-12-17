async function sendAction(action) {
    try {
        await chrome.runtime.sendMessage({ action });
    } catch {
        // Window or tab may already be closing
    }
}

document.getElementById("merge-this-window").addEventListener("click", () => {
    sendAction("merge-this-window");
});

document.getElementById("merge-all-windows").addEventListener("click", () => {
    sendAction("merge-all-windows");
});

document.getElementById("close-this-tab").addEventListener("click", () => {
    sendAction("close-indicator-tab");
});
