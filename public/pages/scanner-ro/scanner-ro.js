// public/pages/scanner-ro/scanner-ro.js

import { renderAppHeader } from "/js/shared/app-header.js";
import { protectRoute } from "/js/core/router.js";
import { scanROImage } from "/js/services/ocr/ro-ocr-service.js?v=tag13";
import {
  createRO,
  updateRO,
  findROByNumber,
  findActiveROByTag,
  findActiveAdvisorByCompanyId,
} from "/js/services/firestore/ros-service.js";

import { decodeVIN } from "/js/services/vin/vin-decoder-service.js";

import { MODULES } from "/js/config/modules.js";
import { ROS_FIELDS } from "/js/config/ros-fields.js";
import { showWorking, clearWorking } from "/js/shared/working.js";

protectRoute({
  allowedModules: [MODULES.SCANNER_RO],
});

const roImageInput = document.getElementById("roImageInput");
const imagePreviewWrap = document.getElementById("imagePreviewWrap");
const imagePreview = document.getElementById("imagePreview");

const roNumberInput = document.getElementById("roNumberInput");
const tagNumberInput = document.getElementById("tagNumberInput");
const vinInput = document.getElementById("vinInput");
const customerNameInput = document.getElementById("customerNameInput");
const customerPhoneInput = document.getElementById("customerPhoneInput");
const advisorNameInput = document.getElementById("advisorNameInput");
const advisorNumberInput = document.getElementById("advisorNumberInput");
const waiterCheckbox = document.getElementById("waiterCheckbox");
const concernInput = document.getElementById("concernInput");
const ocrDebugText = document.getElementById("ocrDebugText");
const fillTestDataButton = document.getElementById("fillTestDataButton");
const saveRoButton = document.getElementById("saveRoButton");
const scannerMessage = document.getElementById("scannerMessage");

function isCapacitorNative() {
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

function dataUrlToFile(dataUrl, fileName) {
  const parts = String(dataUrl || "").split(",");
  const header = parts[0] || "";
  const data = parts[1] || "";
  const mimeMatch = header.match(/data:(.*?);/);
  const mime = mimeMatch?.[1] || "image/jpeg";
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);

  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return new File([bytes], fileName, { type: mime });
}

async function resolveScannedAdvisor({ advisorNumber = "" }) {
  const number = String(advisorNumber || "").trim();

  if (!number) {
    return {
      name: "",
      number: "",
    };
  }

  try {
    const advisor = await findActiveAdvisorByCompanyId(number);

    if (!advisor) {
      return {
        name: "",
        number: "",
      };
    }

    return {
      name: advisor.displayName || "",
      number: advisor.companyId || number,
    };
  } catch (error) {
    console.error("Advisor lookup failed:", error);

    return {
      name: "",
      number: "",
    };
  }
}

async function processRoImageFile(file) {
  if (!file) {
    return;
  }

  const imageUrl = URL.createObjectURL(file);
  imagePreview.src = imageUrl;
  imagePreviewWrap.classList.remove("hidden");

  clearMessage();
  showMessage("Scanning RO image...");

  try {
    const result = await scanROImage(file);

    const resolvedAdvisor = await resolveScannedAdvisor({
      advisorNumber: result.advisorNumber || "",
    });

    roNumberInput.value = result.roNumber || "";
    tagNumberInput.value = result.tagNumber || "";
    vinInput.value = result.vin || "";
    customerNameInput.value = result.customerName || "";
    customerPhoneInput.value = result.customerPhone || "";
    advisorNameInput.value = resolvedAdvisor.name;
    advisorNumberInput.value = resolvedAdvisor.number;
    ocrDebugText.value = result.rawOcrText || "";

    await checkScannerDuplicates();
    await updateSaveState();

    if (
      !roNumberInput.classList.contains("field-error") &&
      !tagNumberInput.classList.contains("field-error")
    ) {
      showMessage(
        result.tagNumber
          ? `RO scan complete. Tag ${result.tagNumber}`
          : "RO scan complete. Tag not found",
      );
    }
  } catch (error) {
    console.error("RO scan failed:", error);
    showMessage(
      error?.message
        ? `Could not scan RO image. ${error.message}`
        : "Could not scan RO image.",
    );
  }
}

async function takeRoPhotoWithNativeCamera() {
  const Camera = window.Capacitor?.Plugins?.Camera;

  if (!Camera) {
    throw new Error("Native camera plugin is not available.");
  }

  const photo = await Camera.getPhoto({
    quality: 80,
    resultType: "dataUrl",
    source: "CAMERA",
    direction: "REAR",
    saveToGallery: false,
  });

  const file = dataUrlToFile(photo.dataUrl, "ro-scan.jpg");
  await processRoImageFile(file);
}

