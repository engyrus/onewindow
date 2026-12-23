async function sendAction(action) {
    try {
        await chrome.runtime.sendMessage({ action });
    } catch {
        // Window or tab may already be closing
    }
}

const mergeAllBtn = document.getElementById("merge-all-windows");
const groupsSection = document.getElementById("groups-section");
const groupListEl = document.getElementById("group-list");

const GROUP_COLOR_HEX = {
    grey: "#5f6368",
    blue: "#1a73e8",
    red: "#d93025",
    yellow: "#f9ab00",
    green: "#188038",
    pink: "#d01884",
    purple: "#9334e6",
    cyan: "#007b83",
    orange: "#e8710a"
};

async function updateMergeButtonState() {
    try {
        const normalWindows = (await chrome.windows.getAll()).filter(w => w.type === "normal" && !w.incognito);
        mergeAllBtn.disabled = normalWindows.length <= 1;
    } catch {
        // ignore
    }
}

async function renderGroups() {
    if (!chrome.tabGroups) {
        groupsSection.hidden = true;
        return;
    }
    try {
        const currentWin = await chrome.windows.getCurrent();
        const groups = await chrome.tabGroups.query({ windowId: currentWin.id });
        groupListEl.textContent = "";
        if (groups.length === 0) {
            groupsSection.hidden = true;
            return;
        }
        groupsSection.hidden = false;
        for (const g of groups) {
            const label = document.createElement("label");
            label.className = "group-row";

            const dot = document.createElement("span");
            dot.className = "group-dot";
            dot.style.backgroundColor = GROUP_COLOR_HEX[g.color] || GROUP_COLOR_HEX.grey;

            const name = document.createElement("span");
            name.className = "group-name";
            name.textContent = g.title || "(Unnamed group)";

            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.checked = (g.title || "").trim().endsWith("-");
            checkbox.addEventListener("change", () => {
                chrome.runtime.sendMessage({
                    action: "set-group-autocollapse",
                    groupId: g.id,
                    enabled: checkbox.checked
                }).catch(() => {});
            });

            label.appendChild(dot);
            label.appendChild(name);
            label.appendChild(checkbox);
            groupListEl.appendChild(label);
        }
    } catch {
        groupsSection.hidden = true;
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

if (chrome.tabGroups) {
    chrome.tabGroups.onCreated.addListener(renderGroups);
    chrome.tabGroups.onUpdated.addListener(renderGroups);
    chrome.tabGroups.onRemoved.addListener(renderGroups);
}
renderGroups();
