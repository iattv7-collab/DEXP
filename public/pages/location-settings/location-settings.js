// public/pages/location-settings/location-settings.js

import { renderAppHeader } from "/js/shared/app-header.js";
import { protectRoute } from "/js/core/router.js";
import { MODULES } from "/js/config/modules.js";

import {
  getAllLocations,
  createLocation,
  updateLocation,
  deleteLocation,
} from "/js/services/firestore/locations-service.js";

import {
  getAreas,
  createArea,
  updateArea,
  deleteArea,
} from "/js/services/firestore/areas-service.js";
import {
  getPickupSettings,
  updatePickupSettings,
} from "/js/services/firestore/pickup-settings-service.js";
import {
  getTechQuickSettings,
  updateTechQuickSettings,
} from "/js/services/firestore/tech-quick-settings-service.js";

import { getActiveRequestTypes } from "/js/services/firestore/request-types-service.js";

protectRoute({
  allowedModules: [MODULES.MOVE_LOCATE],
});

const locationCapacityInput = document.getElementById("locationCapacityInput");
const locationNameInput = document.getElementById("locationNameInput");
const locationAreaSelect = document.getElementById("locationAreaSelect");
const locationRemoteInput = document.getElementById("locationRemoteInput");
const areaNameInput = document.getElementById("areaNameInput");
const addAreaButton = document.getElementById("addAreaButton");
const areasTableBody = document.getElementById("areasTableBody");
const addLocationButton = document.getElementById("addLocationButton");

const locationSettingsMessage = document.getElementById(
  "locationSettingsMessage",
);

const activeLocationsTableBody = document.getElementById(
  "activeLocationsTableBody",
);

const inactiveLocationsTableBody = document.getElementById(
  "inactiveLocationsTableBody",
);

window.addEventListener("dexp-session-ready", () => {
  initializeLocationSettings();
});

function initializeLocationSettings() {
  renderAppHeader({
    title: "Location Settings",
  });

  addLocationButton.disabled = true;
  function checkAddLot() {
    const ready =
      locationAreaSelect.value &&
      locationNameInput.value.trim() &&
      locationCapacityInput.value !== "";
    addLocationButton.disabled = !ready;
  }
  locationAreaSelect.addEventListener("change", checkAddLot);
  locationNameInput.addEventListener("input", checkAddLot);
  locationCapacityInput.addEventListener("input", checkAddLot);
  addLocationButton.addEventListener("click", async () => {
    await handleCreateLocation();
    addLocationButton.disabled = true;
  });

  addAreaButton.disabled = true;
  areaNameInput.addEventListener("input", () => {
    addAreaButton.disabled = !areaNameInput.value.trim();
  });
  addAreaButton.addEventListener("click", async () => {
    await handleCreateArea();
    addAreaButton.disabled = true;
  });

  loadAreas();
  loadLocations();
  loadPickupDestination();
  loadTechQuick();
  const pickupSelect = document.getElementById("pickupDestinationSelect");
  const pickupEdit = document.getElementById("editPickupDestinationButton");
  const pickupSave = document.getElementById("savePickupDestinationButton");
  if (pickupSelect) pickupSelect.disabled = true;
  pickupEdit?.addEventListener("click", () => {
    if (pickupSelect) pickupSelect.disabled = false;
  });
  pickupSelect?.addEventListener("change", () => {
    if (pickupSave) {
      pickupSave.disabled = pickupSelect.value === pickupSelect.dataset.saved;
    }
  });
  pickupSave?.addEventListener("click", savePickupDestination);
}

async function handleCreateArea() {
  clearMessage();

  const label = areaNameInput.value.trim();

  if (!label) {
    showMessage("Enter location name.");
    return;
  }

  try {
    await createArea(label);

    areaNameInput.value = "";

    await loadAreas();

    showMessage("Location added.");
  } catch (error) {
    console.error(error);
    showMessage("Could not create location.");
  }
}

async function loadAreas() {
  let areas = [];
  let locations = [];

  try {
    areas = await getAreas();
  } catch (error) {
    console.error(error);
    showMessage("Could not load saved locations.");
  }

  try {
    locations = await getAllLocations();
  } catch (error) {
    console.error(error);
  }

  const merged = mergeAreasFromLocations(areas, locations);
  renderAreas(merged);
  populateAreaDropdown(merged);
}

