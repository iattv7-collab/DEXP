// public/js/modules/ro-tracker/ro-tracker-location.js

import { getActiveLocations, groupLocationsByArea } from "/js/services/firestore/locations-service.js";
import { getDealerROs } from "/js/services/firestore/ros-service.js?v=2";
import { saveVehicleLocation } from "/pages/move-locate/move-locate-location.js?v=2";
import { normalizeTag, formatAreaLabel } from "/pages/move-locate/move-locate-helpers.js";
import { getROTag, getROArea, getROLot, findROByTag, buildBlockedByChain } from "/pages/move-locate/move-locate-move.js";

let openBox = null;

export async function openTrackerLocationEditor(ro) {
  const tag = getROTag(ro);
  const message = document.getElementById("roTrackerMessage");

  if (!tag) {
    if (message) message.textContent = "Add a tag before updating the location.";
    return;
  }

  closeBox();

  const box = document.createElement("div");
  box.id = "trackerLocationBox";
  box.innerHTML = `
    <div class="rt-loc-card">
      <h3>Update location · Tag ${tag}</h3>
      <p id="rtLocNote"></p>
      <label>Area <select id="rtLocArea"></select></label>
      <label>Lot <select id="rtLocLot"></select></label>
      <label>Is Blocking Tag
        <input id="rtLocBlocking" type="text" placeholder="Tag parked behind, if any" />
      </label>
      <p id="rtLocMessage"></p>
      <div class="rt-loc-actions">
        <button id="rtLocSave" type="button" disabled>Save</button>
        <button id="rtLocCancel" type="button">Cancel</button>
      </div>
    </div>
  `;
  document.body.appendChild(box);
  openBox = box;

  const note = box.querySelector("#rtLocNote");
  const areaSelect = box.querySelector("#rtLocArea");
  const lotSelect = box.querySelector("#rtLocLot");
  const blockingInput = box.querySelector("#rtLocBlocking");
  const saveButton = box.querySelector("#rtLocSave");
  const msg = box.querySelector("#rtLocMessage");

  box.querySelector("#rtLocCancel").addEventListener("click", closeBox);
  box.addEventListener("click", (event) => {
    if (event.target === box) closeBox();
  });

  if (ro.moveStatus === "moving") {
    msg.textContent = "This car is in a move. Finish or cancel that move first.";
    areaSelect.disabled = true;
    lotSelect.disabled = true;
    blockingInput.disabled = true;
    return;
  }

  const locations = await getActiveLocations();
  const grouped = groupLocationsByArea(locations);
  const ros = await getDealerROs();
  const blockedBy = buildBlockedByChain(ro, ros);
  const releasing = ros
    .filter((item) => normalizeTag(item.blockedByTag || "") === tag)
    .map((item) => getROTag(item))
    .filter(Boolean);

  const notes = [];
  if (blockedBy.length) notes.push(`Blocked by ${blockedBy.join(", ")}. Saving clears that.`);
  if (releasing.length) notes.push(`Saving releases ${releasing.join(", ")}.`);
  notes.push("Leave Is Blocking Tag blank if nothing is parked behind.");
  note.textContent = notes.join(" ");

  areaSelect.innerHTML = `<option value="">Select area...</option>` +
    Object.keys(grouped).map((area) => `<option value="${area}">${formatAreaLabel(area)}</option>`).join("");

  const currentArea = getROArea(ro);
  if (currentArea && grouped[currentArea]) areaSelect.value = currentArea;
  fillLots();
  const currentLot = getROLot(ro);
  if ([...lotSelect.options].some((option) => option.value === currentLot)) {
    lotSelect.value = currentLot;
  }

  let blockingOk = true;

  function selectedIsRemote() {
    return lotSelect.selectedOptions?.[0]?.dataset.remote === "1";
  }

  function isWash() {
    const title = String(ro.activeRequestTitle || "").toLowerCase();
    const type = String(ro.activeRequestType || "").toLowerCase();
    return title.includes("wash") || type.includes("wash");
  }

  function fillLots() {
    const area = areaSelect.value;
    const lots = grouped[area] || [];
    lotSelect.innerHTML = `<option value="">Select lot...</option>` +
      lots.map((lot) => `<option value="${lot.label}" data-remote="${lot.remote === true ? "1" : ""}">${lot.label}</option>`).join("");
  }

  function paint() {
    const remoteBlocked = isWash() && selectedIsRemote();
    const ready = Boolean(areaSelect.value && lotSelect.value) && blockingOk && !remoteBlocked;
    saveButton.disabled = !ready;
    if (remoteBlocked) msg.textContent = "Remote lots are not allowed for wash.";
    else if (!blockingOk && blockingInput.value.trim()) msg.textContent = "That tag is not in this lot.";
    else msg.textContent = "";
    blockingInput.style.background = !blockingInput.value.trim() ? "#dcfce7" : blockingOk ? "#bbf7d0" : "#fee2e2";
  }

  async function checkBlocking() {
    const raw = normalizeTag(blockingInput.value);
    blockingInput.value = raw;
    if (!raw) {
      blockingOk = true;
      paint();
      return;
    }
    blockingOk = false;
    paint();
    if (!areaSelect.value || !lotSelect.value) return;
    if (raw === tag) {
      blockingOk = false;
      paint();
      return;
    }
    const fresh = await getDealerROs();
    const other = findROByTag(raw, fresh);
    blockingOk = Boolean(other && getROArea(other) === areaSelect.value && getROLot(other) === lotSelect.value);
    paint();
  }

  areaSelect.addEventListener("change", () => {
    fillLots();
    checkBlocking();
  });
  lotSelect.addEventListener("change", checkBlocking);
  blockingInput.addEventListener("input", checkBlocking);

  saveButton.addEventListener("click", async () => {
    if (saveButton.disabled) return;
    saveButton.disabled = true;
    saveButton.textContent = "Saving…";
    try {
      const freshList = await getDealerROs();
      const fresh = freshList.find((item) => item.id === ro.id);
      if (!fresh) throw new Error("This RO is no longer on the tracker.");
      if (fresh.moveStatus === "moving") throw new Error("This car is in a move. Finish or cancel that move first.");
      await saveVehicleLocation({
        ro: fresh,
        area: areaSelect.value,
        lot: lotSelect.value,
        blockingTag: normalizeTag(blockingInput.value),
      });
      closeBox();
      if (message) message.textContent = `Location updated for tag ${tag}.`;
    } catch (err) {
      msg.textContent = err?.message || "Could not update location.";
      saveButton.disabled = false;
      saveButton.textContent = "Save";
    }
  });

  paint();
}

function closeBox() {
  openBox?.remove();
  openBox = null;
}

const style = document.createElement("style");
style.textContent = `
  #trackerLocationBox { position: fixed; inset: 0; background: rgba(15, 23, 42, 0.45); display: flex; align-items: center; justify-content: center; z-index: 80; }
  #trackerLocationBox .rt-loc-card { background: #fff; width: min(420px, calc(100% - 32px)); border-radius: 10px; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
  #trackerLocationBox label { display: flex; flex-direction: column; gap: 4px; font-weight: 700; }
  #trackerLocationBox select, #trackerLocationBox input { font-weight: 400; width: 100%; box-sizing: border-box; }
  #trackerLocationBox .rt-loc-actions { display: flex; justify-content: flex-end; gap: 8px; }
  #rtLocSave:disabled { background: #e5e7eb; color: #9ca3af; }
`;
document.head.appendChild(style);