window.addEventListener("dexp-session-ready", () => {
  initializeScannerRO();
});

function initializeScannerRO() {
  renderAppHeader({
    title: "Scan Repair Order",
  });

  const scanLabel = roImageInput?.closest("label");

  async function handleScanClick(event) {
    const Camera = window.Capacitor?.Plugins?.Camera;

    if (!isCapacitorNative() || !Camera?.getPhoto) {
      return; // let the normal file picker run
    }

    event.preventDefault();
    event.stopPropagation();

    try {
      showMessage("Opening camera...");
      await takeRoPhotoWithNativeCamera();
    } catch (error) {
      console.error("Native RO camera failed:", error);

      // User pressed Back / Cancel on the camera — go to dashboard
      const msg = String(error?.message || "").toLowerCase();
      const isCancel =
        msg.includes("cancel") ||
        msg.includes("canceled") ||
        error?.code === "OS-PLUG-CAMR-0006";

      if (isCancel) {
        window.location.href = "/pages/dashboard/index.html";
        return;
      }

      showMessage(
        error?.message
          ? `Camera error. ${error.message}`
          : "Camera error.",
      );
      // fall back so the user still gets a picker
      setTimeout(() => roImageInput.click(), 50);
    }
  }

  roImageInput.addEventListener("click", handleScanClick);
  if (scanLabel) {
    scanLabel.addEventListener("click", handleScanClick);
  }

  roImageInput.addEventListener("change", async (event) => {
    const file = event.target.files?.[0];
    await processRoImageFile(file);
  });

  if (fillTestDataButton) {
    fillTestDataButton.addEventListener("click", fillTestData);
  }

  roNumberInput.addEventListener("input", checkScannerDuplicates);
  tagNumberInput.addEventListener("input", () => {
    checkScannerDuplicates();
    updateSaveState();
  });
  advisorNumberInput.addEventListener("input", updateSaveState);
  updateSaveState();

  saveRoButton.addEventListener("click", async () => {
    await saveRO();
  });
}

function fillTestData() {
  roNumberInput.value = `RO-${Date.now()}`;
  tagNumberInput.value = `T-${Date.now().toString().slice(-4)}`;
  vinInput.value = "WP0AA2A90RS123456";
  customerNameInput.value = "Test Customer";
  customerPhoneInput.value = "555-555-5555";
  advisorNameInput.value = "";
  advisorNumberInput.value = "";

  showMessage("Test data filled.");
}

async function checkScannerDuplicates() {
  clearMessage();

  roNumberInput.classList.remove("field-error");
  tagNumberInput.classList.remove("field-error");

  const roNumber = roNumberInput.value.trim();
  const tagNumber = tagNumberInput.value.trim();

  let duplicateFound = false;
  const messages = [];

  if (roNumber) {
    const existingRO = await findROByNumber(roNumber);

    if (existingRO) {
      roNumberInput.classList.add("field-error");
      messages.push(`RO number ${roNumber} already exists.`);
      duplicateFound = true;
    }
  }

  if (tagNumber) {
    const existingTag = await findActiveROByTag(tagNumber);

    if (existingTag) {
      const isIncomplete =
        !String(existingTag[ROS_FIELDS.roNumber] || "").trim() &&
        !String(existingTag[ROS_FIELDS.vin] || "").trim() &&
        !String(existingTag[ROS_FIELDS.customerName] || "").trim();

      if (!isIncomplete) {
        tagNumberInput.classList.add("field-error");
        messages.push(`Tag number ${tagNumber} already exists.`);
        duplicateFound = true;
      }
    }
  }

  if (duplicateFound) {
    showMessage(messages.join(" "));
    return true;
  }

  return false;
}

