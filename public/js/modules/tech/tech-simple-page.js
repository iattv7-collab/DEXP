// public/js/modules/tech/tech-simple-page.js

import { getSession } from "/js/core/session.js";
import { protectRoute } from "/js/core/router.js";
import { renderAppHeader } from "/js/shared/app-header.js";
import { findActiveROByTag } from "/js/services/firestore/ros-service.js";
import { getActiveRequestTypes } from "/js/services/firestore/request-types-service.js";
import { createRequest } from "/js/services/firestore/requests-service.js";
import { getTechQuickSettings } from "/js/services/firestore/tech-quick-settings-service.js";
import { getAllLocations } from "/js/services/firestore/locations-service.js";

protectRoute({ allowedModules: ["tech-simple"] });

const $ = (id) => document.getElementById(id);

let session = null;
let requestTypes = [];
let techQuick = {};
let locations = [];
let currentRo = null;

document.addEventListener("DOMContentLoaded", async () => {
  renderAppHeader();
  session = await waitForSession();

  $("findBtn").addEventListener("click", findTag);
  $("tagInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") findTag();
  });
  $("actions").addEventListener("click", onAction);

  try {
    requestTypes = await getActiveRequestTypes();
    techQuick = await getTechQuickSettings();
    locations = await getAllLocations();
    updateButtonLabels();
  } catch (err) {
    console.error(err);
    setMsg("Could not load settings.", "fail");
  }

  $("tagInput").focus();
});

function updateButtonLabels() {
  const park = findLocation(techQuick.parkLocationId);
  const wash = findLocation(techQuick.washLocationId);
  const roof = findLocation(techQuick.roofLocationId);

  $("parkSub").textContent = park ? `to ${park.label}` : "set Park lot in settings";
  $("washSub").textContent = wash ? `to ${wash.label}` : "send to wash";
  $("roofSub").textContent = roof ? `to ${roof.label}` : "set Roof lot in settings";

  const parkType = findRequestType(techQuick.parkRequestType);
  const washType = findRequestType(techQuick.washRequestType);
  const roofType = findRequestType(techQuick.roofRequestType);
  const shopType = findShopType();

  $("actions").querySelector('[data-action="park"]').disabled = !parkType || !park;
  $("actions").querySelector('[data-action="wash"]').disabled = !washType;
  $("actions").querySelector('[data-action="roof"]').disabled = !roofType || !roof;
  $("actions").querySelector('[data-action="shop"]').disabled = !shopType;
}

function findLocation(id) {
  if (!id) return null;
  return locations.find((l) => l.id === id && l.active !== false) || null;
}

function findWashType() {
  const key = String(techQuick.washRequestType || "").trim();
  if (!key) return null;
  return requestTypes.find(
    (item) => String(item.requestType || "").trim() === key,
  ) || null;
}

function findRequestType(key) {
  const clean = String(key || "").trim();
  if (!clean) return null;
  return requestTypes.find(
    (item) => String(item.requestType || "").trim() === clean,
  ) || null;
}

function findType(keyword) {
  const key = keyword.toLowerCase();
  return requestTypes.find((t) => {
    const hay = `${t.requestType || ""} ${t.name || ""}`.toLowerCase();
    return hay.includes(key) && !hay.includes("courtesy");
  }) || null;
}

function findShopType() {
  return (
    requestTypes.find((t) =>
      String(t.requestType || "").toLowerCase().includes("move_to_shop")
    ) ||
    requestTypes.find((t) => {
      const hay = `${t.requestType || ""} ${t.name || ""}`.toLowerCase();
      return hay.includes("shop") && !hay.includes("wash");
    }) ||
    null
  );
}

async function findTag() {
  setMsg("");
  currentRo = null;
  $("carCard").hidden = true;
  $("actions").hidden = true;

  const tag = String($("tagInput").value || "").trim().toUpperCase();
  if (!tag) {
    setMsg("Enter a tag number.", "fail");
    return;
  }

  try {
    const ro = await findActiveROByTag(tag);
    if (!ro || String(ro.status || "").toLowerCase() === "archived" || ro.pickedUpAtMs) {
      setMsg("No active RO found for that tag.", "fail");
      return;
    }

    currentRo = ro;
    const vehicle = [ro.year, ro.make, ro.model].filter(Boolean).join(" ");
    const washLine = washStatusLine(ro);
    const isWaiter = ro.customerWaiting === true || ro.isWaiter === true || ro.advisorWaiter === true;
    const waiterLine = isWaiter
      ? `<div style="color:#a16207; font-weight:700; margin-top:4px;">Waiter</div>`
      : "";
    $("carCard").innerHTML = `
      <div><b>Tag ${escapeHtml(ro.tagNumber || tag)}</b></div>
      <div>RO: ${escapeHtml(ro.roNumber || "")}</div>
      <div>${escapeHtml(vehicle || "Vehicle")}</div>
      <div>Location: ${escapeHtml(ro.currentLocation || "Not set")}</div>
      ${waiterLine}
      ${washLine}
    `;
    $("carCard").hidden = false;
    $("actions").hidden = false;
  } catch (err) {
    console.error(err);
    setMsg(err.message || "Search failed.", "fail");
  }
}

