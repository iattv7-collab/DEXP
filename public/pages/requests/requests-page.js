// public/pages/requests/requests-page.js
// Requests page for creating and tracking dealer requests.

import { protectRoute } from "/js/core/router.js";
import { getSession } from "/js/core/session.js";
import { renderAppHeader } from "/js/shared/app-header.js";

import { getNotificationGroups } from "/js/services/firestore/notification-groups-service.js";

import {
  cancelRequest,
  createRequest,
  REQUEST_STATUS,
  watchDealerRequests,
} from "/js/services/firestore/requests-service.js";

import {
  findActiveROByNumber,
  findActiveROByTag,
  getDealerLocationActivities,
} from "/js/services/firestore/ros-service.js";

import { watchDealerNotifications } from "/js/services/firestore/notification-requests-service.js";
import { getActiveRequestTypes } from "/js/services/firestore/request-types-service.js";
import { getPickupSettings } from "/js/services/firestore/pickup-settings-service.js";
import { getActiveLocations } from "/js/services/firestore/locations-service.js";

protectRoute();

const requestRoNumberInput = document.getElementById("requestRoNumberInput");
const requestTagNumberInput = document.getElementById("requestTagNumberInput");
const requestMessageInput = document.getElementById("requestMessageInput");
const requestFormMessage = document.getElementById("requestFormMessage");

const searchRequestVehicleButton = document.getElementById(
  "searchRequestVehicleButton",
);

const requestVehicleSummary = document.getElementById("requestVehicleSummary");
const requestCreateControls = document.getElementById("requestCreateControls");
const requestTypeSelect = document.getElementById("requestTypeSelect");
const createRequestButton = document.getElementById("createRequestButton");
const requestCreateBackButton = document.getElementById("requestCreateBackButton");
const requestSearchBlock = document.getElementById("requestSearchBlock");
const requestSearchBackButton = document.getElementById("requestSearchBackButton");
const requestFoundBackRow = document.getElementById("requestFoundBackRow");
const requestFoundBackButton = document.getElementById("requestFoundBackButton");

const myRequestsToggleButton = document.getElementById(
  "myRequestsToggleButton",
);

const allRequestsToggleButton = document.getElementById(
  "allRequestsToggleButton",
);

const requestsTableBody = document.getElementById("requestsTableBody");
const requestsTrackerTabButton = document.getElementById(
  "requestsTrackerTabButton",
);
const requestsHistoryTabButton = document.getElementById(
  "requestsHistoryTabButton",
);
const requestsTrackerSection = document.getElementById(
  "requestsTrackerSection",
);
const requestsHistorySection = document.getElementById(
  "requestsHistorySection",
);
const requestsHistoryDateInput = document.getElementById(
  "requestsHistoryDateInput",
);
const requestsHistorySearchInput = document.getElementById(
  "requestsHistorySearchInput",
);
const requestsHistoryTableBody = document.getElementById(
  "requestsHistoryTableBody",
);
const requestsCreateSection = document.getElementById(
  "requestsCreateSection",
);
const requestsHistoryBackButton = document.getElementById(
  "requestsHistoryBackButton",
);

let notificationGroups = [];
let dealerNotifications = [];
let dealerRequests = [];
let requestTypes = [];
let selectedRequestRO = null;
let requestViewMode = "my";
let requestsTab = "tracker";
let locationActivities = [];

let unsubscribeDealerRequests = null;
let unsubscribeDealerNotifications = null;

let requestsPageInitialized = false;

function safeInitRequestsPage() {
  if (requestsPageInitialized) {
    return;
  }
  requestsPageInitialized = true;
  initializeRequestsPage();
}

window.addEventListener("dexp-session-ready", () => {
  safeInitRequestsPage();
});

if (getSession()) {
  safeInitRequestsPage();
}

async function initializeRequestsPage() {
  const session = getSession();

  if (!session) {
    return;
  }

  renderAppHeader({
    title: "Requests",
    showHome: true,
  });

  notificationGroups = await getNotificationGroups();
  requestTypes = await getActiveRequestTypes();

  populateRequestTypeSelect();
  wireRequestForm();
  wireViewToggle();
  wireRequestsTabs();
  listenToRequests();
}

