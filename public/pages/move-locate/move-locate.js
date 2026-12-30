// public/pages/move-locate/move-locate.js

import { renderAppHeader } from "/js/shared/app-header.js";
import { protectRoute } from "/js/core/router.js";
import { getSession } from "/js/core/session.js";

import { getAllUsers } from "/js/services/firestore/users-service.js";

import {
  getDealerROs,
  getRO,
  updateRO,
  createRO,
  watchDealerROs,
findActiveROByTag,
  findActiveROByNumber,
  findLatestArchivedROByTag,
} from "/js/services/firestore/ros-service.js?v=4";

import { MODULES } from "/js/config/modules.js";
import { ROS_FIELDS } from "/js/config/ros-fields.js";

import {
  getActiveLocations,
  groupLocationsByArea,
} from "/js/services/firestore/locations-service.js";

import {
  openNotificationRequest,
  releaseNotificationRequest,
  markNotificationInProgress,
  resolveNotificationRequest,
} from "/js/services/firestore/notification-requests-service.js";

import {
  completeRequest,
  markRequestInProgress,
  releaseRequestInProgress,
  releaseRequestInProgressByNotificationId,
} from "/js/services/firestore/requests-service.js";

import {
  normalizeTag,
  formatAreaLabel,
  formatAreaLot,
  formatDateTime,
  escapeHtml,
} from "./move-locate-helpers.js";

import { saveVehicleLocation } from "./move-locate-location.js?v=1";

import { renderParkingAvailability as renderParkingAvailabilityView } from "./move-locate-parking.js?v=3";
import {
  initLotTagList,
  openLotTagList,
  refreshLotTagList,
  hideLotTagList,
} from "./move-locate-lot-list.js?v=3";

import {
  renderMyMovesList,
  findBlockingOwnedMove,
  startOwnedMovesWatch,
} from "./move-locate-my-moves.js";

import {
  getROTag,
  getROArea,
  getROLot,
  findROByTag,
  buildMoveGroup,
  buildBlockedByChain,
} from "./move-locate-move.js";

protectRoute({
  allowedModules: [MODULES.MOVE_LOCATE],
});

const vehicleSearchInput = document.getElementById("vehicleSearchInput");
const searchModeToggleButton = document.getElementById(
  "searchModeToggleButton",
);
const searchVehicleButton = document.getElementById("searchVehicleButton");
const updateLocationButton = document.getElementById("updateLocationButton");
const updateLocationPanel = document.getElementById("updateLocationPanel");
const updateLocationVehicleLine = document.getElementById(
  "updateLocationVehicleLine",
);
const updateLocationAreaSelect = document.getElementById(
  "updateLocationAreaSelect",
);
const updateLocationLotSelect = document.getElementById(
  "updateLocationLotSelect",
);
const saveUpdatedLocationButton = document.getElementById(
  "saveUpdatedLocationButton",
);
const updateLocationBlockingInput = document.getElementById(
  "updateLocationBlockingInput",
);

const addTagButton = document.getElementById("addTagButton");
const addTagPanel = document.getElementById("addTagPanel");
const addTagInput = document.getElementById("addTagInput");
const addTagAdvisorInput = document.getElementById("addTagAdvisorInput");
const addTagRoInput = document.getElementById("addTagRoInput");
const saveAddTagButton = document.getElementById("saveAddTagButton");
const addTagBackButton = document.getElementById("addTagBackButton");

const clearSearchButton = document.getElementById("clearSearchButton");
const moveSearchBackButton = document.getElementById("moveSearchBackButton");
const moveSearchBackRow = document.getElementById("moveSearchBackRow");

const vehicleResultCard = document.getElementById("vehicleResultCard");
const moveLocateMessage = document.getElementById("moveLocateMessage");
const moveDestinationLine = document.getElementById("moveDestinationLine");

const previewTag = document.getElementById("previewTag");
const previewRO = document.getElementById("previewRO");
const previewLocation = document.getElementById("previewLocation");
const previewStatus = document.getElementById("previewStatus");
const previewBlockedBy = document.getElementById("previewBlockedBy");

const detailsButton = document.getElementById("detailsButton");
const vehicleDetailsPanel = document.getElementById("vehicleDetailsPanel");

const moveChainPanel = document.getElementById("moveChainPanel");
const moveChainList = document.getElementById("moveChainList");
const selectedVehicleSection = vehicleResultCard.closest(".tool-card");

const detailCustomerName = document.getElementById("detailCustomerName");
const detailVIN = document.getElementById("detailVIN");
const detailVehicle = document.getElementById("detailVehicle");
const detailAdvisor = document.getElementById("detailAdvisor");

const startMoveButton = document.getElementById("startMoveButton");
const releaseRequestButton = document.getElementById("releaseRequestButton");
const cancelMoveButton = document.getElementById("cancelMoveButton");
const overrideCancelMoveButton = document.getElementById(
  "overrideCancelMoveButton",
);
const takeOverMoveButton = document.getElementById("takeOverMoveButton");

const finalLocationPanel = document.getElementById("finalLocationPanel");

const singleFinalLocationControls = document.getElementById(
  "singleFinalLocationControls",
);
const singleSaveLocationRow = document.getElementById("singleSaveLocationRow");

const moveAreaSelect = document.getElementById("moveAreaSelect");
const finalLocationSelect = document.getElementById("finalLocationSelect");
const blocksTagInput = document.getElementById("blocksTagInput");
const saveLocationButton = document.getElementById("saveLocationButton");

const groupFinalLocationList = document.getElementById(
  "groupFinalLocationList",
);
const groupSaveLocationRow = document.getElementById("groupSaveLocationRow");
const saveGroupLocationsButton = document.getElementById(
  "saveGroupLocationsButton",
);
const parkingAvailabilityList = document.getElementById(
  "parkingAvailabilityList",
);
const myMovesList = document.getElementById("myMovesList");

let currentRO = null;
let currentMoveGroup = [];
let lastROs = [];
let searchMode = "tag";
let groupedLocations = {};
let activeNotificationId = "";
let activeRequestId = "";
let pendingRouteTag = "";
let pendingRouteTitle = "";
let ownedOpenMoves = [];
let stopWatchingROs = null;

const DEVICE_ID_KEY = "dexp_device_id";

function getDeviceId() {
  let deviceId = localStorage.getItem(DEVICE_ID_KEY);

  if (!deviceId) {
    deviceId = crypto.randomUUID();
    localStorage.setItem(DEVICE_ID_KEY, deviceId);
  }

  return deviceId;
}

window.addEventListener("dexp-session-ready", () => {
  initializeMoveLocate();
});

