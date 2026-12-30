// public/js/modules/ro-tracker/ro-tracker-actions.js

import { updateRO, archiveRO, deleteRO, findActiveROByTag } from "/js/services/firestore/ros-service.js?v=4";
import { getSession } from "/js/core/session.js";
import { getActiveRequestTypes } from "/js/services/firestore/request-types-service.js";
import {
  createRequest,
  cancelRequest,
} from "/js/services/firestore/requests-service.js";
import {
  requestQc,
  markNoQcRequired,
} from "/js/modules/shared/qc-actions-service.js";

import {
  dateInputToMMDDYYYY,
  formatNoYearDate,
  formatNoYearDateTime,
  pickDateTimeMs,
} from "/js/shared/date-time-picker.js";

export function setupROTrackerActions({ tableBody, getROById }) {
  if (!tableBody) return;

  tableBody.addEventListener("input", (event) => {
    const input = event.target.closest("[data-phone-field='true']");
    if (!input) return;

    input.value = formatPhoneInput(input.value);
    input.title = input.value || "";
  });

  tableBody.addEventListener(
    "blur",
    async (event) => {
      const input = event.target.closest("[data-ro-text-field]");
      if (!input) return;

      input.title = input.value || "";
      await handleTextFieldBlur(input, getROById);
    },
    true,
  );

  tableBody.addEventListener("keydown", (event) => {
    const input = event.target.closest("[data-ro-text-field]");
    if (!input) return;

    if (event.key === "Enter") {
      event.preventDefault();
      input.blur();
    }

    if (event.key === "Escape") {
      event.preventDefault();
      input.blur();
    }
  });

  tableBody.addEventListener("change", async (event) => {
    const dateInput = event.target.closest("[data-ro-date-field]");
    if (dateInput) {
      await handleDateChange(dateInput);
      return;
    }

    const checkbox = event.target.closest(
      "input[type='checkbox'][data-ro-action]",
    );
    if (checkbox) {
      await handleCheckboxChange(checkbox, getROById);
    }
  });

  document.addEventListener("click", (event) => {
    if (event.target.closest(".ro-actions-wrap")) return;
    document.querySelectorAll(".ro-actions-menu.open").forEach((menu) => {
      menu.classList.remove("open");
    });
  });

  tableBody.addEventListener("click", async (event) => {
    const dateTimeInput = event.target.closest("[data-ro-date-time-field]");
    if (dateTimeInput) {
      await handleDateTimeClick(dateTimeInput);
      return;
    }

    const button = event.target.closest("button[data-ro-action]");
    if (button) {
      await handleButtonClick(button, getROById);
    }
  });

  tableBody.addEventListener("dblclick", (event) => {
    const input = event.target.closest("[data-ro-long-text-field]");
    if (!input) return;

    openLongTextEditor(input);
  });
}

async function handleTextFieldBlur(input, getROById) {
  const roId = input.dataset.roId;
  const field = input.dataset.roTextField;

  if (!roId || !field) return;

  const value = input.value.trim();
  const patch = { [field]: value };

  if (field === "tagNumber" && value) {
    const existing = await findActiveROByTag(value);

    if (existing && existing.id && existing.id !== roId) {
      const current = typeof getROById === "function" ? getROById(roId) : null;
      input.value = current?.tagNumber || "";
      input.title = input.value || "";
      alert(
        `Tag ${value} is already on RO ${existing.roNumber || "another RO"}.`,
      );
      return;
    }
    const session = getSession();
    patch.tagSetAtMs = Date.now();
    patch.tagSetByUid = session?.uid || "";
    patch.tagSetByName = session?.displayName || session?.email || "";
  }

  await updateRO(
    roId,
    patch,
    {
      module: "ro-tracker",
      eventType: `${field}_updated`,
      message: `${field} updated`,
    },
  );
}

async function handleDateChange(input) {
  const roId = input.dataset.roId;
  const field = input.dataset.roDateField;
  const value = dateInputToMMDDYYYY(input.value);

  if (!roId || !field) return;

  const overlay = input.parentElement?.querySelector(".rt-dateoverlay");
  if (overlay) overlay.textContent = formatNoYearDate(value) || "";

  await updateRO(
    roId,
    {
      [field]: value,
    },
    {
      module: "ro-tracker",
      eventType: `${field}_updated`,
      message: `${field} updated`,
    },
  );
}

