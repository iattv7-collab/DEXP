// public/pages/ro-tracker/ro-tracker-page.js

import { protectRoute } from "/js/core/router.js";

import { renderAppHeader } from "/js/shared/app-header.js";

import {
  watchDealerROs,
  watchAdvisorROs,
  watchROsByAdvisorId,
} from "/js/services/firestore/ros-service.js";

import { getSession } from "/js/core/session.js";

import {
  setROTrackerViewOwner,
  clearROTrackerViewOwner,
} from "/js/modules/ro-tracker/ro-tracker-view-context.js";

import { RO_TRACKER_COLUMNS } from "/js/modules/ro-tracker/ro-tracker-columns.js?v=13";

import { buildROTrackerRow } from "/js/modules/ro-tracker/ro-tracker-render.js?v=13";

import {
  getDefaultVisibleColumnKeys,
  getColumnsByKeys,
  loadROTrackerColumnSettings,
  saveROTrackerColumnSettings,
} from "/js/modules/ro-tracker/ro-tracker-settings.js";

import { setupROTrackerActions } from "/js/modules/ro-tracker/ro-tracker-actions.js?v=13";

import { openROTrackerSharingModal } from "/js/modules/ro-tracker-sharing/ro-tracker-sharing-ui.js?v=2";

import {
  watchSharedROTrackers,
  watchMyROTrackerSharing,
} from "/js/modules/ro-tracker-sharing/ro-tracker-sharing-service.js";

protectRoute();

const tableHead = document.getElementById("roTrackerTableHead");
const tableBody = document.getElementById("roTrackerTableBody");
const searchInput = document.getElementById("searchActive");
const columnSettingsButton = document.getElementById("btnColumnSettings");

let allRows = [];
let visibleColumnKeys = getDefaultVisibleColumnKeys();
let visibleColumns = getColumnsByKeys(visibleColumnKeys);
let sortKey = "";
let sortDir = "asc";
let currentTrackerOwnerId = null;
let stopWatchingROs = null;
let trackerViewLabel = null;
let sharingStatusLabel = null;
let shareButton = null;

let roTrackerInitialized = false;

const existingSession = getSession();

if (existingSession?.dealerId) {
  initializeROTracker();
} else {
  window.addEventListener(
    "dexp-session-ready",
    initializeROTracker,
    { once: true },
  );
}

async function initializeROTracker() {
  if (roTrackerInitialized) {
    return;
  }

  roTrackerInitialized = true;
  renderAppHeader({
    title: "RO Tracker",
  });

  visibleColumnKeys = await loadROTrackerColumnSettings();
  visibleColumns = getColumnsByKeys(visibleColumnKeys);

  buildColumns();

  setupROTrackerActions({
    tableBody,
    getROById,
    showMessage,
  });

  const session = getSession();

  currentTrackerOwnerId = session?.uid || null;

  buildTrackerTabs();

  startROTrackerWatch(session?.role === "advisor" ? session.uid : null);

  watchSharedROTrackers((shares) => {
    buildSharedTabs(shares);
  });

  watchMyROTrackerSharing((sharing) => {
    updateSharingStatusLabel(sharing);
  });

  searchInput?.addEventListener("input", handleSearch);
  columnSettingsButton?.addEventListener("click", openColumnSettingsModal);

  document.getElementById("btnArchiveView")?.addEventListener("click", () => {
    window.location.href = "/pages/archive/archive.html";
  });

  document.getElementById("btnFollowUp")?.addEventListener("click", () => {
    window.location.href = "/pages/ro-followup/index.html";
  });

  document.getElementById("btnSettings")?.addEventListener("click", () => {
    window.location.href = "/pages/ro-tracker-settings/index.html";
  });
}

function startROTrackerWatch(advisorId = null) {
  if (typeof stopWatchingROs === "function") {
    stopWatchingROs();
  }

  const session = getSession();

  if (session?.role === "advisor" && advisorId) {
    stopWatchingROs = watchROsByAdvisorId(advisorId, handleRowsSnapshot);
    return;
  }

  stopWatchingROs = watchDealerROs(handleRowsSnapshot);
}

