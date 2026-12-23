// public/js/modules/appointments/appointments-tab.js

import { getSession } from "/js/core/session.js";
import { MODULES } from "/js/config/modules.js";
import {
  APPOINTMENT_STATUS,
  TRANSPORT_TYPE,
  formatAppointmentDate,
  linkAppointmentToRO,
  markAppointmentArrived,
  markAppointmentCancelled,
  markAppointmentNoShow,
  shiftAppointmentDate,
  undoAppointmentArrived,
  upsertAppointmentsForDate,
  updateAppointment,
  watchAppointmentsForDate,
} from "/js/services/firestore/appointments-service.js";
import {
  parseAppointmentSheetText,
  recognizeAppointmentSheet,
  enrichVehiclesFromVin,
  isValidVin,
  vinNeedsReview,
  lookupVehicleFromVin,
} from "/js/modules/appointments/appointment-sheet-parse.js";
import { pickDateTimeMs } from "/js/shared/date-time-picker.js";

let selectedDate = formatAppointmentDate(new Date());
let transportFilter = "all";
let advisorFilter = String(getSession()?.companyId || "").trim() || "all";
let appointmentSearch = "";
let liveRows = [];
let previewRows = [];
let previewDate = "";
let unwatch = null;
let dealerROs = [];
let notificationGroups = [];
let previewVinTimer = 0;

export function hasAppointmentsAccess() {
  const session = getSession();
  const modules = Array.isArray(session?.modules) ? session.modules : [];
  const role = session?.role || "";
  return (
    role === "platform-admin" ||
    role === "admin" ||
    modules.includes(MODULES.APPOINTMENTS) ||
    modules.includes(MODULES.OPERATIONS) ||
    modules.includes("appointments")
  );
}

let appointmentsTabInitialized = false;

export function initAppointmentsTab({
  getDealerROs = () => [],
  getNotificationGroups = () => [],
} = {}) {
  const root = document.getElementById("operationsAppointmentsSection");
  if (!root) return;
  if (appointmentsTabInitialized) return;
  appointmentsTabInitialized = true;

  dealerROs = getDealerROs() || [];
  notificationGroups = getNotificationGroups() || [];

  root.innerHTML = renderShell();
  wire(root);
  startWatch();
}

export function syncAppointmentsTabContext({ ros = [], groups = [] } = {}) {
  dealerROs = ros || [];
  notificationGroups = groups || [];
  renderBoard();
}


function syncDateInput() {
  const input = document.getElementById("appointmentsDateInput");
  if (input) input.value = toDateInputValue(selectedDate);
}

function formatAppointmentsLabel(yyyyMmDd) {
  if (!yyyyMmDd) return "Today";
  const [y, m, d] = String(yyyyMmDd).split("-").map(Number);
  const today = new Date();
  if (y === today.getFullYear() && m === today.getMonth() + 1 && d === today.getDate()) {
    return "Today";
  }
  return m + "/" + d + "/" + y;
}

function toDateInputValue(dateStr) {
  const [month, day, year] = String(dateStr || "").split("/");
  if (!month || !day || !year) return "";
  const fullYear = String(year).length === 2 ? `20${year}` : year;
  return `${fullYear}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function fromDateInputValue(value) {
  const [year, month, day] = String(value || "").split("-");
  if (!year || !month || !day) return "";
  return `${month}/${day}/${String(year).slice(-2)}`;
}

function toTimeInputValue(value) {
  const text = String(value || "").trim().toUpperCase();
  const match = text.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/);
  if (!match) return "";
  let hour = Number(match[1]);
  const minute = match[2];
  const mer = match[3] || "";
  if (mer === "PM" && hour < 12) hour += 12;
  if (mer === "AM" && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${minute}`;
}

function fromTimeInputValue(value) {
  const text = String(value || "").trim();
  const match = text.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return text;
  let hour = Number(match[1]);
  const minute = match[2];
  const mer = hour >= 12 ? "PM" : "AM";
  hour = hour % 12 || 12;
  return `${hour}:${minute} ${mer}`;
}

