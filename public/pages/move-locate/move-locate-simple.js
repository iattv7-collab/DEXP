// public/pages/move-locate/move-locate-simple.js
// Parallel simplified Move & Locate. Does not touch the existing page.

import { renderAppHeader } from "/js/shared/app-header.js";
import { protectRoute } from "/js/core/router.js";
import { getSession } from "/js/core/session.js";
import { MODULES } from "/js/config/modules.js";
import { ROS_FIELDS } from "/js/config/ros-fields.js";
import {
  getDealerROs,
  findActiveROByTag,
  findActiveROByNumber,
  findROByVin,
  updateRO,
  createRO,
} from "/js/services/firestore/ros-service.js?v=4";
import { getAllUsers } from "/js/services/firestore/users-service.js";
import {
  getActiveLocations,
  groupLocationsByArea,
} from "/js/services/firestore/locations-service.js";
import { saveVehicleLocation } from "./move-locate-location.js?v=2";
import {
  normalizeTag,
  formatAreaLabel,
  formatAreaLot,
} from "./move-locate-helpers.js";
import { getROTag, getROArea, getROLot, findROByTag, buildBlockedByChain } from "./move-locate-move.js";
import { renderParkingAvailability } from "./move-locate-parking.js?v=3";
import {
  initLotTagList,
  openLotTagList,
  refreshLotTagList,
  hideLotTagList,
} from "./move-locate-lot-list.js?v=3";
import { escapeHtml } from "./move-locate-helpers.js";
import {
  completeRequest,
  releaseRequestInProgress,
  markRequestInProgress,
  watchActiveRequests,
} from "/js/services/firestore/requests-service.js?v=17";
import {
  doc,
  onSnapshot,
  updateDoc,
  arrayUnion,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db } from "/js/services/firebase/firestore.js";
import {
  resolveNotificationRequest,
  releaseNotificationRequest,
  openNotificationRequest,
  markNotificationInProgress,
} from "/js/services/firestore/notification-requests-service.js?v=18";

import { showWorking, clearWorking } from "/js/shared/working.js";

protectRoute({ allowedModules: [MODULES.MOVE_LOCATE] });

const searchInput = document.getElementById("simpleSearchInput");
const searchButton = document.getElementById("simpleSearchButton");
const modeTagButton = document.getElementById("simpleModeTag");
const modeVinButton = document.getElementById("simpleModeVin");
const messageEl = document.getElementById("simpleMessage");
const resultEl = document.getElementById("simpleResult");
const tagEl = document.getElementById("simpleTag");
const roEl = document.getElementById("simpleRO");
const locationEl = document.getElementById("simpleLocation");
const toLineEl = document.getElementById("simpleToLine");
const waiterLineEl = document.getElementById("simpleWaiterLine");
const blockedByEl = document.getElementById("simpleBlockedBy");
const detailsToggle = document.getElementById("simpleDetailsToggle");
const detailsEl = document.getElementById("simpleDetails");
const customerEl = document.getElementById("simpleCustomer");
const vinEl = document.getElementById("simpleVIN");
const vehicleEl = document.getElementById("simpleVehicle");
const advisorEl = document.getElementById("simpleAdvisor");
const areaSelect = document.getElementById("simpleAreaSelect");
const lotSelect = document.getElementById("simpleLotSelect");
const blockingInput = document.getElementById("simpleBlockingInput");
const finishButton = document.getElementById("simpleFinishButton");
const cancelButton = document.getElementById("simpleCancelButton");
const addTagPanel = document.getElementById("simpleAddTagPanel");
const addTagInput = document.getElementById("simpleAddTagInput");
const addTagAdvisor = document.getElementById("simpleAddTagAdvisor");
const addTagRo = document.getElementById("simpleAddTagRo");
const saveAddTagButton = document.getElementById("simpleSaveAddTag");
const addTagCancelButton = document.getElementById("simpleAddTagCancel");

let currentRO = null;
let searchMode = "tag";
let groupedLocations = {};
let lastROs = [];
let blockingEligible = true;
let activeRequestId = "";
let activeNotificationId = "";
let claimHeld = false;
let releaseStarted = false;

window.addEventListener("dexp-session-ready", init);

function init() {
  renderAppHeader({ title: "Move & Locate" });
  loadLocations();
  loadROs();
  wireEvents();
  loadRouteParams();
  startMyOpenMove();
}