async function saveRO() {
  clearMessage();
  const roNumber = roNumberInput.value.trim();
  const tagNumber = tagNumberInput.value.trim();
  const vin = vinInput.value.trim();

  if (!tagNumber || !advisorNumberInput.value.trim()) {
    showMessage("Enter a valid tag and advisor number.");
    return;
  }

  showWorking(saveRoButton, "Saving…");

  roNumberInput.classList.remove("field-error");
  tagNumberInput.classList.remove("field-error");

  const hasDuplicate = await checkScannerDuplicates();

  if (hasDuplicate) {
    return;
  }

  let decodedVehicle = {
    year: "",
    make: "",
    model: "",
  };

  if (vin.length === 17) {
    try {
      decodedVehicle = await decodeVIN(vin);
    } catch (error) {
      console.error("VIN decode failed:", error);
    }
  }

  try {
    let existingByTag = null;

    if (tagNumber) {
      existingByTag = await findActiveROByTag(tagNumber);
    }

    const isIncomplete =
      existingByTag &&
      !String(existingByTag[ROS_FIELDS.roNumber] || "").trim() &&
      !String(existingByTag[ROS_FIELDS.vin] || "").trim() &&
      !String(existingByTag[ROS_FIELDS.customerName] || "").trim();

    if (isIncomplete) {
      const enteredBy = existingByTag.createdByName || "someone";
      const ok = window.confirm(
        `RO already in the system entered by ${enteredBy}. Merge records?`,
      );

      if (!ok) {
        showMessage("Merge cancelled. Existing tag left as-is.");
        return;
      }

      await updateRO(
        existingByTag.id,
        {
          [ROS_FIELDS.roNumber]: roNumber,
          [ROS_FIELDS.tagNumber]: tagNumber,
          [ROS_FIELDS.vin]: vin,
          [ROS_FIELDS.year]: decodedVehicle.year,
          [ROS_FIELDS.make]: decodedVehicle.make,
          [ROS_FIELDS.model]: decodedVehicle.model,
          [ROS_FIELDS.customerName]: customerNameInput.value.trim(),
          [ROS_FIELDS.customerPhone]: customerPhoneInput.value.trim(),
          [ROS_FIELDS.advisorName]: advisorNameInput.value.trim(),
          [ROS_FIELDS.advisorCompanyId]: advisorNumberInput.value.trim(),
          [ROS_FIELDS.isWaiter]: waiterCheckbox.checked,
          customerWaiting: waiterCheckbox.checked,
          [ROS_FIELDS.concern]: concernInput.value.trim(),
          [ROS_FIELDS.scanSource]: "scanner-ro",
        },
        {
          eventType: "scanned_ro_merged",
          module: "scanner-ro",
          message: "RO merged from Scanner RO into early tag",
        },
      );

      clearForm();
      showMessage("RO merged and updated.");
      return;
    }

    await createRO(
      {
        [ROS_FIELDS.roNumber]: roNumber,
        [ROS_FIELDS.tagNumber]: tagNumber,
        [ROS_FIELDS.vin]: vin,
        [ROS_FIELDS.year]: decodedVehicle.year,
        [ROS_FIELDS.make]: decodedVehicle.make,
        [ROS_FIELDS.model]: decodedVehicle.model,
        [ROS_FIELDS.customerName]: customerNameInput.value.trim(),
        [ROS_FIELDS.customerPhone]: customerPhoneInput.value.trim(),
        [ROS_FIELDS.advisorName]: advisorNameInput.value.trim(),
        [ROS_FIELDS.advisorCompanyId]: advisorNumberInput.value.trim(),
        [ROS_FIELDS.isWaiter]: waiterCheckbox.checked,
        customerWaiting: waiterCheckbox.checked,
        [ROS_FIELDS.concern]: concernInput.value.trim(),
        [ROS_FIELDS.scanSource]: "scanner-ro",
      },
      {
        eventType: "scanned_ro_created",
        module: "scanner-ro",
        message: "RO created from Scanner RO",
      },
    );

    clearForm();
    showMessage("RO saved.");
  } catch (error) {
    console.error("Failed to save RO:", error);
    showMessage(error?.message || "Could not save RO.");
  } finally {
    clearWorking(saveRoButton, "Save RO");
  }
}

let saveCheckToken = 0;

async function updateSaveState() {
  if (!saveRoButton) return;
  const token = ++saveCheckToken;
  saveRoButton.disabled = true;

  const tag = tagNumberInput.value.trim();
  const advisorNumber = advisorNumberInput.value.trim();

  if (!tag || !advisorNumber) return;

  try {
    const advisor = await findActiveAdvisorByCompanyId(advisorNumber);
    if (token !== saveCheckToken) return;
    if (!advisor) return;

    const existingTag = await findActiveROByTag(tag);
    if (token !== saveCheckToken) return;

    if (existingTag) {
      const isIncomplete =
        !String(existingTag[ROS_FIELDS.roNumber] || "").trim() &&
        !String(existingTag[ROS_FIELDS.vin] || "").trim() &&
        !String(existingTag[ROS_FIELDS.customerName] || "").trim();
      if (!isIncomplete) return;
    }

    saveRoButton.disabled = false;
  } catch (err) {
    console.error(err);
  }
}

function clearForm() {
  roNumberInput.value = "";
  tagNumberInput.value = "";
  vinInput.value = "";
  customerNameInput.value = "";
  customerPhoneInput.value = "";
  advisorNameInput.value = "";
  advisorNumberInput.value = "";
  waiterCheckbox.checked = false;
  concernInput.value = "";

  ocrDebugText.value = "";
  roImageInput.value = "";
  imagePreview.removeAttribute("src");
  imagePreviewWrap.classList.add("hidden");
  updateSaveState();
}

function showMessage(message) {
  scannerMessage.textContent = message;
}

function clearMessage() {
  scannerMessage.textContent = "";
}