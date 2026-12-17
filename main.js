async function sendAction(action) {
    try {
        await chrome.runtime.sendMessage({ action });
    } catch {
        // Window or tab may already be closing
    }
}

const mergeAllBtn = document.getElementById("merge-all-windows");

async function updateMergeButtonState() {
    try {
        const normalWindows = (await chrome.windows.getAll()).filter(w => w.type === "normal");
        mergeAllBtn.disabled = normalWindows.length <= 1;
    } catch {
        // ignore
    }
}

document.getElementById("open-new-window").addEventListener("click", () => {
    sendAction("open-separate-window");
});

mergeAllBtn.addEventListener("click", () => {
    sendAction("merge-all-windows");
});

chrome.windows.onCreated.addListener(updateMergeButtonState);
chrome.windows.onRemoved.addListener(updateMergeButtonState);
updateMergeButtonState();
