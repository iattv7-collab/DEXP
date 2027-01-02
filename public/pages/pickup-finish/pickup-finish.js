// public/pages/pickup-finish/pickup-finish.js
// Small finish screen for a customer pickup. Destination comes from admin.

import { renderAppHeader } from "/js/shared/app-header.js";
import { protectRoute } from "/js/core/router.js";
import { getSession } from "/js/core/session.js";
import { MODULES } from "/js/config/modules.js";
import { ROS_FIELDS } from "/js/config/ros-fields.js";

import { findActiveROByTag, getRO, updateRO, getDealerROs } from "/js/services/firestore/ros-service.js?v=2";
import { getPickupSettings } from "/js/services/firestore/pickup-settings-service.js";
import {
  getActiveLocations,
  groupLocationsByArea,
} from "/js/services/firestore/locations-service.js";
import {
  buildBlockedByChain,
  findROByTag,
  getROTag,
  getROArea,
  getROLot,
} from "/pages/move-locate/move-locate-move.js";
import { normalizeTag, formatAreaLabel, formatAreaLot } from "/pages/move-locate/move-locate-helpers.js";
import {
  completeRequest,
  markRequestInProgress,
  releaseRequestInProgress,
} from "/js/services/firestore/requests-service.js?v=20270101e";
import { doc, onSnapshot, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db } from "/js/services/firebase/firestore.js";
import {
  resolveNotificationRequest,
  releaseNotificationRequest,
  openNotificationRequest,
  markNotificationInProgress,
} from "/js/services/firestore/notification-requests-service.js";

protectRoute({
  allowedModules: [MODULES.MOVE_LOCATE],
});

const card = document.getElementById("pickupFinishCard");
const message = document.getElementById("pickupFinishMessage");

const params = new URLSearchParams(window.location.search);
const tagNumber = String(params.get("tagNumber") || "").trim();
const requestId = String(params.get("requestId") || "").trim();
const notificationId = String(params.get("notificationId") || "").trim();

let currentRO = null;
let destination = null;
let allROs = [];
let groupedLocations = {};
let moveRows = [];
let removed = false;

function watchForCancellation() {
  if (!requestId) return;

  onSnapshot(doc(db, "requests", requestId), (snap) => {
    const data = snap.exists() ? snap.data() || {} : {};
    if (removed || String(data.status || "") !== "cancelled") return;

    removed = true;
    const place = currentRO?.currentLocation || currentRO?.currentLocationArea || "";
    const text = place
      ? `This pickup was cancelled. Return the vehicle to ${place}.`
      : "This pickup was cancelled. Return the vehicle to where you picked it up.";

    card.hidden = true;
    show(text);
    window.alert(text);
    window.location.href = "/pages/dashboard/index.html";
  });
}

window.addEventListener("dexp-session-ready", () => {
  renderAppHeader({ title: "Pickup Finish" });
  watchForCancellation();
  loadFinish();
});

async function loadFinish() {
  message.innerHTML = `<span class="dexp-spinner"></span> Loading…`;
  card.hidden = true;

  if (!tagNumber) {
    show("Missing tag.");
    return;
  }

  try {
    destination = await getPickupSettings();
    if (!destination?.destinationLabel) {
      show("No pickup destination is set. Set it in Location Settings.");
      return;
    }

    currentRO = await findActiveROByTag(tagNumber);
    if (!currentRO?.id) {
      show("No active RO found for this tag.");
      return;
    }

    if (String(currentRO.status || "").toLowerCase() === "archived") {
      show("This RO is archived.");
      return;
    }

    allROs = await getDealerROs();
    const locations = await getActiveLocations();
    groupedLocations = groupLocationsByArea(locations);
    buildMoveRows();
    renderCard();
  } catch (error) {
    console.error(error);
    show(error?.message || "Could not load pickup.");
  }
}

function buildMoveRows() {
  const chain = buildBlockedByChain(currentRO, allROs);
  const frontFirst = [...chain].reverse();
  const blockers = frontFirst
    .map((tag) => findROByTag(tag, allROs))
    .filter((ro) => ro?.id);

  moveRows = [
    ...blockers.map((ro) => ({ ro, isTarget: false, done: false })),
    { ro: currentRO, isTarget: true, done: false },
  ];
}

function areaOptions() {
  return Object.keys(groupedLocations)
    .map((area) => `<option value="${escapeHtml(area)}">${escapeHtml(formatAreaLabel(area))}</option>`)
    .join("");
}

