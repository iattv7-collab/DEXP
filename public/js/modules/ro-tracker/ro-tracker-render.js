// public/js/modules/ro-tracker/ro-tracker-render.js

import {
  formatNoYearDate,
  formatNoYearDateTime,
  mmddyyyyToDateInput,
} from "/js/shared/date-time-picker.js";
import { openTrackerLocationEditor } from "/js/modules/ro-tracker/ro-tracker-location.js?v=1";

export function buildROTrackerRow(ro = {}, columns = []) {
  const tr = document.createElement("tr");

  tr.className = getRowClass(ro);
  tr.dataset.roId = getROId(ro);

  columns.forEach((column) => {
    const td = buildCell(ro, column.key);

    const columnClass = getROTrackerColumnClass(column.key);

    if (columnClass) {
      td.classList.add(columnClass);
    }

    tr.appendChild(td);
  });

  return tr;
}

function buildCell(ro, key) {
  if (key === "roNumber")
    return buildTextInputCell(ro, "roNumber", ro.roNumber);
  if (key === "tagNumber")
    return buildTextInputCell(ro, "tagNumber", ro.tagNumber);
  if (key === "advisorCompanyId")
    return buildPlainCell(ro.advisorCompanyId || ro.advisorNumber || "");
  if (key === "customerName")
    return buildTextInputCell(ro, "customerName", ro.customerName, {
      hoverFull: true,
    });
  if (key === "customerPhone")
    return buildTextInputCell(ro, "customerPhone", ro.customerPhone, {
      phone: true,
    });

  if (key === "roDate") return buildDatePickerCell(ro, "roDate", ro.roDate);
  if (key === "promiseTime")
    return buildDatePickerCell(
      ro,
      "promiseDate",
      ro.promiseDate || ro.promiseTime,
    );

  if (key === "model") return buildTextInputCell(ro, "model", ro.model);
  if (key === "currentLocation") return buildLocationCell(ro);
  if (key === "loanerVin")
    return buildPlainCell(ro.loanerVin ? String(ro.loanerVin).slice(-8) : "");

  if (key === "concern")
    return buildTextInputCell(ro, "concern", ro.concern || "", {
      longText: true,
    });
  if (key === "notes")
    return buildTextInputCell(ro, "notes", ro.notes || "", { longText: true });

  if (key === "readyCalled") return buildReadyCalledCell(ro);
  if (key === "pickedUp") return buildPickedUpCell(ro);
  if (key === "pickupRequest") return buildPickupRequestCell(ro);
  if (key === "techVideo")
    return buildCheckboxCell(ro, "techVideo", Boolean(ro.techVideo), {
      videoCell: true,
    });
  if (key === "calledTime")
    return buildDateTimeCell(ro, "calledAtMs", ro.calledAtMs, {
      showNow: true,
      stepMin: 5,
    });
  if (key === "nextUpdateTime")
    return buildDateTimeCell(ro, "nextUpdateAtMs", ro.nextUpdateAtMs, {
      stepMin: 15,
    });
  if (key === "isWaiter")
    return buildCheckboxCell(
      ro,
      "waiter",
      Boolean(ro.customerWaiting || ro.isWaiter),
    );
  if (key === "techDone") return buildTechStatusCell(ro);
  if (key === "textSent") return buildButtonCell(ro, "textSent", "Text");
  if (key === "advisorActions") return buildActionsMenuCell(ro);
  if (key === "actions") return buildButtonCell(ro, "archive", "Archive");

  return buildPlainCell("");
}

function buildPlainCell(value) {
  const td = document.createElement("td");
  td.textContent = value || "";
  return td;
}

function buildLocationCell(ro) {
  const td = document.createElement("td");

  const location = String(ro.currentLocation || ro.location || "").trim();
  if (location) {
    const place = document.createElement("span");
    place.textContent = location;
    const movedAt = Number(ro.locationUpdatedAt || 0);
    const movedBy = String(ro.locationUpdatedByName || "").trim();
    if (movedAt) {
      const stamp = formatNoYearDateTime(movedAt);
      place.title = movedBy
        ? `Location updated at ${stamp} by ${movedBy}`
        : `Location updated at ${stamp}`;
    }
    td.appendChild(place);
  }

  const status = String(ro.washStatus || "").toLowerCase();
  const activeType = String(ro.activeRequestType || "").trim().toLowerCase();
  let label = "";
  let atMs = 0;

  let hint = "";

  if (activeType === "move-to-wash") {
    label = "Key→wash";
    atMs = Number(ro.activeRequestCreatedAtMs || 0);
    hint = "Key on the way to wash";
  } else if (status === "rewash_requested") {
    label = "Key at wash";
    atMs = Number(ro.rewashRequestedAtMs || ro.washQueuedAtMs || 0);
    hint = "Rewash requested";
  } else if (status === "pending" || status === "queued") {
    label = "Key at wash";
    atMs = Number(ro.washQueuedAtMs || 0);
    hint = "Key at wash";
  } else if (status === "washing") {
    label = "Washing";
    atMs = Number(ro.washingStartedAtMs || 0);
    hint = "Wash started";
  } else if (status === "washed") {
    label = "Washed";
    atMs = Number(ro.washedAtMs || 0);
    hint = "Wash completed";
  }

  if (label) {
    if (location) {
      td.appendChild(document.createTextNode(" || "));
    }

    const span = document.createElement("span");
    span.textContent = label;
    if (atMs) {
      span.title = `${hint} at ${formatNoYearDateTime(atMs)}`;
    }
    td.appendChild(span);
  }

  td.title = td.title || "Double-click to update the location";
  td.style.cursor = "pointer";
  td.addEventListener("dblclick", (event) => {
    event.preventDefault();
    openTrackerLocationEditor(ro);
  });

  return td;
}