function renderShell() {
  return `
    <div class="dexp-admin-card appointments-card">
      <div class="action-row appointments-toolbar">
        <span style="position:relative; display:inline-flex; align-items:center; gap:6px;">
          <span id="appointmentsDayLabel" style="font-weight:bold;">${escapeHtml(formatAppointmentsLabel(toDateInputValue(selectedDate)))}</span>
          <button type="button" class="small-button secondary" id="appointmentsDayBtn" title="Pick a day">📅</button>
          <input id="appointmentsDateInput" type="date" value="${escapeHtml(toDateInputValue(selectedDate))}" style="position:absolute; left:100%; top:0; opacity:0; width:1px; height:1px; pointer-events:none;" />
        </span>
        <input id="appointmentsSearchInput" type="search" placeholder="Search name, VIN, or phone" />
        <select id="appointmentsAdvisorSelect" class="small-button secondary">
          <option value="all">All</option>
        </select>
        <button type="button" class="small-button secondary" id="appointmentsUploadToggle">Upload list</button>
      </div>

      <div id="appointmentsUploadPanel" class="hidden">
        <p class="tool-help">
          Upload tonight or tomorrow morning's printed sheet.
          Review the grid, then save. Arrived cars stay if you upload again.
        </p>
        <div class="action-row">
          <label class="small-button secondary">
            Photo of sheet
            <input id="appointmentsPhotoInput" type="file" accept="image/*" capture="environment" hidden />
          </label>
          <button type="button" class="small-button" id="appointmentsSavePreview" disabled>Save preview</button>
          <button type="button" class="small-button secondary" id="appointmentsAddLive">Add appointment</button>
        </div>
        <p id="appointmentsStatusMsg" class="tool-help"></p>
        <div id="appointmentsPreviewWrap" class="hidden">
          <h4>Review before save</h4>
          <button type="button" class="small-button secondary" id="appointmentsAddPreviewRow">Add row</button>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Time</th><th>Transport</th><th>Adv</th><th>Customer</th>
                  <th>Vehicle</th><th>VIN</th><th>Phone</th><th>Concern</th>
                </tr>
              </thead>
              <tbody id="appointmentsPreviewBody"></tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="action-row" id="appointmentsCounts"></div>
      <div class="action-row hidden">
        <button type="button" class="small-button js-transport" data-transport="all">All</button>
        <button type="button" class="small-button secondary js-transport" data-transport="loaner">Loaner</button>
        <button type="button" class="small-button secondary js-transport" data-transport="waiter">Waiter</button>
        <button type="button" class="small-button secondary js-transport" data-transport="valet">Valet</button>
        <button type="button" class="small-button secondary js-transport" data-transport="none">None</button>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Transport</th>
              <th>Adv</th>
              <th>Customer</th>
              <th>Vehicle</th>
              <th>VIN</th>
              <th>Phone</th>
              <th>Concern</th>
              <th>Status</th>
              <th>RO</th>
              <th></th>
            </tr>
          </thead>
          <tbody id="appointmentsLiveBody">
            <tr><td colspan="11">No appointments loaded for this date.</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;
}

function wire(root) {

  document.getElementById("appointmentsDayBtn")?.addEventListener("click", () => {
    document.getElementById("appointmentsDateInput")?.showPicker?.();
  });

  document.getElementById("appointmentsDateInput")?.addEventListener("change", (event) => {
    selectedDate = fromDateInputValue(event.target.value) || selectedDate;
    syncDateInput();
    const label = document.getElementById("appointmentsDayLabel");
    if (label) label.textContent = formatAppointmentsLabel(event.target.value);
    startWatch();
  });

  document.getElementById("appointmentsUploadToggle")?.addEventListener("click", () => {
    document.getElementById("appointmentsUploadPanel")?.classList.toggle("hidden");
  });

  document.getElementById("appointmentsPhotoInput")?.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setMsg("Reading sheet photo…");
    try {
      const ocr = await recognizeAppointmentSheet(file);
      setMsg("Decoding vehicles from VIN…");
      const parsed = parseAppointmentSheetText(ocr);
      parsed.rows = await enrichVehiclesFromVin(parsed.rows);
      applyParsed(parsed);
    } catch (error) {
      setMsg(error?.message || "Could not read photo.");
    }
  });

  document.getElementById("appointmentsPreviewWrap")?.addEventListener("click", async (event) => {
    const input = event.target.closest(".js-appt-time-pick");
    if (!input) return;
    const pickedMs = await pickDateTimeMs(
      "Select date/time",
      Date.now(),
      30,
      {
        schedule: {
          monFri: { start: "07:30", end: "18:00" },
        },
        anchorEl: input,
      },
    );
    if (!pickedMs) return;
    const date = new Date(pickedMs);
    let hour = date.getHours();
    const mer = hour >= 12 ? "PM" : "AM";
    hour = hour % 12 || 12;
    const minute = String(date.getMinutes()).padStart(2, "0");
    input.value = `${hour}:${minute} ${mer}`;
    previewDate = formatAppointmentDate(date);
    selectedDate = previewDate;
    syncDateInput();
  });

  document.getElementById("appointmentsSavePreview")?.addEventListener("click", savePreview);
  function startBlankPreview() {
    previewDate = selectedDate;
    previewRows = [{
      appointmentDate: selectedDate,
      appointmentTime: "",
      transportationType: "none",
      advisorCode: "",
      customerName: "",
      vehicle: "",
      vin: "",
      phone: "",
      concern: "",
      loanerRequired: false,
      source: "manual",
    }];
    const wrap = document.getElementById("appointmentsPreviewWrap");
    const saveBtn = document.getElementById("appointmentsSavePreview");
    wrap?.classList.remove("hidden");
    if (saveBtn) saveBtn.disabled = false;
    renderPreviewBody();
    setMsg("Add the missing appointment, then save.");
  }

  document.getElementById("appointmentsAddLive")?.addEventListener("click", startBlankPreview);

  document.getElementById("appointmentsPreviewBody")?.addEventListener("input", (event) => {
    const input = event.target.closest("input[data-field='vin']");
    if (!input) return;
    handlePreviewVinChange(input);
  });

  document.getElementById("appointmentsAddPreviewRow")?.addEventListener("click", () => {
    previewRows = collectPreviewRows();
    previewRows.push({
      appointmentDate: previewDate || selectedDate,
      appointmentTime: "",
      transportationType: "none",
      advisorCode: "",
      customerName: "",
      vehicle: "",
      vin: "",
      phone: "",
      concern: "",
      loanerRequired: false,
      source: "manual",
    });
    renderPreviewBody();
    const saveBtn = document.getElementById("appointmentsSavePreview");
    if (saveBtn) saveBtn.disabled = false;
  });

  root.querySelectorAll(".js-transport").forEach((button) => {
    button.addEventListener("click", () => {
      transportFilter = button.dataset.transport || "all";
      root.querySelectorAll(".js-transport").forEach((item) => {
        item.classList.toggle("secondary", item.dataset.transport !== transportFilter);
      });
      renderBoard();
    });
  });

  document.getElementById("appointmentsAdvisorSelect")?.addEventListener("change", (event) => {
    advisorFilter = String(event.target.value || "all").trim() || "all";
    renderBoard();
  });

  document.getElementById("appointmentsSearchInput")?.addEventListener("input", (event) => {
    appointmentSearch = String(event.target.value || "").trim();
    renderBoard();
  });

  document.getElementById("appointmentsLiveBody")?.addEventListener("click", handleBoardClick);
  document.getElementById("appointmentsLiveBody")?.addEventListener("dblclick", openLiveEdit);
  document.getElementById("appointmentsLiveBody")?.addEventListener("blur", handleLiveEdit, true);
  document.getElementById("appointmentsLiveBody")?.addEventListener("click", (event) => {
    const row = event.target.closest("tr[data-id]");
    if (!row) return;
    document.querySelectorAll("#appointmentsLiveBody tr.appointment-row-selected").forEach((item) => {
      item.classList.remove("appointment-row-selected");
    });
    row.classList.add("appointment-row-selected");
  });
}

function applyParsed(parsed) {
  previewRows = parsed.rows || [];
  previewDate = parsed.appointmentDate || selectedDate;
  if (previewDate) {
    selectedDate = previewDate;
    const input = document.getElementById("appointmentsDateInput");
    syncDateInput();
  }
  const wrap = document.getElementById("appointmentsPreviewWrap");
  const body = document.getElementById("appointmentsPreviewBody");
  const saveBtn = document.getElementById("appointmentsSavePreview");
  if (!previewRows.length) {
    wrap?.classList.add("hidden");
    if (saveBtn) saveBtn.disabled = true;
    setMsg("No appointment rows found. Try a flatter photo.");
    return;
  }
  wrap?.classList.remove("hidden");
  if (saveBtn) saveBtn.disabled = false;
  renderPreviewBody();
  const issueCount = previewRows.filter((row) => vinNeedsReview(row.vin)).length;
  setMsg(
    issueCount
      ? `Parsed ${previewRows.length} rows for ${previewDate || selectedDate}. ${issueCount} VIN${issueCount === 1 ? "" : "s"} need a look (pink). Fix those, then save.`
      : `Parsed ${previewRows.length} rows for ${previewDate || selectedDate}. VINs look good. Save when ready.`,
  );
}

function handlePreviewVinChange(input) {
  const row = input.closest("tr");
  if (!row) return;
  const vehicleInput = row.querySelector("input[data-field='vehicle']");
  const needsReview = vinNeedsReview(input.value);
  row.classList.toggle("vin-issue", needsReview);
  if (needsReview) {
    if (vehicleInput) vehicleInput.value = "";
    return;
  }

  window.clearTimeout(previewVinTimer);
  previewVinTimer = window.setTimeout(async () => {
    if (vinNeedsReview(input.value)) return;
    const vehicle = await lookupVehicleFromVin(input.value);
    if (!vehicleInput) return;
    vehicleInput.value = vehicle;
    row.classList.toggle("vin-issue", !vehicle);
    if (vehicle) {
      setMsg("VIN accepted. Year / make / model filled from decode.");
    } else {
      setMsg("VIN checksum is good, but decode did not return a vehicle.");
    }
  }, 400);
}

function renderPreviewBody() {
  const body = document.getElementById("appointmentsPreviewBody");
  if (!body) return;
  body.innerHTML = previewRows
    .map((row, index) => {
      const badVin = vinNeedsReview(row.vin);
      return `<tr data-preview-index="${index}" class="${badVin ? "vin-issue" : ""}">
        <td><input data-field="appointmentTime" class="js-appt-time-pick" readonly value="${escapeHtml(row.appointmentTime || "")}" placeholder="Pick time" /></td>
        <td><input data-field="transportationType" value="${escapeHtml(row.transportationType || "")}" /></td>
        <td><input data-field="advisorCode" value="${escapeHtml(row.advisorCode || "")}" /></td>
        <td><input data-field="customerName" value="${escapeHtml(row.customerName || "")}" /></td>
        <td><input data-field="vehicle" value="${escapeHtml(row.vehicle || "")}" placeholder="Year make model from VIN" /></td>
        <td><input data-field="vin" value="${escapeHtml(row.vin || "")}" placeholder="${badVin ? "Check VIN" : ""}" /></td>
        <td><input data-field="phone" value="${escapeHtml(row.phone || "")}" /></td>
        <td><input data-field="concern" value="${escapeHtml(row.concern || "")}" /></td>
      </tr>`;
    })
    .join("");
}

function collectPreviewRows() {
  const body = document.getElementById("appointmentsPreviewBody");
  if (!body) return previewRows;
  return [...body.querySelectorAll("tr")].map((tr, index) => {
    const current = { ...(previewRows[index] || {}) };
    tr.querySelectorAll("input[data-field]").forEach((input) => {
      let value = String(input.value || "").trim();
      if (input.dataset.field === "appointmentTime") {
        value = fromTimeInputValue(value);
      }
      current[input.dataset.field] = value;
    });
    current.transportationType = String(current.transportationType || "none").toLowerCase();
    current.loanerRequired = current.transportationType === "loaner";
    current.appointmentDate = previewDate || selectedDate;
    return current;
  });
}

async function savePreview() {
  const saveBtn = document.getElementById("appointmentsSavePreview");
  if (saveBtn) saveBtn.disabled = true;
  setMsg("Saving…");
  try {
    previewRows = collectPreviewRows();
    previewRows = await enrichVehiclesFromVin(previewRows);
    previewRows = previewRows.map((row) => ({
      ...row,
      vin: isValidVin(row.vin) ? String(row.vin || "").toUpperCase() : "",
    }));
    const result = await upsertAppointmentsForDate(previewDate || selectedDate, previewRows);
    setMsg(
      `Saved ${result.saved}. Kept ${result.skippedProtected} already arrived/linked rows.`,
    );
    document.getElementById("appointmentsPreviewWrap")?.classList.add("hidden");
    previewRows = [];
  } catch (error) {
    setMsg(error?.message || "Save failed.");
    if (saveBtn) saveBtn.disabled = false;
  }
}

function startWatch() {
  if (typeof unwatch === "function") {
    unwatch();
    unwatch = null;
  }
  unwatch = watchAppointmentsForDate(selectedDate, (rows) => {
    liveRows = rows;
    renderBoard();
  });
}

function matchesAppointmentSearch(row = {}) {
  const q = String(appointmentSearch || "").trim().toLowerCase();
  if (!q) return true;

  const name = String(row.customerName || "").toLowerCase();
  const vin = String(row.vin || "").toLowerCase();
  const phone = String(row.phone || "").toLowerCase();
  const phoneDigits = phone.replace(/\D/g, "");
  const qDigits = q.replace(/\D/g, "");

  if (name.includes(q) || vin.includes(q) || phone.includes(q)) return true;
  return Boolean(qDigits) && phoneDigits.includes(qDigits);
}

function matchesAdvisorFilter(row = {}) {
  const code = String(row.advisorCode || "").trim();
  if (advisorFilter === "all") return true;
  return code === String(advisorFilter || "").trim();
}

function refreshAdvisorSelect() {
  const select = document.getElementById("appointmentsAdvisorSelect");
  if (!select) return;
  const codes = [...new Set(
    liveRows
      .map((row) => String(row.advisorCode || "").trim())
      .filter(Boolean)
  )].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const preferred = String(advisorFilter || "").trim();
  const mine = String(getSession()?.companyId || "").trim();
  const selected = preferred && (preferred === "all" || codes.includes(preferred))
    ? preferred
    : (mine && codes.includes(mine) ? mine : "all");

  advisorFilter = selected;

  select.innerHTML = `<option value="all">All</option>` +
    codes.map((code) => `<option value="${escapeHtml(code)}">${escapeHtml(code)}</option>`).join("");

  select.value = selected;
}

function renderBoard() {
  const body = document.getElementById("appointmentsLiveBody");
  const counts = document.getElementById("appointmentsCounts");
  if (!body) return;
  if (body.querySelector("input.js-appt-edit")) return;

  const arrivedCount = liveRows.filter((row) => row.status === APPOINTMENT_STATUS.ARRIVED).length;

  if (counts) {
    counts.innerHTML = `
      <span>Total ${liveRows.length}</span>
      <span>Arrived ${arrivedCount}</span>
      <span>Not arrived ${liveRows.length - arrivedCount}</span>
    `;
  }

  refreshAdvisorSelect();

  const rows = liveRows.filter((row) => {
    if (transportFilter !== "all" && String(row.transportationType || "none") !== transportFilter) {
      return false;
    }
    if (!matchesAdvisorFilter(row)) return false;
    return matchesAppointmentSearch(row);
  });

  if (!rows.length) {
    body.innerHTML = `<tr><td colspan="11">${appointmentSearch ? "No appointments match that search." : "No appointments loaded for this date."}</td></tr>`;
    return;
  }

  body.innerHTML = rows.map(renderLiveRow).join("");
}


function appointmentRowClass(row = {}) {
  const status = String(row.status || "scheduled");
  if (status === APPOINTMENT_STATUS.NO_SHOW) return "appointment-row row-past";
  if (status === APPOINTMENT_STATUS.CANCELLED) return "appointment-row row-cancelled";
  if (row.roNumber || row.roId) return "appointment-row row-picked";
  if (status === APPOINTMENT_STATUS.ARRIVED) return "appointment-row row-ready";
  if (row.advisorWaiter === true) return "appointment-row row-waiter";
  return "appointment-row row-today";
}

function renderLiveRow(row) {
  const matched = findMatchingRO(row);
  const roLabel = row.roNumber || matched?.roNumber || "";
  const canLink = !row.roId && matched;
  const canUndoArrived =
    row.status === APPOINTMENT_STATUS.ARRIVED && !row.roId && !row.roNumber;
  const canUndoStatus =
    (row.status === APPOINTMENT_STATUS.NO_SHOW ||
      row.status === APPOINTMENT_STATUS.CANCELLED) &&
    !row.roId &&
    !row.roNumber;

  return `<tr class="${appointmentRowClass(row)}" data-id="${escapeHtml(row.id)}">
    <td class="js-appt-cell" data-field="appointmentTime" data-id="${escapeHtml(row.id)}">${escapeHtml(row.appointmentTime || "")}</td>
    <td class="js-appt-cell" data-field="transportationType" data-id="${escapeHtml(row.id)}">${escapeHtml(row.transportationType || "")}</td>
    <td class="js-appt-cell" data-field="advisorCode" data-id="${escapeHtml(row.id)}">${escapeHtml(row.advisorCode || "")}</td>
    <td class="js-appt-cell" data-field="customerName" data-id="${escapeHtml(row.id)}">${escapeHtml(row.customerName || "")}</td>
    <td class="js-appt-cell" data-field="vehicle" data-id="${escapeHtml(row.id)}">${escapeHtml(row.vehicle || "")}</td>
    <td class="js-appt-cell" data-field="vin" data-id="${escapeHtml(row.id)}">${escapeHtml(row.vin || "")}</td>
    <td class="js-appt-cell" data-field="phone" data-id="${escapeHtml(row.id)}">${escapeHtml(row.phone || "")}</td>
    <td class="js-appt-cell" data-field="concern" data-id="${escapeHtml(row.id)}">${escapeHtml(row.concern || "")}</td>
    <td>${escapeHtml(row.status || "")}</td>
    <td>${escapeHtml(roLabel)}</td>
    <td>
      ${row.status === APPOINTMENT_STATUS.SCHEDULED
      ? `<button type="button" class="small-button js-appt-arrived" data-id="${escapeHtml(row.id)}">Arrived</button>
             <button type="button" class="small-button secondary js-appt-noshow" data-id="${escapeHtml(row.id)}">No show</button>
             <button type="button" class="small-button secondary js-appt-cancel" data-id="${escapeHtml(row.id)}">Cancel</button>`
      : ""
    }
      ${canUndoArrived
      ? `<button type="button" class="small-button secondary js-appt-undo-arrived" data-id="${escapeHtml(row.id)}">Undo arrived</button>`
      : ""
    }
      ${canUndoStatus
      ? `<button type="button" class="small-button secondary js-appt-undo-status" data-id="${escapeHtml(row.id)}">Undo</button>`
      : ""
    }
      ${canLink
      ? `<button type="button" class="small-button secondary js-appt-link" data-id="${escapeHtml(row.id)}" data-ro-id="${escapeHtml(matched.id || matched.roNumber || "")}">Link RO</button>`
      : ""
    }
    </td>
  </tr>`;
}

function findMatchingRO(appointment) {
  const vin = String(appointment.vin || "").toUpperCase();
  if (vin.length < 8) return null;
  return (
    dealerROs.find((ro) => String(ro.vin || "").toUpperCase() === vin) ||
    dealerROs.find((ro) => String(ro.vinLast8 || "").toUpperCase() === vin.slice(-8)) ||
    null
  );
}

async function handleBoardClick(event) {
  const arrived = event.target.closest(".js-appt-arrived");
  const undoArrived = event.target.closest(".js-appt-undo-arrived");
  const undoStatus = event.target.closest(".js-appt-undo-status");
  const noShow = event.target.closest(".js-appt-noshow");
  const cancel = event.target.closest(".js-appt-cancel");
  const link = event.target.closest(".js-appt-link");

  try {
    if (arrived) {
      await markAppointmentArrived(arrived.dataset.id);
      return;
    }
    if (undoArrived) {
      await undoAppointmentArrived(undoArrived.dataset.id);
      setMsg("Arrived undone. Advisor alert removed.");
      return;
    }
    if (undoStatus) {
      await updateAppointment(undoStatus.dataset.id, {
        status: APPOINTMENT_STATUS.SCHEDULED,
      });
      setMsg("Undone. Back to scheduled.");
      return;
    }
    if (noShow) {
      await markAppointmentNoShow(noShow.dataset.id);
      return;
    }
    if (cancel) {
      await markAppointmentCancelled(cancel.dataset.id);
      return;
    }
    if (link) {
      const ro =
        dealerROs.find((item) => item.id === link.dataset.roId) ||
        dealerROs.find((item) => item.roNumber === link.dataset.roId);
      if (!ro) throw new Error("RO not found.");
      await linkAppointmentToRO(link.dataset.id, ro);
      return;
    }
  } catch (error) {
    alert(error?.message || "Could not update appointment.");
  }
}

function openLiveEdit(event) {
  const cell = event.target.closest(".js-appt-cell");
  if (!cell || cell.querySelector("input")) return;

  const field = String(cell.dataset.field || "").trim();
  const id = String(cell.dataset.id || "").trim();
  const current = String(cell.textContent || "").trim();

  cell.innerHTML = `<input class="js-appt-edit" data-field="${escapeHtml(field)}" data-id="${escapeHtml(id)}" value="${escapeHtml(current)}" style="width:100%;" />`;
  const input = cell.querySelector("input");
  input?.focus();
  input?.select();
}

async function handleLiveEdit(event) {
  const input = event.target.closest(".js-appt-edit");
  if (!input) return;

  const id = String(input.dataset.id || "").trim();
  const field = String(input.dataset.field || "").trim();
  if (!id || !field) return;

  const row = liveRows.find((item) => item.id === id);
  if (!row) return;

  let value = String(input.value || "").trim();
  if (field === "vin") value = value.toUpperCase();
  if (field === "transportationType") value = value.toLowerCase() || "none";

  const previous = String(row[field] || "").trim();
  const cell = input.parentElement;
  if (cell) cell.textContent = value;

  if (value === previous) return;

  try {
    const updates = { [field]: value };
    if (field === "transportationType") {
      updates.loanerRequired = value === "loaner";
    }
    await updateAppointment(id, updates);
    setMsg("Saved.");
  } catch (error) {
    setMsg(error?.message || "Could not save.");
    if (cell) cell.textContent = previous;
  }
}

function setMsg(text) {
  const node = document.getElementById("appointmentsStatusMsg");
  if (node) node.textContent = text || "";
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