function wireRequestForm() {
  searchRequestVehicleButton?.addEventListener("click", async () => {
    await handleSearchRequestVehicle();
  });

  createRequestButton?.addEventListener("click", async () => {
    await handleCreateSelectedRequest();
  });

  requestSearchBackButton?.addEventListener("click", () => {
    window.location.href = "/pages/dashboard/index.html";
  });

  requestCreateBackButton?.addEventListener("click", () => {
    selectedRequestRO = null;
    if (requestRoNumberInput) requestRoNumberInput.value = "";
    if (requestTagNumberInput) requestTagNumberInput.value = "";
    if (requestMessageInput) requestMessageInput.value = "";
    if (requestTypeSelect) requestTypeSelect.value = "";
    requestVehicleSummary?.classList.add("hidden");
    if (requestVehicleSummary) requestVehicleSummary.innerHTML = "";
    requestCreateControls?.classList.add("hidden");
    requestFoundBackRow?.classList.add("hidden");
    requestSearchBlock?.classList.remove("hidden");
    setFormMessage("");
    requestTagNumberInput?.focus();
  });

  requestFoundBackButton?.addEventListener("click", () => {
    requestCreateBackButton?.click();
  });
}

function populateRequestTypeSelect() {
  requestTypeSelect.innerHTML = `
    <option value="">Select request type...</option>
  `;

  requestTypes.filter(isValetFacingRequestType).forEach((requestType) => {
    const option = document.createElement("option");

    option.value = requestType.id;
    option.textContent = requestType.name || requestType.requestType || "";

    requestTypeSelect.appendChild(option);
  });
}

function wireViewToggle() {
  myRequestsToggleButton?.addEventListener("click", () => {
    requestViewMode = "my";
    updateToggleButtons();
    renderRequestsTable();
  });

  allRequestsToggleButton?.addEventListener("click", () => {
    requestViewMode = "all";
    updateToggleButtons();
    renderRequestsTable();
  });

  updateToggleButtons();
}

function wireRequestsTabs() {
  if (requestsHistoryDateInput && !requestsHistoryDateInput.value) {
    requestsHistoryDateInput.value = toDateInputValue(new Date());
  }

  requestsTrackerTabButton?.addEventListener("click", () => {
    requestsTab = "tracker";
    updateRequestsTabs();
    renderRequestsTable();
  });

  requestsHistoryTabButton?.addEventListener("click", async () => {
    requestsTab = "history";
    updateRequestsTabs();
    await loadLocationActivities();
    renderHistoryTable();
  });

  requestsHistoryDateInput?.addEventListener("change", () => {
    renderHistoryTable();
  });

  requestsHistorySearchInput?.addEventListener("input", () => {
    renderHistoryTable();
  });

  requestsHistoryBackButton?.addEventListener("click", () => {
    clearHistorySearch();
    requestsTab = "tracker";
    updateRequestsTabs();
    renderRequestsTable();
  });

  requestRoNumberInput?.addEventListener("input", clearHistorySearch);
  requestTagNumberInput?.addEventListener("input", clearHistorySearch);

  updateRequestsTabs();
}

function clearHistorySearch() {
  if (requestsHistorySearchInput) {
    requestsHistorySearchInput.value = "";
  }

  if (requestsHistoryTableBody && requestsTab !== "history") {
    requestsHistoryTableBody.innerHTML = `
      <tr>
        <td colspan="7">Pick a day.</td>
      </tr>
    `;
  }

  if (requestsTab === "history") {
    renderHistoryTable();
  }
}

function updateRequestsTabs() {
  const onTracker = requestsTab === "tracker";

  requestsTrackerTabButton?.classList.toggle("secondary", !onTracker);
  requestsHistoryTabButton?.classList.toggle("secondary", onTracker);
  requestsTrackerSection?.classList.toggle("hidden", !onTracker);
  requestsHistorySection?.classList.toggle("hidden", onTracker);
  requestsCreateSection?.classList.toggle("hidden", !onTracker);
}

async function loadLocationActivities() {
  try {
    locationActivities = await getDealerLocationActivities();
  } catch (error) {
    console.error(error);
    locationActivities = [];
  }
}

function updateToggleButtons() {
  myRequestsToggleButton.classList.toggle(
    "secondary",
    requestViewMode !== "my",
  );
  allRequestsToggleButton.classList.toggle(
    "secondary",
    requestViewMode !== "all",
  );
}

