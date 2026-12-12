// public/js/modules/loaners/loaner-checkout-page.js

import { auth } from "/js/services/firebase/auth-service.js";
import { db } from "/js/services/firebase/firestore.js";
import { getSession } from "/js/core/session.js";
import { protectRoute } from "/js/core/router.js";
import { renderAppHeader } from "/js/shared/app-header.js";
import {
  collection,
  getDocs,
  query,
  where,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import {
  scanVinWithCamera,
  normalizeVin,
  isValidVin,
  passesVinChecksum,
} from "/js/modules/loaners/vin-scanner.js?v=2";
import { saveLoanerCheckout } from "/js/modules/loaners/loaner-trips.js?v=3";
import { uploadLoanerDamagePhotos } from "/js/modules/loaners/loaner-damage-photos.js";
import { showLoanerFilesTab, addLoanerStartPicker } from "/js/modules/loaners/loaner-subtabs.js?v=4";

protectRoute();

const $ = (id) => document.getElementById(id);

let session = null;
let dealerId = "";
let currentFleet = null;
let fuelMode = "range";
let damagePhotos = [];
let saving = false;

document.addEventListener("DOMContentLoaded", async () => {
  renderAppHeader({ title: "Loaner Check-out" });
  session = await waitForSession();
  dealerId = session?.dealerId || "";
  showLoanerFilesTab();
  addLoanerStartPicker?.();

  $("scanCheckoutBtn")?.addEventListener("click", scanVin);
  $("findCheckoutBtn")?.addEventListener("click", () => findVehicle($("manualSearch")?.value));
  $("manualSearch")?.addEventListener("keydown", (event) => {
    if (event.key === "Enter") findVehicle($("manualSearch")?.value);
  });
  $("fuelModeFuelBtn")?.addEventListener("click", () => setFuelMode("fuel"));
  $("fuelModeRangeBtn")?.addEventListener("click", () => setFuelMode("range"));
  $("damageNoBtn")?.addEventListener("click", () => setDamage("No"));
  $("damageYesBtn")?.addEventListener("click", () => setDamage("Yes"));
  $("damagePhotoBtn")?.addEventListener("click", () => $("damagePhotoInput")?.click());
  $("damagePhotoInput")?.addEventListener("change", onPhoto);
  ["mileage", "fuelLevel", "fuelTankSelect", "damageNotes"].forEach((id) => {
    $(id)?.addEventListener("input", updateSave);
    $(id)?.addEventListener("change", updateSave);
  });
  $("saveCheckoutBtn")?.addEventListener("click", saveCheckout);
  $("manualSearch")?.focus();
});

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

function isNativeApp() {
  try {
    return !!(
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === "function" &&
      window.Capacitor.isNativePlatform()
    );
  } catch {
    return false;
  }
}

async function scanVin() {
  if (isNativeApp()) {
    sessionStorage.setItem("dexp_scan_return", "/pages/loaner-fleet/loaner-checkout.html");
    location.href = "/pages/vin-scan-test/index.html";
    return;
  }
  const video = $("scannerVideo");
  const status = $("scannerStatus");
  try {
    status.textContent = "Scanning VIN...";
    video.style.display = "block";
    const res = await scanVinWithCamera(video, status);
    video.style.display = "none";
    if (res?.vin && isValidVin(res.vin) && passesVinChecksum(res.vin)) {
      $("manualSearch").value = res.vin;
      await findVehicle(res.vin);
    } else {
      status.textContent = res?.reason || "No valid VIN captured. Try again.";
    }
  } catch (err) {
    video.style.display = "none";
    console.error(err);
    $("scannerStatus").textContent = "Scan failed";
  }
}

async function findVehicle(raw) {
  setMsg("");
  $("checkoutRejectMsg").textContent = "";
  currentFleet = null;
  updateSave();

  const value = String(raw || "").trim().toUpperCase();
  if (!value || !dealerId) {
    $("checkoutRejectMsg").textContent = "Enter a VIN, unit, or RO.";
    return;
  }

  const snap = await getDocs(
    query(collection(db, "loanerFleet"), where("dealerId", "==", dealerId)),
  );
  const rows = snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }));
  const match = rows.find((row) => {
    const vin = String(row.vin || row.id || "").toUpperCase();
    return (
      vin === value ||
      vin.endsWith(value) ||
      String(row.unitNumber || "").toUpperCase() === value ||
      String(row.assignedRo || "").toUpperCase() === value
    );
  });

  if (!match) {
    $("checkoutRejectMsg").textContent = "No loaner found.";
    clearForm();
    return;
  }

  currentFleet = match;
  const vehicle = [match.year, match.make, match.model].filter(Boolean).join(" ");
  $("vin").value = match.vin || match.id || "";
  $("unitNumber").value = match.unitNumber || "";
  $("vehicle").value = vehicle;
  $("assignedRo").value = match.assignedRo || "";
  $("mileage").value = match.outMileage || match.lastMileage || "";
  $("checkoutSummary").textContent = `${match.unitNumber || "Unit"} · ${vehicle || "Vehicle"} · RO ${match.assignedRo || "none"} · ${match.status || ""}`;
  $("scannerStatus").textContent = "Loaded. Check-out is optional.";
  updateSave();
}

