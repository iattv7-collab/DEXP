// public/pages/dispatch/dispatch-page.js
// New Dispatch module. Does not touch existing Operations.

import { protectRoute } from "/js/core/router.js";
import { canAccessModule, getSession } from "/js/core/session.js";
import { renderAppHeader } from "/js/shared/app-header.js";
import { MODULES } from "/js/config/modules.js";
import {
  REQUEST_STATUS,
  watchDealerRequests,
} from "/js/services/firestore/requests-service.js?v=20270101d";
import { watchDealerNotifications } from "/js/services/firestore/notification-requests-service.js";
import { watchDealerROs } from "/js/services/firestore/ros-service.js";
import {
  initAppointmentsTab,
  syncAppointmentsTabContext,
} from "/js/modules/appointments/appointments-tab.js?v=5";

import {
  completeRequest,
  cancelRequest,
  createRequest,
} from "/js/services/firestore/requests-service.js?v=20270101d";
import { getActiveRequestTypes } from "/js/services/firestore/request-types-service.js";
import {
  doc,
  updateDoc,
  serverTimestamp,
  arrayUnion,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db } from "/js/services/firebase/firestore.js";

import { createNotificationRequest } from "/js/services/firestore/notification-requests-service.js";
import {
  sendMoveForDiagnosis,
  sendNotificationForDiagnosis,
  sendRequestForDiagnosis,
} from "/js/services/firebase/diagnosis-archive-service.js?v=20270101e";
import { pickDateTimeMs } from "/js/shared/date-time-picker.js";

protectRoute({
  allowedModules: [MODULES.OPERATIONS, MODULES.APPOINTMENTS, MODULES.DISPATCH],
});

const liveTabButton = document.getElementById("dispatchLiveTabButton");
const historyTabButton = document.getElementById("dispatchHistoryTabButton");
const appointmentsTabButton = document.getElementById("dispatchAppointmentsTabButton");
const rosTabButton = document.getElementById("dispatchRosTabButton");
const rosSection = document.getElementById("dispatchRosSection");
const rosSearchInput = document.getElementById("dispatchRosSearch");
const rosTableBody = document.getElementById("dispatchRosTableBody");

const liveSection = document.getElementById("dispatchLiveSection");
const historySection = document.getElementById("dispatchHistorySection");
const appointmentsSection = document.getElementById("operationsAppointmentsSection");

const liveTableBody = document.getElementById("dispatchLiveTableBody");
const historyTableBody = document.getElementById("dispatchHistoryTableBody");

const historyDayBtn = document.getElementById("dispatchHistoryDayBtn");
const historyDayLabel = document.getElementById("dispatchHistoryDayLabel");
const historyDayInput = document.getElementById("dispatchHistoryDayInput");

let historyDayMs = startOfToday();

let currentTab = "live";
let currentFilter = "all";

let dealerRequests = [];
let dealerNotifications = [];
let dealerROs = [];
let expandedRequestId = "";
let expandedHistoryKey = "";
let rosQuery = "";
let rosSortKey = "tag";
let rosSortDir = 1;
let expandedRoId = "";
let requestTypes = [];

window.addEventListener("dexp-session-ready", () => {
  initializeDispatchPage();
});