function initializeMoveLocate() {
  renderAppHeader({
    title: "Move & Locate",
  });

  hideInitialPanels();

  searchModeToggleButton.addEventListener("click", toggleSearchMode);

  searchVehicleButton.addEventListener("click", async () => {
    hideUpdateLocationPanel();
    await findVehicle();
  });

  if (updateLocationButton) {
    updateLocationButton.addEventListener("click", async () => {
      if (updateLocationPanel && !updateLocationPanel.classList.contains("hidden")) {
        const leavingRO = currentRO;
        hideUpdateLocationPanel();
        vehicleSearchInput.value = "";
        searchVehicleButton.disabled = false;

        if (leavingRO?.id) {
          renderSelectedVehicle(leavingRO);
          const area = getROArea(leavingRO);
          const lot = getROLot(leavingRO);
          const tag = getROTag(leavingRO) || "—";
          const where = formatAreaLot(area, lot) || "No location saved";
          showMessage(`Tag ${tag} · ${where}`);

          setTimeout(() => {
            if (currentRO?.id !== leavingRO.id) {
              return;
            }
            resetMoveLocateForm();
            clearMessage();
          }, 1500);
        }
        return;
      }

      await beginUpdateLocation();
    });
  }

  if (updateLocationAreaSelect) {
    updateLocationAreaSelect.addEventListener("change", () => {
      fillUpdateLocationLots();
      if (updateLocationBlockingInput) updateLocationBlockingInput.value = "";
    });
  }

  if (saveUpdatedLocationButton) {
    saveUpdatedLocationButton.addEventListener("click", async () => {
      await saveUpdatedLocation();
    });
  }

  if (updateLocationLotSelect) {
    updateLocationLotSelect.addEventListener("change", () => {
      if (updateLocationBlockingInput) updateLocationBlockingInput.value = "";
      saveUpdatedLocationButton.disabled = !updateLocationLotSelect.value;
    });
  }

  if (updateLocationBlockingInput) {
    updateLocationBlockingInput.addEventListener("input", () => {
      updateLocationBlockingInput.value = normalizeTag(
        updateLocationBlockingInput.value,
      );
    });
  }

  if (addTagButton) {
    addTagButton.addEventListener("click", () => {
      showAddTagPanel();
    });
  }

  if (clearSearchButton) {
    clearSearchButton.addEventListener("click", () => {
      resetMoveLocateForm();
    });
  }

  document.getElementById("moveFinishBackButton")?.addEventListener("click", () => {
    resetMoveLocateForm();
  });
  if (moveSearchBackButton) {
    moveSearchBackButton.addEventListener("click", () => {
      if (addTagPanel && !addTagPanel.classList.contains("hidden")) {
        hideAddTagPanel();
        return;
      }
      if (moveLocateMessage?.textContent?.startsWith("Cannot block") ||
          moveLocateMessage?.textContent?.startsWith("A vehicle cannot") ||
          moveLocateMessage?.textContent?.includes("was not found")) {
        resetMoveLocateForm();
        return;
      }
      window.location.href = "/pages/dashboard/index.html";
    });
  }


  if (saveAddTagButton) {
    saveAddTagButton.addEventListener("click", async () => {
      await saveAddTag();
    });
  }

  if (addTagBackButton) {
    addTagBackButton.addEventListener("click", () => {
      hideAddTagPanel();
    });
  }

  vehicleSearchInput.addEventListener("keydown", async (event) => {
    if (event.key === "Enter") {
      await findVehicle();
    }
  });

  vehicleSearchInput.addEventListener("input", () => {
    clearMessage();
    searchVehicleButton.disabled = !vehicleSearchInput.value.trim();
  });

  detailsButton.addEventListener("click", toggleDetails);

  startMoveButton.addEventListener("click", async () => {
    await startMove();
  });

  if (releaseRequestButton) {
    releaseRequestButton.addEventListener("click", async () => {
      await releaseOpenedRequest();
    });
  }

  cancelMoveButton.addEventListener("click", async () => {
    await cancelMove();
  });

  overrideCancelMoveButton.addEventListener("click", async () => {
    await overrideCancelMove();
  });

  if (takeOverMoveButton) {
    takeOverMoveButton.addEventListener("click", async () => {
      await takeOverMove();
    });
  }

  if (saveLocationButton) {
    saveLocationButton.addEventListener("click", async () => {
      await saveAllLocations();
    });
  }

  if (saveGroupLocationsButton) {
    saveGroupLocationsButton.addEventListener("click", async () => {
      await saveAllLocations();
    });
  }

  loadLocationCatalog();
  loadDealerROs();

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
      if (isMoving(ro)) {
        showMessage("This car is in a move. Finish or cancel that move before updating the lot.");
        return;
      }
      currentRO = ro;
      hideLotTagList();
      showUpdateLocationPanel();
    },
  });

  loadNotificationRouteParams();

  startOwnedMovesWatch({
    listEl: myMovesList,
    getROArea,
    getROLot,
    getROTag,
    onResume: (tag) => {
      searchMode = "tag";
      searchModeToggleButton.textContent = "By Tag";
      vehicleSearchInput.value = tag;
      findVehicle();
    },
    onChange: applyOpenMoveLock,
  });
}

async function openNotificationFromRoute() {
  if (!activeNotificationId) {
    return;
  }

  if (releaseRequestButton) {
    releaseRequestButton.classList.remove("hidden");
  }

  hideLeaveButtonsWhileClaimed();

  try {
    await openNotificationRequest(activeNotificationId);
  } catch (error) {
    console.error("Could not mark notification opened:", error);
    showMessage(error?.message || "Could not open request.");
  }
}

function hideLeaveButtonsWhileClaimed() {
  document.getElementById("homeButton")?.classList.add("hidden");
  document.getElementById("refreshAppButton")?.classList.add("hidden");
  document.getElementById("dexpLogoButton")?.classList.add("hidden");

  document.getElementById("moveSearchBackRow")?.classList.add("hidden");
  document.getElementById("clearSearchButton")?.classList.add("hidden");
  document.getElementById("moveFinishBackButton")?.classList.add("hidden");
}

function loadNotificationRouteParams() {
  const params = new URLSearchParams(window.location.search);

  const tagNumber = String(params.get("tagNumber") || "").trim();
  activeNotificationId = String(params.get("notificationId") || "").trim();
  activeRequestId = String(params.get("requestId") || "").trim();
  console.log("Move Locate route params:", {
    tagNumber,
    activeNotificationId,
    activeRequestId,
  });

  if (!tagNumber) {
    return;
  }

  pendingRouteTag = tagNumber;
  pendingRouteTitle = String(params.get("title") || "").trim();
  searchMode = "tag";

  vehicleSearchInput.value = tagNumber;
  setArrivedFromRequest(true);

  moveLocateMessage.classList.add("dexp-loading");
  showMessage("Loading...");
  vehicleResultCard.classList.add("hidden");

  openNotificationFromRoute();

  searchModeToggleButton.textContent = "By Tag";

  if (pendingRouteTitle) {
    showMessage(`To: ${pendingRouteTitle}`);
  }

  setTimeout(() => {
    if (lastROs.length) {
      findVehicle();
    }
  }, 500);
}

function hideInitialPanels() {
  vehicleResultCard.classList.add("hidden");
  vehicleDetailsPanel.classList.add("hidden");
  moveChainPanel.classList.add("hidden");
  finalLocationPanel.classList.add("hidden");
  hideUpdateLocationPanel();
  cancelMoveButton.classList.add("hidden");
  overrideCancelMoveButton.classList.add("hidden");

  if (takeOverMoveButton) {
    takeOverMoveButton.classList.add("hidden");
  }

  hideOldSingleSaveUi();
  hideUnifiedSaveButton();
}

async function loadLocationCatalog() {
  try {
    const locations = await getActiveLocations();

    groupedLocations = groupLocationsByArea(locations);

    populateLegacyAreaDropdown();

    if (moveAreaSelect) {
      moveAreaSelect.addEventListener("change", populateLegacyLotDropdown);
    }
  } catch (error) {
    console.error(error);
    showMessage("Could not load locations.");
  }
}

function populateLegacyAreaDropdown() {
  if (!moveAreaSelect) {
    return;
  }

  moveAreaSelect.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select location...";

  moveAreaSelect.appendChild(placeholder);

  Object.keys(groupedLocations).forEach((area) => {
    const option = document.createElement("option");

    option.value = area;
    option.textContent = formatAreaLabel(area);

    moveAreaSelect.appendChild(option);
  });
}

function populateLegacyLotDropdown() {
  if (!finalLocationSelect || !moveAreaSelect) {
    return;
  }

  const area = moveAreaSelect.value;

  finalLocationSelect.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select lot...";

  finalLocationSelect.appendChild(placeholder);

  if (!area) {
    return;
  }

  const lots = groupedLocations[area] || [];

  lots.forEach((lot) => {
    const option = document.createElement("option");

    option.value = lot.label;
    option.textContent = lot.label;

    finalLocationSelect.appendChild(option);
  });
}

function getSessionUserName() {
  const session = getSession();

  return session?.displayName || session?.email || "";
}

function isMoveOwner(ro) {
  const session = getSession();

  return ro?.moveStartedByUid === session?.uid;
}

function isMoving(ro) {
  return ro?.moveStatus === "moving";
}