function mergeAreasFromLocations(areas = [], locations = []) {
  const byKey = new Map();

  areas.forEach((area) => {
    const key = String(area.value || area.label || "")
      .trim()
      .toLowerCase();
    if (!key) return;
    byKey.set(key, area);
  });

  locations.forEach((location) => {
    const label = String(location.area || "").trim();
    if (!label || label.toLowerCase() === "default") return;
    const key = label.toLowerCase();
    if (byKey.has(key)) return;
    byKey.set(key, {
      id: `${location.dealerId || "area"}_${key.replace(/\s+/g, "-")}`,
      label,
      value: label,
    });
  });

  return [...byKey.values()].sort((a, b) =>
    String(a.label || "").localeCompare(String(b.label || "")),
  );
}

function renderAreas(areas = []) {
  areasTableBody.innerHTML = "";

  if (!areas.length) {
    areasTableBody.innerHTML = `
      <tr>
        <td colspan="2">No locations created.</td>
      </tr>
    `;
    return;
  }

  areas.forEach((area) => {
    const row = document.createElement("tr");

    row.innerHTML = `
      <td>
        <input
          class="area-edit-input"
          data-original="${escapeHtml(area.label || "")}"
          value="${escapeHtml(area.label || "")}"
          disabled
        />
      </td>

      <td>
        <button class="small-button secondary edit-area-button" data-id="${area.id}">
          Edit
        </button>

        <button class="small-button save-area-button" data-id="${area.id}" disabled>
          Save
        </button>

        <button class="small-button secondary cancel-area-button" data-id="${area.id}" disabled>
          Cancel
        </button>

        <button class="small-button secondary delete-area-button" data-id="${area.id}">
          Delete
        </button>
      </td>
    `;

    areasTableBody.appendChild(row);
  });

  bindAreaEditButtons();
  bindDeleteAreaButtons();
}

function bindAreaEditButtons() {
  areasTableBody.querySelectorAll("tr").forEach((row) => {
    const input = row.querySelector(".area-edit-input");
    const saveButton = row.querySelector(".save-area-button");
    const cancelButton = row.querySelector(".cancel-area-button");
    const editButton = row.querySelector(".edit-area-button");

    if (!input || !saveButton || !cancelButton || !editButton) {
      return;
    }

    editButton.addEventListener("click", () => {
      input.disabled = false;
      cancelButton.disabled = false;
      input.focus();
    });

    input.addEventListener("input", () => {
      const changed = input.value.trim() !== input.dataset.original.trim();

      saveButton.disabled = !changed;
    });

    cancelButton.addEventListener("click", () => {
      input.value = input.dataset.original;
      input.disabled = true;
      saveButton.disabled = true;
      cancelButton.disabled = true;
    });

    saveButton.addEventListener("click", async () => {
      const newLabel = input.value.trim();

      if (!newLabel) {
        showMessage("Location name cannot be empty.");
        return;
      }

      await updateArea(saveButton.dataset.id, {
        label: newLabel,
      });

      await loadAreas();

      showMessage("Location updated.");
    });
  });
}

function bindDeleteAreaButtons() {
  document.querySelectorAll(".delete-area-button").forEach((button) => {
    button.addEventListener("click", async () => {
      const confirmed = confirm("Delete this location?");

      if (!confirmed) {
        return;
      }

      await deleteArea(button.dataset.id);
      await loadAreas();

      showMessage("Location deleted.");
    });
  });
}

function populateAreaDropdown(areas = []) {
  const currentValue = locationAreaSelect.value;

  locationAreaSelect.innerHTML = "";

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Select location...";

  locationAreaSelect.appendChild(placeholder);

  areas.forEach((area) => {
    const option = document.createElement("option");

    option.value = area.value;
    option.textContent = area.label;

    locationAreaSelect.appendChild(option);
  });

  if (currentValue) {
    locationAreaSelect.value = currentValue;
  }
}