async function handleSearchRequestVehicle() {
  setFormMessage("");

  selectedRequestRO = null;
  requestVehicleSummary.classList.add("hidden");
  requestVehicleSummary.innerHTML = "";
  requestCreateControls.classList.add("hidden");
  requestFoundBackRow?.classList.add("hidden");

  const roNumber = requestRoNumberInput.value.trim();
  const tagNumber = requestTagNumberInput.value.trim();

  if (!roNumber && !tagNumber) {
    setFormMessage("Enter an RO number or tag number.", "fail");
    return;
  }

  const ro = await findMatchingRO({
    roNumber,
    tagNumber,
  });

  if (!ro) {
    setFormMessage("No RO found for that RO/tag.", "fail");
    return;
  }

  selectedRequestRO = ro;

  if (String(ro.status || "").toLowerCase() === "archived") {
    const where = String(ro.currentLocation || "").trim();
    requestVehicleSummary?.classList.add("hidden");
    if (requestVehicleSummary) requestVehicleSummary.innerHTML = "";
    requestSearchBlock?.classList.add("hidden");
    requestCreateControls.classList.add("hidden");
    requestFoundBackRow?.classList.remove("hidden");
    setFormMessage(
      where
        ? `This car was picked up. Last location: ${where}.`
        : "This car was picked up.",
      "fail",
    );
    return;
  }

  const openRequest = findOpenRequestForRO(ro);

  renderRequestVehicleSummary(ro, openRequest);
  requestSearchBlock?.classList.add("hidden");

  if (ro.moveStatus === "moving" || openRequest) {
    requestCreateControls.classList.add("hidden");
    requestFoundBackRow?.classList.remove("hidden");
    return;
  }

  requestFoundBackRow?.classList.add("hidden");
  requestCreateControls.classList.remove("hidden");
}

function normLoc(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ");
}