function toggleSearchMode() {
  searchMode = searchMode === "tag" ? "vin" : "tag";

  if (searchMode === "vin") {
    searchModeToggleButton.textContent = "By VIN";
    vehicleSearchInput.placeholder = "VIN or VIN Last 8";
  } else {
    searchModeToggleButton.textContent = "By Tag";
    vehicleSearchInput.placeholder = "RO # or Tag #";
  }

  vehicleSearchInput.value = "";
  vehicleSearchInput.focus();
}

function loadDealerROs() {
  if (typeof stopWatchingROs === "function") {
    stopWatchingROs();
    stopWatchingROs = null;
  }

  stopWatchingROs = watchDealerROs((ros) => {
    lastROs = ros;

    renderParkingAvailabilityView({
      parkingAvailabilityList,
      groupedLocations,
      ros: lastROs,
      getROArea,
      getROLot,
      onLotDoubleTap: (area, lot) => {
        window.location.href = `/pages/move-locate/move-locate-lot.html?area=${encodeURIComponent(area)}&lot=${encodeURIComponent(lot)}`;
      },
    });

    refreshLotTagList();

    if (pendingRouteTag && !currentRO?.id) {
      findVehicle();
    }

    if (currentRO?.id) {
      const updatedRO = ros.find((ro) => ro.id === currentRO.id);

      if (updatedRO) {
        currentRO = updatedRO;
        renderSelectedVehicle(updatedRO);
      }
    }
  });
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    loadDealerROs();
  }
});

function hideUpdateLocationPanel() {
  if (!updateLocationPanel) {
    return;
  }

  updateLocationPanel.classList.add("hidden");

  if (saveUpdatedLocationButton) {
    saveUpdatedLocationButton.disabled = true;
  }

  if (updateLocationBlockingInput) {
    updateLocationBlockingInput.value = "";
  }

  if (updateLocationButton) {
    updateLocationButton.textContent = "Update location";
  }

  if (updateLocationVehicleLine) {
    updateLocationVehicleLine.textContent = "";
  }

  if (vehicleResultCard && currentRO?.id) {
    vehicleResultCard.classList.remove("hidden");
  }
}

function fillUpdateLocationLots() {
  if (!updateLocationLotSelect || !updateLocationAreaSelect) {
    return;
  }

  const area = updateLocationAreaSelect.value;

  updateLocationLotSelect.innerHTML = `<option value="">Select lot...</option>`;

  (groupedLocations[area] || []).forEach((lot) => {
    const option = document.createElement("option");

    option.value = lot.label;
    option.textContent = lot.label;

    updateLocationLotSelect.appendChild(option);
  });

  if (saveUpdatedLocationButton) {
    saveUpdatedLocationButton.disabled = true;
  }
}

function showUpdateLocationPanel() {
  if (!updateLocationAreaSelect || !updateLocationPanel) {
    return;
  }

  updateLocationAreaSelect.innerHTML = `<option value="">Select location...</option>`;

  Object.keys(groupedLocations).forEach((area) => {
    const option = document.createElement("option");

    option.value = area;
    option.textContent = formatAreaLabel(area);

    updateLocationAreaSelect.appendChild(option);
  });

  fillUpdateLocationLots();
  updateLocationPanel.classList.remove("hidden");

  if (updateLocationButton) {
    updateLocationButton.textContent = "Back";
  }

  if (saveUpdatedLocationButton) {
    saveUpdatedLocationButton.disabled = true;
    saveUpdatedLocationButton.textContent = "Save";
  }

  if (vehicleResultCard) {
    vehicleResultCard.classList.add("hidden");
  }

  if (updateLocationVehicleLine && currentRO) {
    const area = getROArea(currentRO);
    const lot = getROLot(currentRO);
    const tag = getROTag(currentRO) || "—";
    const roNumber = currentRO[ROS_FIELDS.roNumber] || "—";
    const where = formatAreaLot(area, lot) || "No location saved";

    updateLocationVehicleLine.textContent = `Tag ${tag} · RO ${roNumber} · ${where}`;
  }

  showMessage("Pick the lot, then Save location.");
}

async function beginUpdateLocation() {
  hideUpdateLocationPanel();
  await findVehicle();

  if (!currentRO?.id) {
    return;
  }

  if (isMoving(currentRO)) {
    showMessage(
      "This car is in a move. Finish or cancel that move before updating the lot.",
    );
    return;
  }

  showUpdateLocationPanel();
}

async function saveUpdatedLocation() {
  clearMessage();

  if (!currentRO?.id) {
    showMessage("Enter the tag, then Update location.");
    return;
  }

  const finalArea = String(updateLocationAreaSelect?.value || "").trim();
  const finalLot = String(updateLocationLotSelect?.value || "").trim();

  if (!finalArea || !finalLot) {
    showMessage("Select the location and lot.");
    return;
  }

  const blockingTag = normalizeTag(
    updateLocationBlockingInput?.value || "",
  );

  if (blockingTag && blockingTag === getROTag(currentRO)) {
    showFailedSave("A vehicle cannot block itself.");
    return;
  }

  if (blockingTag) {
    const blockedRO = await findActiveROByTag(blockingTag);
    if (!blockedRO) {
      showFailedSave(`Blocking tag ${blockingTag} was not found.`);
      return;
    }
    const blockedArea = getROArea(blockedRO);
    const blockedLot = getROLot(blockedRO);
    if (!blockedLot) {
      showFailedSave(`Cannot block tag ${blockingTag} — its lot is not set.`);
      return;
    }
    if (blockedLot !== finalLot) {
      showFailedSave(`Cannot block tag ${blockingTag} — it is in ${blockedLot}, not ${finalLot}.`);
      return;
    }
    if (blockedArea && blockedArea !== finalArea) {
      showFailedSave(`Cannot block tag ${blockingTag} — it is in a different area.`);
      return;
    }
  }

  lastROs = await getDealerROs();

  const freshRO = lastROs.find((ro) => ro.id === currentRO.id);

  if (!freshRO || String(freshRO.status || "").toLowerCase() === "archived") {
    showMessage("This RO is archived. Location updates are only for active Tracker ROs.");
    return;
  }

  if (isMoving(freshRO)) {
    showMessage(
      "This car is in a move. Finish or cancel that move before updating the lot.",
    );
    return;
  }

  saveUpdatedLocationButton.disabled = true;
  saveUpdatedLocationButton.innerHTML = `<span class="dexp-spinner"></span> Saving…`;

  try {
    await saveVehicleLocation({
      ro: freshRO,
      area: finalArea,
      lot: finalLot,
      blockingTag,
    });

    hideUpdateLocationPanel();
    vehicleResultCard?.classList.add("hidden");
    document.querySelector(".move-search-row")?.classList.add("hidden");
    document.getElementById("moveSecondaryActions")?.classList.add("hidden");
    document.getElementById("updateLocationButton")?.classList.add("hidden");

    showMessage(
      blockingTag
        ? `Location updated to ${formatAreaLot(finalArea, finalLot)}. Blocking ${blockingTag}.`
        : `Location updated to ${formatAreaLot(finalArea, finalLot)}.`,
    );

    setTimeout(() => {
      resetMoveLocateForm();
      clearMessage();
    }, 1500);
  } catch (error) {
    console.error(error);
    saveUpdatedLocationButton.disabled = false;
    saveUpdatedLocationButton.textContent = "Save";
    showMessage("Could not update location.");
  }
}

function applyOpenMoveLock(moves = []) {
  ownedOpenMoves = Array.isArray(moves) ? moves : [];
  const locked = ownedOpenMoves.length > 0;

  document.querySelector(".move-search-row")?.classList.toggle("hidden", locked);
  document.getElementById("moveSecondaryActions")?.classList.toggle("hidden", locked);
  if (addTagButton) addTagButton.classList.toggle("hidden", locked);
  document.getElementById("updateLocationButton")?.classList.toggle("hidden", locked);
}