function lotOptions(area) {
  return (groupedLocations[area] || [])
    .map((lot) => `<option value="${escapeHtml(lot.label)}">${escapeHtml(lot.label)}</option>`)
    .join("");
}

function renderCard() {
  if (removed) return;
  const session = getSession();
  const moving = currentRO.moveStatus === "moving";
  const mine = currentRO.moveStartedByUid === session?.uid;
  const vehicle = [currentRO.year, currentRO.make, currentRO.model]
    .filter(Boolean)
    .join(" ");
  const currentWhere = formatAreaLot(getROArea(currentRO), getROLot(currentRO)) || "No location saved";
  const blockersLeft = moveRows.some((row) => !row.isTarget && !row.done);

  let rowsHtml = "";
  moveRows.forEach((row, index) => {
    const tag = getROTag(row.ro) || "—";
    const where = formatAreaLot(getROArea(row.ro), getROLot(row.ro)) || "—";

    if (row.done) {
      rowsHtml += `
        <div style="border:1px solid #e5e7eb; border-radius:8px; padding:10px; margin-bottom:10px; background:#f8fafc;">
          <strong>Tag ${escapeHtml(tag)}</strong> — done
        </div>
      `;
      return;
    }

    if (row.isTarget) {
      const disabled = blockersLeft ? "disabled" : "";
      rowsHtml += `
        <div style="border:1px solid #e5e7eb; border-radius:8px; padding:10px; margin-bottom:10px;">
          <strong>Tag ${escapeHtml(tag)}</strong> — ${escapeHtml(where)}
          <p style="margin:6px 0;">Destination: <strong>${escapeHtml(destination.destinationArea || "")} / ${escapeHtml(destination.destinationLabel || "")}</strong></p>
          <button type="button" data-finish-index="${index}" ${disabled}>Finish</button>
        </div>
      `;
      return;
    }

    rowsHtml += `
      <div style="border:1px solid #e5e7eb; border-radius:8px; padding:10px; margin-bottom:10px;">
        <strong>Tag ${escapeHtml(tag)}</strong> — ${escapeHtml(where)}
        <label style="display:block; margin-top:8px;">
          Park at
          <select data-area-index="${index}" style="width:100%; margin-top:4px;">
            <option value="">Select area...</option>
            ${areaOptions()}
          </select>
          <select data-lot-index="${index}" style="width:100%; margin-top:4px;">
            <option value="">Select lot...</option>
          </select>
        </label>
        <label style="display:block; margin-top:8px;">
          Blocking
          <input data-blocking-index="${index}" type="text" placeholder="Tag (optional)" style="width:100%; margin-top:4px;" />
        </label>
        <button type="button" data-finish-index="${index}" style="margin-top:8px;">Finish</button>
      </div>
    `;
  });

  let action = "";
  if (moving && !mine) {
    const name = currentRO.moveStartedBy || "another valet";
    card.hidden = true;
    window.alert(`Already in progress by ${name}.`);
    window.location.href = "/pages/dashboard/index.html";
    return;
  } else {
    action = `<button id="pickupCancelMove" type="button" class="small-button secondary">Cancel</button>`;
  }

  card.hidden = false;
  card.innerHTML = `
    <div style="display:flex; gap:18px; flex-wrap:wrap; margin-bottom:12px;">
      <div><span>RO</span><br><strong>${escapeHtml(currentRO.roNumber || "")}</strong></div>
      <div><span>Tag</span><br><strong>${escapeHtml(currentRO.tagNumber || "")}</strong></div>
      <div><span>Vehicle</span><br><strong>${escapeHtml(vehicle)}</strong></div>
      <div><span>Customer</span><br><strong>${escapeHtml(currentRO.customerName || "")}</strong></div>
    </div>
    <p>Current location: <strong>${escapeHtml(currentWhere)}</strong></p>
    <h3 style="margin:14px 0 8px;">Move these first</h3>
    ${rowsHtml}
    ${action}
  `;

  card.querySelectorAll("[data-area-index]").forEach((select) => {
    select.addEventListener("change", () => {
      const index = Number(select.dataset.areaIndex);
      const lotSelect = card.querySelector(`[data-lot-index="${index}"]`);
      if (!lotSelect) return;
      lotSelect.innerHTML = `<option value="">Select lot...</option>${lotOptions(select.value)}`;
    });
  });

  card.querySelectorAll("[data-finish-index]").forEach((button) => {
    button.addEventListener("click", () => finishRow(Number(button.dataset.finishIndex)));
  });

  card.querySelector("#pickupCancelMove")?.addEventListener("click", cancelMove);

  if (!moving) {
    startMove();
  }
  show("");
}

