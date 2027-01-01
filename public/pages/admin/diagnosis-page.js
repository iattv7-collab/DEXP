// public/pages/admin/diagnosis-page.js

import { protectRoute } from "../../js/core/router.js";
import { ROLES } from "../../js/config/roles.js";
import { renderAppHeader } from "../../js/shared/app-header.js";
import { getSession } from "../../js/core/session.js";
import {
  findLiveSets,
  listDiagnosisArchive,
  removeNotificationFromLive,
  removeRepairOrderFromLive,
  removeRequestFromLive,
} from "/js/services/firebase/diagnosis-archive-service.js?v=20270101d";

protectRoute({
  allowedRoles: [ROLES.PLATFORM_ADMIN, ROLES.ADMIN, ROLES.MANAGER],
});

renderAppHeader({
  pageTitle: "Diagnosis",
});

const messageEl = document.getElementById("diagnosisMessage");
const resultsEl = document.getElementById("diagnosisResults");
const archiveEl = document.getElementById("diagnosisArchive");
const searchEl = document.getElementById("diagnosisSearch");
const noteEl = document.getElementById("diagnosisNote");
const findButton = document.getElementById("diagnosisFind");

let busy = false;
let started = false;
let lastGroups = [];

function setMessage(text, isError = false) {
  messageEl.textContent = text || "";
  messageEl.classList.toggle("is-error", Boolean(isError && text));
}