function handleRowsSnapshot(rows) {
  allRows = Array.isArray(rows) ? rows : [];
  renderRows(getCurrentRows());
}

function setTrackerViewLabel(text) {
  if (!trackerViewLabel) {
    return;
  }

  trackerViewLabel.textContent = text;
}

function buildTrackerTabs() {
  const session = getSession();

  const pageTitleRow = document.querySelector(".page-title-row");

  if (!pageTitleRow) {
    return;
  }

  const existingTabs = document.getElementById("roTrackerTabs");

  if (existingTabs) {
    existingTabs.remove();
  }

  const existingLabel = document.getElementById("roTrackerViewLabel");

  if (existingLabel) {
    existingLabel.remove();
  }

  const tabsRow = document.createElement("div");

  tabsRow.id = "roTrackerTabs";
  tabsRow.style.display = "flex";
  tabsRow.style.gap = "10px";
  tabsRow.style.marginTop = "14px";
  tabsRow.style.flexWrap = "wrap";

  const myROsButton = document.createElement("button");

  myROsButton.type = "button";
  myROsButton.className = "rt-tracker-tab";
  myROsButton.dataset.ownerId = session.uid || "";
  myROsButton.textContent = "My ROs";

  myROsButton.addEventListener("click", () => {
    currentTrackerOwnerId = session.uid;

    clearROTrackerViewOwner();

    startROTrackerWatch(session.uid);

    setTrackerViewLabel("");
    highlightActiveTrackerTab();
  });

  tabsRow.appendChild(myROsButton);

  if (session?.role === "advisor") {
    shareButton = document.createElement("button");

    shareButton.type = "button";
    shareButton.textContent = "Share";

    shareButton.addEventListener("click", async () => {
      await openROTrackerSharingModal();
    });

    tabsRow.appendChild(shareButton);
  }

  trackerViewLabel = document.createElement("div");

  trackerViewLabel.id = "roTrackerViewLabel";
  trackerViewLabel.style.marginTop = "10px";
  trackerViewLabel.style.fontWeight = "bold";
  trackerViewLabel.style.color = "#0b3d91";
  trackerViewLabel.textContent = "";

  sharingStatusLabel = document.createElement("div");

  sharingStatusLabel.id = "roTrackerSharingStatusLabel";
  sharingStatusLabel.style.marginTop = "6px";
  sharingStatusLabel.style.fontWeight = "bold";
  sharingStatusLabel.style.color = "#8a5a00";
  sharingStatusLabel.textContent = "";

  pageTitleRow.after(tabsRow);
  tabsRow.after(trackerViewLabel);
  trackerViewLabel.after(sharingStatusLabel);

  highlightActiveTrackerTab();
}

function buildSharedTabs(shares = []) {
  const tabsRow = document.getElementById("roTrackerTabs");

  if (!tabsRow) {
    return;
  }

  tabsRow.querySelectorAll(".shared-tracker-tab").forEach((button) => {
    button.remove();
  });

  shares.forEach((share) => {
    const button = document.createElement("button");

    button.type = "button";
    button.className = "shared-tracker-tab rt-tracker-tab";
    button.dataset.ownerId = share.ownerAdvisorId || "";
    button.textContent = share.ownerAdvisorName || "Shared Tracker";

    button.addEventListener("click", () => {
      currentTrackerOwnerId = share.ownerAdvisorId;

      setROTrackerViewOwner({
        advisorId: share.ownerAdvisorId,
        advisorName: share.ownerAdvisorName || "",
        isSharedView: true,
      });

      startROTrackerWatch(share.ownerAdvisorId);

      setTrackerViewLabel(
        `Viewing: ${share.ownerAdvisorName || "Shared"} RO Tracker`,
      );
      highlightActiveTrackerTab();
    });

    tabsRow.appendChild(button);
  });

  highlightActiveTrackerTab();
}

function highlightActiveTrackerTab() {
  const tabsRow = document.getElementById("roTrackerTabs");
  if (!tabsRow) return;

  tabsRow.querySelectorAll(".rt-tracker-tab").forEach((button) => {
    const active = button.dataset.ownerId === currentTrackerOwnerId;
    button.style.background = active ? "#0031c6" : "#dbeafe";
    button.style.color = active ? "#ffffff" : "#1E40AF";
    button.style.fontWeight = active ? "700" : "600";
    button.style.boxShadow = "";
  });
}