async function startMove() {
  if (removed) return;
  const session = getSession();
  show("Starting...");

  try {
    const fresh = (await getRO(currentRO.id)) || currentRO;

    if (fresh.moveStatus === "moving" && fresh.moveStartedByUid !== session?.uid) {
      const name = fresh.moveStartedBy || "another valet";
      window.alert(`Already in progress by ${name}.`);
      window.location.href = "/pages/dashboard/index.html";
      return;
    }

    await updateRO(
      fresh.id,
      {
        moveStatus: "moving",
        moveStartedAt: Date.now(),
        moveStartedBy: session?.displayName || session?.email || "",
        moveStartedByUid: session?.uid || "",
      },
      {
        module: "pickup-finish",
        eventType: "vehicle_move_started",
        message: "Pickup move started",
      },
    );

    currentRO = {
      ...fresh,
      moveStatus: "moving",
      moveStartedBy: session?.displayName || session?.email || "",
      moveStartedByUid: session?.uid || "",
    };
    show("Move started.");
    renderCard();

    if (requestId) {
      markRequestInProgress(requestId).catch((error) => {
        console.warn("Could not mark request in progress.", error);
      });
    }
    if (notificationId) {
      openNotificationRequest(notificationId).catch(() => {});
      markNotificationInProgress(notificationId).catch(() => {});
    }
  } catch (error) {
    console.error(error);
    show(error?.message || "Could not start move.");
  }
}

async function finishRow(index) {
  const row = moveRows[index];
  if (!row || row.done) return;

  const button = card.querySelector(`[data-finish-index="${index}"]`);
  if (button) {
    button.disabled = true;
    button.innerHTML = `<span class="dexp-spinner"></span> Saving…`;
  }

  try {
    if (row.isTarget) {
      await finishMove();
      return;
    }
    await finishBlocker(index);
  } catch (error) {
    console.error(error);
    show(error?.message || "Could not finish.");
    if (button) {
      button.disabled = false;
      button.textContent = "Finish";
    }
  }
}

async function finishBlocker(index) {
  const row = moveRows[index];
  const areaSelect = card.querySelector(`[data-area-index="${index}"]`);
  const lotSelect = card.querySelector(`[data-lot-index="${index}"]`);
  const blockingInput = card.querySelector(`[data-blocking-index="${index}"]`);

  const area = String(areaSelect?.value || "").trim();
  const lot = String(lotSelect?.value || "").trim();
  const blocking = normalizeTag(blockingInput?.value || "");

  if (!area || !lot) {
    show("Select the area and lot.");
    renderCard();
    return;
  }

  if (blocking) {
    const blocked = findROByTag(blocking, allROs);
    if (!blocked || getROArea(blocked) !== area || getROLot(blocked) !== lot) {
      show(`Blocking tag ${blocking} must already be in that lot.`);
      renderCard();
      return;
    }
  }

  const movedTag = getROTag(row.ro);
  const others = allROs.filter((ro) => {
    return String(ro.blockedByTag || "").trim().toUpperCase() === movedTag;
  });
  for (const blocked of others) {
    if (!blocked.id) continue;
    await updateRO(
      blocked.id,
      { blockedByTag: "" },
      {
        module: "pickup-finish",
        eventType: "blocked_by_cleared",
        message: `Blocked by tag ${movedTag} cleared because that vehicle was moved`,
      },
    );
  }

  await updateRO(
    row.ro.id,
    {
      [ROS_FIELDS.currentLocation]: lot,
      currentLocation: lot,
      currentLocationArea: area,
      blockedByTag: "",
      blockingTag: blocking,
      locationUpdatedAt: Date.now(),
    },
    {
      module: "pickup-finish",
      eventType: "location_updated",
      message: `Blocker parked at ${formatAreaLot(area, lot)}`,
    },
  );

  if (blocking) {
    const blocked = findROByTag(blocking, allROs);
    if (blocked?.id) {
      await updateRO(
        blocked.id,
        { blockedByTag: movedTag },
        {
          module: "pickup-finish",
          eventType: "vehicle_blocked",
          message: `Blocked by ${movedTag}`,
        },
      );
    }
  }

  moveRows[index].done = true;
  allROs = await getDealerROs();
  show(`Tag ${movedTag} parked.`);
  renderCard();
}