async function initializeDispatchPage() {
  renderAppHeader({
    title: "Dispatch",
    showHome: true,
  });

  wireTabs();
  wireFilters();

  watchDealerNotifications((notifications) => {
    dealerNotifications = notifications || [];
    render();
  });

  watchDealerRequests((requests) => {
    dealerRequests = requests || [];
    render();
  });

  watchDealerROs((rows) => {
    dealerROs = Array.isArray(rows) ? rows : [];
    render();
  });

  liveTableBody.addEventListener("click", (event) => {
    const row = event.target.closest("tr[data-id]");
    if (!row) return;
    if (event.target.closest("button")) return;

    const id = row.dataset.id;
    expandedRequestId = expandedRequestId === id ? "" : id;
    renderLive();
  });

  liveTableBody.addEventListener("click", async (event) => {
    const finishBtn = event.target.closest(".js-force-finish");
    const cancelBtn = event.target.closest(".js-cancel");

    if (finishBtn) {
      event.stopPropagation();
      const id = finishBtn.dataset.id;
      if (!confirm("Force finish this request?")) return;
      finishBtn.disabled = true;
      finishBtn.innerHTML = `<span class="dexp-spinner"></span> Saving…`;
      try {
        await completeRequest(id);
        const session = getSession();
        await updateDoc(doc(db, "requests", id), {
          forceFinished: true,
          forceFinishedBy: session?.uid || "",
          forceFinishedByName: session?.displayName || session?.email || "",
          forceFinishedAtMs: Date.now(),
        });
        await addHistoryStep(id, "Force Finished", session?.displayName || session?.email || "");
      } catch (err) {
        finishBtn.disabled = false;
        finishBtn.textContent = "Force Finish";
        alert(err?.message || "Could not finish.");
      }
      return;
    }

    if (cancelBtn) {
      event.stopPropagation();
      const id = cancelBtn.dataset.id;
      const request = dealerRequests.find((r) => r.id === id);
      if (!request) return;
      if (!confirm("Remove this request?")) return;
      try {
        await cancelRequest(request);
        const session = getSession();
        await addHistoryStep(id, "Cancelled", session?.displayName || session?.email || "");
      } catch (err) {
        alert(err?.message || "Could not cancel.");
      }
      return;
    }

    const diagnosisBtn = event.target.closest(".js-diagnosis");
    if (!diagnosisBtn) return;

    event.stopPropagation();
    const kind = diagnosisBtn.dataset.kind;
    const id = diagnosisBtn.dataset.id;
    const note = window.prompt(
      "Send this to diagnosis and take it off the live list for the team?\n\nOptional note:",
      "",
    );
    if (note === null) return;

    diagnosisBtn.disabled = true;
    diagnosisBtn.textContent = "Sending...";

    try {
      if (kind === "request") {
        await sendRequestForDiagnosis(id, note);
      } else if (kind === "alert") {
        await sendNotificationForDiagnosis(id, note);
      } else if (kind === "move") {
        await sendMoveForDiagnosis(id, note);
      }
    } catch (err) {
      diagnosisBtn.disabled = false;
      diagnosisBtn.textContent = "Send for diagnosis";
      alert(err?.message || "Could not send it for diagnosis.");
    }

  });

  historyTableBody.addEventListener("click", (event) => {
    if (event.target.closest("button")) return;

    const requestRow = event.target.closest("tr[data-id]");
    if (requestRow) {
      const id = requestRow.dataset.id;
      expandedRequestId = expandedRequestId === id ? "" : id;
      renderHistory();
      return;
    }

    const groupRow = event.target.closest("tr[data-history-key]");
    if (!groupRow) return;
    const key = groupRow.dataset.historyKey;
    expandedHistoryKey = expandedHistoryKey === key ? "" : key;
    expandedRequestId = "";
    renderHistory();
  });

  historyTableBody.addEventListener("click", async (event) => {
    const unfinishBtn = event.target.closest(".js-unfinish");
    if (!unfinishBtn) return;

    event.stopPropagation();
    const id = unfinishBtn.dataset.id;
    if (!confirm("Send this back to the valets?")) return;

    unfinishBtn.disabled = true;
    unfinishBtn.innerHTML = `<span class="dexp-spinner"></span> Saving…`;

    try {
      const session = getSession();
      await updateDoc(doc(db, "requests", id), {
        status: REQUEST_STATUS.ACTIVE,
        reopened: true,
        reopenedBy: session?.uid || "",
        reopenedByName: session?.displayName || session?.email || "",
        reopenedAtMs: Date.now(),
        overdue: true,
      });
      await addHistoryStep(id, "Sent to Valets", session?.displayName || session?.email || "");
    } catch (err) {
      unfinishBtn.disabled = false;
      unfinishBtn.textContent = "Send to Valets";
      alert(err?.message || "Could not send back.");
    }
  });

  historyDayBtn?.addEventListener("click", () => {
    if (!historyDayInput) return;
    const d = new Date(historyDayMs);
    historyDayInput.value =
      d.getFullYear() +
      "-" +
      String(d.getMonth() + 1).padStart(2, "0") +
      "-" +
      String(d.getDate()).padStart(2, "0");
    historyDayInput.showPicker?.();
  });

  historyDayInput?.addEventListener("change", () => {
    if (!historyDayInput.value) return;
    const [y, m, day] = historyDayInput.value.split("-").map(Number);
    historyDayMs = new Date(y, m - 1, day).getTime();
    updateHistoryDayButton();
    renderHistory();
  });

  updateHistoryDayButton();

  getActiveRequestTypes()
    .then((types) => {
      requestTypes = Array.isArray(types) ? types : [];
      render();
    })
    .catch((err) => console.error(err));

  rosSearchInput?.addEventListener("input", () => {
    rosQuery = rosSearchInput.value || "";
    if (currentTab === "ros") renderRos();
  });

  rosSection?.querySelector("thead")?.addEventListener("click", (event) => {
    const th = event.target.closest("th[data-sort]");
    if (!th) return;
    const key = th.dataset.sort;
    if (rosSortKey === key) rosSortDir *= -1;
    else {
      rosSortKey = key;
      rosSortDir = 1;
    }
    renderRos();
  });

  rosTableBody?.addEventListener("click", async (event) => {
    const button = event.target.closest(".js-send-request");
    if (button) {
      const ro = dealerROs.find((row) => row.id === button.dataset.roId);
      const type = requestTypes.find((item) => item.id === button.dataset.typeId);
      if (!ro || !type) return;
      button.disabled = true;
      try {
        await sendDispatchRequest(ro, type);
        expandedRoId = "";
        renderRos();
      } catch (err) {
        button.disabled = false;
        alert(err?.message || "Could not send.");
      }
      return;
    }

    const row = event.target.closest("tr[data-ro-id]");
    if (!row) return;
    expandedRoId = expandedRoId === row.dataset.roId ? "" : row.dataset.roId;
    renderRos();
  });

  initAppointmentsTab({
    getDealerROs: () => dealerROs,
    getNotificationGroups: () => [],
  });
}