async function handleCreateLocation() {
  clearMessage();

  const capacity = Number(locationCapacityInput.value || 0);
  const label = locationNameInput.value.trim();
  const area = locationAreaSelect.value;

  if (!area) {
    showMessage("Select location.");
    return;
  }

  if (!label) {
    showMessage("Enter location name.");
    return;
  }

  try {
    await createLocation({
      label,
      area,
      capacity,
      remote: locationRemoteInput.checked,
    });

    locationNameInput.value = "";
    locationCapacityInput.value = "";
    locationRemoteInput.checked = false;

    await loadLocations();

    showMessage("Location added.");
  } catch (error) {
    console.error(error);
    showMessage("Could not create location.");
  }
}

async function loadLocations() {
  try {
    const locations = await getAllLocations();

    renderLocationTables(locations);
  } catch (error) {
    console.error(error);
    showMessage("Could not load locations.");
  }
}

function renderLocationTables(locations = []) {
  const active = locations.filter((location) => location.active !== false);
  const inactive = locations.filter((location) => location.active === false);

  renderActiveLocations(sortLocations(active));
  renderInactiveLocations(sortLocations(inactive));
}

function renderActiveLocations(locations = []) {
  activeLocationsTableBody.innerHTML = "";

  if (!locations.length) {
    activeLocationsTableBody.innerHTML = `
      <tr>
        <td colspan="4">No active locations.</td>
      </tr>
    `;
    return;
  }

  locations.forEach((location) => {
    const row = document.createElement("tr");

    row.innerHTML = buildLocationRow({
      location,
      inactive: false,
    });

    activeLocationsTableBody.appendChild(row);
  });

  bindLocationEditButtons(activeLocationsTableBody);
  bindDeactivateButtons();
}

function renderInactiveLocations(locations = []) {
  inactiveLocationsTableBody.innerHTML = "";

  if (!locations.length) {
    inactiveLocationsTableBody.innerHTML = `
      <tr>
        <td colspan="4">No inactive locations.</td>
      </tr>
    `;
    return;
  }

  locations.forEach((location) => {
    const row = document.createElement("tr");

    row.innerHTML = buildLocationRow({
      location,
      inactive: true,
    });

    inactiveLocationsTableBody.appendChild(row);
  });

  bindLocationEditButtons(inactiveLocationsTableBody);
  bindReactivateButtons();
  bindDeleteLocationButtons();
}

function buildLocationRow({ location, inactive }) {
  const statusButton = inactive
    ? `
      <button class="small-button reactivate-location-button" data-id="${location.id}">
        Reactivate
      </button>

      <button class="small-button secondary delete-location-button" data-id="${location.id}">
        Delete
      </button>
    `
    : `
      <button class="small-button secondary deactivate-location-button" data-id="${location.id}">
        Deactivate
      </button>
    `;

  return `
    <td data-label="Location">
      ${escapeHtml(formatArea(location.area))}
    </td>

    <td data-label="Lot Name">
      <input
        class="location-label-edit-input"
        data-original="${escapeHtml(location.label || "")}"
        value="${escapeHtml(location.label || "")}"
        disabled
      />
    </td>

    <td data-label="Capacity">
      <input
        class="location-capacity-edit-input"
        type="number"
        min="0"
        data-original="${location.capacity || 0}"
        value="${location.capacity || 0}"
        disabled
      />
    </td>

    <td data-label="Remote">
      <input
        class="location-remote-edit-input"
        type="checkbox"
        data-original="${location.remote === true}"
        ${location.remote === true ? "checked" : ""}
        disabled
      />
    </td>

    <td data-label="Actions">
      <button class="small-button secondary edit-location-button" data-id="${location.id}">
        Edit
      </button>

      <button class="small-button save-location-button" data-id="${location.id}" disabled>
        Save
      </button>

      <button class="small-button secondary cancel-location-button" data-id="${location.id}" disabled>
        Cancel
      </button>

      ${statusButton}
    </td>
  `;
}

