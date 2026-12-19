// public/pages/ro-followup/ro-followup-page.js

import { protectRoute } from "/js/core/router.js";

import { renderAppHeader } from "/js/shared/app-header.js";

import {
  getPendingFollowUps,
  updateRO,
} from "/js/services/firestore/ros-service.js";

import { resolveFollowupDueAlertsForRo } from "/js/services/firestore/notification-requests-service.js";

import { ROS_FIELDS } from "/js/config/ros-fields.js";

import { getSession } from "/js/core/session.js";

import {
  loadROTrackerFollowupSettings,
  loadDealerFollowupSettings,
} from "/js/modules/ro-tracker/ro-tracker-followup-settings.js?v=2";

import { getROTrackerViewOwner } from "/js/modules/ro-tracker/ro-tracker-view-context.js";

protectRoute();

const tableBody = document.getElementById("roFollowupTableBody");
const searchInput = document.getElementById("searchFollowup");
const backButton = document.getElementById("btnBackToROTracker");

let allRows = [];

window.addEventListener("dexp-session-ready", initializePage);

async function initializePage() {
  renderAppHeader({
    title: "RO Follow Up",
  });

  await loadDealerFollowupSettings();

  backButton?.addEventListener("click", () => {
    window.location.href = "/pages/ro-tracker/index.html";
  });

  searchInput?.addEventListener("input", renderRows);

  const viewOwner = getROTrackerViewOwner();
  const advisorId =
    getSession()?.role === "advisor" ? viewOwner?.advisorId : null;

  getPendingFollowUps(advisorId).then((rows) => {
    allRows = Array.isArray(rows) ? rows : [];
    renderRows();
  });
}

function renderRows() {
  const value = String(searchInput?.value || "")
    .trim()
    .toLowerCase();

  tableBody.innerHTML = "";

  let rows = allRows;

  if (value) {
    rows = rows.filter((ro) => {
      return [ro.roNumber, ro.customerName, ro.customerPhone, ro.model]
        .join(" ")
        .toLowerCase()
        .includes(value);
    });
  }

  if (!rows.length) {
    const tr = document.createElement("tr");

    tr.innerHTML = `
      <td colspan="8">
        No pending follow-ups.
      </td>
    `;

    tableBody.appendChild(tr);
    return;
  }

  rows.forEach((ro) => {
    const tr = document.createElement("tr");
    const isDue = Number(ro.followupDueAtMs || 0) <= Date.now();

    if (isDue) {
      tr.style.background = "rgba(255, 230, 120, 0.55)";
    }

    tr.innerHTML = `
      <td>${escapeHTML(ro.roNumber)}</td>
      <td>${escapeHTML(ro.customerName)}</td>
      <td>${escapeHTML(ro.customerPhone)}</td>
      <td>${escapeHTML(ro.model)}</td>
      <td>${escapeHTML(formatWhen(ro.archivedAtMs))}</td>
      <td>${escapeHTML(formatWhen(ro.followupDueAtMs))}</td>
      <td>
        <button
          type="button"
          data-action="text"
          data-ro-id="${escapeHTML(ro.id)}"
        >
          Text
        </button>
      </td>
      <td>
        <button
          type="button"
          data-action="done"
          data-ro-id="${escapeHTML(ro.id)}"
        >
          Done
        </button>
      </td>
    `;

    tableBody.appendChild(tr);
  });

  bindButtons(rows);
}

function bindButtons(rows) {
  tableBody.querySelectorAll('[data-action="text"]').forEach((button) => {
    button.addEventListener("click", async () => {
      const roId = button.dataset.roId;
      const ro = rows.find((r) => r.id === roId);

      if (!ro) {
        return;
      }

      const settings = loadROTrackerFollowupSettings();
      const message = buildSMSMessage(settings.smsTemplate, ro);
      const phone = String(ro.customerPhone || "").replace(/\D/g, "");

      if (!phone) {
        alert("Customer phone missing.");
        return;
      }

      await updateRO(ro.id, {
        [ROS_FIELDS.followupTextSentAtMs]: Date.now(),
      });

      window.location.href = `sms:${phone}?body=${encodeURIComponent(message)}`;
    });
  });

  tableBody.querySelectorAll('[data-action="done"]').forEach((button) => {
    button.addEventListener("click", async () => {
      const roId = button.dataset.roId;
      const session = getSession();

      await updateRO(roId, {
        [ROS_FIELDS.followupStatus]: "done",
        [ROS_FIELDS.followupCompletedAtMs]: Date.now(),
        [ROS_FIELDS.followupCompletedBy]: session?.uid || "",
        [ROS_FIELDS.followupCompletedByName]: session?.displayName || "",
      });

      /*
       * Follow-up due alerts live in notificationRequests as
       * followup-{roId}-1 (created by followUpDuePush).
       * Completing the RO follow-up must resolve that alert
       * or the Alerts tray/count stays active.
       */
      await resolveFollowupDueAlertsForRo(roId);

      const dayKey = "dexp_followup_count_day";
      const countKey = "dexp_followup_count";
      const today = new Date().toLocaleDateString("en-CA");

      if (localStorage.getItem(dayKey) === today) {
        const next = Math.max(0, Number(localStorage.getItem(countKey) || 0) - 1);
        localStorage.setItem(countKey, String(next));

        const counter = document.getElementById("roReminderCounter");
        if (counter) {
          counter.textContent = String(next);
        }
      }

      allRows = allRows.filter((row) => row.id !== roId);
      renderRows();
    });
  });
}

function formatWhen(ms) {
  const value = Number(ms || 0);

  if (!value) {
    return "";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toLocaleString([], {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function buildSMSMessage(template, ro) {
  const fullName = String(ro.customerName || "").trim();
  const firstName = fullName.split(" ")[0] || "";

  return String(template || "")
    .replaceAll("{firstName}", firstName)
    .replaceAll("{name}", fullName)
    .replaceAll("{ro}", ro.roNumber || "")
    .replaceAll("{model}", ro.model || "");
}

function escapeHTML(value = "") {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}