function updateSharingStatusLabel(sharing) {
  if (!sharingStatusLabel) {
    return;
  }

  const sharedWithCompanyIds = Array.isArray(sharing?.sharedWithCompanyIds)
    ? sharing.sharedWithCompanyIds
    : [];

  if (sharedWithCompanyIds.length > 0) {
    sharingStatusLabel.textContent = "Sharing RO Tracker";

    if (shareButton) {
      shareButton.textContent = "Shared";
      shareButton.style.background = "#c47f00";
      shareButton.style.color = "#ffffff";
      shareButton.style.fontWeight = "700";
    }

    return;
  }

  sharingStatusLabel.textContent = "";

  if (shareButton) {
    shareButton.textContent = "Share";
    shareButton.style.background = "#dbeafe";
    shareButton.style.color = "#1E40AF";
    shareButton.style.fontWeight = "600";
  }
}

function columnWidthsKey() {
  const uid = getSession()?.uid || "local";
  return `dexp_ro_tracker_col_widths_${uid}`;
}

function loadColumnWidths() {
  try {
    return JSON.parse(localStorage.getItem(columnWidthsKey()) || "{}") || {};
  } catch {
    return {};
  }
}

function saveColumnWidth(key, width) {
  const all = loadColumnWidths();
  all[key] = Math.round(width);
  localStorage.setItem(columnWidthsKey(), JSON.stringify(all));
}

function clearColumnWidth(key) {
  const all = loadColumnWidths();
  delete all[key];
  localStorage.setItem(columnWidthsKey(), JSON.stringify(all));
}

function startColumnResize(event) {
  event.preventDefault();
  event.stopPropagation();

  const handle = event.currentTarget;
  const th = handle.parentElement;
  const key = handle.dataset.colKey;
  if (!th || !key) return;

  const startX = event.clientX;
  const startWidth = th.getBoundingClientRect().width;
  const index = [...th.parentElement.children].indexOf(th);

  document.body.classList.add("rt-col-resizing");

  function applyWidth(px) {
    th.style.width = `${px}px`;
    tableBody.querySelectorAll("tr").forEach((row) => {
      const cell = row.children[index];
      if (cell) cell.style.width = `${px}px`;
    });
  }

  function onMove(moveEvent) {
    applyWidth(Math.max(48, startWidth + (moveEvent.clientX - startX)));
  }

  function onUp() {
    document.removeEventListener("mousemove", onMove);
    document.removeEventListener("mouseup", onUp);
    document.body.classList.remove("rt-col-resizing");
    saveColumnWidth(key, th.getBoundingClientRect().width);
  }

  document.addEventListener("mousemove", onMove);
  document.addEventListener("mouseup", onUp);
}