async function addHistoryStep(requestId, action, byName) {
  if (!requestId) return;
  const ref = doc(db, "requests", requestId);
  await updateDoc(ref, {
    history: arrayUnion({
      action,
      by: byName || "",
      at: Date.now(),
    }),
  });
}

function wireTabs() {
  liveTabButton.addEventListener("click", () => {
    currentTab = "live";
    renderTabs();
  });

  historyTabButton.addEventListener("click", () => {
    currentTab = "history";
    renderTabs();
  });
  appointmentsTabButton.addEventListener("click", () => {
    currentTab = "appointments";
    renderTabs();
  });

  rosTabButton?.addEventListener("click", () => {
    currentTab = "ros";
    renderTabs();
  });


  renderTabs();
}

function wireFilters() {
  document.querySelectorAll(".js-filter").forEach((button) => {
    button.addEventListener("click", () => {
      currentFilter = button.dataset.filter || "all";
      document.querySelectorAll(".js-filter").forEach((b) => {
        b.classList.toggle("secondary", b !== button);
      });
      render();
    });
  });
}

function renderTabs() {
  liveTabButton.classList.toggle("secondary", currentTab !== "live");
  historyTabButton.classList.toggle("secondary", currentTab !== "history");
  appointmentsTabButton.classList.toggle("secondary", currentTab !== "appointments");
  rosTabButton?.classList.toggle("secondary", currentTab !== "ros");

  liveSection.classList.toggle("hidden", currentTab !== "live");
  historySection.classList.toggle("hidden", currentTab !== "history");
  appointmentsSection.classList.toggle("hidden", currentTab !== "appointments");
  rosSection?.classList.toggle("hidden", currentTab !== "ros");

  if (currentTab === "appointments") {
    syncAppointmentsTabContext({
      ros: dealerROs,
      groups: [],
    });
  }

  render();
}

function render() {
  if (currentTab === "live") {
    renderLive();
  } else if (currentTab === "history") {
    renderHistory();
  } else if (currentTab === "ros") {
    renderRos();
  }
}

