// ======================================================
// FILE: /public/js/modules/wash/wash-page.js
// MODULE: Wash
// PURPOSE:
// DEXP Wash Team page.
// Combines normal RO wash vehicles and Courtesy Wash
// vehicles into one operational wash queue.
// ======================================================

import { auth } from "/js/services/firebase/auth-service.js";
import { db } from "/js/services/firebase/firestore.js";
import { getSession } from "/js/core/session.js";
import { protectRoute } from "/js/core/router.js";
import { renderAppHeader } from "/js/shared/app-header.js";

import {
  getWashSettings,
  setWashOpen,
  updateWashSettings,
} from "/js/services/firestore/wash-settings-service.js";

import { getDayPlan } from "/js/services/firestore/wash-capacity-service.js";

import { projectWashQueue } from "/js/services/firestore/wash-capacity-service.js";

import {
  listenToActiveCourtesyWashes,
  setCourtesyWashStatus,
  removeCourtesyWashFromQueue,
} from "/js/services/firestore/courtesy-wash-service.js";

import { resolveNotificationRequest } from "/js/services/firestore/notification-requests-service.js";
import { getActiveRequestTypes } from "/js/services/firestore/request-types-service.js";
import { createRequest, cancelRequest } from "/js/services/firestore/requests-service.js";