function bindLocationEditButtons(tableBody) {
  tableBody.querySelectorAll("tr").forEach((row) => {
    const labelInput = row.querySelector(".location-label-edit-input");
    const capacityInput = row.querySelector(".location-capacity-edit-input");
    const remoteInput = row.querySelector(".location-remote-edit-input");
    const editButton = row.querySelector(".edit-location-button");
    const saveButton = row.querySelector(".save-location-button");
    const cancelButton = row.querySelector(".cancel-location-button");

    if (
      !labelInput ||
      !capacityInput ||
      !remoteInput ||
      !editButton ||
      !saveButton ||
      !cancelButton
    ) {
      return;
    }

    function checkForChanges() {
      const labelChanged =
        labelInput.value.trim() !== labelInput.dataset.original.trim();

      const capacityChanged =
        Number(capacityInput.value || 0) !==
        Number(capacityInput.dataset.original || 0);

      const remoteChanged =
        remoteInput.checked !== (remoteInput.dataset.original === "true");

      saveButton.disabled = !labelChanged && !capacityChanged && !remoteChanged;
    }

    editButton.addEventListener("click", () => {
      labelInput.disabled = false;
      capacityInput.disabled = false;
      remoteInput.disabled = false;
      cancelButton.disabled = false;
      labelInput.focus();
    });

    labelInput.addEventListener("input", checkForChanges);
    capacityInput.addEventListener("input", checkForChanges);
    remoteInput.addEventListener("change", checkForChanges);

    cancelButton.addEventListener("click", () => {
      labelInput.value = labelInput.dataset.original;
      capacityInput.value = capacityInput.dataset.original;
      remoteInput.checked = remoteInput.dataset.original === "true";

      labelInput.disabled = true;
      capacityInput.disabled = true;
      remoteInput.disabled = true;
      saveButton.disabled = true;
      cancelButton.disabled = true;
    });

    saveButton.addEventListener("click", async () => {
      const newLabel = labelInput.value.trim();
      const newCapacity = Number(capacityInput.value || 0);

      if (!newLabel) {
        showMessage("Location name cannot be empty.");
        return;
      }

      await updateLocation(saveButton.dataset.id, {
        label: newLabel,
        capacity: newCapacity,
        remote: remoteInput.checked,
      });

      await loadLocations();

      showMessage("Location updated.");
    });
  });
}

function bindDeactivateButtons() {
  document.querySelectorAll(".deactivate-location-button").forEach((button) => {
    button.addEventListener("click", async () => {
      await updateLocation(button.dataset.id, {
        active: false,
      });

      await loadLocations();

      showMessage("Location deactivated.");
    });
  });
}

function bindReactivateButtons() {
  inactiveLocationsTableBody
    .querySelectorAll(".reactivate-location-button")
    .forEach((button) => {
      button.addEventListener("click", async () => {
        await updateLocation(button.dataset.id, {
          active: true,
        });

        await loadLocations();

        showMessage("Location reactivated.");
      });
    });
}

function bindDeleteLocationButtons() {
  inactiveLocationsTableBody
    .querySelectorAll(".delete-location-button")
    .forEach((button) => {
      button.addEventListener("click", async () => {
        const confirmed = confirm("Delete this parking lot?");

        if (!confirmed) {
          return;
        }

        await deleteLocation(button.dataset.id);

        await loadLocations();

        showMessage("Location deleted.");
      });
    });
}

function sortLocations(locations = []) {
  return [...locations].sort((a, b) => {
    const areaCompare = formatArea(a.area).localeCompare(formatArea(b.area));

    if (areaCompare !== 0) {
      return areaCompare;
    }

    return String(a.label || "").localeCompare(String(b.label || ""));
  });
}