function buildTextInputCell(ro, field, value, opts = {}) {
  const td = document.createElement("td");

  if (opts.longText) {
    td.className = "hovertext";
  }

  const input = document.createElement("input");
  input.type = "text";
  input.className = "cell-edit";
  input.value = opts.phone ? formatPhoneInput(value) : value || "";
  input.dataset.roId = getROId(ro);
  input.dataset.roTextField = field;
  input.title = input.value || "";
  if (field === "tagNumber" && input.value) {
    const atMs = Number(ro.tagSetAtMs || 0) || timestampMs(ro.createdAt);
    const who = String(ro.tagSetByName || ro.createdByName || "").trim();
    const stamp = atMs ? formatNoYearDateTime(atMs) : "";
    if (who && stamp) input.title = `Tag added at ${stamp} by ${who}`;
    else if (who) input.title = `Tag added by ${who}`;
    else if (stamp) input.title = `Tag added at ${stamp}`;
  }

  if (opts.phone) {
    input.dataset.phoneField = "true";
  }

  if (opts.longText) {
    input.dataset.roLongTextField = field;
  }

  td.appendChild(input);
  return td;
}

function buildDatePickerCell(ro, field, value) {
  const td = document.createElement("td");

  const wrap = document.createElement("div");
  wrap.className = "rt-datewrap";

  const input = document.createElement("input");
  input.type = "date";
  input.className = "cell-edit";
  input.value = mmddyyyyToDateInput(value);
  input.dataset.roId = getROId(ro);
  input.dataset.roDateField = field;

  const overlay = document.createElement("div");
  overlay.className = "rt-dateoverlay";
  overlay.textContent = formatNoYearDate(value) || "";

  wrap.appendChild(input);
  wrap.appendChild(overlay);
  td.appendChild(wrap);

  return td;
}

function buildDateTimeCell(ro, field, ms, opts = {}) {
  const td = document.createElement("td");

  if (field === "nextUpdateAtMs" && ro.calledAtMs && !ms) {
    td.classList.add("cell-needs-next-update");
  }

  const wrap = document.createElement("div");
  wrap.className = "ro-datetime-cell";

  const input = document.createElement("input");
  input.type = "text";
  input.readOnly = true;
  input.className = "cell-edit";
  input.value = ms ? formatNoYearDateTime(ms) : "";
  input.dataset.roId = getROId(ro);
  input.dataset.roDateTimeField = field;
  input.dataset.currentMs = ms || "";
  input.dataset.stepMin = String(opts.stepMin || 5);

  wrap.appendChild(input);

  if (opts.showNow) {
    wrap.appendChild(buildSmallButton(ro, "calledNow", "Now"));
  }

  td.appendChild(wrap);
  return td;
}

function buildReadyCalledCell(ro) {
  const td = document.createElement("td");
  td.className = "center";

  const wrap = document.createElement("div");
  wrap.className = "ro-ready-cell";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = Boolean(
    ro.readyCalled || String(ro.status || "").toLowerCase() === "ready called",
  );
  checkbox.disabled = !Boolean(ro.techVideo);
  checkbox.dataset.roId = getROId(ro);
  checkbox.dataset.roAction = "readyCalled";

  wrap.appendChild(checkbox);

  const label = document.createElement("span");
  label.textContent = "Ready called";
  wrap.appendChild(label);

  if (ro.readyCalledAtMs) {
    const stamp = document.createElement("span");
    stamp.textContent = formatNoYearDateTime(ro.readyCalledAtMs);
    wrap.appendChild(stamp);
  }

  td.appendChild(wrap);
  return td;
}