async function findVehicle() {
  clearMessage();

  if (ownedOpenMoves.length) {
    const openTag = String(getROTag(ownedOpenMoves[0]) || ownedOpenMoves[0].tagNumber || "").toUpperCase();
    const typed = vehicleSearchInput.value.trim().toUpperCase();
    if (typed !== openTag) {
      showMessage(`Finish tag ${openTag} before searching.`);
      return;
    }
  }

  const searchValue = vehicleSearchInput.value.trim().toUpperCase();

  if (!searchValue) {
    showMessage(
      searchMode === "vin"
        ? "Enter VIN or VIN Last 8."
        : "Enter RO # or Tag #.",
    );
    return;
  }

  lastROs = await getDealerROs();

  let match = lastROs.find((ro) => {
    const roNumber = String(ro[ROS_FIELDS.roNumber] || "").trim().toUpperCase();
    const tagNumber = String(ro[ROS_FIELDS.tagNumber] || "").trim().toUpperCase();

    const vin = String(
      ro[ROS_FIELDS.vin] || ro.vin || ro.vehicleVin || ro.fullVin || "",
    ).toUpperCase();

    const vinLast8 = String(
      ro[ROS_FIELDS.vinLast8] || ro.vinLast8 || vin.slice(-8) || "",
    ).toUpperCase();

    if (searchMode === "vin") {
      return vin === searchValue || vinLast8 === searchValue;
    }

    return roNumber === searchValue || tagNumber === searchValue;
  });

if (!match && searchMode !== "vin") {
    match =
      (await findActiveROByTag(searchValue)) ||
      (await findActiveROByNumber(searchValue)) ||
      (await findLatestArchivedROByTag(searchValue));
  }

  if (!match) {
    currentRO = null;
    currentMoveGroup = [];
    vehicleResultCard.classList.add("hidden");
    vehicleDetailsPanel.classList.add("hidden");
    finalLocationPanel.classList.add("hidden");
    cancelMoveButton.classList.add("hidden");
    overrideCancelMoveButton.classList.add("hidden");

    if (takeOverMoveButton) {
      takeOverMoveButton.classList.add("hidden");
    }

    renderMoveDestination(null);
    showMessage("Vehicle not found.");
    return;
  }

  if (String(match.status || "").toLowerCase() === "archived") {
    currentRO = match;
    currentMoveGroup = [];
    renderSelectedVehicle(match);
    vehicleResultCard.classList.remove("hidden");
    vehicleDetailsPanel.classList.add("hidden");
    finalLocationPanel.classList.add("hidden");
    cancelMoveButton.classList.add("hidden");
    overrideCancelMoveButton.classList.add("hidden");
    startMoveButton.classList.add("hidden");

    if (takeOverMoveButton) {
      takeOverMoveButton.classList.add("hidden");
    }

    document.getElementById("updateLocationButton")?.classList.add("hidden");
    document.getElementById("addTagButton")?.classList.remove("hidden");
    document.getElementById("clearSearchButton")?.classList.remove("hidden");
    document.getElementById("moveSearchBackRow")?.classList.add("hidden");
    document.getElementById("moveSearchBackRow")?.classList.add("hidden");
    searchVehicleButton.disabled = true;
    renderMoveDestination(null);

const where = formatAreaLot(getROArea(match), getROLot(match));
    const archivedDate = formatDateTime(match.archivedAtMs || match.archivedAt);
    const parts = ["This car was picked up."];

    if (archivedDate) {
      parts.push(`Archived ${archivedDate}.`);
    }

    if (where) {
      parts.push(`Last location: ${where}.`);
    }

    showMessage(parts.join(" "));
    return;
  }

  pendingRouteTag = "";
  currentRO = match;

  if (isMoving(match) && isMoveOwner(match)) {
    currentMoveGroup = getCurrentMoveGroup(match);
    renderUnifiedMoveCards();
  } else {
    currentMoveGroup = [];
  }

  renderSelectedVehicle(match);
  vehicleResultCard.classList.remove("hidden");
  document.getElementById("addTagButton")?.classList.add("hidden");
  document.getElementById("moveSearchBackRow")?.classList.add("hidden");

  if (isMoving(match) && isMoveOwner(match)) {
    document.querySelector(".move-search-row")?.classList.add("hidden");
    document.getElementById("updateLocationButton")?.classList.add("hidden");
    document.getElementById("moveSecondaryActions")?.classList.add("hidden");
    document.getElementById("clearSearchButton")?.classList.add("hidden");
  } else {
    if (activeNotificationId || activeRequestId) {
      document.getElementById("clearSearchButton")?.classList.add("hidden");
    } else {
      document.getElementById("clearSearchButton")?.classList.remove("hidden");
    }
    document.getElementById("updateLocationButton")?.classList.remove("hidden");
  }

  searchVehicleButton.disabled = true;
  moveLocateMessage.classList.remove("dexp-loading");
  showMessage("Vehicle found.");
  renderMoveDestination(match);

  if (activeNotificationId || activeRequestId) {
    setArrivedFromRequest(true);
  }
}

function renderSelectedVehicle(ro) {
  const area = getROArea(ro);
  const lot = getROLot(ro);
  const moveStatus = ro.moveStatus || "";
  const blockedByChain = buildBlockedByChain(ro, lastROs);

  if (previewTag) previewTag.textContent = getROTag(ro) || "—";
  if (previewRO) previewRO.textContent = ro[ROS_FIELDS.roNumber] || "—";
  if (previewLocation) previewLocation.textContent = formatAreaLot(area, lot) || "No location saved";
  if (previewStatus) previewStatus.textContent = moveStatus || "Parked";
  if (previewBlockedBy) previewBlockedBy.textContent = blockedByChain.join(", ") || "—";

  moveChainPanel.classList.add("hidden");
  moveChainList.innerHTML = "";

  detailCustomerName.textContent = ro[ROS_FIELDS.customerName] || "";
  detailVIN.textContent = ro[ROS_FIELDS.vin] || "";

  detailVehicle.textContent = [
    ro[ROS_FIELDS.year] || "",
    ro[ROS_FIELDS.make] || "",
    ro[ROS_FIELDS.model] || "",
  ]
    .filter(Boolean)
    .join(" ");

  detailAdvisor.textContent =
    ro[ROS_FIELDS.advisorName] || ro.advisorName || "";

  document.getElementById("detailMoveStartedBy").textContent =
    ro.moveStartedBy || "";

  document.getElementById("detailMoveStartedAt").textContent = formatDateTime(
    ro.moveStartedAt,
  );

  vehicleResultCard.classList.remove("hidden");

  if (isMoving(ro)) {
    startMoveButton.classList.add("hidden");
    document.querySelector(".move-search-row")?.classList.add("hidden");
    document.querySelector(".move-card-header .tool-help")?.classList.add("hidden");
    document.getElementById("updateLocationButton")?.classList.add("hidden");
    document.getElementById("moveSecondaryActions")?.classList.add("hidden");

    if (isMoveOwner(ro)) {
      finalLocationPanel.classList.remove("hidden");
      cancelMoveButton.classList.remove("hidden");
      document.getElementById("clearSearchButton")?.classList.add("hidden");
      overrideCancelMoveButton.classList.add("hidden");

      if (takeOverMoveButton) {
        takeOverMoveButton.classList.add("hidden");
      }

      currentMoveGroup = getCurrentMoveGroup(ro);
      renderUnifiedMoveCards();
    } else {
      finalLocationPanel.classList.add("hidden");
      cancelMoveButton.classList.add("hidden");
      overrideCancelMoveButton.classList.remove("hidden");

      if (takeOverMoveButton) {
        takeOverMoveButton.classList.remove("hidden");
      }

      showMessage(
        `Vehicle is already being moved by ${ro.moveStartedBy || "another user"}.`,
      );
    }

    return;
  }

  finalLocationPanel.classList.add("hidden");
  cancelMoveButton.classList.add("hidden");
  overrideCancelMoveButton.classList.add("hidden");

  if (takeOverMoveButton) {
    takeOverMoveButton.classList.add("hidden");
  }

  startMoveButton.classList.remove("hidden");
  renderMoveDestination(ro);
}

