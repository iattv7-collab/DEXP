// ======================================================
// FILE: /public/js/modules/wash/courtesy-wash-page.js
// MODULE: Courtesy Wash
// PURPOSE:
// Courtesy Wash intake.
// Scan VIN, decode vehicle, collect customer name/phone,
// display estimated completion, then send into wash flow.
// ======================================================

import { getSession } from "/js/core/session.js";
import { protectRoute } from "/js/core/router.js";
import { renderAppHeader } from "/js/shared/app-header.js";

import {
  scanVinWithCamera,
  normalizeVin,
  decodeVinLive,
} from "/js/modules/loaners/vin-scanner.js?v=2";

import {
  createCourtesyWash,
  getCourtesyWashEstimate,
  findActiveCourtesyWashByVin,
} from "/js/services/firestore/courtesy-wash-service.js";

import { getWashSettings } from "/js/services/firestore/wash-settings-service.js";

const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", async () => {
  protectRoute({
    allowedModules: ["courtesy-wash"],
  });

  renderAppHeader();

  const scanVinBtn = $("scanVinBtn");
  const scannerVideo = $("scannerVideo");
  const scannerStatus = $("scannerStatus");

  const vinEl = $("vin");
  const yearEl = $("year");
  const makeEl = $("make");
  const modelEl = $("model");

  const customerNameEl = $("customerName");
  const customerPhoneEl = $("customerPhone");

  const estimateSection = $("estimateSection");
  const vehiclesAheadEl = $("vehiclesAhead");
  const estimatedCompletionEl = $("estimatedCompletion");

  const sendBtn = $("sendBtn");
  const msgEl = $("msg");

  let currentSession = await waitForSession();

  let currentEstimate = null;
  let validatedVin = "";
  let washIsOpen = true;

  function clean(value) {
    return String(value || "").trim();
  }

  function setMsg(message, ok = true) {
    msgEl.textContent = message || "";
    msgEl.style.color = ok ? "green" : "crimson";
  }

  function formatTime(milliseconds) {
    if (!milliseconds) {
      return "";
    }

    const date = new Date(milliseconds);

    if (Number.isNaN(date.getTime())) {
      return "";
    }

    return date.toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
  }

  function minutesFromSettings(washSettings) {
    const duration = Number(washSettings?.washDurationMin);
    const legacy = Number(washSettings?.estimatedMinutesPerVehicle);

    if (Number.isFinite(duration) && duration > 0) {
      return duration;
    }

    if (Number.isFinite(legacy) && legacy > 0) {
      return legacy;
    }

    return 0;
  }

  function bufferFromSettings(washSettings) {
    const buffer = Number(washSettings?.bufferMin);

    return Number.isFinite(buffer) && buffer > 0 ? buffer : 0;
  }

  function openScannerView() {
    scannerVideo.style.display = "block";
    scannerVideo.style.position = "fixed";
    scannerVideo.style.inset = "0";
    scannerVideo.style.width = "100vw";
    scannerVideo.style.height = "100vh";
    scannerVideo.style.objectFit = "cover";
    scannerVideo.style.background = "#000";
    scannerVideo.style.zIndex = "9999";
  }

  function closeScannerView() {
    scannerVideo.removeAttribute("style");
    scannerVideo.style.display = "none";
  }

  function clearVehicle() {
    validatedVin = "";
    currentEstimate = null;

    vinEl.value = "";
    yearEl.value = "";
    makeEl.value = "";
    modelEl.value = "";

    estimateSection.style.display = "none";
    vehiclesAheadEl.textContent = "";
    estimatedCompletionEl.textContent = "";

    updateSendButton();
  }

  function clearForm() {
    clearVehicle();

    customerNameEl.value = "";
    customerPhoneEl.value = "";

    scannerStatus.textContent = "";

    updateSendButton();
  }

  function updateSendButton() {
    const ready =
      washIsOpen &&
      validatedVin &&
      clean(customerNameEl.value) &&
      clean(customerPhoneEl.value) &&
      currentEstimate?.estimatedCompletionAtMs;

    sendBtn.disabled = !ready;
    sendBtn.textContent = "Send to Wash";
  }

  async function loadEstimate() {
    const washSettings = await getWashSettings();

    washIsOpen = Boolean(washSettings?.isOpen);

    if (!washIsOpen) {
      currentEstimate = null;

      estimateSection.style.display = "block";
      vehiclesAheadEl.textContent = "";
      estimatedCompletionEl.textContent = "Wash is currently closed.";

      updateSendButton();

      return;
    }

    const configuredMinutes = minutesFromSettings(washSettings);
    const bufferMin = bufferFromSettings(washSettings);

    const estimateOptions =
      configuredMinutes > 0
        ? {
            minutesPerVehicle: configuredMinutes,
          }
        : {};

    currentEstimate = await getCourtesyWashEstimate(estimateOptions);

    if (bufferMin > 0 && currentEstimate?.estimatedCompletionAtMs) {
      currentEstimate.estimatedCompletionAtMs += bufferMin * 60 * 1000;
      currentEstimate.estimatedMinutes =
        Number(currentEstimate.estimatedMinutes || 0) + bufferMin;
    }

    vehiclesAheadEl.textContent = String(currentEstimate.vehiclesAhead);

    estimatedCompletionEl.textContent = formatTime(
      currentEstimate.estimatedCompletionAtMs,
    );

    estimateSection.style.display = "block";

    updateSendButton();
  }

  async function processVin(rawVin) {
    const vin = normalizeVin(rawVin);

    if (!vin || vin.length !== 17) {
      clearVehicle();
      setMsg("Valid VIN not found.", false);
      return;
    }

    setMsg("Checking VIN...");

    const existing = await findActiveCourtesyWashByVin(vin);

    if (existing) {
      clearVehicle();

      setMsg("This vehicle already has an active Courtesy Wash.", false);

      return;
    }

    setMsg("Decoding VIN...");

    const decoded = await decodeVinLive(vin);

    validatedVin = vin;

    vinEl.value = vin;
    yearEl.value = clean(decoded?.year);
    makeEl.value = clean(decoded?.make);
    modelEl.value = clean(decoded?.model);

    await loadEstimate();

    setMsg("Vehicle ready.");

    customerNameEl.focus();

    updateSendButton();
  }

  function isNativeApp() {
    try {
      return !!(
        window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === "function" &&
        window.Capacitor.isNativePlatform()
      );
    } catch (error) {
      return false;
    }
  }

  scanVinBtn.addEventListener("click", async () => {
    if (isNativeApp()) {
      sessionStorage.setItem(
        "dexp_scan_return",
        "/pages/courtesy-wash/courtesy-wash.html",
      );
      location.href = "/pages/vin-scan-test/index.html";
      return;
    }

    setMsg("");
    scannerStatus.textContent = "";

    try {
      scanVinBtn.disabled = true;

      openScannerView();

      const result = await scanVinWithCamera(scannerVideo, scannerStatus);

      closeScannerView();

      const vin = normalizeVin(result?.vin);

      if (!vin) {
        setMsg(result?.reason || "VIN was not detected.", false);

        return;
      }

      await processVin(vin);
    } catch (error) {
      console.error(error);

      closeScannerView();

      setMsg(error?.message || "Could not scan VIN.", false);
    } finally {
      scanVinBtn.disabled = false;
    }
  });

  vinEl.addEventListener("change", async () => {
    const vin = normalizeVin(vinEl.value);

    if (!vin) {
      clearVehicle();
      return;
    }

    try {
      await processVin(vin);
    } catch (error) {
      console.error(error);

      setMsg(error?.message || "Could not process VIN.", false);
    }
  });

  customerNameEl.addEventListener("input", updateSendButton);

  customerPhoneEl.addEventListener("input", updateSendButton);

  sendBtn.addEventListener("click", async () => {
    setMsg("");

    if (!validatedVin) {
      setMsg("Scan the VIN first.", false);
      return;
    }

    const customerName = clean(customerNameEl.value);
    const customerPhone = clean(customerPhoneEl.value);

    if (!customerName) {
      setMsg("Enter customer name.", false);
      customerNameEl.focus();
      return;
    }

    if (!customerPhone) {
      setMsg("Enter customer phone number.", false);
      customerPhoneEl.focus();
      return;
    }

    try {
      sendBtn.disabled = true;

      await loadEstimate();

      if (!washIsOpen || !currentEstimate) {
        setMsg("Wash is currently closed.", false);
        return;
      }

      sendBtn.innerHTML = `<span class="dexp-spinner"></span> Saving…`;

      const courtesyWash = await createCourtesyWash({
        vin: validatedVin,

        year: yearEl.value,
        make: makeEl.value,
        model: modelEl.value,

        customerName,
        customerPhone,

        estimatedCompletionAtMs: currentEstimate.estimatedCompletionAtMs,
      });

      const completionTime = formatTime(
        currentEstimate.estimatedCompletionAtMs,
      );

      setMsg(`Courtesy Wash sent. Estimated completion: ${completionTime}`);

      clearForm();

      customerNameEl.focus();

      console.log("Courtesy Wash created:", courtesyWash.id);
    } catch (error) {
      console.error(error);

      setMsg(error?.message || "Could not send Courtesy Wash.", false);
    } finally {
      updateSendButton();
    }
  });

  if (!currentSession?.dealerId) {
    setMsg("Dealer session not ready.", false);
    return;
  }

  clearForm();

  const pendingNativeVin = sessionStorage.getItem("dexp_scan_vin");
  if (pendingNativeVin) {
    sessionStorage.removeItem("dexp_scan_vin");
    processVin(pendingNativeVin);
  }

  try {
    const washSettings = await getWashSettings();

    washIsOpen = Boolean(washSettings?.isOpen);

    if (!washIsOpen) {
      setMsg("Wash is currently closed.", false);
    }
  } catch (error) {
    console.error(error);

    setMsg("Could not load Wash status.", false);
  }
});

function waitForSession() {
  return new Promise((resolve) => {
    const existing = getSession();

    if (existing?.dealerId) {
      resolve(existing);
      return;
    }

    window.addEventListener("dexp-session-ready", () => resolve(getSession()), {
      once: true,
    });
  });
}