function renderRos() {
  if (!rosTableBody) return;

  const search = String(rosQuery || "").replace(/\s+/g, "").toUpperCase();
  let rows = dealerROs.filter((ro) => {
    if (!search) return true;
    const vin = String(ro.vin || "").replace(/\s+/g, "").toUpperCase();
    const hay = [
      ro.tagNumber,
      ro.roNumber,
      vin,
      ro.vinLast8,
    ]
      .join(" ")
      .replace(/\s+/g, "")
      .toUpperCase();
    return hay.includes(search);
  });

  if (expandedRoId) {
    const picked = dealerROs.find((ro) => ro.id === expandedRoId);
    rows = picked ? [picked] : [];
  }

  rows.sort((a, b) => {
    const av = rosSortValue(a, rosSortKey);
    const bv = rosSortValue(b, rosSortKey);
    return av < bv ? -rosSortDir : av > bv ? rosSortDir : 0;
  });

  const head = rosSection?.querySelector("thead");
  if (head) head.style.display = expandedRoId ? "none" : "";

  if (!rows.length) {
    rosTableBody.innerHTML = `<tr><td colspan="6">No repair orders.</td></tr>`;
    return;
  }

  rosTableBody.innerHTML = rows.map(renderRosRow).join("");
}

function rosSortValue(ro, key) {
  if (key === "ro") return String(ro.roNumber || "").toUpperCase();
  if (key === "vehicle") return [ro.year, ro.make, ro.model].filter(Boolean).join(" ").toUpperCase();
  if (key === "location") return String(ro.currentLocation || "").toUpperCase();
  if (key === "advisor") return String(ro.advisorName || "").toUpperCase();
  return String(ro.tagNumber || "").toUpperCase();
}

function openRequestForRO(ro) {
  return dealerRequests.find((request) => {
    if (!isOpenLive(request)) return false;
    return (
      (ro.id && request.roId === ro.id) ||
      (ro.roNumber && request.roNumber === ro.roNumber) ||
      (ro.tagNumber && request.tagNumber === ro.tagNumber)
    );
  });
}

function renderRosRow(ro) {
  const open = openRequestForRO(ro);
  const vehicle = [ro.year, ro.make, ro.model].filter(Boolean).join(" ");
  const expanded = expandedRoId === ro.id;
  const actions = expanded
    ? requestTypes
        .filter((type) => type.targetGroupId && type.active !== false)
        .map((type) => {
          const label = escapeHtml(type.name || type.requestType || "Send");
          return `<button type="button" class="small-button js-send-request" data-ro-id="${escapeHtml(ro.id)}" data-type-id="${escapeHtml(type.id)}" ${open ? "disabled" : ""} style="display:block;width:100%;margin:0 0 8px;text-align:left">${label}</button>`;
        })
        .join("")
    : "";

  return `
    <tr data-ro-id="${escapeHtml(ro.id)}" style="cursor:pointer;${expanded ? "background:#e8f0fe;" : ""}">
      <td>${escapeHtml(ro.tagNumber || "")}</td>
      <td>${escapeHtml(ro.roNumber || "")}</td>
      <td>${escapeHtml(vehicle)}</td>
      <td>${escapeHtml(ro.currentLocation || "")}</td>
      <td>${escapeHtml(ro.advisorName || "")}</td>
      <td>${escapeHtml(open ? (open.title || open.requestType || "Open") : "")}</td>
    </tr>
    ${expanded ? `<tr><td colspan="6" style="background:#f8fafc;padding:10px 16px;">${actions}</td></tr>` : ""}
  `;
}