function toggleDetails() {
  vehicleDetailsPanel.classList.toggle("hidden");

  detailsButton.textContent = vehicleDetailsPanel.classList.contains("hidden")
    ? "View Details"
    : "Hide Details";
}

async function startMove() {
  clearMessage();

  if (!currentRO?.id) {
    showMessage("Find a vehicle first.");
    return;
  }

  lastROs = await getDealerROs();

  let freshCurrentRO = lastROs.find((ro) => ro.id === currentRO.id);

  if (!freshCurrentRO && currentRO?.id) {
    freshCurrentRO = await getRO(currentRO.id);
  }

  if (!freshCurrentRO) {
    moveLocateMessage.classList.remove("dexp-loading");
    showMessage("Vehicle not found.");
    return;
  }

  const blockingOwned = findBlockingOwnedMove(lastROs, freshCurrentRO);

  if (blockingOwned) {
    showMessage(
      `Finish tag ${getROTag(blockingOwned) || blockingOwned.tagNumber} before starting another move.`,
    );
    vehicleSearchInput.value = getROTag(blockingOwned) || "";
    await findVehicle();
    return;
  }

  if (isMoving(freshCurrentRO) && !isMoveOwner(freshCurrentRO)) {
    currentRO = freshCurrentRO;
    renderSelectedVehicle(freshCurrentRO);
    showMessage(
      `Vehicle is already being moved by ${freshCurrentRO.moveStartedBy || "another user"}.`,
    );
    return;
  }

  if (isMoving(freshCurrentRO) && isMoveOwner(freshCurrentRO)) {
    currentRO = freshCurrentRO;
    currentMoveGroup = getCurrentMoveGroup(freshCurrentRO);
    renderUnifiedMoveCards();
    showMessage("Move already started.");
    return;
  }

  const moveGroup = buildMoveGroup(freshCurrentRO, lastROs);

  const alreadyMoving = moveGroup.find((ro) => {
    return isMoving(ro) && !isMoveOwner(ro);
  });

  if (alreadyMoving) {
    showMessage(
      `${getROTag(alreadyMoving)} is already being moved by ${alreadyMoving.moveStartedBy || "another user"
      }.`,
    );
    return;
  }

  const session = getSession();
  const startedAt = Date.now();
  const startedBy = getSessionUserName();
  const startedByUid = session?.uid || "";
  const deviceId = getDeviceId();
  const moveGroupId = crypto.randomUUID();
  const targetTag = getROTag(freshCurrentRO);

  try {
    for (const [index, ro] of moveGroup.entries()) {
      await updateRO(
        ro.id,
        {
          moveStatus: "moving",
          moveStartedAt: startedAt,
          moveStartedBy: startedBy,
          moveStartedByUid: startedByUid,
          moveStartedDeviceId: deviceId,

          moveGroupId,
          moveGroupTargetId: freshCurrentRO.id,
          moveGroupTargetTag: targetTag,
          moveGroupOrder: index + 1,
        },
        {
          eventType:
            ro.id === freshCurrentRO.id
              ? "vehicle_move_started"
              : "vehicle_group_move_started",
          module: "move-locate",
          message:
            ro.id === freshCurrentRO.id
              ? "Target vehicle move started"
              : `Blocker ${getROTag(ro)} move started for target ${targetTag}`,
        },
      );
    }

    lastROs = await getDealerROs();

    currentMoveGroup = lastROs
      .filter((ro) => ro.moveGroupId === moveGroupId)
      .sort((a, b) => (a.moveGroupOrder || 0) - (b.moveGroupOrder || 0));

    currentRO =
      currentMoveGroup.find((ro) => ro.id === freshCurrentRO.id) ||
      freshCurrentRO;

    startMoveButton.classList.add("hidden");
    if (releaseRequestButton) {
      releaseRequestButton.classList.add("hidden");
    }
    cancelMoveButton.classList.remove("hidden");
    finalLocationPanel.classList.remove("hidden");

    if (activeNotificationId) {
      await markNotificationInProgress(activeNotificationId);
    }

    if (activeRequestId) {
      await markRequestInProgress(activeRequestId);
    }

    renderUnifiedMoveCards();
    renderSelectedVehicle(currentRO);

    showMessage(
      currentMoveGroup.length > 1
        ? `${currentMoveGroup.length} vehicles locked for move. Select final locations for all.`
        : "Vehicle locked for move. Select final location.",
    );
  } catch (error) {
    console.error(error);
    showMessage("Could not start move.");
  }
}

function getCurrentMoveGroup(ro) {
  if (!ro?.moveGroupId) {
    return [ro];
  }

  const group = lastROs
    .filter((item) => item.moveGroupId === ro.moveGroupId)
    .sort((a, b) => (a.moveGroupOrder || 0) - (b.moveGroupOrder || 0));

  return group.length ? group : [ro];
}

// public/pages/move-locate/move-locate.js
// Restored local render functions. No logic change.

function renderUnifiedMoveCards() {
  groupFinalLocationList.innerHTML = "";

  hideOldSingleSaveUi();
  showUnifiedSaveButton();

  if (!currentMoveGroup.length) {
    updateUnifiedSaveButtonState();
    return;
  }

  currentMoveGroup.forEach((ro) => {
    const card = document.createElement("div");

    card.className = "tool-preview";
    card.style.marginBottom = "10px";

    card.innerHTML = `
      <div>
          <label>
            Final Area
            <select class="group-area-select" data-id="${ro.id}">
              <option value="">Select area...</option>
              ${Object.keys(groupedLocations)
        .map(
          (area) =>
            `<option value="${escapeHtml(area)}">${escapeHtml(
              formatAreaLabel(area),
            )}</option>`,
        )
        .join("")}
            </select>
          </label>

          <label>
            Final Lot
            <select class="group-lot-select" data-id="${ro.id}">
              <option value="">Select area first...</option>
            </select>
          </label>

          <label>
            Blocking Tag
            <input
              class="group-blocking-input"
              data-id="${ro.id}"
              type="text"
              placeholder="Tag this car is blocking"
            />
          </label>
      </div>
    `;

    groupFinalLocationList.appendChild(card);
  });

  groupFinalLocationList
    .querySelectorAll(".group-area-select")
    .forEach((select) => {
      select.addEventListener("change", () => {
        const roId = select.dataset.id;
        const lotSelect = groupFinalLocationList.querySelector(
          `.group-lot-select[data-id="${roId}"]`,
        );

        lotSelect.innerHTML = `<option value="">Select lot...</option>`;

        const lots = groupedLocations[select.value] || [];

        lots.forEach((lot) => {
          const option = document.createElement("option");

          option.value = lot.label;
          option.textContent = lot.label;

          lotSelect.appendChild(option);
        });

        updateUnifiedSaveButtonState();
      });
    });

  groupFinalLocationList
    .querySelectorAll(".group-lot-select")
    .forEach((select) => {
      select.addEventListener("change", updateUnifiedSaveButtonState);
    });

  groupFinalLocationList
    .querySelectorAll(".group-blocking-input")
    .forEach((input) => {
      input.addEventListener("input", () => {
        input.value = normalizeTag(input.value);
      });
    });

  updateUnifiedSaveButtonState();
}

function hideOldSingleSaveUi() {
  if (singleFinalLocationControls) {
    singleFinalLocationControls.classList.add("hidden");
  }

  if (singleSaveLocationRow) {
    singleSaveLocationRow.classList.add("hidden");
  }

  if (saveLocationButton) {
    saveLocationButton.disabled = true;
  }
}

function showUnifiedSaveButton() {
  if (groupSaveLocationRow) {
    groupSaveLocationRow.classList.remove("hidden");
  }
}

function hideUnifiedSaveButton() {
  if (groupSaveLocationRow) {
    groupSaveLocationRow.classList.add("hidden");
  }

  if (saveGroupLocationsButton) {
    saveGroupLocationsButton.disabled = true;
  }
}