function formatArea(area) {
  return String(area || "")
    .replace(/-/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function escapeHtml(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function showMessage(message) {
  locationSettingsMessage.textContent = message;
}

function clearMessage() {
  locationSettingsMessage.textContent = "";
}

async function loadPickupDestination() {
  const select = document.getElementById("pickupDestinationSelect");
  if (!select) return;

  const locations = (await getAllLocations()).filter(
    (location) => location.active !== false,
  );
  const settings = await getPickupSettings();

  select.innerHTML = `<option value="">Select lot...</option>`;
  locations
    .sort((a, b) => String(a.label || "").localeCompare(String(b.label || "")))
    .forEach((location) => {
      const option = document.createElement("option");
      option.value = location.id;
      option.textContent = `${formatArea(location.area)} / ${location.label}`;
      option.dataset.label = location.label || "";
      option.dataset.area = location.area || "";
      select.appendChild(option);
    });

  if (settings.destinationLocationId) {
    select.value = settings.destinationLocationId;
  }
  select.dataset.saved = select.value;
  select.disabled = true;
  const saveBtn = document.getElementById("savePickupDestinationButton");
  if (saveBtn) saveBtn.disabled = true;
}

async function savePickupDestination() {
  const select = document.getElementById("pickupDestinationSelect");
  const option = select?.selectedOptions?.[0];
  if (!select?.value || !option) {
    showMessage("Select a pickup destination.");
    return;
  }

  await updatePickupSettings({
    destinationLocationId: select.value,
    destinationLabel: option.dataset.label || "",
    destinationArea: option.dataset.area || "",
  });

  select.dataset.saved = select.value;
  select.disabled = true;
  const saveBtn = document.getElementById("savePickupDestinationButton");
  if (saveBtn) saveBtn.disabled = true;
  showMessage("Pickup destination saved.");
}

async function loadTechQuick() {
  const park = document.getElementById("techParkSelect");
  const wash = document.getElementById("techWashSelect");
  const roof = document.getElementById("techRoofSelect");
  if (!park || !wash || !roof) return;

  const locations = (await getAllLocations()).filter(
    (location) => location.active !== false,
  );
  const settings = await getTechQuickSettings();
  const types = await getActiveRequestTypes();

  const fillLots = (select, selectedId) => {
    select.innerHTML = `<option value="">Select lot...</option>`;
    locations
      .sort((a, b) => String(a.label || "").localeCompare(String(b.label || "")))
      .forEach((location) => {
        const option = document.createElement("option");
        option.value = location.id;
        option.textContent = `${formatArea(location.area)} / ${location.label}`;
        select.appendChild(option);
      });
    if (selectedId) select.value = selectedId;
    select.dataset.saved = select.value;
    select.disabled = true;
  };

  const fillTypes = (select, selectedKey) => {
    if (!select) return;
    select.innerHTML = `<option value="">Select request type...</option>`;
    types
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
      .forEach((type) => {
        const option = document.createElement("option");
        option.value = type.requestType || "";
        option.textContent = `${type.name || type.requestType} → ${type.targetGroupName || ""}`;
        select.appendChild(option);
      });
    if (selectedKey) select.value = selectedKey;
    select.dataset.saved = select.value;
    select.disabled = true;
  };

  fillLots(park, settings.parkLocationId);
  fillLots(wash, settings.washLocationId);
  fillLots(roof, settings.roofLocationId);
  fillTypes(document.getElementById("techParkRequestSelect"), settings.parkRequestType);
  fillTypes(document.getElementById("techWashRequestSelect"), settings.washRequestType);
  fillTypes(document.getElementById("techRoofRequestSelect"), settings.roofRequestType);

  document.querySelectorAll("[data-tech-row]").forEach((row) => {
    const key = row.dataset.techRow;
    const selects = row.querySelectorAll("select");
    const lot = selects[0];
    const request = selects[1];
    const edit = row.querySelector("[data-edit]");
    const save = row.querySelector("[data-save]");
    if (!lot || !request || !save) return;
    save.disabled = true;

    edit?.addEventListener("click", () => {
      lot.disabled = false;
      request.disabled = false;
    });

    const check = () => {
      save.disabled =
        lot.value === lot.dataset.saved && request.value === request.dataset.saved;
    };
    lot.addEventListener("change", check);
    request.addEventListener("change", check);

    save.addEventListener("click", async () => {
      const patch = {};
      if (key === "park") {
        patch.parkLocationId = lot.value;
        patch.parkRequestType = request.value;
      }
      if (key === "wash") {
        patch.washLocationId = lot.value;
        patch.washRequestType = request.value;
      }
      if (key === "roof") {
        patch.roofLocationId = lot.value;
        patch.roofRequestType = request.value;
      }
      await updateTechQuickSettings(patch);
      lot.dataset.saved = lot.value;
      request.dataset.saved = request.value;
      lot.disabled = true;
      request.disabled = true;
      save.disabled = true;
      showMessage("Tech Simple row saved.");
    });
  });
}