async function sendDispatchRequest(ro, type) {
  const open = openRequestForRO(ro);
  if (open) {
    throw new Error(
      `This RO already has an active request: ${open.title || open.requestType || "Request"}.`,
    );
  }

  const tag = String(ro.tagNumber || "").trim();
  await createRequest({
    roId: ro.id || "",
    roNumber: String(ro.roNumber || "").trim(),
    tagNumber: tag,
    vinLast8: ro.vinLast8 || "",
    requestType: type.requestType,
    sourceModule: "dispatch",
    targetGroupId: type.targetGroupId,
    targetGroupName: type.targetGroupName || "",
    title: type.name || type.requestType,
    message: `Tag ${tag} — ${type.name || type.requestType}`,
    route: type.route || "/pages/move-locate/move-locate-simple.html",
    routeParams: { tagNumber: tag },
    customerName: ro.customerName || "",
    vehicleLabel: [ro.year, ro.make, ro.model].filter(Boolean).join(" "),
  });
}


function renderLive() {
  let requests = dealerRequests.filter(isOpenLive);

  if (currentFilter === "unclaimed") {
    requests = requests.filter((r) => !getOwner(r));
  } else if (currentFilter === "overdue") {
    requests = requests.filter(isOverdue);
  }

  const rows = requests.map(renderLiveRow);

  if (!rows.length) {
    liveTableBody.innerHTML = `<tr><td colspan="7">No live requests.</td></tr>`;
    return;
  }

  liveTableBody.innerHTML = rows.join("");
}