function buildColumns() {
  tableHead.innerHTML = "";
  const widths = loadColumnWidths();

  visibleColumns.forEach((column) => {
    const th = document.createElement("th");

    th.dataset.colKey = column.key;
    th.draggable = true;
    th.style.cursor = "grab";
    th.title = "Drag to reorder. Click to sort.";

    const label = document.createElement("span");
    label.textContent = column.label;
    if (sortKey === column.key) {
      label.textContent += sortDir === "asc" ? " ▲" : " ▼";
    }
    th.appendChild(label);

    th.addEventListener("click", (event) => {
      if (event.target.closest(".rt-col-resize")) return;
      if (sortKey === column.key) {
        sortDir = sortDir === "asc" ? "desc" : "asc";
      } else {
        sortKey = column.key;
        sortDir = "asc";
      }
      buildColumns();
      renderRows(getCurrentRows());
    });

    th.addEventListener("dragstart", (event) => {
      event.dataTransfer.setData("text/plain", column.key);
      event.dataTransfer.effectAllowed = "move";
      th.style.opacity = "0.5";
    });

    th.addEventListener("dragend", () => {
      th.style.opacity = "";
    });

    th.addEventListener("dragover", (event) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      th.style.outline = "2px solid #1E40AF";
    });

    th.addEventListener("dragleave", () => {
      th.style.outline = "";
    });

    th.addEventListener("drop", async (event) => {
      event.preventDefault();
      th.style.outline = "";

      const draggedKey = event.dataTransfer.getData("text/plain");
      if (!draggedKey || draggedKey === column.key) return;

      const keys = [...visibleColumnKeys];
      const from = keys.indexOf(draggedKey);
      const to = keys.indexOf(column.key);
      if (from < 0 || to < 0) return;

      keys.splice(from, 1);
      keys.splice(to, 0, draggedKey);

      visibleColumnKeys = keys;
      visibleColumns = getColumnsByKeys(visibleColumnKeys);

      try {
        await saveROTrackerColumnSettings(visibleColumnKeys);
      } catch (err) {
        console.error("Could not save column order", err);
      }

      buildColumns();
      renderRows(getCurrentRows());
    });

    const columnClass = getROTrackerColumnClass(column.key);
    if (columnClass) {
      th.classList.add(columnClass);
    }

    const saved = Number(widths[column.key] || 0);
    if (saved > 0) th.style.width = `${saved}px`;

    const handle = document.createElement("span");
    handle.className = "rt-col-resize";
    handle.dataset.colKey = column.key;
    handle.title = "Drag to resize. Double-click to reset.";
    handle.addEventListener("mousedown", startColumnResize);
    handle.addEventListener("dblclick", (event) => {
      event.preventDefault();
      event.stopPropagation();
      clearColumnWidth(column.key);
      th.style.width = "";
    });
    th.appendChild(handle);

    tableHead.appendChild(th);
  });
}

function getROTrackerColumnClass(key) {
  const map = {
    roNumber: "col-ro",
    tagNumber: "col-tag",
    advisorCompanyId: "col-advisor",
    customerName: "col-customer",
    customerPhone: "col-phone",
    roDate: "col-date",
    promiseTime: "col-date",
    model: "col-model",
    concern: "col-concern",
    currentLocation: "col-location",
    readyCalled: "col-ready",
    pickedUp: "col-ready",
    pickupRequest: "col-pickup",
    notes: "col-notes",
    techVideo: "col-video",
    calledTime: "col-called",
    nextUpdateTime: "col-next",
    isWaiter: "col-wait",
    loanerVin: "col-loanerlast6",
    techDone: "col-repairdone",
    textSent: "col-text",
    advisorActions: "col-advisor-actions",
    actions: "col-archive",
  };

  return map[key] || "";
}

function renderRows(rows = []) {
  tableBody.innerHTML = "";

  if (!rows.length) {
    const tr = document.createElement("tr");

    const td = document.createElement("td");

    td.colSpan = visibleColumns.length || 1;

    td.textContent = "No repair orders found.";

    tr.appendChild(td);

    tableBody.appendChild(tr);

    return;
  }

  rows.forEach((ro) => {
    tableBody.appendChild(buildROTrackerRow(ro, visibleColumns));
  });
}

function handleSearch() {
  renderRows(getCurrentRows());
}