async function handleDateTimeClick(input) {
  const roId = input.dataset.roId;
  const field = input.dataset.roDateTimeField;
  const currentMs = Number(input.dataset.currentMs || 0) || null;
  const stepMin = Number(input.dataset.stepMin || 5);

  if (!roId || !field) return;

  const pickedMs = await pickDateTimeMs(
    "Select date/time",
    currentMs,
    stepMin,
    {
      anchorEl: input,
      schedule: {
        monFri: { start: "07:30", end: "18:00" },
        sat: { start: "08:00", end: "15:00" },
        sun: null,
      },
    },
  );
  if (!pickedMs) return;

  input.value = formatNoYearDateTime(pickedMs);
  input.dataset.currentMs = String(pickedMs);

  const updates = {
    [field]: pickedMs,
  };

  if (field === "calledAtMs") {
    updates.nextUpdateAtMs = null;
  }

  await updateRO(
    roId,
    updates,
    {
      module: "ro-tracker",
      eventType: `${field}_updated`,
      message: `${field} updated`,
    },
  );
}

async function handleCheckboxChange(checkbox, getROById) {
  const roId = checkbox.dataset.roId;
  const action = checkbox.dataset.roAction;
  const ro = getROById(roId);

  if (!roId || !action || !ro) return;

  const checked = Boolean(checkbox.checked);

  if (action === "readyCalled") {
    if (!ro.techVideo) {
      checkbox.checked = false;
      return;
    }

    await updateRO(
      roId,
      {
        readyCalled: checked,
        status: checked ? "Ready called" : "",
        readyCalledAtMs: checked ? Date.now() : null,
        customerWaiting: checked ? false : Boolean(ro.customerWaiting),
        isWaiter: checked ? false : Boolean(ro.isWaiter),
        waiterMarkedAtMs: checked ? null : ro.waiterMarkedAtMs || null,
        waiterNextReminderAtMs: checked
          ? null
          : ro.waiterNextReminderAtMs || null,
        waiterReminderCount: checked ? 0 : ro.waiterReminderCount || 0,
        waiterLastSentAtMs: checked ? null : ro.waiterLastSentAtMs || null,
      },
      {
        module: "ro-tracker",
        eventType: "ready_called_updated",
        message: "Ready called updated",
      },
    );
  }

  if (action === "techVideo") {
    await updateRO(
      roId,
      {
        techVideo: checked,
        readyCalled: checked ? Boolean(ro.readyCalled) : false,
        status: checked ? ro.status || "" : "",
        readyCalledAtMs: checked ? ro.readyCalledAtMs || null : null,
      },
      {
        module: "ro-tracker",
        eventType: "tech_video_updated",
        message: "Tech video updated",
      },
    );
  }

  if (action === "waiter") {
    const now = Date.now();

    const washStatus = String(ro.washStatus || "")
      .trim()
      .toLowerCase();

    const isActiveWash = ["pending", "rewash_requested", "washing"].includes(
      washStatus,
    );

    if (!checked && isActiveWash) {
      const confirmed = confirm(
        "This vehicle is already in Wash. Removing Waiter status will also remove its Waiter priority from the Wash queue. Continue?",
      );

      if (!confirmed) {
        checkbox.checked = true;
        return;
      }
    }

    const washPriorityAfterUncheck =
      washStatus === "rewash_requested" || ro.isRewashCycle === true
        ? "rewash"
        : "normal";

    await updateRO(
      roId,
      {
        customerWaiting: checked,
        isWaiter: checked,

        waiterMarkedAtMs: checked ? now : null,

        waiterNextReminderAtMs: checked ? now + 60 * 60 * 1000 : null,

        waiterReminderCount: 0,
        waiterLastSentAtMs: null,

        ...(isActiveWash
          ? {
            priorityType: checked ? "waiter" : washPriorityAfterUncheck,

            washWaiterAtMs: checked ? now : null,
          }
          : {}),
      },
      {
        module: "ro-tracker",
        eventType: "waiter_updated",
        message: checked ? "Waiter status added" : "Waiter status removed",
      },
    );
  }

  if (action === "pickedUp") {
    const session = getSession();

    await updateRO(
      roId,
      {
        pickedUpAtMs: checked ? Date.now() : null,
        pickedUpBy: checked ? session?.uid || "" : null,
        pickedUpByName: checked ? session?.displayName || "" : null,
        pickedUpByRole: checked ? session?.role || "" : null,
      },
      {
        module: "ro-tracker",
        eventType: "picked_up_updated",
        message: checked ? "Customer picked up" : "Picked up cleared",
      },
    );
  }
}