async function getRequestDestination(requestType) {
  if (requestType?.useForPickup === true) {
    const settings = await getPickupSettings();
    return {
      label: settings.destinationLabel || "",
      area: settings.destinationArea || "",
    };
  }

  const rawName = String(requestType?.name || "");
  const phrase = normLoc(rawName.replace(/^.*\bto\s+/i, ""));
  const locations = await getActiveLocations();

  const scored = locations
    .map((loc) => {
      const label = normLoc(loc.label || "");
      if (!label || label.length < 3 || !phrase) return null;
      if (label === phrase) return { loc, score: 100 };
      if (phrase.includes(label)) return { loc, score: 50 + label.length };
      if (label.includes(phrase)) return { loc, score: 40 + phrase.length };
      return null;
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);

  const match = scored[0]?.loc;
  if (!match) return { label: "", area: "" };
  return { label: match.label || "", area: "" };
}

function isAlreadyAtDestination(ro, dest) {
  const loc = normLoc(ro?.currentLocation || ro?.location || "");
  const label = normLoc(dest?.label || "");
  if (!label || !loc) return false;
  return loc === label;
}

async function handleCreateSelectedRequest() {
  try {
    setFormMessage("");

    if (!selectedRequestRO) {
      setFormMessage("Search and select a vehicle first.", "fail");
      return;
    }

    const requestTypeId = requestTypeSelect.value;
    const selectedRequestType = requestTypes.find(
      (item) => item.id === requestTypeId,
    );

    if (!selectedRequestType) {
      setFormMessage("Select request type.", "fail");
      return;
    }

    const openRequest = findOpenRequestForRO(selectedRequestRO);

    if (selectedRequestRO.moveStatus === "moving" || openRequest) {
      renderRequestVehicleSummary(selectedRequestRO, openRequest);
      requestCreateControls.classList.add("hidden");
      return;
    }

    const finalRoNumber = selectedRequestRO.roNumber || "";
    const finalTagNumber = selectedRequestRO.tagNumber || "";
    const customMessage = requestMessageInput.value.trim();

    const isPickupType = selectedRequestType.useForPickup === true;
    const washStatus = String(selectedRequestRO.washStatus || "").toLowerCase();
    const isWashed = washStatus === "washed";
    const ACTIVE_WASH = ["queued", "pending", "rewash_requested", "washing"];
    const isWashType =
      String(selectedRequestType.name || "").toLowerCase().includes("wash") ||
      String(selectedRequestType.requestType || "").toLowerCase().includes("wash");

    if (isWashType && ACTIVE_WASH.includes(washStatus)) {
      setFormMessage("This ticket is already in the Wash queue.", "fail");
      return;
    }

    const dest = await getRequestDestination(selectedRequestType);
    if (isAlreadyAtDestination(selectedRequestRO, dest)) {
      const where = dest.label || dest.area || "that location";
      setFormMessage(`Car is already at ${where}.`, "fail");
      return;
    }

    if (isPickupType && !isWashed) {
      const continueAnyway = confirm(
        "Car not washed. Continue with pickup?",
      );

      if (!continueAnyway) {
        return;
      }
    }

    if (createRequestButton) {
      createRequestButton.disabled = true;
      createRequestButton.innerHTML = `<span class="dexp-spinner"></span> Saving…`;
    }

    await createRequest({
      roId: selectedRequestRO.id || "",
      roNumber: finalRoNumber,
      tagNumber: finalTagNumber,
      vinLast8: selectedRequestRO.vinLast8 || "",

      requestType: selectedRequestType.requestType,
      sourceModule: "requests",

      targetGroupId: selectedRequestType.targetGroupId,
      targetGroupName: selectedRequestType.targetGroupName,

      title: selectedRequestType.name,

      message:
        customMessage ||
        `RO ${finalRoNumber || "N/A"} • Tag ${finalTagNumber || "N/A"}`,

      route: "/pages/move-locate/move-locate-simple.html",

      routeParams: {
        tagNumber: finalTagNumber,
        requestId: "",
      },
    });

    requestRoNumberInput.value = "";
    requestTagNumberInput.value = "";
    requestMessageInput.value = "";
    requestTypeSelect.value = "";
    selectedRequestRO = null;

    requestVehicleSummary.classList.add("hidden");
    requestVehicleSummary.innerHTML = "";
    requestCreateControls.classList.add("hidden");
    requestSearchBlock?.classList.remove("hidden");

    requestViewMode = "my";
    updateToggleButtons();

    setFormMessage("Request created.", "ok");
  } catch (error) {
    console.error(error);
    setFormMessage(error.message || "Failed to create request.", "fail");
    if (createRequestButton) {
      createRequestButton.disabled = false;
      createRequestButton.textContent = "Create Request";
    }
  }
}

async function handleCreatePresetRequest(preset) {
  try {
    setFormMessage("");

    const roNumber = requestRoNumberInput.value.trim();
    const tagNumber = requestTagNumberInput.value.trim();
    const customMessage = requestMessageInput.value.trim();

    if (!roNumber && !tagNumber) {
      setFormMessage("Enter an RO number or tag number.");
      return;
    }

    const ro = await findMatchingRO({
      roNumber,
      tagNumber,
    });

    if (!ro) {
      setFormMessage("No active RO found for that RO/tag.");
      return;
    }

    const targetGroup = findTargetGroupByName(preset.targetGroupName);

    if (!targetGroup) {
      setFormMessage(
        `Target group "${preset.targetGroupName}" was not found. Check Notification Groups.`,
      );
      return;
    }

    const finalRoNumber = ro.roNumber || roNumber || "";
    const finalTagNumber = ro.tagNumber || tagNumber || "";

    await createRequest({
      roId: ro.id || "",
      roNumber: finalRoNumber,
      tagNumber: finalTagNumber,
      vinLast8: ro.vinLast8 || "",

      requestType: preset.requestType,
      sourceModule: "requests",

      targetGroupId: targetGroup.id,
      targetGroupName: targetGroup.name,

      title: preset.title,

      message:
        customMessage ||
        `${preset.defaultMessage} RO ${finalRoNumber || "N/A"} Tag ${finalTagNumber || "N/A"}.`,

      route: "/pages/move-locate/move-locate-simple.html",

      routeParams: {
        tagNumber: finalTagNumber,
      },
    });

    requestRoNumberInput.value = "";
    requestTagNumberInput.value = "";
    requestMessageInput.value = "";

    requestViewMode = "my";
    updateToggleButtons();

    setFormMessage("Request created.");
  } catch (error) {
    console.error(error);
    setFormMessage(error.message || "Failed to create request.");
  }
}

function renderRequestVehicleSummary(ro = {}, openRequest = null) {
  const isMoving = ro.moveStatus === "moving";
  const hasOpenRequest = Boolean(openRequest);

  requestVehicleSummary.classList.remove("hidden");

  requestVehicleSummary.innerHTML = `
    <div>
      <strong>Vehicle Found</strong>
    </div>

    <div style="margin-top:8px;">
      RO: ${escapeHtml(ro.roNumber || ro.id || "")}
      <br />
      Tag: ${escapeHtml(ro.tagNumber || "")}
      <br />
      Location: ${escapeHtml(ro.currentLocation || "Not set")}
      <br />
      
      Status:
      ${isMoving
      ? `<span
               style="
                 color:#b00020;
                 font-weight:700;
               "
             >
               Currently moving by ${escapeHtml(
        ro.moveStartedBy || "another user",
      )}
             </span>`
      : hasOpenRequest
        ? `<span
           style="
             color:#b00020;
             font-weight:700;
           "
         >
           Request already active: ${escapeHtml(
          openRequest.title || openRequest.requestType || "Request",
        )}
         </span>`
        : "Available"
    }
    </div>

    ${isMoving
      ? `
    <div
      style="
        margin-top:10px;
        padding:8px 12px;
        border:1px solid #b00020;
        background:#fff4f4;
        color:#b00020;
        font-weight:700;
        border-radius:6px;
     "
   >
     Vehicle is currently being moved. Complete the move before creating another request.
   </div>
        `
      : ""
    }

    ${hasOpenRequest
      ? `
          <div 
            style="
              margin-top:10px;
              padding:8px 12px;
              border:1px solid #b00020;
              background:#fff4f4;
              color:#b00020;
              font-weight:700;
              border-radius:6px;
            "
          >
            An active request already exists for this vehicle. Complete or cancel it before creating another request.
          </div>
        `
      : ""
    }
  `;
}

function findOpenRequestForRO(ro = {}) {
  return dealerRequests.find((request) => {
    const isOpen =
      request.status === REQUEST_STATUS.ACTIVE ||
      request.status === REQUEST_STATUS.IN_PROGRESS;

    if (!isOpen) {
      return false;
    }

    return (
      (ro.id && request.roId === ro.id) ||
      (ro.roNumber && request.roNumber === ro.roNumber) ||
      (ro.tagNumber && request.tagNumber === ro.tagNumber)
    );
  });
}

async function findMatchingRO({ roNumber, tagNumber }) {
  if (roNumber) {
    const ro = await findActiveROByNumber(roNumber);
    if (ro) return ro;
  }

  if (tagNumber) {
    const ro = await findActiveROByTag(tagNumber);
    if (ro) return ro;
  }

  return null;
}

function findTargetGroupByName(groupName) {
  return notificationGroups.find((group) => {
    return (
      String(group.name || "")
        .trim()
        .toLowerCase() ===
      String(groupName || "")
        .trim()
        .toLowerCase()
    );
  });
}

function setFormMessage(message, kind = "") {
  if (!requestFormMessage) return;
  requestFormMessage.textContent = message || "";
  requestFormMessage.classList.remove("ok", "fail");
  if (kind) requestFormMessage.classList.add(kind);
}

function listenToRequests() {
  if (unsubscribeDealerRequests) {
    unsubscribeDealerRequests();
  }

  if (unsubscribeDealerNotifications) {
    unsubscribeDealerNotifications();
  }

  unsubscribeDealerNotifications = watchDealerNotifications((notifications) => {
    dealerNotifications = notifications;
    renderRequestsTable();
  });

  unsubscribeDealerRequests = watchDealerRequests((requests) => {
    dealerRequests = requests;
    renderRequestsTable();
    if (requestsTab === "history") {
      renderHistoryTable();
    }
  });
}

function isLoanerWaitRequest(request = {}) {
  const type = String(request.requestType || "").toLowerCase();
  const title = String(request.title || "").toLowerCase();
  return type === "waiting_for_loaner" || title.startsWith("waiting for loaner");
}

function isValetFacingRequestType(requestType = {}) {
  const key = String(requestType.requestType || requestType.id || requestType.name || "").toLowerCase();
  const name = String(requestType.name || "").toLowerCase();
  return key !== "waiting_for_loaner" && !name.startsWith("waiting for loaner");
}

function getVisibleRequests() {
  const session = getSession();
  const closedWindowMs = 2 * 60 * 60 * 1000;
  const cutoffMs = Date.now() - closedWindowMs;

  let rows = dealerRequests.filter((request) => !isLoanerWaitRequest(request));

  rows = rows.filter((request) => {
    if (
      request.status === REQUEST_STATUS.COMPLETED ||
      request.status === REQUEST_STATUS.CANCELLED
    ) {
      const closedAtMs = Number(
        request.completedAtMs || request.cancelledAtMs || 0,
      );

      return closedAtMs >= cutoffMs;
    }

    return true;
  });

  if (requestViewMode === "my") {
    rows = rows.filter((request) => {
      return request.requestedByUid === session?.uid;
    });
  }

  return rows;
}

function renderRequestsTable() {
  const rows = getVisibleRequests();

  if (!rows.length) {
    requestsTableBody.innerHTML = `
      <tr>
        <td colspan="10">No requests found.</td>
      </tr>
    `;
    return;
  }

  requestsTableBody.innerHTML = rows.map(renderRequestRow).join("");

  requestsTableBody.querySelectorAll(".js-cancel-request").forEach((button) => {
    button.addEventListener("click", async () => {
      const requestId = button.dataset.id;
      const request = dealerRequests.find((item) => item.id === requestId);

      if (!request) {
        return;
      }

      const session = getSession();
      const isOwn = request.requestedByUid === session?.uid;
      const who = request.requestedByName || "someone else";
      const message = isOwn
        ? "Cancel this request?"
        : `This request was created by ${who}. Cancel it anyway?`;

      const confirmed = confirm(message);

      if (!confirmed) {
        return;
      }

      try {
        await cancelRequest(request);
      } catch (error) {
        console.error(error);
        const message =
          error.message || "Could not cancel request.";
        setFormMessage(message);
        window.alert(message);
      }
    });
  });
}

function renderRequestRow(request) {
  const notification = getNotificationForRequest(request);
  const canCancel = canCancelRequest(request);

  return `
    <tr>
      <td data-label="Created">${formatDateTime(request.createdAtMs)}</td>
      <td data-label="Type">${escapeHtml(request.title || request.requestType || "")}</td>
      <td data-label="RO">${escapeHtml(request.roNumber || "")}</td>
      <td data-label="Tag">${escapeHtml(request.tagNumber || "")}</td>
      <td data-label="Target">${escapeHtml(request.targetGroupName || request.targetGroupId || "")}</td>
      <td data-label="Status">${escapeHtml(formatStatus(request.status))}</td>
      <td data-label="Opened By">${escapeHtml(
    formatPersonWithTime(
      notification?.openedByName,
      notification?.openedAtMs,
    ),
  )}</td>

      <td data-label="Started By">${escapeHtml(
    formatPersonWithTime(request.startedByName, request.startedAtMs),
  )}</td>

     <td data-label="Completed By">${escapeHtml(
    formatPersonWithTime(
      request.completedByName || request.cancelledByName,
      request.completedAtMs || request.cancelledAtMs,
    ),
  )}</td>
      <td data-label="Action">
        ${canCancel
      ? `<button class="small-button secondary js-cancel-request" type="button" data-id="${request.id}">Cancel</button>`
      : ""
    }
      </td>
    </tr>
  `;
}

function getNotificationForRequest(request = {}) {
  if (!request.notificationRequestId) {
    return null;
  }

  return (
    dealerNotifications.find((notification) => {
      return notification.id === request.notificationRequestId;
    }) || null
  );
}

function canCancelRequest(request = {}) {
  const session = getSession();

  if (
    request.status === REQUEST_STATUS.COMPLETED ||
    request.status === REQUEST_STATUS.CANCELLED
  ) {
    return false;
  }

  if (request.requestedByUid === session?.uid) {
    return true;
  }

  return ["platform-admin", "admin", "manager", "dispatcher", "advisor"].includes(
    session?.role,
  );
}

function renderHistoryTable() {
  if (!requestsHistoryTableBody) {
    return;
  }

  const dayValue = requestsHistoryDateInput?.value || toDateInputValue(new Date());
  const search = String(requestsHistorySearchInput?.value || "")
    .trim()
    .toLowerCase();

  const rows = [
    ...getHistoryRequestRows(search ? "" : dayValue),
    ...getHistoryLocationRows(search ? "" : dayValue),
  ]
    .filter((row) => matchesHistorySearch(row, search))
    .sort((a, b) => b.timeMs - a.timeMs);

  if (!rows.length) {
    requestsHistoryTableBody.innerHTML = `
      <tr>
        <td colspan="7">No history for this day.</td>
      </tr>
    `;
    return;
  }

  requestsHistoryTableBody.innerHTML = rows.map(renderHistoryRow).join("");
}

function getHistoryRequestRows(dayValue) {
  return dealerRequests
    .filter((request) => !isLoanerWaitRequest(request))
    .filter((request) => {
      return (
        request.status === REQUEST_STATUS.COMPLETED ||
        request.status === REQUEST_STATUS.CANCELLED
      );
    })
    .map((request) => {
      const timeMs = Number(
        request.completedAtMs || request.cancelledAtMs || 0,
      );

      return {
        timeMs,
        source: "Request",
        what: request.title || request.requestType || "",
        ro: request.roNumber || "",
        tag: request.tagNumber || "",
        who:
          request.completedByName ||
          request.cancelledByName ||
          request.requestedByName ||
          "",
        detail: formatStatus(request.status),
      };
    })
    .filter((row) => isSameLocalDay(row.timeMs, dayValue));
}

function getHistoryLocationRows(dayValue) {
  return locationActivities
    .map((activity) => {
      const timeMs = getActivityTimeMs(activity);
      const after = activity.after || {};
      const before = activity.before || {};

      return {
        timeMs,
        source: "Location",
        what:
          activity.eventType === "vehicle_blocked"
            ? "Blocking tag"
            : "Update location",
        ro: after.roNumber || before.roNumber || "",
        tag: after.tagNumber || before.tagNumber || "",
        who: activity.changedByName || "",
        detail: activity.message || "",
      };
    })
    .filter((row) => isSameLocalDay(row.timeMs, dayValue));
}

function matchesHistorySearch(row, search) {
  if (!search) {
    return true;
  }

  const haystack = [row.source, row.what, row.ro, row.tag, row.who, row.detail]
    .join(" ")
    .toLowerCase();

  return haystack.includes(search);
}

function renderHistoryRow(row) {
  return `
    <tr>
      <td data-label="Time">${formatDateTime(row.timeMs)}</td>
      <td data-label="Source">${escapeHtml(row.source)}</td>
      <td data-label="What">${escapeHtml(row.what)}</td>
      <td data-label="RO">${escapeHtml(row.ro)}</td>
      <td data-label="Tag">${escapeHtml(row.tag)}</td>
      <td data-label="Who">${escapeHtml(row.who)}</td>
      <td data-label="Detail">${escapeHtml(row.detail)}</td>
    </tr>
  `;
}

function isSameLocalDay(timeMs, dayValue) {
  if (!dayValue) {
    return true;
  }

  if (!timeMs) {
    return false;
  }

  const date = new Date(timeMs);

  if (Number.isNaN(date.getTime())) {
    return false;
  }

  return toDateInputValue(date) === dayValue;
}

function toDateInputValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function getActivityTimeMs(activity = {}) {
  if (activity.createdAt?.toMillis) {
    return activity.createdAt.toMillis();
  }

  if (typeof activity.createdAtMs === "number") {
    return activity.createdAtMs;
  }

  return 0;
}

function formatStatus(status = "") {
  if (status === REQUEST_STATUS.IN_PROGRESS) {
    return "In Progress";
  }

  if (status === REQUEST_STATUS.COMPLETED) {
    return "Completed";
  }

  if (status === REQUEST_STATUS.CANCELLED) {
    return "Cancelled";
  }

  return "Active";
}

function formatDateTime(value) {
  if (!value) {
    return "";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleString([], {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatPersonWithTime(name, timeMs) {
  if (!name) {
    return "";
  }

  if (!timeMs) {
    return name;
  }

  const date = new Date(timeMs);
  const today = new Date();

  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();

  const time = date.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });

  if (sameDay) {
    return `${name} • ${time}`;
  }

  const shortDate = date.toLocaleDateString([], {
    month: "numeric",
    day: "numeric",
  });

  return `${name} • ${shortDate}, ${time}`;
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