function openColumnSettingsModal() {
  const overlay = document.createElement("div");

  overlay.className = "ro-column-settings-overlay";

  const modal = document.createElement("div");

  modal.className = "ro-column-settings-modal";

  const title = document.createElement("h3");

  title.textContent = "RO Tracker Columns";

  const help = document.createElement("p");

  help.textContent = "Choose which columns you want to see in RO Tracker.";

  const list = document.createElement("div");

  list.className = "ro-column-settings-list";

  const checkboxRefs = [];

  RO_TRACKER_COLUMNS.forEach((column) => {
    const label = document.createElement("label");

    label.className = "ro-column-settings-option";

    const checkbox = document.createElement("input");

    checkbox.type = "checkbox";

    checkbox.value = column.key;

    checkbox.checked = visibleColumnKeys.includes(column.key);

    const span = document.createElement("span");

    span.textContent = column.label;

    label.appendChild(checkbox);

    label.appendChild(span);

    list.appendChild(label);

    checkboxRefs.push(checkbox);
  });

  const buttonRow = document.createElement("div");

  buttonRow.className = "ro-column-settings-actions";

  const cancelButton = document.createElement("button");

  cancelButton.type = "button";

  cancelButton.textContent = "Cancel";

  const saveButton = document.createElement("button");

  saveButton.type = "button";

  saveButton.textContent = "Save";

  cancelButton.addEventListener("click", () => {
    document.body.removeChild(overlay);
  });

  saveButton.addEventListener("click", async () => {
    const selectedKeys = checkboxRefs
      .filter((checkbox) => checkbox.checked)
      .map((checkbox) => checkbox.value);

    if (!selectedKeys.length) {
      alert("Select at least one column.");
      return;
    }

    visibleColumnKeys = await saveROTrackerColumnSettings(selectedKeys);
    visibleColumns = getColumnsByKeys(visibleColumnKeys);

    buildColumns();
    renderRows(getCurrentRows());

    document.body.removeChild(overlay);
  });

  buttonRow.appendChild(cancelButton);
  buttonRow.appendChild(saveButton);

  modal.appendChild(title);
  modal.appendChild(help);
  modal.appendChild(list);
  modal.appendChild(buttonRow);

  overlay.appendChild(modal);

  document.body.appendChild(overlay);
}

function getCurrentRows() {
  const value = String(searchInput?.value || "")
    .trim()
    .toLowerCase();

  let rows = allRows;

  if (value) {
    rows = rows.filter((ro) => {
      return [
        ro.roNumber,
        ro.tagNumber,
        ro.customerName,
        ro.customerPhone,
        ro.model,
        ro.concern,
        ro.currentLocation,
        ro.status,
      ]
        .join(" ")
        .toLowerCase()
        .includes(value);
    });
  }

  if (!sortKey) {
    return rows;
  }

  const dir = sortDir === "desc" ? -1 : 1;

  return [...rows].sort((a, b) => {
    const left = sortValue(a, sortKey);
    const right = sortValue(b, sortKey);

    if (left < right) return -1 * dir;
    if (left > right) return 1 * dir;
    return 0;
  });
}

function sortValue(ro, key) {
  if (key === "roNumber") return String(ro.roNumber || "").toUpperCase();
  if (key === "tagNumber") return String(ro.tagNumber || "").toUpperCase();
  if (key === "advisorCompanyId")
    return String(ro.advisorCompanyId || ro.advisorNumber || "").toUpperCase();
  if (key === "customerName") return String(ro.customerName || "").toUpperCase();
  if (key === "customerPhone") return String(ro.customerPhone || "").toUpperCase();
  if (key === "roDate") return dateSortKey(ro.roDate);
  if (key === "promiseTime") return dateSortKey(ro.promiseDate || ro.promiseTime);
  if (key === "model") return String(ro.model || "").toUpperCase();
  if (key === "concern") return String(ro.concern || "").toUpperCase();
  if (key === "currentLocation")
    return String(ro.currentLocation || ro.location || "").toUpperCase();
  if (key === "readyCalled") return ro.readyCalled ? 1 : 0;
  if (key === "pickedUp") return Number(ro.pickedUpAtMs || 0);
  if (key === "notes") return String(ro.notes || "").toUpperCase();
  if (key === "techVideo") return ro.techVideo ? 1 : 0;
  if (key === "calledTime") return Number(ro.calledAtMs || 0);
  if (key === "nextUpdateTime") return Number(ro.nextUpdateAtMs || 0);
  if (key === "isWaiter") return ro.customerWaiting || ro.isWaiter ? 1 : 0;
  if (key === "loanerVin") return String(ro.loanerVin || "").toUpperCase();
  if (key === "techDone") return String(ro.techStatus || "").toUpperCase();
  return "";
}

function dateSortKey(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return 0;
  const [, mm, dd, yyyy] = match;
  return Number(yyyy) * 10000 + Number(mm) * 100 + Number(dd);
}

function getROById(roId) {
  return allRows.find((ro) => {
    return ro.id === roId || ro.roNumber === roId;
  });
}

function showMessage(message = "") {
  return;
}