async function finishMove() {
  const session = getSession();
  const finishBtn = card.querySelector("#pickupFinishMove");
  const cancelBtn = card.querySelector("#pickupCancelMove");
  if (finishBtn) {
    finishBtn.disabled = true;
    finishBtn.innerHTML = `<span class="dexp-spinner"></span> Saving…`;
  }
  if (cancelBtn) cancelBtn.disabled = true;

  try {
    const fresh = (await getRO(currentRO.id)) || currentRO;

    if (fresh.moveStatus !== "moving" || fresh.moveStartedByUid !== session?.uid) {
      show("Start the move first.");
      currentRO = fresh;
      renderCard();
      return;
    }

    const movedTag = String(fresh.tagNumber || "").trim().toUpperCase();
    if (movedTag) {
      const others = (await getDealerROs()).filter((ro) => {
        return String(ro.blockedByTag || "").trim().toUpperCase() === movedTag;
      });
      for (const blocked of others) {
        if (!blocked.id) continue;
        await updateRO(
          blocked.id,
          { blockedByTag: "" },
          {
            module: "pickup-finish",
            eventType: "blocked_by_cleared",
            message: `Blocked by tag ${movedTag} cleared because that vehicle was moved`,
          },
        );
      }
    }

    await updateRO(
      fresh.id,
      {
        [ROS_FIELDS.currentLocation]: destination.destinationLabel,
        currentLocation: destination.destinationLabel,
        currentLocationArea: destination.destinationArea || "",
        blockedByTag: "",
        blockingTag: "",
        locationUpdatedAt: Date.now(),
        moveStatus: "",
        moveStartedAt: null,
        moveStartedBy: "",
        moveStartedByUid: "",
      },
      {
        module: "pickup-finish",
        eventType: "location_updated",
        message: `Pickup parked at ${destination.destinationLabel}`,
      },
    );

    if (requestId) {
      try {
        await updateDoc(doc(db, "requests", requestId), {
          parkedLocation: destination.destinationLabel || "",
          parkedArea: destination.destinationArea || "",
          updatedAt: serverTimestamp(),
          updatedAtMs: Date.now(),
        });
      } catch (e) {
        console.warn("Could not stamp parked location.", e);
      }
      await completeRequest(requestId);
    }

    if (notificationId) {
      try {
        await resolveNotificationRequest(notificationId);
      } catch (error) {
        console.warn("Could not resolve notification.", error);
      }
    }

    show(`Parked at ${destination.destinationLabel}.`);
    card.hidden = true;
    setTimeout(() => {
      window.location.href = "/pages/dashboard/index.html";
    }, 800);
  } catch (error) {
    console.error(error);
    show(error?.message || "Could not finish move.");
    if (finishBtn) {
      finishBtn.disabled = false;
      finishBtn.textContent = "Finish";
    }
    if (cancelBtn) cancelBtn.disabled = false;
  }
}

async function cancelMove() {
  const session = getSession();
  show("Cancelling...");

  try {
    const fresh = (await getRO(currentRO.id)) || currentRO;

    await updateRO(
      fresh.id,
      {
        moveStatus: "",
        moveStartedAt: null,
        moveStartedBy: "",
        moveStartedByUid: "",
      },
      {
        module: "pickup-finish",
        eventType: "vehicle_move_cancelled",
        message: "Pickup move cancelled",
      },
    );

    if (requestId) {
      try {
        await releaseRequestInProgress(requestId);
      } catch (error) {
        console.warn("Could not release request.", error);
      }
    }

    if (notificationId) {
      try {
        await releaseNotificationRequest(notificationId);
      } catch (error) {
        console.warn("Could not release notification.", error);
      }
    }

    show("Cancelled. Notification is available again.");
    card.hidden = true;
    setTimeout(() => {
      window.location.href = "/pages/dashboard/index.html";
    }, 800);
  } catch (error) {
    console.error(error);
    show(error?.message || "Could not cancel.");
  }
}

function show(text) {
  message.textContent = text || "";
}

function escapeHtml(value) {
  const div = document.createElement("div");
  div.textContent = String(value ?? "");
  return div.innerHTML;
}