function updateUnifiedSaveButtonState() {
  if (!saveGroupLocationsButton) {
    return;
  }

  if (!currentMoveGroup.length) {
    saveGroupLocationsButton.disabled = true;
    return;
  }

  const allHaveFinalLocation = currentMoveGroup.every((ro) => {
    const areaSelect = groupFinalLocationList.querySelector(
      `.group-area-select[data-id="${ro.id}"]`,
    );

    const lotSelect = groupFinalLocationList.querySelector(
      `.group-lot-select[data-id="${ro.id}"]`,
    );

    return Boolean(areaSelect?.value && lotSelect?.value);
  });

  saveGroupLocationsButton.disabled = !allHaveFinalLocation;
}

async function saveAllLocations() {
  clearMessage();

  if (!currentMoveGroup.length) {
    showMessage("No move to save.");
    return;
  }

  const saveItems = currentMoveGroup.map((ro) => {
    const areaSelect = groupFinalLocationList.querySelector(
      `.group-area-select[data-id="${ro.id}"]`,
    );

    const lotSelect = groupFinalLocationList.querySelector(
      `.group-lot-select[data-id="${ro.id}"]`,
    );

    const blockingInput = groupFinalLocationList.querySelector(
      `.group-blocking-input[data-id="${ro.id}"]`,
    );

    return {
      ro,
      finalArea: areaSelect?.value || "",
      finalLot: lotSelect?.value?.trim() || "",
      blockingTag: normalizeTag(blockingInput?.value || ""),
    };
  });

  const missingLocation = saveItems.find((item) => {
    return !item.finalArea || !item.finalLot;
  });

  if (missingLocation) {
    showMessage("Select final area and lot for every moving vehicle.");
    updateUnifiedSaveButtonState();
    return;
  }

  clearMoveValidationErrors();

  const validationMessage = await validateSaveItems(saveItems);

  if (validationMessage) {
    showMessage(validationMessage);
    updateUnifiedSaveButtonState();
    return;
  }

  saveGroupLocationsButton.disabled = true;

  try {
    for (const item of saveItems) {
      await saveOneMovedVehicle(item);
    }

    currentMoveGroup = [];
    groupFinalLocationList.innerHTML = "";

    finalLocationPanel.classList.add("hidden");
    cancelMoveButton.classList.add("hidden");
    startMoveButton.classList.remove("hidden");

    hideUnifiedSaveButton();

    lastROs = await getDealerROs();

    if (activeNotificationId) {
      await resolveNotificationRequest(activeNotificationId);
      activeNotificationId = "";
    }

    if (activeRequestId) {
      await completeRequest(activeRequestId);
      activeRequestId = "";
    }

    const savedTags = saveItems
      .map((item) => getROTag(item.ro))
      .filter(Boolean);

    const firstSaved = saveItems[0];
    const dropOff = formatAreaLot(firstSaved?.finalArea, firstSaved?.finalLot);
    const savedRO =
      lastROs.find((ro) => ro.id === firstSaved?.ro?.id) || firstSaved?.ro;

    renderMoveDestination(null);
    pendingRouteTag = "";

    if (savedRO) {
      currentRO = savedRO;
      renderSelectedVehicle(savedRO);
      vehicleResultCard.classList.remove("hidden");
    }

    if (savedTags.length === 1) {
      showMessage(
        dropOff
          ? `Dropped off Tag ${savedTags[0]} at ${dropOff}.`
          : `Location saved for Tag ${savedTags[0]}.`,
      );
    } else {
      showMessage(`Locations saved for ${savedTags.length} vehicles.`);
    }

    setTimeout(() => {
      resetMoveLocateForm();
    }, 1500);
  } catch (error) {
    console.error(error);
    showMessage(error?.message || "Could not save locations.");
    updateUnifiedSaveButtonState();
  }
}

function clearMoveValidationErrors() {
  groupFinalLocationList
    .querySelectorAll(".move-validation-error")
    .forEach((card) => {
      card.classList.remove("move-validation-error");
    });
}

async function validateSaveItems(saveItems) {
  for (const item of saveItems) {
    if (item.blockingTag && item.blockingTag === getROTag(item.ro)) {
      return "A vehicle cannot block itself.";
    }

    if (!item.blockingTag) {
      continue;
    }

    let blockedRO = findROByTag(item.blockingTag, lastROs);

    if (!blockedRO) {
      blockedRO = await findActiveROByTag(item.blockingTag);
    }

    if (!blockedRO) {
      return `Blocking tag ${item.blockingTag} was not found.`;
    }

    const blockedArea = getROArea(blockedRO);
    const blockedLot = getROLot(blockedRO);

    const card = groupFinalLocationList
      .querySelector(`.group-blocking-input[data-id="${item.ro.id}"]`)
      ?.closest(".tool-preview");

    if (card) {
      card.classList.remove("move-validation-error");
    }

    if (
      (blockedArea && blockedArea !== item.finalArea) ||
      (blockedLot && blockedLot !== item.finalLot)
    ) {
      if (card) {
        card.classList.add("move-validation-error");
      }

      return `Blocking tag ${item.blockingTag} is not in the same lot.`;
    }

    const chain = buildBlockedByChain(item.ro, lastROs);

    if (chain.includes(item.blockingTag)) {
      return "This would create a circular blocking chain.";
    }
  }

  return "";
}

async function saveOneMovedVehicle({ ro, finalArea, finalLot, blockingTag }) {
  const movedTag = getROTag(ro);

  await clearCarsBlockedByTag(movedTag);

  const freshRO = lastROs.find((r) => r.id === ro.id) || ro;
  const requestType = String(
    freshRO.activeRequestType || ro.activeRequestType || "",
  ).toLowerCase();
  const requestTitle = String(
    freshRO.activeRequestTitle || ro.activeRequestTitle || "",
  ).toLowerCase();
  const isWashRequest =
    requestType.includes("wash") || requestTitle.includes("wash");

  console.log("WASH CHECK", {
    isWashRequest,
    requestType,
    requestTitle,
    activeRequestTitle: freshRO?.activeRequestTitle,
    activeRequestType: freshRO?.activeRequestType,
    roId: ro.id,
  });

  const locationUpdates = {
    [ROS_FIELDS.currentLocation]: finalLot,
    currentLocation: finalLot,
    currentLocationArea: finalArea,

    blockedByTag: "",
    blockingTag: "",

    locationUpdatedAt: Date.now(),

    moveStatus: "",
    moveStartedAt: null,
    moveStartedBy: "",
    moveStartedByUid: "",
    moveStartedDeviceId: "",

    moveGroupId: "",
    moveGroupTargetId: "",
    moveGroupTargetTag: "",
    moveGroupOrder: null,

    finishMoveLeftAtMs: null,
    finishMoveNagAtMs: null,
  };

  if (isWashRequest) {
    const nowMs = Date.now();
    const session = getSession();
    Object.assign(locationUpdates, {
      washStatus: "pending",
      washQueuedAtMs: nowMs,
      washQueuedBy: session?.uid || "",
      washQueuedByName: session?.displayName || session?.email || "",
      priorityType: ro.isWaiter || ro.customerWaiting ? "waiter" : "normal",
      washWaiterAtMs: ro.isWaiter || ro.customerWaiting ? nowMs : null,
    });
  }

  await updateRO(
    ro.id,
    locationUpdates,
    {
      eventType: isWashRequest ? "sent_to_wash_from_move" : "location_updated",
      module: "move-locate",
      message: isWashRequest
        ? `Sent to wash at ${formatAreaLot(finalArea, finalLot)}`
        : `Vehicle moved to ${formatAreaLot(finalArea, finalLot)}`,
    },
  );

  lastROs = await getDealerROs();

  if (blockingTag) {
    await saveBlockingRelationship({
      blockerRO: {
        ...ro,
        [ROS_FIELDS.currentLocation]: finalLot,
        currentLocation: finalLot,
        currentLocationArea: finalArea,
      },
      blockedTag: blockingTag,
      area: finalArea,
      lot: finalLot,
    });
  }

  lastROs = await getDealerROs();
}