function wireEvents() {
  searchInput.addEventListener("input", () => {
    searchButton.disabled = !searchInput.value.trim();
    clearMessage();
  });
  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") findVehicle();
  });
  modeTagButton?.addEventListener("click", () => setSearchMode("tag"));
  modeVinButton?.addEventListener("click", () => setSearchMode("vin"));
  searchButton.addEventListener("click", findVehicle);
  detailsToggle.addEventListener("click", () => {
    detailsEl.classList.toggle("hidden");
  });
  areaSelect?.addEventListener("change", () => {
    fillLots();
    resetBlocking();
    updateFinishState();
  });
  lotSelect.addEventListener("change", () => {
    resetBlocking();
    updateFinishState();
  });
  blockingInput.addEventListener("input", onBlockingInput);
  finishButton.addEventListener("click", handleFinish);
  cancelButton.addEventListener("click", handleCancel);
  if (saveAddTagButton) {
    saveAddTagButton.disabled = true;
    saveAddTagButton.addEventListener("click", saveAddTag);
  }
  if (addTagAdvisor) {
    addTagAdvisor.addEventListener("change", () => {
      if (saveAddTagButton) {
        saveAddTagButton.disabled = !addTagAdvisor.value;
      }
    });
  }
  if (addTagCancelButton) {
    addTagCancelButton.addEventListener("click", () => {
      hideAddTag();
      clearMessage();
      searchInput.value = "";
      searchButton.disabled = true;
    });
  }
}

async function loadLocations() {
  try {
    const locations = await getActiveLocations();
    groupedLocations = groupLocationsByArea(locations);
    fillAreas();
    drawParking();
  } catch (err) {
    showMessage("Could not load locations.");
  }
}

async function loadROs() {
  try {
    lastROs = await getDealerROs();
    drawParking();
  } catch (err) {
    console.error(err);
  }
}

function drawParking() {
  const list = document.getElementById("parkingAvailabilityList");
  if (!list || !Object.keys(groupedLocations).length) return;

  renderParkingAvailability({
    parkingAvailabilityList: list,
    groupedLocations,
    ros: lastROs,
    getROArea,
    getROLot,
    onLotDoubleTap: (area, lot) => {
      openLotTagList(area, lot);
    },
  });
}

initLotTagList({
  getROs: () => lastROs,
  helpers: {
    getROTag,
    getROArea,
    getROLot,
    normalizeTag,
    formatAreaLot,
    escapeHtml,
  },
  onUpdateLocation: (ro) => {
    hideLotTagList();
    currentRO = ro;
    renderResult(ro);
    resultEl.classList.remove("hidden");
    updateFinishState();
  },
});

document.getElementById("lotTagSearchInput")?.addEventListener("input", (event) => {
  const input = event.target;
  const value = String(input.value || "").trim().toUpperCase();
  input.value = value;
  const body = document.getElementById("lotTagListBody");
  if (!body) return;
  const rows = body.querySelectorAll("tr[data-ro-id]");
  rows.forEach((row) => {
    const text = row.textContent.toUpperCase();
    row.style.display = !value || text.includes(value) ? "" : "none";
  });
});