function washStatusLine(ro) {
  const status = String(ro?.washStatus || "").toLowerCase();
  if (!status) return "";

  let label = "";
  if (["queued", "pending", "rewash_requested"].includes(status)) {
    label = "At wash";
  } else if (status === "washing") {
    label = "Washing";
  } else if (status === "washed") {
    label = "Washed";
  }

  if (!label) return "";

  return `<div style="color:#0b3d91; font-weight:700; margin-top:4px;">${label}</div>`;
}

async function onAction(event) {
  const btn = event.target.closest("button[data-action]");
  if (!btn || !currentRo || btn.disabled) return;

  const action = btn.dataset.action;
  setMsg("");

  try {
    if (action === "park") await sendToLot("park", techQuick.parkLocationId);
    else if (action === "wash") await sendToWash();
    else if (action === "roof") await sendToLot("roof", techQuick.roofLocationId);
    else if (action === "shop") await sendToShop();

    setMsg("Sent.", "ok");
    $("tagInput").value = "";
    $("carCard").hidden = true;
    $("actions").hidden = true;
    currentRo = null;
    $("tagInput").focus();
  } catch (err) {
    console.error(err);
    setMsg(err.message || "Could not send.", "fail");
  }
}

async function sendToLot(kind, locationId) {
  const loc = findLocation(locationId);
  if (!loc) throw new Error("Set the lot in Location Settings.");

  const type = findRequestType(
    kind === "roof" ? techQuick.roofRequestType : techQuick.parkRequestType,
  );
  if (!type) throw new Error("Set the request type on that row in Location Settings.");

  if (isAlreadyAt(loc)) {
    throw new Error(`Already at ${loc.label}.`);
  }

  const label = kind === "roof" ? `Park Roof (${loc.label})` : `Park to ${loc.label}`;

  await createRequest({
    roId: currentRo.id,
    roNumber: currentRo.roNumber || "",
    tagNumber: currentRo.tagNumber || "",
    vinLast8: currentRo.vinLast8 || "",
    requestType: type.requestType,
    sourceModule: "tech-simple",
    targetGroupId: type.targetGroupId,
    targetGroupName: type.targetGroupName || "",
    title: label,
    message: `${label}. Tag ${currentRo.tagNumber || ""} • RO ${currentRo.roNumber || ""}`,
    route: type.route || "/pages/move-locate/move-locate-simple.html",
    routeParams: { tagNumber: currentRo.tagNumber || "", destinationLocationId: loc.id },
  });
}

async function sendToWash() {
  const type = findRequestType(techQuick.washRequestType);
  if (!type) throw new Error("Set the wash request in Location Settings.");

  const washStatus = String(currentRo.washStatus || "").toLowerCase();
  const active = ["queued", "pending", "rewash_requested", "washing"];
  if (active.includes(washStatus)) {
    throw new Error("Already in the wash queue.");
  }

  const loc = findLocation(techQuick.washLocationId);
  const tag = currentRo.tagNumber || "";
  const title = `T${tag} Take to Wash`;
  const vehicle = [currentRo.year, currentRo.make, currentRo.model].filter(Boolean).join(" ");
  const from = currentRo.currentLocation || "Not set";
  const drop = loc ? loc.label : "";
  const by = session?.displayName || session?.name || session?.email || "";

  await createRequest({
    roId: currentRo.id,
    roNumber: currentRo.roNumber || "",
    tagNumber: currentRo.tagNumber || "",
    vinLast8: currentRo.vinLast8 || "",
    requestType: type.requestType,
    sourceModule: "tech-simple",
    targetGroupId: type.targetGroupId,
    targetGroupName: type.targetGroupName || "",
    title,
    message: [
      `RO ${currentRo.roNumber || currentRo.ro || ""}`,
      vehicle,
      `From ${from}`,
      drop ? `Drop at ${drop}` : "",
      by ? `Requested by ${by}` : "",
    ].filter(Boolean).join("\n"),
    route: type.route || "/pages/move-locate/move-locate-simple.html",
    routeParams: { tagNumber: currentRo.tagNumber || "" },
  });
}

async function sendToShop() {
  const type = findShopType();
  if (!type) throw new Error("No shop request type set up.");

  await createRequest({
    roId: currentRo.id,
    roNumber: currentRo.roNumber || "",
    tagNumber: currentRo.tagNumber || "",
    vinLast8: currentRo.vinLast8 || "",
    requestType: type.requestType,
    sourceModule: "tech-simple",
    targetGroupId: type.targetGroupId,
    targetGroupName: type.targetGroupName || "",
    title: type.name || "To Shop",
    message: `Bring to shop. Tag ${currentRo.tagNumber || ""} • RO ${currentRo.roNumber || ""}`,
    route: type.route || "/pages/move-locate/move-locate-simple.html",
    routeParams: { tagNumber: currentRo.tagNumber || "" },
  });
}

function isAlreadyAt(loc) {
  const current = String(currentRo.currentLocation || "").trim().toLowerCase();
  const label = String(loc.label || "").trim().toLowerCase();
  return current && label && current === label;
}

function setMsg(text, kind = "") {
  const el = $("msg");
  el.textContent = text || "";
  el.className = kind || "";
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[c]);
}

function waitForSession() {
  return new Promise((resolve) => {
    const existing = getSession();
    if (existing?.dealerId) {
      resolve(existing);
      return;
    }
    window.addEventListener("dexp-session-ready", () => resolve(getSession()), { once: true });
  });
}