async function releaseOpenedRequest() {
  clearMessage();

  if (!activeNotificationId) {
    showMessage("No request to release.");
    return;
  }

  try {
    await releaseNotificationRequest(activeNotificationId);

    activeNotificationId = "";

    resetMoveLocateForm();

    showMessage("Request released.");
  } catch (error) {
    console.error(error);
    showMessage("Could not release request.");
  }
}

async function cancelMove() {
  clearMessage();

  if (!currentRO?.id) {
    showMessage("No vehicle selected.");
    return;
  }

  lastROs = await getDealerROs();

  const freshCurrentRO = lastROs.find((ro) => ro.id === currentRO.id);

  if (!freshCurrentRO) {
    showMessage("Vehicle not found.");
    return;
  }

  const moveGroup = getCurrentMoveGroup(freshCurrentRO);

  try {
    for (const ro of moveGroup) {
      await updateRO(
        ro.id,
        {
          moveStatus: "",
          moveStartedAt: null,
          moveStartedBy: "",
          moveStartedByUid: "",
          moveStartedDeviceId: "",

          moveGroupId: "",
          moveGroupTargetId: "",
          moveGroupTargetTag: "",
          moveGroupOrder: null,

          finishMoveLeftAtMs: null,
          finishMoveNagAtMs: null,
        },
        {
          eventType:
            moveGroup.length > 1
              ? "vehicle_group_move_cancelled"
              : "vehicle_move_cancelled",
          module: "move-locate",
          message:
            moveGroup.length > 1
              ? "Vehicle group move cancelled"
              : "Vehicle move cancelled",
        },
      );
    }
    if (activeNotificationId) {
      await releaseNotificationRequest(activeNotificationId);
    }

    if (activeRequestId) {
      await releaseRequestInProgress(activeRequestId);
    } else if (activeNotificationId) {
      await releaseRequestInProgressByNotificationId(activeNotificationId);
    }
    currentMoveGroup = [];
    currentRO = {
      ...freshCurrentRO,
      moveStatus: "",
      moveStartedAt: null,
      moveStartedBy: "",
      moveStartedByUid: "",
      moveStartedDeviceId: "",
      moveGroupId: "",
      moveGroupTargetId: "",
      moveGroupTargetTag: "",
      moveGroupOrder: null,
    };

    groupFinalLocationList.innerHTML = "";
    finalLocationPanel.classList.add("hidden");
    cancelMoveButton.classList.add("hidden");
    startMoveButton.classList.remove("hidden");

    hideUnifiedSaveButton();

    lastROs = await getDealerROs();

    renderSelectedVehicle(currentRO);

    showMessage(
      moveGroup.length > 1 ? "Group move cancelled." : "Move cancelled.",
    );

    setTimeout(resetMoveLocateForm, 2000);
  } catch (error) {
    console.error(error);
    showMessage("Could not cancel move.");
  }
}

async function overrideCancelMove() {
  clearMessage();

  if (!currentRO?.id) {
    return;
  }

  const confirmed = confirm("Override and cancel this move?");

  if (!confirmed) {
    return;
  }

  try {
    lastROs = await getDealerROs();

    const freshCurrentRO = lastROs.find((ro) => ro.id === currentRO.id);

    if (!freshCurrentRO) {
      showMessage("Vehicle not found.");
      return;
    }

    const moveGroup = getCurrentMoveGroup(freshCurrentRO);

    for (const ro of moveGroup) {
      await updateRO(
        ro.id,
        {
          moveStatus: "",
          moveStartedAt: null,
          moveStartedBy: "",
          moveStartedByUid: "",
          moveStartedDeviceId: "",

          moveGroupId: "",
          moveGroupTargetId: "",
          moveGroupTargetTag: "",
          moveGroupOrder: null,

          finishMoveLeftAtMs: null,
          finishMoveNagAtMs: null,
        },
        {
          eventType: "vehicle_move_override_cancelled",
          module: "move-locate",
          message: "Vehicle move overridden and cancelled",
        },
      );
    }

    currentMoveGroup = [];
    currentRO = {
      ...freshCurrentRO,
      moveStatus: "",
      moveStartedAt: null,
      moveStartedBy: "",
      moveStartedByUid: "",
      moveStartedDeviceId: "",
      moveGroupId: "",
      moveGroupTargetId: "",
      moveGroupTargetTag: "",
      moveGroupOrder: null,
    };

    lastROs = await getDealerROs();

    resetMoveLocateForm();

    showMessage("Move override cancelled.");
  } catch (error) {
    console.error(error);
    showMessage("Could not override move.");
  }
}

async function takeOverMove() {
  clearMessage();

  if (!currentRO?.id) {
    showMessage("No vehicle selected.");
    return;
  }

  const confirmed = confirm("Take over this move?");

  if (!confirmed) {
    return;
  }

  const session = getSession();
  const startedBy = getSessionUserName();
  const startedByUid = session?.uid || "";
  const deviceId = getDeviceId();

  try {
    lastROs = await getDealerROs();

    const freshCurrentRO = lastROs.find((ro) => ro.id === currentRO.id);

    if (!freshCurrentRO) {
      showMessage("Vehicle not found.");
      return;
    }

    const moveGroup = getCurrentMoveGroup(freshCurrentRO);

    for (const ro of moveGroup) {
      await updateRO(
        ro.id,
        {
          moveStartedBy: startedBy,
          moveStartedByUid: startedByUid,
          moveStartedDeviceId: deviceId,
          moveTakenOverAt: Date.now(),
        },
        {
          eventType: "vehicle_move_taken_over",
          module: "move-locate",
          message: `Move taken over by ${startedBy}`,
        },
      );
    }

    lastROs = await getDealerROs();

    currentRO =
      lastROs.find((ro) => ro.id === freshCurrentRO.id) || freshCurrentRO;

    currentMoveGroup = getCurrentMoveGroup(currentRO);

    finalLocationPanel.classList.remove("hidden");
    cancelMoveButton.classList.remove("hidden");
    overrideCancelMoveButton.classList.add("hidden");

    if (takeOverMoveButton) {
      takeOverMoveButton.classList.add("hidden");
    }

    renderUnifiedMoveCards();
    renderSelectedVehicle(currentRO);

    showMessage("Move taken over.");
  } catch (error) {
    console.error(error);
    showMessage("Could not take over move.");
  }
}

async function saveBlockingRelationship({ blockerRO, blockedTag, area, lot }) {
  const blockerTag = getROTag(blockerRO);
  const cleanBlockedTag = normalizeTag(blockedTag);

  if (!cleanBlockedTag) {
    return;
  }

  if (cleanBlockedTag === blockerTag) {
    throw new Error("A vehicle cannot block itself.");
  }

  const freshROs = await getDealerROs();
  const blockedRO = findROByTag(cleanBlockedTag, freshROs);

  if (!blockedRO?.id) {
    throw new Error(`Blocking tag ${cleanBlockedTag} was not found.`);
  }

  const blockedArea = getROArea(blockedRO);
  const blockedLot = getROLot(blockedRO);

  if (blockedArea && blockedArea !== area) {
    throw new Error(`Blocking tag ${cleanBlockedTag} is not in the same area.`);
  }

  if (blockedLot && blockedLot !== lot) {
    throw new Error(`Blocking tag ${cleanBlockedTag} is not in the same lot.`);
  }

  const blockerChain = buildBlockedByChain(blockerRO, freshROs);

  if (blockerChain.includes(cleanBlockedTag)) {
    throw new Error("This would create a circular blocking chain.");
  }

  await updateRO(
    blockedRO.id,
    {
      blockedByTag: blockerTag,
    },
    {
      eventType: "vehicle_blocked",
      module: "move-locate",
      message: `${cleanBlockedTag} is blocked by ${blockerTag}`,
    },
  );
}

async function clearCarsBlockedByTag(tag) {
  const currentTag = normalizeTag(tag);

  if (!currentTag) {
    return;
  }

  const freshROs = await getDealerROs();

  const blockedCars = freshROs.filter((ro) => {
    return normalizeTag(ro.blockedByTag || "") === currentTag;
  });

  for (const blockedCar of blockedCars) {
    await updateRO(
      blockedCar.id,
      {
        blockedByTag: "",
      },
      {
        eventType: "blocked_by_cleared",
        module: "move-locate",
        message: `Blocked by tag ${currentTag} cleared because blocker moved`,
      },
    );
  }

  lastROs = await getDealerROs();
}