async function handleButtonClick(button, getROById) {
  const action = button.dataset.roAction;

  if (action === "toggleActionsMenu") {
    const menu = button.closest(".ro-actions-wrap")?.querySelector(".ro-actions-menu");
    document.querySelectorAll(".ro-actions-menu.open").forEach((openMenu) => {
      if (openMenu !== menu) openMenu.classList.remove("open");
    });
    menu?.classList.toggle("open");

    if (menu?.classList.contains("open")) {
      menu.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
    return;
  }

  const roId = button.dataset.roId;
  const ro = getROById(roId);

  if (!roId || !action || !ro) return;

  if (action === "sendToWash") {
    const tag = String(ro.tagNumber || ro.tag || "").trim();
    const roNum = String(ro.roNumber || ro.ro || "").trim();
    const washStatus = String(ro.washStatus || "").trim().toLowerCase();

    if (["queued", "pending", "rewash_requested", "washing"].includes(washStatus)) {
      alert("This ticket is already in the Wash queue.");
      return;
    }

    try {
      const types = await getActiveRequestTypes();
      const washType = types.find(
        (item) => String(item.requestType || "").trim() === "move-to-wash",
      );

      if (!washType?.targetGroupId) {
        alert("Move to Wash request type is not set.");
        return;
      }

      await createRequest({
        roId: ro.id || roId,
        roNumber: roNum,
        tagNumber: tag,
        requestType: washType.requestType,
        sourceModule: "ro-tracker",
        targetGroupId: washType.targetGroupId,
        targetGroupName: washType.targetGroupName || "",
        title: washType.name || "Move to Wash",
        message: `Tag ${tag} — take key to wash`,
        route: "/pages/send-to-wash/send-to-wash.html",
      });

      const washed = String(ro.washStatus || "").trim().toLowerCase() === "washed";
      alert(washed ? `Rewash requested for tag ${tag}.` : `Request sent for tag ${tag}.`);
    } catch (err) {
      console.error(err);
      alert(err?.message || "Could not send to wash.");
    }
    return;
  }

  if (action === "sendToWash") {
    const tag = String(ro.tagNumber || ro.tag || "").trim();
    const url = tag
      ? `/pages/send-to-wash/send-to-wash.html?tag=${encodeURIComponent(tag)}`
      : "/pages/send-to-wash/send-to-wash.html";
    window.location.href = url;
    return;
  }

  if (action === "needBy") {
    const currentMs = Number(ro.washNeedByAtMs || 0) || null;

    const pickedMs = await pickDateTimeMs(
      "Wash Need By",
      currentMs,
      5,
      {
        anchorEl: button,
        schedule: {
          monFri: { start: "07:30", end: "18:00" },
          sat: { start: "08:00", end: "15:00" },
          sun: null,
        },
      },
    );

    if (!pickedMs) return;

    await updateRO(
      roId,
      {
        washNeedByAtMs: pickedMs,
      },
      {
        module: "ro-tracker",
        eventType: "wash_need_by_updated",
        message: "Wash Need By updated",
      },
    );

    return;
  }

  if (action === "requestQc") {
    await requestQc(roId);
    return;
  }

  if (action === "noQc") {
    await markNoQcRequired(roId);
    return;
  }

  if (action === "calledNow") {
    const now = Date.now();

    await updateRO(
      roId,
      {
        calledAtMs: now,
        nextUpdateAtMs: null,
      },
      {
        module: "ro-tracker",
        eventType: "customer_called",
        message: "Customer called",
      },
    );

    return;
  }

  if (action === "textSent") {
    const phone = cleanPhone(ro.customerPhone || ro.phone);

    if (!phone) {
      alert("No phone number available");
      return;
    }

    const firstName = getFirstName(ro.customerName);
    const message = `Hello, ${firstName},`;
    window.location.href = `sms:+1${phone}?body=${encodeURIComponent(message)}`;
    return;
  }

  if (action === "pickupRequest") {
    const washStatus = String(ro.washStatus || "").toLowerCase();
    const isWashed = washStatus === "washed";

    if (!isWashed) {
      const continueAnyway = confirm(
        "Car not washed. Continue with pickup?",
      );

      if (!continueAnyway) {
        return;
      }
    }

    const confirmed = confirm("Request pickup for this RO?");

    if (!confirmed) {
      return;
    }

    const pickupType = (await getActiveRequestTypes()).find(
      (item) => item.useForPickup === true,
    );

    if (!pickupType) {
      alert("No request type is marked Use for pickup. Set that in Admin.");
      return;
    }

    const session = getSession();
    const tagNumber = ro.tagNumber || ro.tag || "";
    const roNumber = ro.roNumber || ro.ro || "";

    try {
      await createRequest({
        roId,
        roNumber,
        tagNumber,
        vinLast8: ro.vinLast8 || "",
        requestType: pickupType.requestType,
        sourceModule: "ro-tracker",
        targetGroupId: pickupType.targetGroupId,
        targetGroupName: pickupType.targetGroupName || "",
        title: pickupType.name || "Customer pickup",
        message:
          pickupType.defaultMessage ||
          `RO ${roNumber || "N/A"} • Tag ${tagNumber || "N/A"}`,
        route: "/pages/pickup-finish/index.html",
        routeParams: {
          tagNumber,
          title: pickupType.name || "Customer pickup",
        },
      });
    } catch (error) {
      const message = error?.message || "Could not create pickup request.";

      if (!message.includes("already has an active request")) {
        alert(message);
        return;
      }

      alert(message);
    }

    await updateRO(
      roId,
      {
        pickupStatus: "requested",
        pickupRequestedAtMs: Date.now(),
        pickupRequestedBy: session?.uid || "",
        pickupRequestedByName: session?.displayName || session?.email || "",
      },
      {
        module: "ro-tracker",
        eventType: "pickup_requested",
        message: "Pickup requested",
      },
    );

    return;
  }

  if (action === "cancelPickupRequest") {
    const confirmed = confirm("Cancel this pickup request?");

    if (!confirmed) {
      return;
    }

    try {
      if (ro.activeRequestId) {
        await cancelRequest({
          id: ro.activeRequestId,
          roId,
          notificationRequestId: ro.activeRequestNotificationId || "",
          title: ro.activeRequestTitle || "Pickup",
        });
      }

      await updateRO(
        roId,
        {
          pickupStatus: "",
          pickupRequestedAtMs: null,
          pickupRequestedBy: "",
          pickupRequestedByName: "",
        },
        {
          module: "ro-tracker",
          eventType: "pickup_cancelled",
          message: "Pickup request cancelled",
        },
      );
    } catch (error) {
      alert(error?.message || "Could not cancel pickup request.");
    }

    return;
  }

  if (action === "delete") {
    const label = ro.roNumber || ro.tagNumber || "this RO";
    const confirmed = confirm(
      `Delete ${label}? This cannot be undone. There is no way to recover it.`,
    );

    if (!confirmed) return;

    try {
      await deleteRO(roId);
    } catch (error) {
      alert(error?.message || "Could not delete RO.");
    }
    return;
  }

  if (action === "archive") {
    if (!ro.pickedUpAtMs) {
      alert("Mark this RO Picked Up before archiving.");
      return;
    }

    const confirmed = confirm("Archive this RO?");

    if (!confirmed) {
      return;
    }

    await archiveRO(roId, {
      module: "ro-tracker",
      archiveReason: "Archived from RO Tracker",
    });

    return;
  }
}

function openLongTextEditor(input) {
  const roId = input.dataset.roId;
  const field = input.dataset.roLongTextField;

  if (!roId || !field) return;

  const overlay = document.createElement("div");
  overlay.className = "ro-text-editor-overlay";

  const box = document.createElement("div");
  box.className = "ro-text-editor-box";

  const title = document.createElement("div");
  title.className = "ro-text-editor-title";
  title.textContent = field === "notes" ? "Edit Notes" : "Edit Concern";

  const textarea = document.createElement("textarea");
  textarea.value = input.value || "";

  const buttonRow = document.createElement("div");
  buttonRow.className = "ro-text-editor-actions";

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "ro-small-action-button";
  cancel.textContent = "Cancel";

  const save = document.createElement("button");
  save.type = "button";
  save.className = "ro-small-action-button";
  save.textContent = "Save";

  cancel.addEventListener("click", () => {
    document.body.removeChild(overlay);
  });

  save.addEventListener("click", async () => {
    const value = textarea.value.trim();

    input.value = value;
    input.title = value;

    await updateRO(
      roId,
      {
        [field]: value,
      },
      {
        module: "ro-tracker",
        eventType: `${field}_updated`,
        message: `${field} updated`,
      },
    );

    document.body.removeChild(overlay);
  });

  buttonRow.appendChild(cancel);
  buttonRow.appendChild(save);

  box.appendChild(title);
  box.appendChild(textarea);
  box.appendChild(buttonRow);

  overlay.appendChild(box);
  document.body.appendChild(overlay);

  textarea.focus();
}

function formatPhoneInput(value) {
  const digits = String(value || "")
    .replace(/\D/g, "")
    .slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

function cleanPhone(value = "") {
  return String(value || "")
    .replace(/\D/g, "")
    .slice(0, 10);
}

function getFirstName(name = "") {
  return (
    String(name || "")
      .trim()
      .split(" ")[0] || ""
  );
}