import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", async () => {
  protectRoute({
    allowedModules: ["wash"],
  });

  renderAppHeader();

  const rowsEl = $("washRows");
  const msgEl = $("msg");
  const openBtn = $("openWashBtn");
  const closeBtn = $("closeWashBtn");
  const badge = $("isOpenBadge");
  const autoFollowEl = $("autoFollowHours");
  const saveHoursBtn = $("saveHoursBtn");

  let currentSession = await waitForSession();
  let currentDealerId = currentSession?.dealerId || "";
  let washIsOpen = true;
  let currentWashSettings = null;

  let roWashRows = [];
  let courtesyWashRows = [];
  const lateNeedByNotified = new Set();

  const WASH_COLUMNS = [
    { key: "tag", label: "Tag" },
    { key: "ro", label: "RO" },
    { key: "model", label: "Model" },
    { key: "location", label: "Location" },
    { key: "priority", label: "Priority" },
    { key: "needBy", label: "Need By" },
    { key: "projected", label: "Projected" },
    { key: "status", label: "Status" },
    { key: "droppedOff", label: "Dropped Off" },
    { key: "droppedBy", label: "Dropped By" },
    { key: "started", label: "Started" },
    { key: "notes", label: "Notes" },
    { key: "start", label: "Start" },
    { key: "done", label: "Done" },
    { key: "remove", label: "Remove" },
    { key: "keyNotHere", label: "Key not here" },
  ];

  const washColumnStorageKey = `dexp_wash_columns_${currentSession?.uid || "local"}`;
  let visibleWashColumns = loadWashColumns();

  function loadWashColumns() {
    try {
      const saved = JSON.parse(localStorage.getItem(washColumnStorageKey) || "[]");
      const allowed = new Set(WASH_COLUMNS.map((c) => c.key));
      const clean = Array.isArray(saved) ? saved.filter((k) => allowed.has(k)) : [];
      return clean.length
        ? WASH_COLUMNS.map((c) => c.key).filter((k) => clean.includes(k))
        : WASH_COLUMNS.map((c) => c.key);
    } catch {
      return WASH_COLUMNS.map((c) => c.key);
    }
  }

  function saveWashColumns(keys) {
    localStorage.setItem(washColumnStorageKey, JSON.stringify(keys));
    visibleWashColumns = keys;
  }

  function openWashColumns() {
    const selected = new Set(visibleWashColumns);
    const box = document.createElement("div");
    box.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:9999;display:flex;align-items:center;justify-content:center;";
    box.innerHTML = `
      <div style="background:#fff;padding:20px;border-radius:8px;min-width:260px;max-height:80vh;overflow:auto;">
        <h3 style="margin-top:0">Wash Columns</h3>
        ${WASH_COLUMNS.map(c => `
          <label style="display:block;margin:6px 0;">
            <input type="checkbox" value="${c.key}" ${selected.has(c.key) ? "checked" : ""}>
            ${c.label}
          </label>
        `).join("")}
        <div style="margin-top:16px;">
          <button id="washColsSave" type="button">Save</button>
          <button id="washColsCancel" type="button" style="margin-left:8px;">Cancel</button>
        </div>
      </div>
    `;
    document.body.appendChild(box);

    box.querySelector("#washColsCancel").onclick = () => box.remove();
    box.querySelector("#washColsSave").onclick = () => {
      const keys = [...box.querySelectorAll("input:checked")].map(el => el.value);
      saveWashColumns(keys.length ? keys : WASH_COLUMNS.map(c => c.key));
      box.remove();
      renderCombinedQueue();
    };
  }

  $("washColumnsButton")?.addEventListener("click", openWashColumns);

  function waitForSession() {
    return new Promise((resolve) => {
      const existing = getSession();

      if (existing?.dealerId) {
        resolve(existing);
        return;
      }

      window.addEventListener(
        "dexp-session-ready",
        () => resolve(getSession()),
        { once: true },
      );
    });
  }

  function setMsg(text, ok = true) {
    msgEl.textContent = text || "";
    msgEl.style.color = ok ? "green" : "crimson";
  }

  function clean(value) {
    return String(value || "").trim();
  }

  function isCourtesyWash(ticket) {
    return ticket?.sourceType === "courtesy";
  }

  function roValue(ticket) {
    return clean(ticket.roNumber || ticket.ro || "");
  }

  function tagValue(ticket) {
    return clean(ticket.tagNumber || ticket.tag || "");
  }

  function isWaiterTicket(ticket) {
    return ticket?.customerWaiting === true || ticket?.isWaiter === true;
  }

  function isFutureAtRiskNeedBy(ticket, nowMs = Date.now()) {
    const needBy =
      typeof ticket.needByAtMs === "number" && ticket.needByAtMs > 0
        ? ticket.needByAtMs
        : 0;

    if (!needBy) return false;

    return needBy > nowMs && needBy <= nowMs + 45 * 60 * 1000;
  }

  function vehicleValue(ticket) {
    return [ticket.year, ticket.make, ticket.model].filter(Boolean).join(" ");
  }

  function fmtTime(value) {
    if (!value) return "";

    if (typeof value?.toDate === "function") {
      return value.toDate().toLocaleString([], {
        month: "numeric",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    }

    if (typeof value === "number") {
      return new Date(value).toLocaleString([], {
        month: "numeric",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
    }

    return "";
  }

  function priorityLabel(ticket) {
    if (isFutureAtRiskNeedBy(ticket)) {
      return "NEED BY";
    }

    if (isWaiterTicket(ticket)) {
      return "WAITER";
    }

    if (isCourtesyWash(ticket)) {
      return "COURTESY";
    }

    if (typeof ticket.needByAtMs === "number" && ticket.needByAtMs > 0) {
      return "NEED BY";
    }

    if (
      clean(ticket.priorityType).toLowerCase() === "rewash" ||
      clean(ticket.washStatus).toLowerCase() === "rewash_requested"
    ) {
      return "REWASH";
    }

    return "NORMAL";
  }

  function escapeHtml(value) {
    return String(value || "").replace(
      /[&<>"']/g,
      (character) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#039;",
        })[character],
    );
  }

  function washEvent(type) {
    return {
      type,
      atMs: Date.now(),
      by: auth.currentUser?.uid || "",
      role: currentSession?.role || "unknown",
      cycle: "wash",
    };
  }

  function auditPatch() {
    const user = auth.currentUser;

    return {
      updatedAt: serverTimestamp(),
      updatedByUid: user?.uid || "",
      updatedByName: clean(user?.displayName || ""),
      updatedByEmail: clean(user?.email || ""),
      lastEditedAtMs: Date.now(),
      lastEditedBy: user?.uid || "",
      lastEditedRole: currentSession?.role || "unknown",
    };
  }

  // ====================================================
  // NORMAL RO WASH ACTIONS
  // ====================================================

  async function setRoWashStatus(ticketId, nextStatus) {
    const user = auth.currentUser;

    if (!user) {
      throw new Error("Not signed in.");
    }

    const status = clean(nextStatus).toLowerCase();

    if (!["washing", "washed"].includes(status)) {
      throw new Error("Invalid wash status.");
    }

    const ref = doc(db, "ros", ticketId);
    const nowMs = Date.now();

    const patch = {
      washStatus: status,
      ...auditPatch(),
    };

    if (status === "washing") {
      patch.washingStartedAt = serverTimestamp();
      patch.washingStartedAtMs = nowMs;
      patch.washingStartedBy = user.uid;

      patch.washEvents = arrayUnion(washEvent("wash_start"));

      patch.lastEditedFields = [
        "washStatus",
        "washingStartedAt",
        "washingStartedAtMs",
        "washingStartedBy",
      ];
    }

    if (status === "washed") {
      patch.washedAt = serverTimestamp();
      patch.washedAtMs = nowMs;
      patch.washedBy = user.uid;

      patch.priorityType = "normal";
      patch.washWaiterAtMs = null;
      patch.rewashRequestedAtMs = null;
      patch.rewashRequestedBy = null;
      patch.isRewashCycle = false;

      patch.keyMissingAtWash = false;
      patch.keyMissingAtWashAtMs = null;
      patch.keyMissingAtWashBy = null;
      patch.keyMissingAtWashByName = null;

      patch.washEvents = arrayUnion(washEvent("wash_complete"));

      patch.lastEditedFields = [
        "washStatus",
        "washedAt",
        "washedAtMs",
        "washedBy",
        "priorityType",
        "washWaiterAtMs",
        "keyMissingAtWash",
        "keyMissingAtWashAtMs",
        "keyMissingAtWashBy",
        "keyMissingAtWashByName",
      ];
    }

    await updateDoc(ref, patch);
    if (status === "washed") {
      try {
        const advisorAlertId = `key-missing-advisor-${ticketId}`;
        await resolveNotificationRequest(advisorAlertId);
      } catch (err) {
        console.error("Could not clear key-missing alert:", err);
      }

      try {
        const openQuery = query(
          collection(db, "requests"),
          where("dealerId", "==", currentDealerId),
          where("status", "in", ["active", "in_progress"]),
        );
        const openSnap = await getDocs(openQuery);
        for (const docSnap of openSnap.docs) {
          const data = docSnap.data() || {};
          if (
            data.roId === ticketId &&
            String(data.requestType || "").trim() === "move-to-wash"
          ) {
            await cancelRequest({ id: docSnap.id, ...data });

            if (data.notificationRequestId) {
              await resolveNotificationRequest(data.notificationRequestId);
            }
          }
        }
      } catch (err) {
        console.error("Could not clear move-to-wash request:", err);
      }
    }

  }

  async function removeRoFromWashQueue(ticketId) {
    const user = auth.currentUser;

    if (!user) {
      throw new Error("Not signed in.");
    }

    await updateDoc(doc(db, "ros", ticketId), {
      washStatus: "",
      washQueuedAt: null,
      washQueuedAtMs: null,
      washQueuedBy: null,

      keyMissingAtWash: false,
      keyMissingAtWashAtMs: null,
      keyMissingAtWashBy: null,
      keyMissingAtWashByName: null,

      washingStartedAt: null,
      washingStartedAtMs: null,
      washingStartedBy: null,

      washedAt: null,
      washedAtMs: null,
      washedBy: null,

      washWaiterAtMs: null,
      washNotes: "",

      priorityType: "normal",

      needByAtMs: null,
      needBySetBy: null,

      isRewashCycle: false,
      rewashRequestedAtMs: null,
      rewashRequestedBy: null,

      washEvents: arrayUnion(washEvent("wash_removed")),

      ...auditPatch(),

      lastEditedFields: [
        "washStatus",
        "washQueuedAt",
        "washQueuedAtMs",
        "washQueuedBy",
        "keyMissingAtWash",
        "keyMissingAtWashAtMs",
        "keyMissingAtWashBy",
        "keyMissingAtWashByName",
        "washingStartedAt",
        "washingStartedAtMs",
        "washingStartedBy",
        "washedAt",
        "washedAtMs",
        "washedBy",
        "washWaiterAtMs",
        "washNotes",
        "priorityType",
        "needByAtMs",
        "needBySetBy",
        "isRewashCycle",
        "rewashRequestedAtMs",
        "rewashRequestedBy",
      ],
    });
  }

  // ====================================================
  // COMBINED QUEUE
  // ====================================================

  async function notifyAdvisorNeedByLate(tickets) {
    for (const ticket of tickets) {
      if (!ticket?.needByMissed) {
        const needBy = Number(ticket.needByAtMs || 0);
        const alertId = `needby-late-${ticket.id}-${needBy}`;
        resolveNotificationRequest(alertId).catch(() => { });
        continue;
      }

      if (isCourtesyWash(ticket)) {
        continue;
      }

      const advisorId = clean(ticket.advisorId);

      if (!advisorId) {
        continue;
      }

      const needBy = Number(ticket.needByAtMs || 0);
      const alertId = `needby-late-${ticket.id}-${needBy}`;

      if (lateNeedByNotified.has(alertId)) {
        continue;
      }

      const alertRef = doc(db, "notificationRequests", alertId);
      const existing = await getDoc(alertRef);

      if (existing.exists()) {
        lateNeedByNotified.add(alertId);
        continue;
      }

      const roNumber = roValue(ticket);
      const projectedLabel = fmtTime(ticket.projectedFinishAtMs);
      const needByLabel = fmtTime(needBy);

      await setDoc(alertRef, {
        id: alertId,
        dealerId: currentDealerId,
        module: "advisor",
        eventType: "needby_late",
        title: "Wash late for Need By",
        message: `RO ${roNumber} Need By ${needByLabel}, projected ${projectedLabel}.`,
        status: "active",
        targetType: "user",
        targetUserId: advisorId,
        targetUserName: clean(ticket.advisorName || ""),
        route: "/pages/advisor/advisor.html",
        routeParams: {
          roId: ticket.id,
          roNumber,
        },
        relatedRoId: ticket.id,
        relatedRoNumber: roNumber,
        relatedTagNumber: tagValue(ticket),
        createdAt: serverTimestamp(),
        createdAtMs: Date.now(),
        createdBy: auth.currentUser?.uid || "",
        createdByName: clean(auth.currentUser?.displayName || ""),
        updatedAt: serverTimestamp(),
        updatedAtMs: Date.now(),
        resolvedAt: null,
        resolvedAtMs: null,
        openedBy: "",
        openedAtMs: null,
      });

      lateNeedByNotified.add(alertId);
    }
  }

  function getCombinedRows() {
    return [...roWashRows, ...courtesyWashRows];
  }

  function getCombinedRows() {
    return [...roWashRows, ...courtesyWashRows];
  }

  function sortWashRows(rows) {
    function sentAt(ticket) {
      return Number(ticket.washQueuedAtMs || ticket.createdAtMs || 0);
    }

    function hasNeedBy(ticket) {
      return Number(ticket.needByAtMs || 0) > 0;
    }

    // Claim cars share one clock. Normal cars stay last.
    // Need By uses the promised time. Waiter and courtesy use arrival.
    function lane(ticket) {
      if (hasNeedBy(ticket) || isWaiterTicket(ticket) || isCourtesyWash(ticket)) return 0;
      return 1;
    }

    function claimTime(ticket) {
      if (hasNeedBy(ticket)) return Number(ticket.needByAtMs || 0);
      return sentAt(ticket);
    }

    return [...rows].sort((a, b) => {
      const aStatus = clean(a.washStatus).toLowerCase();
      const bStatus = clean(b.washStatus).toLowerCase();

      if (aStatus === "washing" && bStatus !== "washing") return -1;
      if (bStatus === "washing" && aStatus !== "washing") return 1;

      const aLane = lane(a);
      const bLane = lane(b);

      if (aLane !== bLane) return aLane - bLane;

      const aTime = aLane === 0 ? claimTime(a) : sentAt(a);
      const bTime = bLane === 0 ? claimTime(b) : sentAt(b);

      if (aTime !== bTime) return aTime - bTime;

      return sentAt(a) - sentAt(b);
    });
  }

  function renderCombinedQueue() {
    renderRows(getCombinedRows());
  }

  function renderRows(rows) {
    const sorted = projectWashQueue(
      sortWashRows(rows),
      currentWashSettings || {},
    );

    notifyAdvisorNeedByLate(sorted).catch((error) => {
      console.error("Need By late alert failed:", error);
    });

    const cols = WASH_COLUMNS.filter((c) => visibleWashColumns.includes(c.key));
    const head = $("washHead");
    if (head) {
      head.innerHTML = `<tr>${cols.map((c) => `<th>${escapeHtml(c.label)}</th>`).join("")}</tr>`;
    }

    if (!sorted.length) {
      rowsEl.innerHTML = `
        <tr>
          <td colspan="${cols.length || 1}">No active wash tickets.</td>
        </tr>
      `;
      return;
    }

    rowsEl.innerHTML = sorted
      .map((ticket) => {
        const status = clean(ticket.washStatus).toLowerCase();
        const courtesy = isCourtesyWash(ticket);
        const statusLabel = status === "rewash_requested" ? "Rewash Requested" : status;

        const startDisabled = !washIsOpen || !["pending", "rewash_requested"].includes(status) ? "disabled" : "";
        const doneDisabled = status !== "washing" ? "disabled" : "";

        const tagDisplay = courtesy ? "COURTESY" : tagValue(ticket);
        const roDisplay = courtesy ? clean(ticket.vinLast8 || "") : roValue(ticket);
        const modelDisplay = courtesy ? vehicleValue(ticket) : clean(ticket.model || "");
        const locationDisplay = courtesy ? "" : clean(ticket.currentLocation || ticket.location || "");
        const notesDisplay = courtesy
          ? [ticket.customerName, ticket.customerPhone].filter(Boolean).join(" • ")
          : clean(ticket.washNotes || ticket.notes || "");

        const cells = {
          tag: `<b>${escapeHtml(tagDisplay)}</b>`,
          ro: escapeHtml(roDisplay),
          model: escapeHtml(modelDisplay),
          location: escapeHtml(locationDisplay),
          priority: escapeHtml(priorityLabel(ticket)),
          needBy: escapeHtml(fmtTime(ticket.needByAtMs)),
          projected: `<span style="${ticket.needByMissed ? "color:crimson;font-weight:700;" : ""}">${escapeHtml(fmtTime(ticket.projectedFinishAtMs))}</span>`,
          status: escapeHtml(statusLabel),
          droppedOff: escapeHtml(fmtTime(ticket.washQueuedAtMs)),
          droppedBy: escapeHtml(ticket.washQueuedByName || ticket.updatedByName || ticket.createdByName || ""),
          started: escapeHtml(fmtTime(ticket.washingStartedAtMs)),
          notes: escapeHtml(notesDisplay),
          start: `<button class="startWashBtn" ${startDisabled}>Start</button>`,
          done: `<button class="markWashedBtn" ${doneDisabled}>Done</button>`,
          remove: `<button class="removeWashBtn">Remove</button>`,
          keyNotHere: courtesy
            ? ""
            : ticket.keyMissingAtWash
              ? `<button class="keyHereBtn">Key here</button>`
              : `<button class="keyNotHereBtn">Key not here</button>`,
        };

        return `
          <tr data-id="${escapeHtml(ticket.id)}" data-source="${courtesy ? "courtesy" : "ro"}">
            ${cols.map((c) => `<td>${cells[c.key] || ""}</td>`).join("")}
          </tr>
        `;
      })
      .join("");
  }
  // ====================================================
  // NORMAL RO LISTENER
  // ====================================================

  function listenRoWashRows() {
    const activeQuery = query(
      collection(db, "ros"),
      where("dealerId", "==", currentDealerId),
      where("washStatus", "in", ["pending", "rewash_requested", "washing"]),
    );

    return onSnapshot(
      activeQuery,
      (snapshot) => {
        roWashRows = snapshot.docs.map((documentSnapshot) => ({
          id: documentSnapshot.id,
          sourceType: "ro",
          ...documentSnapshot.data(),
        }));

        renderCombinedQueue();
      },
      (error) => {
        console.error("RO Wash listener failed:", error);

        setMsg(error?.message || "Could not load RO wash queue.", false);
      },
    );
  }

  // ====================================================
  // COURTESY WASH LISTENER
  // ====================================================

  function listenCourtesyWashRows() {
    return listenToActiveCourtesyWashes(
      currentDealerId,
      (rows) => {
        courtesyWashRows = rows;

        renderCombinedQueue();
      },
      (error) => {
        setMsg(error?.message || "Could not load Courtesy Wash queue.", false);
      },
    );
  }

  // ====================================================
  // WASH DAY SETTINGS
  // ====================================================

  const hourFields = ["mfOpen", "mfClose", "satOpen", "satClose", "sunOpen", "sunClose"];
  let savedHours = null;

  function canEditWashSettings() {
    const modules = currentSession?.assignedModules || currentSession?.modules || [];

    return (
      currentSession?.role === "admin" ||
      modules.includes("wash-settings")
    );
  }

  function currentHours() {
    return {
      autoFollowHours: Boolean(autoFollowEl.checked),
      crewCanControlDay: Boolean($("crewCanControlDay").checked),
      mfOpen: $("mfOpen").value,
      mfClose: $("mfClose").value,
      satOpen: $("satOpen").value,
      satClose: $("satClose").value,
      sunOpen: $("sunOpen").value,
      sunClose: $("sunClose").value,
    };
  }

  function hoursDirty() {
    return JSON.stringify(currentHours()) !== JSON.stringify(savedHours);
  }

  function refreshSaveButton() {
    saveHoursBtn.disabled = !hoursDirty();
  }

  function fillHourFields(settings) {
    autoFollowEl.checked = Boolean(settings?.autoFollowHours);
    $("crewCanControlDay").checked = Boolean(settings?.crewCanControlDay);

    hourFields.forEach((field) => {
      const input = $(field);

      if (input) {
        input.value = settings?.[field] || "";
      }
    });

    savedHours = currentHours();
    refreshSaveButton();
  }

  function insideShopHours(settings, nowMs = Date.now()) {
    const plan = getDayPlan(settings, nowMs);

    return Boolean(plan.bays) && nowMs >= plan.openMs && nowMs < plan.closeMs;
  }

  async function loadWashSettings() {
    currentWashSettings = await getWashSettings();
    fillHourFields(currentWashSettings);

    if (currentWashSettings.autoFollowHours && !currentWashSettings.manualDayOverride) {
      const shouldOpen = insideShopHours(currentWashSettings);

      if (Boolean(currentWashSettings.isOpen) !== shouldOpen) {
        if (!shouldOpen) {
          await clearOvernightWaiters();
        }

        currentWashSettings = await setWashOpen(shouldOpen);
      }
    }

    updateWashDayControls(currentWashSettings.isOpen);
  }

  function updateWashDayControls(isOpen) {
    washIsOpen = Boolean(isOpen);

    badge.textContent = washIsOpen ? "OPEN" : "CLOSED";

    const crewCan = Boolean(
      currentWashSettings?.crewCanControlDay || $("crewCanControlDay")?.checked,
    );
    const crewBox = $("crewDayControl");
    const adminDay = $("adminDayControl");

    if (crewBox) {
      crewBox.hidden = !crewCan;
    }

    if (adminDay) {
      adminDay.hidden = true;
    }

    openBtn.disabled = washIsOpen;
    closeBtn.disabled = !washIsOpen;

    const openCrew = $("openWashBtnCrew");
    const closeCrew = $("closeWashBtnCrew");

    if (openCrew) openCrew.disabled = washIsOpen;
    if (closeCrew) closeCrew.disabled = !washIsOpen;

    renderCombinedQueue();
  }

  $("openWashBtnCrew")?.addEventListener("click", () => openBtn.click());
  $("closeWashBtnCrew")?.addEventListener("click", () => closeBtn.click());

  openBtn.addEventListener("click", async () => {
    try {
      const settings = await updateWashSettings({
        isOpen: true,
        manualDayOverride: true,
      });

      currentWashSettings = settings;

      updateWashDayControls(settings.isOpen);

      setMsg("Wash day opened.");
    } catch (error) {
      console.error(error);

      setMsg("Could not open the wash day.", false);
    }
  });

  saveHoursBtn.addEventListener("click", async () => {
    try {
      const settings = await updateWashSettings({
        autoFollowHours: autoFollowEl.checked,
        mfOpen: $("mfOpen").value,
        mfClose: $("mfClose").value,
        satOpen: $("satOpen").value,
        satClose: $("satClose").value,
        sunOpen: $("sunOpen").value,
        sunClose: $("sunClose").value,
      });

      currentWashSettings = settings;
      await loadWashSettings();
      savedHours = currentHours();
      refreshSaveButton();
      setMsg("Shop hours saved.");
    } catch (error) {
      console.error(error);
      setMsg("Could not save shop hours.", false);
    }
  });

  async function clearOvernightWaiters() {
    const activeQuery = query(
      collection(db, "ros"),
      where("dealerId", "==", currentDealerId),
      where("washStatus", "in", ["pending", "rewash_requested", "washing"]),
    );

    const snapshot = await getDocs(activeQuery);

    await Promise.all(
      snapshot.docs
        .filter((documentSnapshot) => {
          const ticket = documentSnapshot.data();

          return ticket.customerWaiting === true || ticket.isWaiter === true;
        })
        .map((documentSnapshot) =>
          updateDoc(documentSnapshot.ref, {
            customerWaiting: false,
            isWaiter: false,
            washWaiterAtMs: null,
            priorityType: "normal",
            ...auditPatch(),
            lastEditedFields: [
              "customerWaiting",
              "isWaiter",
              "washWaiterAtMs",
              "priorityType",
            ],
          }),
        ),
    );
  }

  closeBtn.addEventListener("click", async () => {
    try {
      await clearOvernightWaiters();

      const settings = await updateWashSettings({
        isOpen: false,
        manualDayOverride: false,
      });

      currentWashSettings = settings;

      updateWashDayControls(settings.isOpen);

      setMsg("Wash day closed. Waiters left on the board are now normal.");
    } catch (error) {
      console.error(error);

      setMsg("Could not close the wash day.", false);
    }
  });

  // ====================================================
  // QUEUE ACTIONS
  // ====================================================

  rowsEl.addEventListener("click", async (event) => {
    const button = event.target.closest("button");

    const row = event.target.closest("tr[data-id]");

    if (!button || !row) {
      return;
    }

    const ticketId = row.dataset.id;
    const sourceType = row.dataset.source;

    const courtesy = sourceType === "courtesy";

    const originalLabel = button.textContent;
    button.disabled = true;
    button.innerHTML = `<span class="dexp-spinner"></span> Saving…`;

    try {
      if (button.classList.contains("startWashBtn")) {
        const settings = await getWashSettings();
        updateWashDayControls(settings.isOpen);

        if (!washIsOpen) {
          setMsg("Wash is closed.", false);
          return;
        }

        if (courtesy) {
          await setCourtesyWashStatus(ticketId, "washing");
        } else {
          await setRoWashStatus(ticketId, "washing");
        }

        setMsg("Marked as washing.");
      }

      if (button.classList.contains("markWashedBtn")) {
        if (courtesy) {
          await setCourtesyWashStatus(ticketId, "washed");
        } else {
          await setRoWashStatus(ticketId, "washed");
        }

        setMsg("Marked as washed.");
      }

      if (button.classList.contains("removeWashBtn")) {
        if (!canEditWashSettings()) {
          setMsg("Only wash admin can remove a wash ticket.", false);
          return;
        }

        const actorName =
          clean(auth.currentUser?.displayName || auth.currentUser?.email) ||
          "this user";

        const confirmed = confirm(
          `This removal is recorded under ${actorName}. Remove this vehicle from the wash queue?`,
        );

        if (!confirmed) {
          return;
        }

        if (courtesy) {
          await removeCourtesyWashFromQueue(ticketId);
        } else {
          await removeRoFromWashQueue(ticketId);
          const advisorAlertId = `key-missing-advisor-${ticketId}`;
          const advisorAlert = await getDoc(doc(db, "notificationRequests", advisorAlertId));
          if (advisorAlert.exists() && advisorAlert.data()?.status === "active") {
            await resolveNotificationRequest(advisorAlertId);
          }
        }

        setMsg("Vehicle removed from wash queue.");
      }

      if (button.classList.contains("keyNotHereBtn")) {
        if (courtesy) {
          return;
        }

        const ticket = roWashRows.find((row) => row.id === ticketId);
        if (!ticket || ticket.keyMissingAtWash) {
          return;
        }

        const user = auth.currentUser;
        if (!user) {
          throw new Error("Not signed in.");
        }

        const nowMs = Date.now();
        const advisorId = clean(ticket.advisorId);
        const roNumber = roValue(ticket);
        const tag = tagValue(ticket);
        const message = `RO ${roNumber} Tag ${tag} is marked at wash but the key is not here.`;

        await updateDoc(doc(db, "ros", ticketId), {
          keyMissingAtWash: true,
          keyMissingAtWashAtMs: nowMs,
          keyMissingAtWashBy: user.uid,
          keyMissingAtWashByName: clean(user.displayName || user.email || ""),
          ...auditPatch(),
          lastEditedFields: [
            "keyMissingAtWash",
            "keyMissingAtWashAtMs",
            "keyMissingAtWashBy",
            "keyMissingAtWashByName",
          ],
        });

        if (advisorId) {
          const advisorAlertId = `key-missing-advisor-${ticketId}`;
          await setDoc(doc(db, "notificationRequests", advisorAlertId), {
            id: advisorAlertId,
            dealerId: currentDealerId,
            module: "advisor",
            eventType: "key_missing_at_wash",
            title: "Key not at wash",
            message,
            status: "active",
            targetType: "user",
            targetUserId: advisorId,
            targetUserName: clean(ticket.advisorName || ""),
            route: "/pages/advisor/advisor.html",
            routeParams: { roId: ticketId, roNumber },
            relatedRoId: ticketId,
            relatedRoNumber: roNumber,
            relatedTagNumber: tag,
            createdAt: serverTimestamp(),
            createdAtMs: nowMs,
            createdBy: user.uid,
            createdByName: clean(user.displayName || ""),
            updatedAt: serverTimestamp(),
            updatedAtMs: nowMs,
            resolvedAt: null,
            resolvedAtMs: null,
            openedBy: "",
            openedAtMs: null,
          });
        }

        const types = await getActiveRequestTypes();
        const washType = types.find(
          (item) => String(item.requestType || "").trim() === "move-to-wash",
        );

        if (!washType?.targetGroupId) {
          setMsg("Key flagged. Move to Wash request type is not set.", false);
          return;
        }

        try {
          await createRequest({
            roId: ticketId,
            roNumber,
            tagNumber: tag,
            requestType: washType.requestType,
            sourceModule: "wash",
            targetGroupId: washType.targetGroupId,
            targetGroupName: washType.targetGroupName || "",
            title: "Key not at wash",
            message: `Tag ${tag} — key is not at wash. Take the key to wash.`,
            route: "/pages/send-to-wash/send-to-wash.html",
          });
        } catch (error) {
      button.disabled = false;
      button.textContent = originalLabel;
          const text = String(error?.message || "");
          if (text.includes("already has an active request")) {
            setMsg("Key flagged. This RO already has an open request.", false);
            return;
          }
          throw error;
        }

        setMsg("Key not here noted. Advisor notified. Valet task created.");
      }

      if (button.classList.contains("keyHereBtn")) {
        if (courtesy) {
          return;
        }

        const ticket = roWashRows.find((row) => row.id === ticketId);
        if (!ticket?.keyMissingAtWash) {
          return;
        }

        await updateDoc(doc(db, "ros", ticketId), {
          keyMissingAtWash: false,
          keyMissingAtWashAtMs: null,
          keyMissingAtWashBy: null,
          keyMissingAtWashByName: null,
          ...auditPatch(),
          lastEditedFields: [
            "keyMissingAtWash",
            "keyMissingAtWashAtMs",
            "keyMissingAtWashBy",
            "keyMissingAtWashByName",
          ],
        });

        const advisorAlertId = `key-missing-advisor-${ticketId}`;
        const advisorAlert = await getDoc(doc(db, "notificationRequests", advisorAlertId));
        if (advisorAlert.exists() && advisorAlert.data()?.status === "active") {
          await resolveNotificationRequest(advisorAlertId);
        }

        const openQuery = query(
          collection(db, "requests"),
          where("dealerId", "==", currentDealerId),
          where("status", "in", ["active", "in_progress"]),
        );
        const openSnap = await getDocs(openQuery);
        for (const docSnap of openSnap.docs) {
          const data = docSnap.data() || {};
          if (
            data.roId === ticketId &&
            String(data.requestType || "").trim() === "move-to-wash"
          ) {
            await cancelRequest({ id: docSnap.id, ...data });

            if (data.notificationRequestId) {
              await resolveNotificationRequest(data.notificationRequestId);
            }
          }
        }

        setMsg("Key here. Advisor alert cleared. Valet task cancelled.");
      }
    } catch (error) {
      console.error(error);

      setMsg(error?.message || "Error updating wash ticket.", false);
    }
  });

  // ====================================================
  // INITIALIZE
  // ====================================================

  const settingsTab = $("washSettingsTab");
  const hoursPanel = $("washHoursPanel");

  if (canEditWashSettings()) {
    settingsTab.hidden = false;

    settingsTab.addEventListener("click", (event) => {
      event.preventDefault();
      hoursPanel.hidden = !hoursPanel.hidden;
    });
  }

  [autoFollowEl, ...hourFields.map((field) => $(field))].forEach((input) => {
    input.addEventListener("input", () => {
      refreshSaveButton();
      updateWashDayControls(washIsOpen);
    });
  });

  await loadWashSettings();

  listenRoWashRows();
  listenCourtesyWashRows();
});