function formatWhen(ms) {
  const value = Number(ms || 0);

  if (!value) {
    return "";
  }

  return new Date(value).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function line(parent, className, text) {
  const node = document.createElement(className === "h4" ? "h4" : "p");

  if (className && className !== "h4") {
    node.className = className;
  }

  node.textContent = text;
  parent.appendChild(node);
  return node;
}

function itemList(parent, rows, labelFor) {
  if (!rows.length) {
    line(parent, "diagnosis-meta", "None");
    return;
  }

  const list = document.createElement("ul");
  list.className = "diagnosis-list";

  for (const row of rows) {
    const item = document.createElement("li");
    item.textContent = labelFor(row);
    list.appendChild(item);
  }

  parent.appendChild(list);
}

function requestLabel(row) {
  const when = formatWhen(row.createdAtMs);
  return [row.status, row.title || row.requestType || "Request", when]
    .filter(Boolean)
    .join(" · ");
}

function notificationLabel(row) {
  const when = formatWhen(row.createdAtMs);
  return [row.status, row.title || row.eventType || "Notification", when]
    .filter(Boolean)
    .join(" · ");
}

function vehicleLabel(ro) {
  return [ro.year, ro.make, ro.model, ro.color].filter(Boolean).join(" ");
}

function renderResults(groups) {
  lastGroups = groups;
  resultsEl.replaceChildren();

  if (!groups.length) {
    line(resultsEl, "diagnosis-meta", "Nothing matched.");
    return;
  }

  groups.forEach((group, index) => {
    const card = document.createElement("article");
    card.className = "diagnosis-card";

    const ro = group.ro;
    const title = ro
      ? `RO ${ro.roNumber || "—"} · Tag ${ro.tagNumber || "—"}`
      : "No repair order";

    line(card, "h4", title);

    if (ro) {
      line(
        card,
        "diagnosis-meta",
        [
          ro.status || "active",
          ro.customerName,
          vehicleLabel(ro),
          ro.advisorName ? `Advisor ${ro.advisorName}` : "",
          ro.moveStatus ? `Move ${ro.moveStatus}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
      );
    }

    line(card, "diagnosis-meta", "Requests");
    itemList(card, group.requests, requestLabel);
    line(card, "diagnosis-meta", "Notifications");
    itemList(card, group.notifications, notificationLabel);

    const button = document.createElement("button");
    button.type = "button";
    button.className = "small-button diagnosis-remove";
    button.textContent = busy ? "Removing..." : "Remove from live";
    button.disabled = busy;
    button.dataset.removeIndex = String(index);
    card.appendChild(button);
    resultsEl.appendChild(card);
  });
}

function activityLabel(entry) {
  const when = formatWhen(entry.createdAtMs);
  return [when, entry.eventType, entry.message, entry.changedByName]
    .filter(Boolean)
    .join(" · ");
}

function renderArchive(rows) {
  archiveEl.replaceChildren();

  if (!rows.length) {
    line(archiveEl, "diagnosis-meta", "Nothing saved yet.");
    return;
  }

  for (const row of rows) {
    const card = document.createElement("article");
    card.className = "diagnosis-card";
    line(
      card,
      "h4",
      `RO ${row.roNumber || "—"} · Tag ${row.tagNumber || "—"}`,
    );
    line(
      card,
      "diagnosis-meta",
      [
        row.kind,
        formatWhen(row.removedAtMs),
        row.removedByName,
        row.note,
        `${(row.requests || []).length} requests`,
        `${(row.notificationRequests || []).length} notifications`,
        `${(row.activityLog || []).length} history`,
      ]
        .filter(Boolean)
        .join(" · "),
    );

    const button = document.createElement("button");
    button.type = "button";
    button.className = "small-button secondary diagnosis-archive-button";
    button.textContent = "Show what was saved";

    const detail = document.createElement("div");
    detail.className = "diagnosis-detail";
    detail.hidden = true;

    button.addEventListener("click", () => {
      detail.hidden = !detail.hidden;

      if (!detail.hidden && !detail.childElementCount) {
        line(detail, "diagnosis-meta", "Requests");
        itemList(detail, row.requests || [], requestLabel);
        line(detail, "diagnosis-meta", "Notifications");
        itemList(detail, row.notificationRequests || [], notificationLabel);
        line(detail, "diagnosis-meta", "History");
        itemList(detail, row.activityLog || [], activityLabel);
      }
    });

    card.append(button, detail);
    archiveEl.appendChild(card);
  }
}

async function loadArchive() {
  try {
    renderArchive(await listDiagnosisArchive());
  } catch (error) {
    console.error(error);

    if (!messageEl.textContent) {
      setMessage(error?.message || "Could not load the diagnosis copies.", true);
    }
  }
}

async function refreshLive() {
  const groups = await findLiveSets(searchEl.value);
  renderResults(groups);
}

async function findLive() {
  if (busy) {
    return;
  }

  setMessage("Looking...");
  findButton.disabled = true;

  try {
    await refreshLive();
    setMessage(lastGroups.length ? "" : "Nothing matched.");
  } catch (error) {
    console.error(error);
    setMessage(error?.message || "Could not load live data.", true);
  } finally {
    findButton.disabled = false;
  }
}

async function removeGroup(group) {
  const ro = group.ro;
  const label = ro
    ? `RO ${ro.roNumber || ""} / Tag ${ro.tagNumber || ""}`
    : group.requests[0]?.title ||
      group.notifications[0]?.title ||
      "this item";
  const confirmed = window.confirm(
    `Remove ${label} from live data?\n\nA copy is saved for diagnosis first. The same RO number can be entered again. This does not delete the copy.`,
  );

  if (!confirmed) {
    return;
  }

  busy = true;
  renderResults(lastGroups);
  setMessage("Saving a copy, then removing it from live data...");

  try {
    const note = noteEl.value;
    let result;

    if (ro?.id) {
      result = await removeRepairOrderFromLive(ro.id, note);
    } else if (group.requests[0]?.id) {
      result = await removeRequestFromLive(group.requests[0].id, note);
    } else if (group.notifications[0]?.id) {
      result = await removeNotificationFromLive(group.notifications[0].id, note);
    } else {
      throw new Error("Nothing to remove.");
    }

    noteEl.value = "";
    setMessage(
      `Removed from live data. Saved ${result.requests} request(s) and ${result.notifications} notification(s) for diagnosis.`,
    );
    busy = false;

    try {
      await refreshLive();
      await loadArchive();
    } catch (error) {
      console.error(error);
    }
  } catch (error) {
    console.error(error);
    setMessage(error?.message || "Could not remove that from live data.", true);
    busy = false;
    renderResults(lastGroups);
  } finally {
    busy = false;
  }
}

resultsEl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove-index]");

  if (!button || busy) {
    return;
  }

  const group = lastGroups[Number(button.dataset.removeIndex)];

  if (group) {
    removeGroup(group);
  }
});

findButton.addEventListener("click", findLive);
searchEl.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    findLive();
  }
});

function start() {
  if (started || !getSession()?.dealerId) {
    return;
  }

  started = true;
  loadArchive();
}

window.addEventListener("dexp-session-ready", start);
start();