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
const domainsSection = document.getElementById("domains-section");
const domainListEl = document.getElementById("domain-list");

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

function baseGroupTitle(title) {
    return (title || "").trim().replace(/-+$/, "").trim();
}

let renderDomainsTimer = null;
function scheduleRenderDomains(delay = 100) {
    if (renderDomainsTimer !== null) {
        clearTimeout(renderDomainsTimer);
    }
    renderDomainsTimer = setTimeout(() => {
        renderDomainsTimer = null;
        renderDomains();
    }, delay);
}

async function renderDomains() {
    if (!chrome.tabGroups) {
        domainsSection.hidden = true;
        return;
    }
    try {
        const res = await chrome.runtime.sendMessage({ action: "get-domain-routing-state" });
        if (!res?.ok) {
            domainsSection.hidden = true;
            return;
        }
        const customGroups = res.customGroups || [];
        const domains = res.domains || [];
        const hasAssigned = domains.some(d => d.assignedTitle);
        domainListEl.textContent = "";
        if (domains.length === 0 || (customGroups.length === 0 && !hasAssigned)) {
            domainsSection.hidden = true;
            return;
        }
        domainsSection.hidden = false;

        const colorByTitle = new Map(customGroups.map(g => [g.title, g.color]));

        for (const d of domains) {
            const row = document.createElement("div");
            row.className = "domain-row";

            const name = document.createElement("span");
            name.className = "domain-name";
            name.textContent = d.label;
            name.title = d.label;

            const select = document.createElement("select");
            select.className = "domain-select";
            select.setAttribute("aria-label", `Group for ${d.label}`);

            const defaultOpt = document.createElement("option");
            defaultOpt.value = "";
            defaultOpt.textContent = d.assignedTitle ? "(Default)" : "Add to group…";
            select.appendChild(defaultOpt);

            const assignedBase = baseGroupTitle(d.assignedTitle);
            let matchedValue = "";
            for (const g of customGroups) {
                const opt = document.createElement("option");
                opt.value = g.title;
                opt.textContent = g.title;
                if (d.assignedTitle && (g.title === d.assignedTitle || baseGroupTitle(g.title) === assignedBase)) {
                    matchedValue = g.title;
                }
                select.appendChild(opt);
            }
            select.value = matchedValue;

            select.addEventListener("change", async () => {
                const chosenTitle = select.value;
                try {
                    await chrome.runtime.sendMessage({
                        action: "set-domain-group-override",
                        domainKey: d.key,
                        groupTitle: chosenTitle || null,
                        groupColor: chosenTitle ? colorByTitle.get(chosenTitle) || null : null
                    });
                } catch {
                    // ignore
                }
                scheduleRenderDomains(150);
            });

            row.appendChild(name);
            row.appendChild(select);
            domainListEl.appendChild(row);
        }
    } catch {
        domainsSection.hidden = true;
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
    chrome.tabGroups.onCreated.addListener(() => {
        renderGroups();
        scheduleRenderDomains();
    });
    chrome.tabGroups.onUpdated.addListener(() => {
        renderGroups();
        scheduleRenderDomains();
    });
    chrome.tabGroups.onRemoved.addListener(() => {
        renderGroups();
        scheduleRenderDomains();
    });
}
if (chrome.tabs) {
    chrome.tabs.onCreated.addListener(() => scheduleRenderDomains());
    chrome.tabs.onUpdated.addListener((_id, info) => {
        if (info.url || info.groupId !== undefined || info.pinned !== undefined) {
            scheduleRenderDomains();
        }
    });
    chrome.tabs.onRemoved.addListener(() => scheduleRenderDomains());
    chrome.tabs.onAttached.addListener(() => scheduleRenderDomains());
    chrome.tabs.onDetached.addListener(() => scheduleRenderDomains());
}
renderGroups();
renderDomains();