function lastActivity(request) {
  const steps = [];

  if (request.createdAtMs) {
    steps.push({
      at: request.createdAtMs,
      text: `Created by ${request.requestedByName || "someone"}`,
    });
  }

  if (Array.isArray(request.history)) {
    request.history.forEach((step) => {
      const action = String(step.action || "").trim();
      const by = String(step.by || "").trim();
      if (!action) return;
      steps.push({
        at: step.at || 0,
        text: by ? `${action} by ${by}` : action,
      });
    });
  }

  if (!steps.length) return "";
  steps.sort((a, b) => (b.at || 0) - (a.at || 0));
  const latest = steps[0];
  const time = latest.at
    ? new Date(latest.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "";
  return time ? `${latest.text} · ${time}` : latest.text;
}

function takenAt(request) {
  const opened = Array.isArray(request.history)
    ? request.history.filter((step) => String(step.action || "").toLowerCase() === "opened")
    : [];
  if (opened.length) {
    return Math.max(...opened.map((step) => Number(step.at || 0)));
  }
  return request.startedAtMs || request.openedAtMs || 0;
}

function formatClock(ms) {
  if (!ms) return "";
  return new Date(Number(ms)).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
}

function diagnosisButton(kind, id) {
  if (!canAccessModule("dispatch")) {
    return "";
  }

  return `<button type="button" class="small-button secondary js-diagnosis" data-kind="${escapeHtml(kind)}" data-id="${escapeHtml(id)}">Send for diagnosis</button>`;
}

function renderMoveRow(ro) {
  return `
    <tr data-id="move-${escapeHtml(ro.id)}">
      <td>${escapeHtml(ro.tagNumber || "")}${ro.roNumber ? ` · ${escapeHtml(ro.roNumber)}` : ""}</td>
      <td>Move</td>
      <td>${escapeHtml(ro.moveStartedBy || "")}${recordWhen(ro) ? ` · ${escapeHtml(recordWhen(ro))}` : ""}</td>
      <td>Moving</td>
      <td>Stuck in a move</td>
      <td>Moving</td>
      <td>${diagnosisButton("move", ro.id)}</td>
    </tr>
  `;
}

function recordWhen(row = {}) {
  const ms = Number(row.createdAtMs || row.moveStartedAt || row.updatedAtMs || 0);
  if (ms) return formatDateTime(ms);
  const stamp = row.createdAt;
  if (stamp && typeof stamp.toMillis === "function") return formatDateTime(stamp.toMillis());
  if (stamp && typeof stamp.seconds === "number") return formatDateTime(stamp.seconds * 1000);
  return "";
}

function renderAlertRow(notification) {
  const tag = notification.relatedTagNumber || notification.routeParams?.tagNumber || "";
  const roNumber = notification.relatedRoNumber || notification.routeParams?.roNumber || "";
  const title = notification.title || notification.eventType || "Alert";
  const when = recordWhen(notification);

  return `
    <tr data-id="alert-${escapeHtml(notification.id)}">
      <td>${escapeHtml(tag)}${roNumber ? ` · ${escapeHtml(roNumber)}` : ""}</td>
      <td>Alert · ${escapeHtml(title)}</td>
      <td>${escapeHtml(notification.createdByName || notification.requestedByName || "")}${when ? ` · ${escapeHtml(when)}` : ""}</td>
      <td>${escapeHtml(notification.openedByName || notification.status || "")}</td>
      <td>${escapeHtml(notification.message || "")}</td>
      <td>${escapeHtml(notification.status || "active")}</td>
      <td>${diagnosisButton("alert", notification.id)}</td>
    </tr>
  `;
}

function isOpenAlert(notification = {}) {
  const status = String(notification.status || "").toLowerCase();
  return status === "active" || status === "in_progress" || status === "open";
}

function renderLiveRow(request) {
  const owner = getOwner(request);
  const overdue = isOverdue(request);
  const rowClass = overdue
    ? "dispatch-row-overdue"
    : owner
      ? "dispatch-row-progress"
      : "dispatch-row-unclaimed";

  const expanded = expandedRequestId === request.id;
  const historyHtml = expanded ? renderRequestHistory(request) : "";

  return `
    <tr class="${rowClass}" data-id="${escapeHtml(request.id)}">
      <td>${escapeHtml(request.tagNumber || "")}${request.roNumber ? ` · ${escapeHtml(request.roNumber)}` : ""}</td>
      <td>${escapeHtml(request.title || request.requestType || "")}</td>
      <td>${escapeHtml(request.requestedByName || "")}${recordWhen(request) ? ` · ${escapeHtml(recordWhen(request))}` : ""}</td>
      <td>${escapeHtml(owner || "Unclaimed")}${takenAt(request) ? ` · ${escapeHtml(formatClock(takenAt(request)))}` : ""}</td>
      <td>${escapeHtml(lastActivity(request))}</td>
      <td>${escapeHtml(statusLabel(request, overdue))}</td>
      <td>
        <button type="button" class="small-button js-force-finish" data-id="${escapeHtml(request.id)}">Force Finish</button>
        <button type="button" class="small-button secondary js-cancel" data-id="${escapeHtml(request.id)}">Remove Request</button>
        ${diagnosisButton("request", request.id)}
      </td>
    </tr>
    ${historyHtml}
  `;
}

function renderRequestHistory(request) {
  const steps = [];

  if (request.createdAtMs) {
    steps.push({
      at: request.createdAtMs,
      text:
        "Created by " +
        escapeHtml(request.requestedByName || "someone") +
        " at " +
        escapeHtml(formatDateTime(request.createdAtMs)),
    });
  }

  if (request.cancelledAtMs || request.cancelledByName) {
    steps.push({
      at: request.cancelledAtMs || 0,
      text:
        "Cancelled by " +
        escapeHtml(request.cancelledByName || "") +
        " at " +
        escapeHtml(formatDateTime(request.cancelledAtMs)),
    });
  }
  if (request.reopenedAtMs || request.reopenedByName) {
    steps.push({
      at: request.reopenedAtMs || 0,
      text:
        "Sent to valets by " +
        escapeHtml(request.reopenedByName || "Dispatch") +
        " at " +
        escapeHtml(formatDateTime(request.reopenedAtMs)) +
        " (marked overdue)",
    });
  }

  if (Array.isArray(request.history)) {
    request.history.forEach((step) => {
      steps.push({
        at: step.at || 0,
        text:
          escapeHtml(step.action || "") +
          " — " +
          escapeHtml(step.by || "") +
          " — " +
          escapeHtml(formatDateTime(step.at)),
      });
    });
  }

  steps.sort((a, b) => (a.at || 0) - (b.at || 0));

  if (!steps.length) {
    steps.push({ at: 0, text: "No history yet." });
  }

  return (
    '<tr class="dispatch-history-row">' +
    '<td colspan="6" class="dispatch-history-panel">' +
    steps.map((s) => '<div class="step">' + s.text + "</div>").join("") +
    "</td></tr>"
  );
}

function renderHistory() {
  let rows = dealerRequests.filter(
    (r) =>
      r.status === REQUEST_STATUS.COMPLETED ||
      r.status === REQUEST_STATUS.CANCELLED,
  );

  const start = historyDayMs;
  const end = historyDayMs + 24 * 60 * 60 * 1000 - 1;

  rows = rows.filter((r) => {
    const t = r.completedAtMs || r.cancelledAtMs || r.createdAtMs || 0;
    return t >= start && t <= end;
  });

  if (!rows.length) {
    historyTableBody.innerHTML = `<tr><td colspan="7">No history for this day.</td></tr>`;
    return;
  }

  const groups = new Map();
  rows.forEach((request) => {
    const key = String(request.tagNumber || request.roNumber || request.id).trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(request);
  });

  const ordered = [...groups.entries()].sort((a, b) => {
    const aTime = Math.max(...a[1].map(historyTime));
    const bTime = Math.max(...b[1].map(historyTime));
    return bTime - aTime;
  });

  historyTableBody.innerHTML = ordered.map(([key, list]) => renderHistoryGroup(key, list)).join("");
}

function historyTime(request) {
  return Number(request.completedAtMs || request.cancelledAtMs || request.createdAtMs || 0);
}

function startOfToday() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function updateHistoryDayButton() {
  if (!historyDayLabel) return;
  const today = startOfToday();
  historyDayLabel.textContent =
    historyDayMs === today ? "Today" : formatDateOnly(historyDayMs);
}

function formatDateOnly(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return d.getMonth() + 1 + "/" + d.getDate() + "/" + d.getFullYear();
}

function renderHistoryGroup(key, list) {
  const newest = [...list].sort((a, b) => historyTime(b) - historyTime(a))[0];
  const expanded = expandedHistoryKey === key;
  const ro = newest.roNumber || list.find((r) => r.roNumber)?.roNumber || "";
  const requestedBy = uniqueText(list, (request) => request.requestedByName);
  const finishedBy = uniqueText(list, finishedName);
  const status = uniqueText(list, statusLabel);
  const action = list.length === 1
    ? `<button type="button" class="small-button secondary js-unfinish" data-id="${escapeHtml(newest.id)}">Send to Valets</button>`
    : "";

  const rows = expanded
    ? [...list]
        .sort((a, b) => historyTime(b) - historyTime(a))
        .map((request, index) => renderHistoryRequestRow(request, index > 0))
        .join("")
    : "";

  return `
    <tr data-history-key="${escapeHtml(key)}" style="cursor:pointer;">
      <td>${escapeHtml(key)}<br><small>${escapeHtml(ro)}</small></td>
      <td>
        ${list.length} request${list.length === 1 ? "" : "s"}
        <div style="color:#475569; font-size:13px; margin-top:2px;">${escapeHtml(lastActivity(newest))}</div>
      </td>
      <td>${escapeHtml(requestedBy)}</td>
      <td>${escapeHtml(finishedBy)}</td>
      <td>${escapeHtml(formatDateTime(historyTime(newest)))}</td>
      <td>${escapeHtml(status)}</td>
      <td>${action}</td>
    </tr>
    ${rows}
  `;
}

function renderHistoryRequestRow(request, withBreak) {
  const open = expandedRequestId === request.id;
  const steps = open ? buildHistorySteps(request) : [];
  const border = withBreak ? "border-top:2px solid #1e40af;" : "";

  return `
    <tr data-id="${escapeHtml(request.id)}" style="cursor:pointer; background:#f8fafc; ${border}">
      <td></td>
      <td>
        ${escapeHtml(request.title || request.requestType || "")}
        <div style="color:#475569; font-size:13px; margin-top:2px;">${escapeHtml(lastActivity(request))}</div>
      </td>
      <td>${escapeHtml(request.requestedByName || "")}</td>
      <td>${escapeHtml(request.completedByName || request.cancelledByName || "")}</td>
      <td>${escapeHtml(formatDateTime(request.completedAtMs || request.cancelledAtMs))}</td>
      <td>${escapeHtml(request.status ? statusLabel(request) : "")}</td>
      <td>
        <button type="button" class="small-button secondary js-unfinish" data-id="${escapeHtml(request.id)}">Send to Valets</button>
      </td>
    </tr>
    ${open
      ? `<tr><td colspan="7" style="background:#f8fafc; padding:8px 16px 14px 32px;">${steps.map((step) => `<div class="step">${step}</div>`).join("")}</td></tr>`
      : ""}
  `;
}

function buildHistorySteps(request) {
  const steps = [];

  if (request.createdAtMs) {
    steps.push({
      at: request.createdAtMs,
      text:
        "Created by " +
        escapeHtml(request.requestedByName || "someone") +
        " at " +
        escapeHtml(formatDateTime(request.createdAtMs)),
    });
  }

  if (request.cancelledAtMs || request.cancelledByName) {
    steps.push({
      at: request.cancelledAtMs || 0,
      text:
        "Cancelled by " +
        escapeHtml(request.cancelledByName || "") +
        " at " +
        escapeHtml(formatDateTime(request.cancelledAtMs)),
    });
  }

  if (request.reopenedAtMs || request.reopenedByName) {
    steps.push({
      at: request.reopenedAtMs || 0,
      text:
        "Sent to valets by " +
        escapeHtml(request.reopenedByName || "Dispatch") +
        " at " +
        escapeHtml(formatDateTime(request.reopenedAtMs)),
    });
  }

  if (Array.isArray(request.history)) {
    request.history.forEach((step) => {
      steps.push({
        at: step.at || 0,
        text:
          escapeHtml(step.action || "") +
          " — " +
          escapeHtml(step.by || "") +
          " — " +
          escapeHtml(formatDateTime(step.at)),
      });
    });
  }

  steps.sort((a, b) => (a.at || 0) - (b.at || 0));
  if (!steps.length) steps.push({ at: 0, text: "No history yet." });
  return steps.map((step) => step.text);
}

function finishedName(request = {}) {
  return request.completedByName || request.cancelledByName || request.forceFinishedByName || "";
}

function statusLabel(request = {}, overdue = false) {
  if (overdue && request.status !== REQUEST_STATUS.COMPLETED && request.status !== REQUEST_STATUS.CANCELLED) {
    return "Overdue";
  }
  const status = String(request.status || "").toLowerCase();
  if (request.forceFinished || status === REQUEST_STATUS.COMPLETED) return "Finished";
  if (status === REQUEST_STATUS.CANCELLED) return "Cancelled";
  if (status === REQUEST_STATUS.IN_PROGRESS) return "In Progress";
  if (status === REQUEST_STATUS.ACTIVE || status === "open") return "Waiting";
  return request.status || "";
}

function uniqueText(list, getValue) {
  const values = [];
  list.forEach((item) => {
    const value = String(getValue(item) || "").trim();
    if (value && !values.includes(value)) values.push(value);
  });
  return values.join(", ");
}

function isOpenLive(request = {}) {
  if (request.status === REQUEST_STATUS.CANCELLED) return false;
  if (request.status === REQUEST_STATUS.COMPLETED) return false;
  const type = String(request.requestType || "").toLowerCase();
  if (type === "waiting_for_loaner") return false;
  return true;
}

function getOwner(request = {}) {
  if (request.openedByName) return request.openedByName;
  if (request.startedByName) return request.startedByName;

  const notifId = request.notificationRequestId;
  if (!notifId) return "";

  const notif = dealerNotifications.find((n) => n.id === notifId);
  return notif?.openedByName || "";
}

function isAdvisorRequest(request = {}) {
  const by = String(request.requestedByRole || request.requestedByName || "").toLowerCase();
  return by.includes("advisor");
}

function isOverdue(request = {}) {
  return Boolean(request.overdue || request.reopened);
}

function formatAge(ms) {
  if (!ms) return "";
  const minutes = Math.floor((Date.now() - Number(ms)) / 60000);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function formatDateTime(ms) {
  if (!ms) return "";
  try {
    return new Date(Number(ms)).toLocaleString();
  } catch {
    return "";
  }
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .split('"').join("&quot;");
}