function hasUnsavedOwnedMove() {
  return currentMoveGroup.some((ro) => isMoving(ro) && isMoveOwner(ro));
}

window.addEventListener("beforeunload", () => {
  // Move is already saved on Start Move. Do not warn.
});

function resetMoveLocateForm() {
  currentRO = null;
  currentMoveGroup = [];
  setArrivedFromRequest(false);
  setArrivedFromRequest(false);
  vehicleSearchInput.value = "";
  searchVehicleButton.disabled = true;
  document.getElementById("updateLocationButton")?.classList.add("hidden");
  document.getElementById("clearSearchButton")?.classList.add("hidden");
  document.getElementById("moveSearchBackRow")?.classList.remove("hidden");

  if (ownedOpenMoves.length) {
    applyOpenMoveLock(ownedOpenMoves);
  } else {
    document.getElementById("addTagButton")?.classList.remove("hidden");
    document.querySelector(".move-search-row")?.classList.remove("hidden");
    document.getElementById("moveSecondaryActions")?.classList.remove("hidden");
  }

  vehicleResultCard.classList.add("hidden");
  vehicleDetailsPanel.classList.add("hidden");
  moveChainPanel.classList.add("hidden");
  finalLocationPanel.classList.add("hidden");

  cancelMoveButton.classList.add("hidden");
  overrideCancelMoveButton.classList.add("hidden");

  if (takeOverMoveButton) {
    takeOverMoveButton.classList.add("hidden");
  }

  startMoveButton.classList.remove("hidden");

  if (releaseRequestButton) {
    releaseRequestButton.classList.add("hidden");
  }

  groupFinalLocationList.innerHTML = "";

  hideOldSingleSaveUi();
  hideUnifiedSaveButton();
  renderMoveDestination(null);
  clearMessage();

  if (moveAreaSelect) {
    moveAreaSelect.value = "";
  }

  if (finalLocationSelect) {
    finalLocationSelect.innerHTML = `<option value="">Select area first...</option>`;
  }

  if (blocksTagInput) {
    blocksTagInput.value = "";
  }
}

function setArrivedFromRequest(on) {
  document.querySelector(".move-search-row")?.classList.toggle("hidden", on);
  document.querySelector(".move-card-header .tool-help")?.classList.toggle("hidden", on);
}

function showMessage(message) {
  moveLocateMessage.textContent = message;
  const fail =
    message === "Vehicle not found." ||
    message.startsWith("Could not") ||
    message.startsWith("This car was picked up") ||
    message.startsWith("Cannot block") ||
    message.startsWith("A vehicle cannot") ||
    message.includes("not allowed") ||
    message.includes("in a move") ||
    message.includes("was not found");
  moveLocateMessage.classList.toggle("fail", fail);
  moveLocateMessage.classList.toggle("ok", !fail && Boolean(message));
  moveLocateMessage.classList.toggle(
    "move-found-message",
    message === "Vehicle found.",
  );
  moveLocateMessage.classList.toggle(
    "move-saved-message",
    message.startsWith("Dropped off") || message.startsWith("Locations saved"),
  );
}

function showFailedSave(message) {
  currentRO = null;
  hideUpdateLocationPanel();
  vehicleResultCard?.classList.add("hidden");
  document.querySelector(".move-search-row")?.classList.add("hidden");
  document.getElementById("moveSecondaryActions")?.classList.add("hidden");
  document.getElementById("updateLocationButton")?.classList.add("hidden");
  document.getElementById("addTagButton")?.classList.add("hidden");

  showMessage(message);

  document.getElementById("moveSearchBackButton")?.classList.add("hidden");
  document.getElementById("moveFinishBackButton")?.classList.remove("hidden");
}

function clearMessage() {
  moveLocateMessage.textContent = "";
  moveLocateMessage.classList.remove("move-found-message");
  moveLocateMessage.classList.remove("move-saved-message");
}

function renderMoveDestination(ro) {
  if (!moveDestinationLine) {
    return;
  }

  const title = String(ro?.activeRequestTitle || "").trim();

  if (!title) {
    moveDestinationLine.textContent = "";
    moveDestinationLine.classList.add("hidden");
    return;
  }

  moveDestinationLine.textContent = `To: ${title}`;
  moveDestinationLine.classList.remove("hidden");
}

async function showAddTagPanel() {
  if (!addTagPanel) return;

  document.querySelector(".move-search-row")?.classList.add("hidden");
  document.getElementById("moveSecondaryActions")?.classList.add("hidden");
  document.getElementById("moveSearchBackRow")?.classList.add("hidden");
  vehicleResultCard?.classList.add("hidden");
  hideUpdateLocationPanel();

  addTagPanel.classList.remove("hidden");
  if (addTagInput) addTagInput.value = "";
  if (addTagRoInput) addTagRoInput.value = "";
  clearMessage();
  showMessage("Enter tag and pick advisor.");

  if (addTagAdvisorInput) {
    addTagAdvisorInput.innerHTML = `<option value="">Select advisor...</option>`;

    try {
      const users = await getAllUsers();
      const advisors = users
        .filter((u) => u.role === "advisor" && u.active !== false)
        .sort((a, b) =>
          String(a.displayName || a.companyId || "").localeCompare(
            String(b.displayName || b.companyId || ""),
          ),
        );

      advisors.forEach((advisor) => {
        const option = document.createElement("option");
        option.value = String(advisor.companyId || "").trim();
        option.textContent = `${advisor.displayName || "Advisor"} (${advisor.companyId || ""})`;
        addTagAdvisorInput.appendChild(option);
      });
    } catch (error) {
      console.error(error);
      showMessage("Could not load advisors.");
    }
  }
}

function hideAddTagPanel() {
  if (!addTagPanel) return;
  addTagPanel.classList.add("hidden");
  document.getElementById("moveSearchBackRow")?.classList.remove("hidden");
  document.getElementById("updateLocationButton")?.classList.add("hidden");
  clearMessage();
  if (ownedOpenMoves.length) {
    applyOpenMoveLock(ownedOpenMoves);
    return;
  }
  document.querySelector(".move-search-row")?.classList.remove("hidden");
  document.getElementById("moveSecondaryActions")?.classList.remove("hidden");
  document.getElementById("addTagButton")?.classList.remove("hidden");
}

async function saveAddTag() {
  clearMessage();

  const tagNumber = String(addTagInput?.value || "").trim();
  const advisorNumber = String(addTagAdvisorInput?.value || "").trim();
  const roNumber = String(addTagRoInput?.value || "").trim();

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

    hideAddTagPanel();
    showMessage(`Tag ${tagNumber} added.`);
  } catch (error) {
    console.error(error);

    if (addTagInput) addTagInput.value = "";
    if (addTagAdvisorInput) addTagAdvisorInput.value = "";
    if (addTagRoInput) addTagRoInput.value = "";
    hideAddTagPanel();

    const msg = error?.message || "Could not add tag.";
    const displayMsg = msg.includes("already exists")
      ? `Tag ${tagNumber} already exists. Not added.`
      : msg;

    showMessage(displayMsg);

    // Make the reject message bigger, then clear it after 4 seconds
    if (moveLocateMessage) {
      moveLocateMessage.style.fontSize = "1.15rem";
      moveLocateMessage.style.fontWeight = "600";
      moveLocateMessage.style.color = "#c0392b";
    }

    setTimeout(() => {
      clearMessage();
      if (moveLocateMessage) {
        moveLocateMessage.style.fontSize = "";
        moveLocateMessage.style.fontWeight = "";
        moveLocateMessage.style.color = "";
      }
    }, 4000);
  } finally {
    if (saveAddTagButton) {
      saveAddTagButton.disabled = false;
      saveAddTagButton.textContent = "Save Tag";
    }
  }
}