function fillAreas(currentArea = "") {
  const areas = Object.keys(groupedLocations);
  const selected = areas.includes(currentArea) ? currentArea : "";
  const wrap = document.getElementById("simpleAreaWrap");
  if (!wrap) return;

  if (areas.length >= 4) {
    wrap.innerHTML = `
      <select id="simpleAreaSelect" style="width:100%;">
        <option value="">Select area...</option>
        ${areas
        .map((area) => `<option value="${escapeHtml(area)}" ${area === selected ? "selected" : ""}>${escapeHtml(formatAreaLabel(area))}</option>`)
        .join("")}
      </select>
    `;
  } else {
    wrap.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; gap:10px;">
        ${areas
        .map(
          (area) => `
              <label style="display:flex; align-items:center; gap:4px;">
                <input type="radio" name="simpleArea" value="${escapeHtml(area)}" ${area === selected ? "checked" : ""} />
                ${escapeHtml(formatAreaLabel(area))}
              </label>
            `,
        )
        .join("")}
      </div>
    `;
  }

  wrap.querySelectorAll("input, select").forEach((control) => {
    control.addEventListener("change", () => {
      fillLots();
      resetBlocking();
      updateFinishState();
    });
  });

  if (selected) fillLots();
}

function currentAreaValue() {
  const checked = document.querySelector('input[name="simpleArea"]:checked');
  if (checked) return checked.value;
  const select = document.getElementById("simpleAreaSelect");
  return select?.value || "";
}

function fillLots() {
  const area = currentAreaValue();
  lotSelect.innerHTML = '<option value="">Select lot...</option>';
  if (!area) return;
  (groupedLocations[area] || []).forEach((lot) => {
    const opt = document.createElement("option");
    opt.value = lot.label;
    opt.textContent = lot.label;
    opt.dataset.remote = lot.remote === true ? "1" : "";
    lotSelect.appendChild(opt);
  });
}

function selectedLotIsRemote() {
  const opt = lotSelect.selectedOptions?.[0];
  return opt?.dataset.remote === "1";
}

function isWashRequest() {
  const title = String(currentRO?.activeRequestTitle || "").toLowerCase();
  const type = String(currentRO?.activeRequestType || "").toLowerCase();
  return title.includes("wash") || type.includes("wash");
}

function setSearchMode(mode) {
  searchMode = mode === "vin" ? "vin" : "tag";
  modeTagButton?.classList.toggle("on", searchMode === "tag");
  modeVinButton?.classList.toggle("on", searchMode === "vin");
  searchInput.placeholder = searchMode === "vin" ? "VIN or last 8" : "RO # or Tag #";
  searchInput.value = "";
  searchButton.disabled = true;
  searchInput.focus();
}

async function findVehicle() {
  const raw = searchInput.value.trim();
  if (!raw) return;
  clearMessage();
  resultEl.classList.add("hidden");
  currentRO = null;

  messageEl.innerHTML = `<span class="dexp-spinner"></span> Loading…`;
  if (searchButton) searchButton.disabled = true;

  const tag = normalizeTag(raw);
  let ro = null;
  if (searchMode === "vin") {
    ro = await findROByVin(raw);
    if (ro && String(ro.status || "").toLowerCase() === "archived") ro = null;
  } else {
    ro = await findActiveROByTag(tag);
    if (!ro) ro = await findActiveROByNumber(raw);
  }

  if (!ro) {
    clearMessage();
    showMessage("No active RO found.");
    if (searchMode === "tag") showAddTag(tag);
    try {
      await releaseOpenClaim();
    } catch (error) {
      console.error(error);
      showMessage(error?.message || "Could not release the request.");
    }
    if (searchButton) searchButton.disabled = !searchInput.value.trim();
    return;
  }

  hideAddTag();
  currentRO = ro;

  if (!lastROs.length) {
    try {
      lastROs = await getDealerROs();
    } catch {
      lastROs = [];
    }
  }

  const taken = await claimOpenRequest();
  if (taken) return;

  clearMessage();
  renderResult(ro);
  resultEl.classList.remove("hidden");
  updateFinishState();
  if (searchButton) searchButton.disabled = !searchInput.value.trim();
}

async function claimOpenRequest() {
  releaseStarted = false;
  claimHeld = Boolean(activeRequestId || activeNotificationId);
  if (activeNotificationId) {
    try {
      await openNotificationRequest(activeNotificationId);
    } catch (error) {
      const message = String(error?.message || "");
      if (
        message.includes("Already in progress") ||
        message.includes("already opened")
      ) {
        window.alert(
          message.includes("Already in progress")
            ? message
            : "This move is already in progress.",
        );
        window.location.href = "/pages/dashboard/index.html";
        return true;
      }
      console.error("Could not open notification.", error);
    }
  }
  if (activeRequestId) {
    markRequestInProgress(activeRequestId).catch((error) => {
      console.error("Could not mark request in progress.", error);
    });
    const session = getSession();
    updateDoc(doc(db, "requests", activeRequestId), {
      history: arrayUnion({
        action: "Opened",
        by: session?.displayName || session?.email || "",
        at: Date.now(),
      }),
    }).catch(() => { });
  }
  return false;
}

async function releaseOpenClaim() {
  if (releaseStarted) return;
  if (!activeRequestId && !activeNotificationId) return;

  releaseStarted = true;
  claimHeld = false;
  const requestId = activeRequestId;
  const notificationId = activeNotificationId;

  try {
    if (requestId) {
      await releaseRequestInProgress(requestId);
    }
    if (notificationId) {
      await releaseNotificationRequest(notificationId);
    }
  } catch (error) {
    releaseStarted = false;
    claimHeld = true;
    throw error;
  }
}

function renderResult(ro) {
  if (finishButton) {
    finishButton.disabled = false;
    finishButton.textContent = "Finish";
  }
  if (cancelButton) {
    cancelButton.disabled = false;
    cancelButton.textContent = "Cancel";
  }

  tagEl.textContent = getROTag(ro) || "—";
  roEl.textContent = ro.roNumber || "—";
  locationEl.textContent = formatAreaLot(getROArea(ro), getROLot(ro)) || "—";

  const to = String(ro.activeRequestTitle || "").trim();
  if (to) {
    toLineEl.textContent = `To: ${to}`;
    toLineEl.classList.remove("hidden");
  } else {
    toLineEl.classList.add("hidden");
  }

  const isWaiter = ro.customerWaiting === true || ro.isWaiter === true || ro.advisorWaiter === true;
  if (waiterLineEl) {
    if (isWaiter) {
      waiterLineEl.textContent = "Waiter";
      waiterLineEl.classList.remove("hidden");
    } else {
      waiterLineEl.classList.add("hidden");
    }
  }

  const chain = buildBlockedByChain(ro, lastROs);
  if (chain.length && blockedByEl) {
    blockedByEl.textContent = `Blocked by: ${chain.join(", ")}`;
    blockedByEl.classList.remove("hidden");
  } else if (blockedByEl) {
    blockedByEl.classList.add("hidden");
  }
  renderChainRows(chain);

  customerEl.textContent = ro.customerName || "";
  vinEl.textContent = ro.vin || "";
  vehicleEl.textContent = ro.vehicle || "";
  advisorEl.textContent = ro.advisorName || "";

  fillAreas(getROArea(ro));
  resetBlocking();
}

function renderChainRows(chain = []) {
  const host = document.getElementById("simpleChainRows");
  if (!host) return;
  host.innerHTML = "";

  const frontFirst = [...chain].reverse();
  const blockers = frontFirst
    .map((tag) => findROByTag(tag, lastROs))
    .filter((ro) => ro?.id);

  if (!blockers.length) {
    updateFinishState();
    return;
  }

  const areas = Object.keys(groupedLocations);

  blockers.forEach((blocker) => {
    const tag = getROTag(blocker) || "—";
    const where = formatAreaLot(getROArea(blocker), getROLot(blocker)) || "—";
    const currentArea = getROArea(blocker);
    const useRadios = areas.length < 4;
    const areaHtml = useRadios
      ? `<div style="display:flex; flex-wrap:wrap; gap:10px;">
          ${areas
        .map(
          (area) => `
                <label style="display:flex; align-items:center; gap:4px;">
                  <input type="radio" class="chain-area" name="chainArea-${escapeHtml(tag)}" value="${escapeHtml(area)}" ${area === currentArea ? "checked" : ""} />
                  ${escapeHtml(formatAreaLabel(area))}
                </label>
              `,
        )
        .join("")}
        </div>`
      : `<select class="chain-area">
          <option value="">Select area...</option>
          ${areas
        .map((area) => `<option value="${escapeHtml(area)}" ${area === currentArea ? "selected" : ""}>${escapeHtml(formatAreaLabel(area))}</option>`)
        .join("")}
        </select>`;

    const block = document.createElement("div");
    block.className = "tool-card";
    block.style.marginTop = "10px";
    block.innerHTML = `
      <div><strong>Move first</strong> · Tag ${escapeHtml(tag)} · ${escapeHtml(where)}</div>
      <label>Area
        ${areaHtml}
      </label>
      <label>Lot
        <select class="chain-lot">
          <option value="">Select lot...</option>
        </select>
      </label>
      <label>Is Blocking Tag
        <input class="chain-blocking simple-blocking" type="text" placeholder="Tag (optional)" />
      </label>
      <div class="simple-finish-row">
        <button type="button" class="chain-finish">Finish</button>
      </div>
    `;

    const lotSelectRow = block.querySelector(".chain-lot");
    const blockingRow = block.querySelector(".chain-blocking");
    const finishRow = block.querySelector(".chain-finish");

    function chainAreaValue() {
      const checked = block.querySelector(".chain-area:checked");
      if (checked) return checked.value;
      const select = block.querySelector("select.chain-area");
      return select?.value || "";
    }

    function fillChainLots() {
      const area = chainAreaValue();
      const lots = groupedLocations[area] || [];
      lotSelectRow.innerHTML = `<option value="">Select lot...</option>` +
        lots.map((lot) => `<option value="${escapeHtml(lot.label)}">${escapeHtml(lot.label)}</option>`).join("");
    }

    block.querySelectorAll(".chain-area").forEach((control) => {
      control.addEventListener("change", fillChainLots);
    });
    fillChainLots();

    finishRow.addEventListener("click", async () => {
      const area = chainAreaValue();
      const lot = lotSelectRow.value;
      const blocking = normalizeTag(blockingRow.value);
      if (!area || !lot) {
        showMessage("Select the area and lot.");
        return;
      }
      finishRow.disabled = true;
      finishRow.innerHTML = `<span class="dexp-spinner"></span> Saving…`;
      try {
        await saveVehicleLocation({ ro: blocker, area, lot, blockingTag: blocking });
        lastROs = await getDealerROs();
        drawParking();
        const fresh = findROByTag(getROTag(currentRO), lastROs) || currentRO;
        currentRO = fresh;
        renderResult(fresh);
        showMessage(`Tag ${tag} parked.`);
      } catch (err) {
        console.error(err);
        showMessage(err?.message || "Could not finish.");
        finishRow.disabled = false;
        finishRow.textContent = "Finish";
      }
    });

    host.appendChild(block);
  });

  updateFinishState();
}

function resetBlocking() {
  blockingInput.value = "";
  blockingInput.className = "simple-blocking";
  blockingEligible = true;
}

async function onBlockingInput() {
  const raw = normalizeTag(blockingInput.value);
  blockingInput.value = raw;

  if (!raw) {
    blockingInput.className = "simple-blocking";
    blockingEligible = true;
    updateFinishState();
    return;
  }

  blockingInput.className = "simple-blocking checking";
  blockingEligible = false;
  updateFinishState();

  const area = currentAreaValue();
  const lot = lotSelect.value;
  if (!area || !lot) return;

  if (!lastROs.length) {
    try {
      lastROs = await getDealerROs();
    } catch {
      lastROs = [];
    }
  }

  const blocked = findROByTag(raw, lastROs);
  const sameLot = blocked && getROArea(blocked) === area && getROLot(blocked) === lot;
  const self = normalizeTag(getROTag(currentRO)) === raw;

  if (sameLot && !self) {
    blockingInput.className = "simple-blocking eligible";
    blockingEligible = true;
  } else {
    blockingInput.className = "simple-blocking checking";
    blockingEligible = false;
  }
  updateFinishState();
}

function destinationReady() {
  return Boolean(currentAreaValue() && lotSelect.value);
}

function updateFinishState() {
  const remoteBlocked = isWashRequest() && selectedLotIsRemote();
  const chainLeft = Boolean(document.getElementById("simpleChainRows")?.children.length);
  const ready = destinationReady() && blockingEligible && !remoteBlocked && !chainLeft;
  finishButton.disabled = !ready;
  if (locationEl) {
    if (remoteBlocked) {
      locationEl.style.background = "#fee2e2";
      locationEl.style.padding = "4px 8px";
      locationEl.style.borderRadius = "6px";
      showMessage("Remote lots are not allowed for wash.");
    } else {
      locationEl.style.background = "";
      locationEl.style.padding = "";
    }
  }
}

async function handleFinish() {
  if (!currentRO || finishButton.disabled) return;
  clearMessage();
  const session = getSession();
  const area = currentAreaValue();
  const lot = lotSelect.value;
  const blocking = normalizeTag(blockingInput.value);

  if (isWashRequest() && selectedLotIsRemote()) {
    showMessage("Remote lots are not allowed for wash.");
    updateFinishState();
    return;
  }

  showWorking(finishButton, "Saving…");
  if (cancelButton) cancelButton.disabled = true;

  try {
    await saveVehicleLocation({
      ro: currentRO,
      area,
      lot,
      blockingTag: blocking,
    });

    const requestTitle = String(currentRO.activeRequestTitle || "").toLowerCase();
    const requestType = String(currentRO.activeRequestType || "").toLowerCase();
    const isWashRequest = requestTitle.includes("wash") || requestType.includes("wash");

    const finishUpdates = {
      moveStatus: "",
      moveStartedByUid: "",
      moveStartedByName: "",
      moveStartedAtMs: null,
      activeRequestId: "",
      activeRequestNotificationId: "",
      activeRequestType: "",
      activeRequestTitle: "",
      activeRequestStatus: "",
      activeRequestTargetGroupId: "",
      activeRequestTargetGroupName: "",
      activeRequestRequestedByUid: "",
      activeRequestRequestedByName: "",
      activeRequestRequestedByCompanyId: "",
      activeRequestCreatedAtMs: null,
      activeRequestStartedAtMs: null,
      activeRequestStartedByUid: "",
      activeRequestStartedByName: "",
    };

    if (isWashRequest) {
      const nowMs = Date.now();
      const session = getSession();
      Object.assign(finishUpdates, {
        washStatus: "pending",
        washQueuedAtMs: nowMs,
        washQueuedBy: session?.uid || "",
        washQueuedByName: session?.displayName || session?.email || "",
        priorityType: currentRO.isWaiter || currentRO.customerWaiting ? "waiter" : "normal",
        washWaiterAtMs: currentRO.isWaiter || currentRO.customerWaiting ? nowMs : null,
      });
    }

    await updateRO(currentRO.id, finishUpdates, {
      module: "move-locate",
      eventType: "move_finished",
      message: "Move finished",
      skipAdvisorCheck: true,
    });

    if (activeRequestId) {
      await completeRequest(activeRequestId);
    }

    // Always resolve the valet alert. Prefer the URL id, fall back to the RO field.
    const notifToClear = activeNotificationId || currentRO.activeRequestNotificationId || "";
    if (notifToClear) {
      try {
        await resolveNotificationRequest(notifToClear);
      } catch (err) {
        console.error("Could not resolve notification on finish:", err);
      }
    }

    claimHeld = false;
    releaseStarted = true;

    showMessage("Finished.");
    await loadROs();
    resetForm();
  } catch (err) {
    console.error(err);
    showMessage(err?.message || "Could not finish.");
    clearWorking(finishButton, "Finish");
    if (cancelButton) cancelButton.disabled = false;
  }
}

async function handleCancel() {
  clearMessage();
  showWorking(cancelButton, "Working…");
  if (finishButton) finishButton.disabled = true;
  const cameFromNotification = Boolean(activeNotificationId || activeRequestId);

  if (currentRO?.id) {
    try {
      await updateRO(currentRO.id, {
        moveStatus: "",
        moveStartedByUid: "",
        moveStartedByName: "",
        moveStartedAtMs: null,
      }, {
        module: "move-locate",
        eventType: "move_cancelled",
        message: "Move cancelled",
        skipAdvisorCheck: true,
      });
    } catch (err) {
      console.error(err);
    }
  }

  try {
    await releaseOpenClaim();
  } catch (error) {
    console.error(error);
    showMessage(error?.message || "Could not release the request.");
    clearWorking(cancelButton, "Cancel");
    if (finishButton) finishButton.disabled = false;
    return;
  }

  if (cameFromNotification) {
    window.location.href = "/pages/dashboard/index.html";
    return;
  }

  resetForm();
}

function resetForm() {
  currentRO = null;
  resultEl.classList.add("hidden");
  searchInput.value = "";
  searchButton.disabled = true;
  detailsEl.classList.add("hidden");
  resetBlocking();
  fillAreas("");
  if (lotSelect) lotSelect.innerHTML = '<option value="">Select lot...</option>';
  updateFinishState();
}

function startMyOpenMove() {
  const el = document.getElementById("myOpenMove");
  if (!el) return;
  const session = getSession();

  watchActiveRequests((rows) => {
    const mine = rows.filter(
      (row) => row.status === "in_progress" && row.startedBy === session?.uid,
    );

    if (!mine.length) {
      el.classList.add("hidden");
      el.innerHTML = "";
      return;
    }

    el.classList.remove("hidden");
    el.innerHTML = mine
      .map(
        (row) => `
          <button type="button"
            data-tag="${escapeHtml(row.tagNumber || "")}"
            data-request="${escapeHtml(row.id || "")}"
            data-note="${escapeHtml(row.notificationRequestId || "")}"
            style="display:block;width:100%;text-align:left;margin:0 0 8px;padding:10px 12px;background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;font-weight:700;">
            T${escapeHtml(row.tagNumber || "")} ${escapeHtml(row.title || "Open move")}
          </button>
        `,
      )
      .join("");

    el.querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeRequestId = btn.dataset.request || "";
        activeNotificationId = btn.dataset.note || "";
        searchInput.value = btn.dataset.tag || "";
        searchButton.disabled = !searchInput.value;
        findVehicle();
      });
    });
  });
}

function loadRouteParams() {
  const params = new URLSearchParams(window.location.search);
  const tag = String(params.get("tagNumber") || "").trim();
  activeRequestId = String(params.get("requestId") || params.get("sourceId") || "").trim();
  activeNotificationId = String(params.get("notificationId") || "").trim();
  if (tag) {
    searchInput.value = tag;
    searchButton.disabled = false;
    setTimeout(findVehicle, 300);
  }
  watchForCancellation();
}

function watchForCancellation() {
  if (!activeRequestId) return;

  onSnapshot(doc(db, "requests", activeRequestId), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    if (String(data.status || "") !== "cancelled") return;

    claimHeld = false;
    const place = currentRO
      ? formatAreaLot(getROArea(currentRO), getROLot(currentRO))
      : "";
    window.alert(
      place
        ? `This request was cancelled. Return the vehicle to ${place}.`
        : "This request was cancelled. Return the vehicle to where you picked it up.",
    );
    window.location.href = "/pages/dashboard/index.html";
  });
}

window.addEventListener("pagehide", () => {
  if (!claimHeld) return;
  releaseOpenClaim().catch((error) => {
    console.error("Could not release claim on leave.", error);
  });
});

async function showAddTag(tag) {
  if (!addTagPanel) return;
  addTagPanel.classList.remove("hidden");
  if (addTagInput) addTagInput.value = tag || "";
  if (addTagRo) addTagRo.value = "";
  if (saveAddTagButton) saveAddTagButton.disabled = true;
  if (addTagAdvisor) {
    addTagAdvisor.innerHTML = `<option value="">Select advisor...</option>`;
    try {
      const users = await getAllUsers();
      users
        .filter((u) => u.role === "advisor" && u.active !== false)
        .sort((a, b) =>
          String(a.displayName || a.companyId || "").localeCompare(
            String(b.displayName || b.companyId || ""),
          ),
        )
        .forEach((advisor) => {
          const option = document.createElement("option");
          option.value = String(advisor.companyId || "").trim();
          option.textContent = `${advisor.displayName || "Advisor"} (${advisor.companyId || ""})`;
          addTagAdvisor.appendChild(option);
        });
    } catch (err) {
      console.error(err);
      showMessage("Could not load advisors.");
    }
  }
}

function hideAddTag() {
  addTagPanel?.classList.add("hidden");
}

async function saveAddTag() {
  const tagNumber = String(addTagInput?.value || "").trim();
  const advisorNumber = String(addTagAdvisor?.value || "").trim();
  const roNumber = String(addTagRo?.value || "").trim();

  if (!tagNumber) {
    showMessage("Tag number is required.");
    return;
  }
  if (!advisorNumber) {
    showMessage("Advisor number is required.");
    return;
  }

  if (saveAddTagButton) {
    saveAddTagButton.disabled = true;
    saveAddTagButton.innerHTML = `<span class="dexp-spinner"></span> Saving…`;
  }

  try {
    await createRO(
      {
        [ROS_FIELDS.roNumber]: roNumber,
        [ROS_FIELDS.tagNumber]: tagNumber,
        [ROS_FIELDS.advisorCompanyId]: advisorNumber,
        [ROS_FIELDS.scanSource]: "move-locate-tag",
      },
      {
        eventType: "tag_entered",
        module: "move-locate",
        message: "Tag entered from Move & Locate",
      },
    );
    hideAddTag();
    showMessage(`Tag ${tagNumber} added.`);
    searchInput.value = "";
    searchButton.disabled = true;
  } catch (err) {
    const msg = err?.message || "Could not add tag.";
    showMessage(msg.includes("already exists") ? `Tag ${tagNumber} already exists. Not added.` : msg);
    if (saveAddTagButton) {
      saveAddTagButton.disabled = false;
      saveAddTagButton.textContent = "Save Tag";
    }
  }
}

function showMessage(text) {
  messageEl.textContent = text;
  const failed = /could not|not allowed|not found|cannot|select the|required|already exists|denied|blocked/i.test(text || "");
  messageEl.style.color = failed ? "#c0392b" : "#166534";
}
function clearMessage() {
  messageEl.textContent = "";
}