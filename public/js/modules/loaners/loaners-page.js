// ======================================================
// FILE: /public/js/modules/loaners/loaners-page.js
// MODULE: Loaners
// PURPOSE:
// DEXP Loaners Fleet page logic.
// Migrated from ArrowFlow Loaners while keeping the
// same workflow, fields, buttons, status rules, counts,
// VIN scan/decode behavior, RO assignment rules,
// and soft-remove process.
// ======================================================

import { auth } from "/js/services/firebase/auth-service.js";
import { db } from "/js/services/firebase/firestore.js";
import { getSession } from "/js/core/session.js";
import { protectRoute } from "/js/core/router.js";
import { renderAppHeader } from "/js/shared/app-header.js";

import {
  doc,
  setDoc,
  getDocs,
  getDoc,
  deleteDoc,
  collection,
  query,
  where,
  onSnapshot,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

import {
  scanVinWithCamera,
  normalizeVin,
  isValidVin,
  passesVinChecksum,
  decodeVinLive,
} from "/js/modules/loaners/vin-scanner.js?v=2";
import { openLoanerTrip } from "/js/modules/loaners/loaner-trips.js?v=2";
import { getAllUsers } from "/js/services/firestore/users-service.js";
import { showLoanerFilesTab, addLoanerStartPicker } from "/js/modules/loaners/loaner-subtabs.js?v=3";

const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", async () => {
  protectRoute({
    allowedModules: ["loaner-fleet"],
  });

  renderAppHeader();
  setupFleetColumns();

  const video = $("scannerVideo");
  const status = $("scannerStatus");

  let fleetRows = [];
  let currentSession = getSession();
  let currentDealerId = currentSession?.dealerId || "";
  let unsubscribeFleet = null;
  let validatedFleetVin = "";
  let fleetSaveInProgress = false;

  function updateSaveFleetButton() {
    const button = $("saveFleetBtn");

    if (!button) return;

    const currentVin = normalizeVin($("vin")?.value);

    const mileageValue = Number($("mileage")?.value);
    const hasMileage =
      String($("mileage")?.value || "").trim() !== "" &&
      Number.isFinite(mileageValue) &&
      mileageValue >= 1;

    button.disabled =
      fleetSaveInProgress ||
      !validatedFleetVin ||
      currentVin !== validatedFleetVin ||
      !hasMileage;

    button.textContent = fleetSaveInProgress ? "Saving..." : "Save";
  }

  function clearAddLoanerForm() {
    ["vin", "year", "make", "model", "unitNumber", "plate", "mileage"].forEach((id) => {
      if ($(id)) {
        $(id).value = "";
      }
    });

    validatedFleetVin = "";
    $("fleetMsg").textContent = "";
    updateSaveFleetButton();
  }

  function closeAddLoanerForm() {
    const section = $("addLoanerSection");
    const toggleButton = $("toggleAddLoanerBtn");

    if (section) {
      section.style.display = "none";
    }

    if (toggleButton) {
      toggleButton.style.display = "";
    }

    clearAddLoanerForm();
  }

  function waitForSession() {
    return new Promise((resolve) => {
      const existing = getSession();

      if (existing?.dealerId) {
        resolve(existing);
        return;
      }

      window.addEventListener(
        "dexp-session-ready",
        () => {
          resolve(getSession());
        },
        { once: true },
      );
    });
  }

  function openScannerFullscreen() {
    if (!video) return;

    video.style.display = "block";
    video.style.position = "fixed";
    video.style.top = "0";
    video.style.left = "0";
    video.style.width = "100vw";
    video.style.height = "100vh";
    video.style.objectFit = "cover";
    video.style.zIndex = "9999";
    video.style.background = "#000";

    const target = $("vinTarget");

    if (target) {
      target.style.display = "flex";
      target.style.position = "fixed";
      target.style.left = "8vw";
      target.style.top = "36vh";
      target.style.width = "84vw";
      target.style.height = "28vh";
      target.style.zIndex = "10000";
      target.style.border = "3px solid #fff";
      target.style.borderRadius = "12px";
      target.style.boxShadow = "0 0 0 100vmax rgba(0,0,0,0.35)";
      target.style.alignItems = "flex-end";
      target.style.justifyContent = "center";
      target.style.color = "#fff";
      target.style.font = "16px Times New Roman, Times, serif";
      target.style.pointerEvents = "none";
    }
  }

  function closeScannerFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => { });
    }

    video.removeAttribute("style");
    video.style.display = "none";

    const target = $("vinTarget");

    if (target) {
      target.style.display = "none";
    }
  }

  $("toggleAddLoanerBtn")?.addEventListener("click", () => {
    const section = $("addLoanerSection");
    const toggleButton = $("toggleAddLoanerBtn");

    if (!section || !toggleButton) return;

    clearAddLoanerForm();

    section.style.display = "block";
    toggleButton.style.display = "none";

    $("vin")?.focus();
  });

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

  if ($("scanFleetBtn")) $("scanFleetBtn").onclick = async () => {
    if (isNativeApp()) {
      sessionStorage.setItem(
        "dexp_scan_return",
        "/pages/loaner-fleet/loaner-fleet.html",
      );
      location.href = "/pages/vin-scan-test/index.html";
      return;
    }

    try {
      status.textContent = "Scanning VIN...";
      openScannerFullscreen();

      const res = await scanVinWithCamera(video, status);

      closeScannerFullscreen();

      if (res?.vin && isValidVin(res.vin) && passesVinChecksum(res.vin)) {
        await fill(res.vin);
        status.textContent = "VIN scanned. Please verify before saving.";
      } else {
        if ($("vin")) $("vin").value = "";
        validatedFleetVin = "";
        updateSaveFleetButton();
        status.textContent = res?.reason || "No valid VIN captured. Try again.";
      }
    } catch (err) {
      closeScannerFullscreen();
      console.error("Scan failed:", err);
      status.textContent = "Scan failed";
    }
  };

  async function lookupTypedVin() {
    await fill($("vin")?.value);
  }

  $("vin")?.addEventListener("keydown", async (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      await lookupTypedVin();
    }
  });

  $("lookupVinBtn")?.addEventListener("click", async (e) => {
    e.preventDefault();
    e.stopPropagation();
    await lookupTypedVin();
  });

  $("vin")?.addEventListener("change", lookupTypedVin);

  let vinLookupTimer = null;
  $("vin")?.addEventListener("input", () => {
    const currentVin = normalizeVin($("vin").value);
    if (validatedFleetVin && currentVin !== validatedFleetVin) {
      validatedFleetVin = "";
      updateSaveFleetButton();
    }
    window.clearTimeout(vinLookupTimer);
    if (currentVin.length === 17) {
      vinLookupTimer = window.setTimeout(lookupTypedVin, 250);
    }
  });

  $("fleetSearch")?.addEventListener("input", renderFleetTable);

  async function fill(rawVin) {
    const vin = normalizeVin(rawVin);

    validatedFleetVin = "";
    updateSaveFleetButton();

    $("year").value = "";
    $("make").value = "";
    $("model").value = "";

    if (!vin) {
      $("fleetMsg").textContent = "Type or scan a VIN, then tap Lookup.";
      return;
    }

    if (!isValidVin(vin) || !passesVinChecksum(vin)) {
      $("fleetMsg").textContent =
        "VIN rejected — not a valid VIN. Check the characters and tap Lookup.";
      return;
    }

    $("vin").value = vin;

    if (!currentDealerId) {
      $("fleetMsg").textContent = "Dealer session not ready.";
      return;
    }

    $("fleetMsg").textContent = "Checking VIN...";

    try {
      const fleetRef = doc(db, "loanerFleet", vin);
      const fleetSnapshot = await getDoc(fleetRef);

      if (fleetSnapshot.exists()) {
        $("fleetMsg").textContent = "This VIN is already in the loaner fleet.";
        updateSaveFleetButton();
        return;
      }

      $("fleetMsg").textContent = "Decoding VIN...";

      let decoded = null;

      try {
        decoded = await decodeVinLive(vin);
      } catch (error) {
        console.error("VIN decode failed:", error);
        decoded = null;
      }

      const year = String(decoded?.year || "").trim();
      const make = String(decoded?.make || "").trim();
      const model = String(decoded?.model || "").trim();

      if (!year && !make) {
        $("fleetMsg").textContent =
          "VIN did not decode. Check the VIN and tap Lookup again.";
        validatedFleetVin = "";
        updateSaveFleetButton();
        return;
      }

      $("year").value = year;
      $("make").value = make;
      $("model").value = model;
      $("fleetMsg").textContent = "";

      validatedFleetVin = vin;
      updateSaveFleetButton();
      $("unitNumber")?.focus();
    } catch (error) {
      console.error("VIN validation failed:", error);

      $("vin").value = "";
      $("fleetMsg").textContent = "The VIN could not be validated.";
      validatedFleetVin = "";
      updateSaveFleetButton();
    }
  }

  $("vin")?.addEventListener("input", () => {
    const currentVin = normalizeVin($("vin").value);

    if (currentVin !== validatedFleetVin) {
      validatedFleetVin = "";
    }

    updateSaveFleetButton();
  });
  $("mileage")?.addEventListener("input", updateSaveFleetButton);
  updateSaveFleetButton();

  if ($("saveFleetBtn")) $("saveFleetBtn").onclick = async () => {
    if (fleetSaveInProgress) return;

    const vin = normalizeVin($("vin").value);

    if (!vin || vin !== validatedFleetVin) {
      $("fleetMsg").textContent = "Scan or validate the VIN before saving.";

      updateSaveFleetButton();
      return;
    }

    if (!currentDealerId) {
      $("fleetMsg").textContent = "Dealer session not ready.";
      return;
    }

    const mileageValue = Number($("mileage")?.value);

    if (!Number.isFinite(mileageValue) || mileageValue < 1) {
      $("fleetMsg").textContent = "Mileage must be 1 or more.";
      return;
    }

    fleetSaveInProgress = true;
    updateSaveFleetButton();

    try {
      const fleetRef = doc(db, "loanerFleet", vin);
      const fleetSnapshot = await getDoc(fleetRef);

      /*
       * Recheck immediately before saving so two users
       * cannot add the same VIN at nearly the same time.
       */
      if (fleetSnapshot.exists()) {
        validatedFleetVin = "";

        $("fleetMsg").textContent = "This VIN is already in the loaner fleet.";

        return;
      }

      await setDoc(fleetRef, {
        vin,
        dealerId: currentDealerId,
        last8: vin.slice(-8),

        unitNumber: $("unitNumber").value.trim(),
        plate: $("plate").value.trim(),
        year: $("year").value.trim(),
        make: $("make").value.trim(),
        model: $("model").value.trim(),

        status: "Available",
        location: "Loaner Lot",
        assignedRo: "",

        lastReturnedAt: "",
        lastReceivedByName: "",
        lastReceivedByEmail: "",
        lastReceivedByUid: "",
        lastMileage: String(mileageValue),
        lastFuelLevel: "",
        lastDamageNotes: "",

        washedAt: "",
        washedBy: "",
        outAt: "",
        notes: "",
        holdReason: "",

        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      closeAddLoanerForm();
    } catch (error) {
      console.error("Loaner save failed:", error);

      $("fleetMsg").textContent = "The loaner could not be saved.";
    } finally {
      fleetSaveInProgress = false;
      updateSaveFleetButton();
    }
  };

  async function findRoByNumber(roNumber) {
    const cleanRo = String(roNumber || "").trim();

    if (!cleanRo || !currentDealerId) return null;

    const roNumberQuery = query(
      collection(db, "ros"),
      where("dealerId", "==", currentDealerId),
      where("roNumber", "==", cleanRo),
    );

    const roNumberSnap = await getDocs(roNumberQuery);

    if (!roNumberSnap.empty) {
      return roNumberSnap.docs[0];
    }

    const legacyRoQuery = query(
      collection(db, "ros"),
      where("dealerId", "==", currentDealerId),
      where("ro", "==", cleanRo),
    );

    const legacyRoSnap = await getDocs(legacyRoQuery);

    if (!legacyRoSnap.empty) {
      return legacyRoSnap.docs[0];
    }

    return null;
  }

  const FLEET_COLS = [
    { key: "unit", label: "Unit #" },
    { key: "last8", label: "Last 8" },
    { key: "year", label: "Year" },
    { key: "make", label: "Make" },
    { key: "model", label: "Model" },
    { key: "plate", label: "Plate" },
    { key: "ro", label: "RO" },
    { key: "advisor", label: "Advisor" },
    { key: "mileage", label: "Mileage" },
    { key: "fuel", label: "Fuel" },
    { key: "location", label: "Location" },
    { key: "damage", label: "Damage" },
    { key: "notes", label: "Notes" },
    { key: "returned", label: "Status Date" },
    { key: "received", label: "Received By" },
    { key: "status", label: "Status" },
  ];
  let fleetHidden = new Set();

  function applyFleetColumns() {
    const table = document.querySelector(".loaner-fleet-table");
    if (!table) return;
    FLEET_COLS.forEach((c) => {
      table.classList.toggle(`hide-col-${c.key}`, fleetHidden.has(c.key));
    });
  }

  async function loadFleetColumnSettings() {
    const session = getSession();
    if (!session?.uid) return;
    try {
      const ref = doc(db, "users", session.uid, "moduleSettings", "loaner-fleet");
      const snap = await getDoc(ref);
      const hidden = snap.exists() ? snap.data()?.hiddenColumnKeys : [];
      fleetHidden = new Set(Array.isArray(hidden) ? hidden : []);
    } catch (err) {
      console.error(err);
    }
    applyFleetColumns();
  }

  async function saveFleetColumnSettings(hiddenKeys) {
    const session = getSession();
    if (!session?.uid) return;
    const ref = doc(db, "users", session.uid, "moduleSettings", "loaner-fleet");
    await setDoc(
      ref,
      { hiddenColumnKeys: hiddenKeys, updatedAt: serverTimestamp() },
      { merge: true },
    );
  }

  function openFleetColumnModal() {
    const overlay = document.createElement("div");
    overlay.className = "ro-column-settings-overlay";

    const modal = document.createElement("div");
    modal.className = "ro-column-settings-modal";

    const title = document.createElement("h3");
    title.textContent = "Fleet Columns";

    const help = document.createElement("p");
    help.textContent = "Choose which columns you want to see in the fleet list.";

    const list = document.createElement("div");
    list.className = "ro-column-settings-list";

    const checkboxRefs = [];
    FLEET_COLS.forEach((column) => {
      const label = document.createElement("label");
      label.className = "ro-column-settings-option";

      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = column.key;
      checkbox.checked = !fleetHidden.has(column.key);

      const span = document.createElement("span");
      span.textContent = column.label;

      label.appendChild(checkbox);
      label.appendChild(span);
      list.appendChild(label);
      checkboxRefs.push(checkbox);
    });

    const buttonRow = document.createElement("div");
    buttonRow.className = "ro-column-settings-actions";

    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.textContent = "Cancel";

    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.textContent = "Save";

    cancelButton.addEventListener("click", () => {
      document.body.removeChild(overlay);
    });

    saveButton.addEventListener("click", async () => {
      const selected = checkboxRefs
        .filter((checkbox) => checkbox.checked)
        .map((checkbox) => checkbox.value);

      if (!selected.length) {
        alert("Select at least one column.");
        return;
      }

      const hidden = FLEET_COLS.map((c) => c.key).filter((key) => !selected.includes(key));
      fleetHidden = new Set(hidden);
      applyFleetColumns();
      await saveFleetColumnSettings(hidden);
      document.body.removeChild(overlay);
    });

    buttonRow.appendChild(cancelButton);
    buttonRow.appendChild(saveButton);

    modal.appendChild(title);
    modal.appendChild(help);
    modal.appendChild(list);
    modal.appendChild(buttonRow);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
  }

  function setupFleetColumns() {
    const btn = document.getElementById("fleetColumnsBtn");
    if (!btn) return;
    btn.addEventListener("click", openFleetColumnModal);
    loadFleetColumnSettings();
  }

  function getFilteredRows() {
    const q = ($("fleetSearch")?.value || "").trim().toUpperCase();

    if (!q) return [...fleetRows];

    return fleetRows.filter((x) => {
      return (
        String(x.vin || "")
          .toUpperCase()
          .includes(q) ||
        String(x.last8 || "")
          .toUpperCase()
          .includes(q) ||
        String(x.unitNumber || "")
          .toUpperCase()
          .includes(q) ||
        String(x.assignedRo || "")
          .toUpperCase()
          .includes(q)
      );
    });
  }
  let advisorSort = "";

  document.getElementById("sortAdvisor")?.addEventListener("click", () => {
    advisorSort = advisorSort === "asc" ? "desc" : "asc";
    renderFleetTable();
  });

  function renderFleetTable() {
    const filtered = getFilteredRows();

    if (advisorSort) {
      filtered.sort((a, b) => {
        const an = String(a.advisorName || "").toLowerCase();
        const bn = String(b.advisorName || "").toLowerCase();
        return advisorSort === "asc"
          ? an.localeCompare(bn)
          : bn.localeCompare(an);
      });
    }

    let html = "";

    filtered.forEach((x) => {
      const vin = x.vin || "";
      const safeId = makeSafeId(vin);

      const rowStatus = String(x.status || "").toUpperCase();
      const showReturnDetails = rowStatus !== "OUT";

      let rowClass = "";

      if (rowStatus === "AVAILABLE") {
        rowClass = "loaner-row-available";
      } else if (rowStatus === "OUT") {
        rowClass = "loaner-row-out";
      } else if (rowStatus === "DISABLED") {
        rowClass = "loaner-row-disabled";
      }

      html += `
      <tr class="${rowClass}">
        <td class="col-unit">${escapeHtml(x.unitNumber || "")}</td>
        <td class="col-last8">${escapeHtml(x.last8 || "")}</td>
        <td class="col-year">${escapeHtml(x.year || "")}</td>
        <td class="col-make">${escapeHtml(x.make || "")}</td>
        <td class="col-model">${escapeHtml(x.model || "")}</td>
        <td class="col-plate">${escapeHtml(x.plate || "")}</td>

        <td class="col-ro">
          <input
            class="cell-edit"
            id="ro-${safeId}"
            value="${escapeAttr(x.assignedRo || "")}"
            placeholder="RO #"
          >
        </td>

        <td class="col-advisor">${escapeHtml(x.advisorName || "")}</td>

        <td class="col-mileage">
          ${rowStatus === "OUT"
          ? escapeHtml(x.outMileage || x.lastMileage || "")
          : `<input
                  class="cell-edit"
                  id="outmiles-${safeId}"
                  type="number"
                  inputmode="numeric"
                  min="1"
                  value="${escapeAttr(x.lastMileage || "")}"
                  placeholder="Out miles"
                >`
        }
        </td>

        <td class="col-fuel">
          ${showReturnDetails ? escapeHtml(x.lastFuelLevel || "") : ""}
        </td>

        <td class="col-location">
          <input
            class="cell-edit"
            id="location-${safeId}"
            value="${escapeAttr(x.location || "")}"
            placeholder="Location"
          >
        </td>

        <td class="col-damage">
          ${showReturnDetails ? escapeHtml(x.lastDamageNotes || "") : ""}
        </td>

        <td class="col-notes">
          <input
            class="cell-edit"
            id="notes-${safeId}"
            value="${escapeAttr(x.notes || "")}"
            placeholder="Notes"
          >
        </td>

        <td class="col-returned">
          ${escapeHtml(
        String(x.status || "").toLowerCase() === "out"
          ? x.outAt || ""
          : x.lastReturnedAt || "",
      )}
        </td>
        <td class="col-received">
          ${showReturnDetails ? escapeHtml(x.lastReceivedByName || "") : ""}
        </td>

        <td class="col-status">
          <select
            class="cell-edit"
            id="status-${safeId}"
          >
            ${statusOptions(x.status || "")}
          </select>
        </td>

        <td class="col-actions center">
          <div class="loaner-row-actions">
            <button
              type="button"
              data-vin="${escapeAttr(vin)}"
              class="save-row-btn loaner-small-action-button"
              disabled
            >
              Update
            </button>

            <button
              type="button"
              data-vin="${escapeAttr(vin)}"
              class="remove-row-btn loaner-small-action-button"
              style="display:none"
            >
              Remove
            </button>
          </div>
        </td>
      </tr>
    `;
    });

    $("fleetTableBody").innerHTML = html;

    bindRowActions();
    applyFleetColumns();

    document.querySelectorAll("#fleetTableBody tr").forEach((row) => {
      row.addEventListener("click", () => {
        document.querySelectorAll("#fleetTableBody tr.row-selected")
          .forEach((other) => other.classList.remove("row-selected"));
        row.classList.add("row-selected");
      });
    });
  }

  function bindRowActions() {
    document.querySelectorAll(".save-row-btn").forEach((btn) => {
      const vin = btn.dataset.vin;
      const safeId = makeSafeId(vin);
      const row = btn.closest("tr");
      const fields = [
        document.getElementById(`ro-${safeId}`),
        document.getElementById(`status-${safeId}`),
        document.getElementById(`location-${safeId}`),
        document.getElementById(`outmiles-${safeId}`),
        document.getElementById(`notes-${safeId}`),
      ].filter(Boolean);

      fields.forEach((field) => {
        field.dataset.original = field.value;
        const check = () => {
          const dirty = fields.some(
            (f) => String(f.value).trim() !== String(f.dataset.original || "").trim(),
          );
          btn.disabled = !dirty;
        };
        field.addEventListener("input", check);
        field.addEventListener("change", check);
      });

      btn.addEventListener("click", async () => {
        if (btn.disabled) return;
        await saveRow(vin);
      });
    });

    document.querySelectorAll(".remove-row-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await removeRow(btn.dataset.vin);
      });
    });
  }

  async function promptAddMissingRo(roNumber, roInputEl) {
    function clearTypedRo() {
      if (!roInputEl) return;
      roInputEl.value = "";
      roInputEl.dispatchEvent(new Event("input", { bubbles: true }));
    }

    const want = confirm(
      `RO # ${roNumber} is not in Tracker. Add it?`,
    );
    if (!want) {
      clearTypedRo();
      return;
    }

    const overlay = document.createElement("div");
    overlay.className = "ro-column-settings-overlay";

    const modal = document.createElement("div");
    modal.className = "ro-column-settings-modal";

    const title = document.createElement("h3");
    title.textContent = "Add RO";

    const help = document.createElement("p");
    help.textContent = "Tag and advisor are required.";

    function field(labelText, control) {
      const wrap = document.createElement("label");
      wrap.style.display = "block";
      wrap.style.margin = "10px 0";
      const span = document.createElement("span");
      span.textContent = labelText;
      span.style.display = "block";
      span.style.fontWeight = "600";
      span.style.marginBottom = "4px";
      wrap.appendChild(span);
      control.style.width = "100%";
      control.style.boxSizing = "border-box";
      wrap.appendChild(control);
      return wrap;
    }

    const roInput = document.createElement("input");
    roInput.value = roNumber;
    roInput.readOnly = true;

    const tagInput = document.createElement("input");
    tagInput.placeholder = "Tag number";

    const advisorSelect = document.createElement("select");
    advisorSelect.innerHTML = `<option value="">Select advisor...</option>`;
    try {
      const users = await getAllUsers();
      users
        .filter((user) => user.role === "advisor" && user.active !== false)
        .sort((a, b) =>
          String(a.displayName || a.companyId || "").localeCompare(
            String(b.displayName || b.companyId || ""),
          ),
        )
        .forEach((advisor) => {
          const option = document.createElement("option");
          option.value = String(advisor.companyId || "").trim();
          option.textContent = `${advisor.displayName || "Advisor"} (${advisor.companyId || ""})`;
          advisorSelect.appendChild(option);
        });
    } catch (err) {
      console.error(err);
    }

    const buttonRow = document.createElement("div");
    buttonRow.className = "ro-column-settings-actions";

    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.textContent = "Cancel";

    const saveButton = document.createElement("button");
    saveButton.type = "button";
    saveButton.textContent = "Save";

    cancelButton.addEventListener("click", () => {
      clearTypedRo();
      document.body.removeChild(overlay);
    });

    saveButton.addEventListener("click", () => {
      const tag = String(tagInput.value || "").trim();
      const advisor = String(advisorSelect.value || "").trim();
      if (!tag) {
        alert("Tag is required.");
        return;
      }
      if (!advisor) {
        alert("Advisor is required.");
        return;
      }
      document.body.removeChild(overlay);
      alert(`Ready to add RO ${roNumber}, tag ${tag}, advisor ${advisor}. Write comes next.`);
    });

    buttonRow.appendChild(cancelButton);
    buttonRow.appendChild(saveButton);

    modal.appendChild(title);
    modal.appendChild(help);
    modal.appendChild(field("RO", roInput));
    modal.appendChild(field("Tag", tagInput));
    modal.appendChild(field("Advisor", advisorSelect));
    modal.appendChild(buttonRow);

    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    tagInput.focus();
  }

  async function saveRow(vin) {
    const cleanVin = normalizeVin(vin);

    if (!cleanVin) return;

    const safeId = makeSafeId(cleanVin);

    const assignedRo =
      document.getElementById(`ro-${safeId}`)?.value.trim() || "";

    const location =
      document.getElementById(`location-${safeId}`)?.value.trim() || "";

    const notes =
      document.getElementById(`notes-${safeId}`)?.value.trim() || "";

    const outMilesRaw =
      document.getElementById(`outmiles-${safeId}`)?.value.trim() || "";

    let status = document.getElementById(`status-${safeId}`)?.value || "";

    let loanerOutAt = "";

    const fleetRow =
      fleetRows.find((x) => normalizeVin(x.vin) === cleanVin) || {};

    const previousRo = String(fleetRow.assignedRo || "").trim();

    if (assignedRo && previousRo && previousRo !== assignedRo) {
      alert(
        `This loaner is already assigned to RO # ${previousRo}. Return it first before assigning it to another RO.`,
      );
      return;
    }

    let roData = {};

    if (assignedRo) {
      const roDoc = await findRoByNumber(assignedRo);

      if (!roDoc) {
        await promptAddMissingRo(
          assignedRo,
          document.getElementById(`ro-${safeId}`),
        );
        return;
      }

      const roRef = roDoc.ref;
      roData = roDoc.data();

      if (
        roData?.hasLoaner &&
        roData?.loanerVin &&
        normalizeVin(roData.loanerVin) !== cleanVin
      ) {
        alert(
          `RO # ${assignedRo} already has a different loaner assigned. Return that loaner first.`,
        );
        return;
      }

      const outMilesValue = Number(outMilesRaw);

      if (!outMilesRaw || !Number.isFinite(outMilesValue) || outMilesValue < 1) {
        alert("Enter the out mileage (1 or more) before assigning this loaner.");
        return;
      }

      const previousMiles = Number(fleetRow.lastMileage);

      if (Number.isFinite(previousMiles) && outMilesValue < previousMiles) {
        const keepLower = confirm(
          `Out mileage ${outMilesValue} is less than the last returned mileage ${previousMiles}. Save it anyway?`,
        );

        if (!keepLower) return;
      }

      status = "Out";
      loanerOutAt = new Date().toLocaleString();

      await setDoc(
        roRef,
        {
          hasLoaner: true,
          loanerUnitNumber: fleetRow.unitNumber || "",
          loanerVin: cleanVin,
          loanerStatus: "Out",
          loanerAssignedAt: serverTimestamp(),
          loanerOutAt,
          loanerOutMileage: String(outMilesValue),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      await openLoanerTrip({
        dealerId: currentDealerId,
        vin: cleanVin,
        unitNumber: fleetRow.unitNumber || "",
        year: fleetRow.year || "",
        make: fleetRow.make || "",
        model: fleetRow.model || "",
        plate: fleetRow.plate || "",
        assignedRo,
        customerName: roData.customerName || "",
        advisorId: roData.advisorId || "",
        advisorName:
          roData.advisorName ||
          roData.advisorDisplayName ||
          roData.advisorEmail ||
          "",
        outAtMs: Date.now(),
        outAtText: loanerOutAt,
        outMileage: String(outMilesValue),
      });
    }

    if (previousRo && previousRo !== assignedRo) {
      const previousRoDoc = await findRoByNumber(previousRo);

      if (previousRoDoc) {
        await setDoc(
          previousRoDoc.ref,
          {
            hasLoaner: false,
            loanerUnitNumber: "",
            loanerVin: "",
            loanerStatus: "",
            loanerAssignedAt: null,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      }
    }

    if (!assignedRo && previousRo) {
      status = status || "Available";
    }

    const fleetUpdate = {
      assignedRo,
      status,
      location,
      notes,
      updatedAt: serverTimestamp(),
    };

    if (assignedRo && status === "Out") {
      fleetUpdate.outAt = loanerOutAt;
      fleetUpdate.outMileage = String(Number(outMilesRaw));
      fleetUpdate.lastMileage = String(Number(outMilesRaw));
      fleetUpdate.advisorName =
        roData.advisorName ||
        roData.advisorDisplayName ||
        roData.advisorEmail ||
        "";
    } else {
      fleetUpdate.advisorName = "";
    }

    await setDoc(doc(db, "loanerFleet", cleanVin), fleetUpdate, {
      merge: true,
    });

    await load();
  }

  async function removeRow(vin) {
    const cleanVin = normalizeVin(vin);

    if (!cleanVin) return;

    const fleetRow =
      fleetRows.find((x) => normalizeVin(x.vin) === cleanVin) || {};

    const assignedRo = String(fleetRow.assignedRo || "").trim();
    const status = String(fleetRow.status || "")
      .trim()
      .toUpperCase();

    if (assignedRo || status === "OUT") {
      alert(
        "This loaner is currently out. Return it before removing it from the fleet.",
      );
      return;
    }

    const skip = !!$("skipRemoveConfirm")?.checked;

    if (!skip) {
      const ok = window.confirm(
        `Remove loaner ${cleanVin.slice(-8)} from fleet?`,
      );

      if (!ok) return;
    }

    await deleteDoc(doc(db, "loanerFleet", cleanVin));
  }

  function statusOptions(selected) {
    const items = ["", "Available", "Out", "Disabled", "At Wash", "Hold"];

    return items
      .map((item) => {
        const sel = item === selected ? "selected" : "";
        const label = item || "Select";

        return `<option value="${escapeAttr(item)}" ${sel}>${escapeHtml(label)}</option>`;
      })
      .join("");
  }

  function makeSafeId(s) {
    return String(s).replace(/[^a-zA-Z0-9_-]/g, "_");
  }

  function escapeHtml(s) {
    return String(s).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#039;",
        })[c],
    );
  }

  function escapeAttr(s) {
    return escapeHtml(s);
  }

  function updateCounts() {
    let total = 0;
    let out = 0;
    let available = 0;
    let atWash = 0;
    let inShop = 0;

    fleetRows.forEach((row) => {
      const status = String(row.status || "")
        .trim()
        .toUpperCase();

      if (status === "REMOVED") {
        return;
      }

      total++;

      if (status === "OUT") {
        out++;
      } else if (status === "AVAILABLE") {
        available++;
      } else if (status === "AT WASH") {
        atWash++;
      } else if (status === "DISABLED" || status === "HOLD") {
        inShop++;
      }
    });

    const totalCount = $("loanerTotalCount");
    const outCount = $("loanerOutCount");
    const availableCount = $("loanerAvailableCount");
    const atWashCount = $("loanerAtWashCount");
    const inShopCount = $("loanerInShopCount");

    if (totalCount) {
      totalCount.textContent = String(total);
    }

    if (outCount) {
      outCount.textContent = String(out);
    }

    if (availableCount) {
      availableCount.textContent = String(available);
    }

    if (atWashCount) {
      atWashCount.textContent = String(atWash);
    }

    if (inShopCount) {
      inShopCount.textContent = String(inShop);
    }
  }

  async function load() {
    if (!currentDealerId || unsubscribeFleet) return;

    const q = query(
      collection(db, "loanerFleet"),
      where("dealerId", "==", currentDealerId),
    );

    unsubscribeFleet = onSnapshot(
      q,
      (snap) => {
        fleetRows = [];

        snap.forEach((d) => {
          const row = d.data();

          const statusKey = String(row.status || "").trim();
          if (statusKey === "Removed" || statusKey.toUpperCase() === "RETIRED") return;

          fleetRows.push(row);
        });

        fleetRows.sort((a, b) => {
          const aAvailable =
            String(a.status || "").toUpperCase() === "AVAILABLE";

          const bAvailable =
            String(b.status || "").toUpperCase() === "AVAILABLE";

          if (aAvailable !== bAvailable) {
            return aAvailable ? -1 : 1;
          }

          return String(a.unitNumber || "").localeCompare(
            String(b.unitNumber || ""),
            undefined,
            {
              numeric: true,
              sensitivity: "base",
            },
          );
        });

        renderFleetTable();
        updateCounts();
      },
      (err) => {
        console.error("Fleet listener failed:", err);
      },
    );
  }

  currentSession = await waitForSession();
  currentDealerId = currentSession?.dealerId || "";
  showLoanerFilesTab();
  addLoanerStartPicker();

  await load();

  const pendingNativeVin = sessionStorage.getItem("dexp_scan_vin");
  if (pendingNativeVin) {
    sessionStorage.removeItem("dexp_scan_vin");
    $("addLoanerSection").style.display = "block";
    if ($("toggleAddLoanerBtn")) $("toggleAddLoanerBtn").style.display = "none";
    fill(pendingNativeVin);
  }

  window.addEventListener("beforeunload", () => {
    if (unsubscribeFleet) {
      unsubscribeFleet();
      unsubscribeFleet = null;
    }
  });
});