function buildPickedUpCell(ro) {
  const td = document.createElement("td");
  td.className = "center";

  const wrap = document.createElement("div");
  wrap.className = "ro-ready-cell";

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = Boolean(ro.pickedUpAtMs);
  checkbox.dataset.roId = getROId(ro);
  checkbox.dataset.roAction = "pickedUp";

  wrap.appendChild(checkbox);

  const label = document.createElement("span");
  label.textContent = "Picked up";
  wrap.appendChild(label);

  if (ro.pickedUpAtMs) {
    const stamp = document.createElement("span");
    stamp.textContent = formatNoYearDateTime(ro.pickedUpAtMs);
    wrap.appendChild(stamp);
  }

  td.appendChild(wrap);
  return td;
}

function buildCheckboxCell(ro, action, checked, opts = {}) {
  const td = document.createElement("td");
  td.className = "center";

  if (opts.videoCell && checked) {
    td.classList.add("cell-video-sent");
  }

  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.checked = Boolean(checked);
  checkbox.dataset.roId = getROId(ro);
  checkbox.dataset.roAction = action;

  td.appendChild(checkbox);
  return td;
}

function buildTechStatusCell(ro) {
  const td = document.createElement("td");
  td.className = "center";
  td.textContent = techStatusLabel(ro);
  return td;
}

function techStatusLabel(ro) {
  const status = String(ro.techStatus || "").toLowerCase();
  if (status === "working") return "Working";
  if (status === "hold") return "Hold";
  if (status === "parked") return "Parked";
  if (status === "completed") return "Done";
  if (status === "assigned" || ro.techId) return "Assigned";
  return "";
}

function buildPickupRequestCell(ro) {
  const requested = ["requested", "on_the_way", "complete"].includes(
    String(ro.pickupStatus || "").toLowerCase(),
  );

  const td = document.createElement("td");
  td.className = "center";

  if (requested) {
    td.appendChild(document.createTextNode("Pickup Requested "));
    td.appendChild(buildSmallButton(ro, "cancelPickupRequest", "Cancel"));
    return td;
  }

  td.appendChild(buildSmallButton(ro, "pickupRequest", "Request Pickup"));
  return td;
}

function buildActionsMenuCell(ro) {
  const td = document.createElement("td");
  td.className = "center";

  const wrap = document.createElement("div");
  wrap.className = "ro-actions-wrap";

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "ro-small-action-button";
  toggle.textContent = "Actions";
  toggle.dataset.roAction = "toggleActionsMenu";

  const menu = document.createElement("div");
  menu.className = "ro-actions-menu";

  const washStatus = String(ro.washStatus || "").trim().toLowerCase();
  const keyAtWash = ["pending", "rewash_requested", "queued"].includes(washStatus);
  const isWashed = washStatus === "washed";

  const items = [
    ["sendToWash", isWashed ? "Rewash" : "Send to Wash"],
    ["requestQc", "Request QC"],
    ["noQc", "No QC"],
    ["delete", "Delete RO"],
  ];

  if (keyAtWash) {
    items.unshift(["needBy", "Need By"]);
  }

  items.forEach(([action, label]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.roId = getROId(ro);
    button.dataset.roAction = action;
    button.textContent = label;
    menu.appendChild(button);
  });

  wrap.appendChild(toggle);
  wrap.appendChild(menu);
  td.appendChild(wrap);
  return td;
}

function buildButtonCell(ro, action, label) {
  const td = document.createElement("td");
  td.className = "center";
  td.appendChild(buildSmallButton(ro, action, label));
  return td;
}

function buildSmallButton(ro, action, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ro-small-action-button";
  button.dataset.roId = getROId(ro);
  button.dataset.roAction = action;
  button.textContent = label;
  return button;
}

function getRowClass(ro = {}) {
  const videoSent = Boolean(ro.techVideo);
  const readyCalled = Boolean(
    ro.readyCalled || String(ro.status || "").toLowerCase() === "ready called",
  );
  const waiter = Boolean(ro.customerWaiting || ro.isWaiter);
  const nextUpdateAtMs = Number(ro.nextUpdateAtMs || 0);

    if (ro.pickedUpAtMs) return "row-picked";
  if (videoSent && readyCalled) return "row-ready";
  if (waiter) return "row-waiter";

  if (nextUpdateAtMs) {
    const now = Date.now();
    if (nextUpdateAtMs < now) return "row-past";

    const next = new Date(nextUpdateAtMs);
    const today = new Date();

    const sameDay =
      next.getFullYear() === today.getFullYear() &&
      next.getMonth() === today.getMonth() &&
      next.getDate() === today.getDate();

    if (sameDay) return "row-today";
  }

  return "";
}

function formatPhoneInput(value) {
  const digits = String(value || "")
    .replace(/\D/g, "")
    .slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function getROId(ro = {}) {
  return ro.id || ro.roNumber || "";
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

function timestampMs(value) {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.seconds === "number") return value.seconds * 1000;
  return 0;
}