function clearForm() {
  ["vin", "unitNumber", "vehicle", "assignedRo", "mileage", "fuelLevel", "damageNotes"].forEach((id) => {
    if ($(id)) $(id).value = "";
  });
  if ($("fuelTankSelect")) $("fuelTankSelect").value = "";
  $("checkoutSummary").textContent = "";
  setDamage("");
  damagePhotos = [];
  renderThumbs();
}

function setFuelMode(mode) {
  fuelMode = mode === "fuel" ? "fuel" : "range";
  $("fuelEntryWrap").dataset.mode = fuelMode;
  $("fuelModeFuelBtn")?.classList.toggle("is-on", fuelMode === "fuel");
  $("fuelModeRangeBtn")?.classList.toggle("is-on", fuelMode === "range");
  updateSave();
}

function setDamage(value) {
  $("damageYesNo").value = value;
  $("damageNoBtn")?.classList.toggle("is-on", value === "No");
  $("damageYesBtn")?.classList.toggle("is-on", value === "Yes");
  const yes = value === "Yes";
  $("damageNotesLabel").style.display = yes ? "" : "none";
  $("damagePhotoBox").style.display = yes ? "" : "none";
  updateSave();
}

function onPhoto(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  damagePhotos.push(file);
  event.target.value = "";
  renderThumbs();
}

function renderThumbs() {
  const thumbs = $("damagePhotoThumbs");
  if (!thumbs) return;
  thumbs.innerHTML = "";
  damagePhotos.forEach((file) => {
    const img = document.createElement("img");
    img.src = URL.createObjectURL(file);
    img.alt = "Damage";
    img.style.maxWidth = "90px";
    img.style.maxHeight = "90px";
    img.style.objectFit = "cover";
    img.style.borderRadius = "6px";
    thumbs.appendChild(img);
  });
  $("damagePhotoCount").textContent = damagePhotos.length ? `${damagePhotos.length} picture(s)` : "";
}

function fuelValue() {
  return fuelMode === "range"
    ? String($("fuelLevel")?.value || "").trim()
    : String($("fuelTankSelect")?.value || "").trim();
}

function updateSave() {
  const btn = $("saveCheckoutBtn");
  if (!btn) return;
  const damage = String($("damageYesNo")?.value || "");
  const notesOk = damage !== "Yes" || Boolean(String($("damageNotes")?.value || "").trim());
  btn.disabled = saving || !currentFleet || !damage || !notesOk;
}

async function saveCheckout() {
  if (!currentFleet || saving) return;
  saving = true;
  updateSave();
  setMsg("Saving...");

  try {
    const vin = currentFleet.vin || currentFleet.id;
    let photoUrls = [];
    if (damagePhotos.length) {
      photoUrls = await uploadLoanerDamagePhotos(dealerId, vin, damagePhotos);
    }

    await saveLoanerCheckout({
      dealerId,
      vin,
      unitNumber: currentFleet.unitNumber || "",
      year: currentFleet.year || "",
      make: currentFleet.make || "",
      model: currentFleet.model || "",
      plate: currentFleet.plate || "",
      assignedRo: currentFleet.assignedRo || "",
      checkoutMileage: String($("mileage")?.value || "").trim(),
      checkoutFuelLevel: fuelValue(),
      checkoutDamageYesNo: $("damageYesNo")?.value || "",
      checkoutDamageNotes: String($("damageNotes")?.value || "").trim(),
      checkoutPhotoUrls: photoUrls,
      checkoutByName: session?.displayName || auth.currentUser?.displayName || "",
    });

    setMsg("Check-out saved.", "ok");
    $("manualSearch").value = "";
    currentFleet = null;
    clearForm();
    $("manualSearch")?.focus();
  } catch (err) {
    console.error(err);
    setMsg(err.message || "Could not save check-out.", "fail");
  } finally {
    saving = false;
    updateSave();
  }
}

function setMsg(text, kind = "") {
  const el = $("checkoutMsg");
  el.textContent = text || "";
  el.className = kind ? `page-message ${kind}` : "page-message";
}