// public/js/services/firestore/diagnosis-archive-service.js
// Copy stuck live data into deletedForDiagnosis, then remove it from live collections.

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

import { db } from "./firestore.js";
import { canAccessModule, getSession } from "../../core/session.js";
import { deleteRO, updateRO } from "../firestore/ros-service.js";

const ARCHIVE_COLLECTION = "deletedForDiagnosis";
const ROS_COLLECTION = "ros";
const REQUESTS_COLLECTION = "requests";
const NOTIFICATIONS_COLLECTION = "notificationRequests";
const ACTIVITY_COLLECTION = "activityLog";

const ALLOWED_ROLES = new Set(["platform-admin", "admin", "manager"]);
const OPEN_REQUEST_STATUSES = ["active", "in_progress"];

function requireAdminSession() {
  const session = getSession();

  if (!session?.uid || !session?.dealerId) {
    throw new Error("Missing dealer session.");
  }

  if (!ALLOWED_ROLES.has(session.role) && !canAccessModule("dispatch")) {
    throw new Error("You cannot send this for diagnosis.");
  }

  return session;
}

function text(value) {
  return String(value || "").trim();
}

function matchKey(value) {
  return text(value).replace(/\s+/g, "").toUpperCase();
}

function personName(session) {
  return session.displayName || session.email || "";
}

function withId(docSnap) {
  return {
    ...docSnap.data(),
    id: docSnap.id,
  };
}

function dedupe(rows) {
  const seen = new Set();
  const result = [];

  for (const row of rows) {
    const id = text(row?.id);

    if (!id || seen.has(id)) {
      continue;
    }

    seen.add(id);
    result.push(row);
  }

  return result;
}

function sameDealer(row, session) {
  return !row?.dealerId || row.dealerId === session.dealerId;
}

function stripUndefined(value) {
  if (value === undefined) {
    return null;
  }

  if (value === null || typeof value !== "object") {
    return value;
  }

  if (typeof value.toMillis === "function") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item));
  }

  const cleaned = {};

  for (const [key, item] of Object.entries(value)) {
    if (item !== undefined) {
      cleaned[key] = stripUndefined(item);
    }
  }

  return cleaned;
}

function approxSize(value) {
  try {
    return JSON.stringify(value, (_key, item) => {
      if (item && typeof item.toMillis === "function") {
        return item.toMillis();
      }

      return item;
    }).length;
  } catch {
    return 0;
  }
}

function slimActivity(entry) {
  return {
    id: entry.id || "",
    roId: entry.roId || "",
    dealerId: entry.dealerId || "",
    eventType: entry.eventType || "",
    module: entry.module || "",
    message: entry.message || "",
    changedBy: entry.changedBy || "",
    changedByName: entry.changedByName || "",
    changedByCompanyId: entry.changedByCompanyId || "",
    createdAt: entry.createdAt || null,
    createdAtMs: entry.createdAtMs || null,
  };
}

async function docsWhere(collectionName, field, value, dealerId) {
  const clean = text(value);

  if (!clean || !dealerId) {
    return [];
  }

  const snapshot = await getDocs(
    query(
      collection(db, collectionName),
      where("dealerId", "==", dealerId),
    ),
  );

  return snapshot.docs
    .map(withId)
    .filter((row) => text(row[field]) === clean);
}

async function loadActivity(roId) {
  const snapshot = await getDocs(
    collection(db, ROS_COLLECTION, roId, ACTIVITY_COLLECTION),
  );

  return snapshot.docs.map(withId);
}

async function loadRequestsForRo(session, roId) {
  const rows = await docsWhere(REQUESTS_COLLECTION, "roId", roId, session.dealerId);
  return rows.filter((row) => sameDealer(row, session));
}

async function loadNotificationById(id) {
  const clean = text(id);

  if (!clean) {
    return null;
  }

  const snapshot = await getDoc(doc(db, NOTIFICATIONS_COLLECTION, clean));
  return snapshot.exists() ? withId(snapshot) : null;
}

async function loadNotificationsForRo(session, ro, requests) {
  const roId = text(ro?.id);
  const found = [];

  if (roId) {
    found.push(...(await docsWhere(NOTIFICATIONS_COLLECTION, "relatedRoId", roId, session.dealerId)));

    const knownIds = [
      `followup-${roId}-1`,
      `key-missing-advisor-${roId}`,
    ];
    const needBy = Number(ro.needByAtMs || 0);

    if (needBy) {
      knownIds.push(`needby-late-${roId}-${needBy}`);
    }

    for (const id of knownIds) {
      const row = await loadNotificationById(id);

      if (row) {
        found.push(row);
      }
    }
  }

  for (const request of requests) {
    const linked = await loadNotificationById(request.notificationRequestId);

    if (linked) {
      found.push(linked);
    }

    if (request.id) {
      found.push(
        ...(await docsWhere(NOTIFICATIONS_COLLECTION, "sourceId", request.id, session.dealerId)),
      );
    }
  }

  return dedupe(found).filter((row) => sameDealer(row, session));
}

async function loadRo(session, roId) {
  const clean = text(roId);

  if (!clean) {
    return null;
  }

  const snapshot = await getDoc(doc(db, ROS_COLLECTION, clean));

  if (!snapshot.exists()) {
    return null;
  }

  const ro = withId(snapshot);

  if (!sameDealer(ro, session)) {
    return null;
  }

  return ro;
}

async function saveArchive(session, record) {
  const archiveRef = doc(collection(db, ARCHIVE_COLLECTION));
  let payload = stripUndefined({
    ...record,
    id: archiveRef.id,
    dealerId: session.dealerId,
    removedAt: serverTimestamp(),
    removedAtMs: Date.now(),
    removedBy: session.uid || "",
    removedByName: personName(session),
    note: text(record.note),
  });

  if (approxSize(payload) > 700000) {
    payload = {
      ...payload,
      activityTrimmed: true,
      activityLog: (payload.activityLog || []).map(slimActivity),
    };
  }

  await setDoc(archiveRef, payload);
  return archiveRef.id;
}

async function requestIdFromNotification(notification) {
  return text(
    (notification?.sourceType === "request" && notification.sourceId) ||
      notification?.data?.requestId ||
      notification?.routeParams?.requestId ||
      "",
  );
}

async function includeLinkedRequests(session, requests, notifications) {
  const rows = [...requests];
  const seen = new Set(rows.map((row) => row.id));

  for (const notification of notifications) {
    const requestId = await requestIdFromNotification(notification);

    if (!requestId || seen.has(requestId)) {
      continue;
    }

    const snapshot = await getDoc(doc(db, REQUESTS_COLLECTION, requestId));

    if (!snapshot.exists()) {
      continue;
    }

    const request = withId(snapshot);

    if (!sameDealer(request, session)) {
      continue;
    }

    seen.add(request.id);
    rows.push(request);
  }

  return rows;
}

async function deleteDocs(collectionName, rows) {
  for (const row of dedupe(rows)) {
    await deleteDoc(doc(db, collectionName, row.id));
  }
}

export async function removeRepairOrderFromLive(roId, note = "") {
  const session = requireAdminSession();
  const ro = await loadRo(session, roId);

  if (!ro) {
    throw new Error("Repair order not found.");
  }

  const activityLog = await loadActivity(ro.id);
  let requests = await loadRequestsForRo(session, ro.id);
  let notificationRequests = await loadNotificationsForRo(
    session,
    ro,
    requests,
  );
  requests = await includeLinkedRequests(session, requests, notificationRequests);
  notificationRequests = dedupe([
    ...notificationRequests,
    ...(await loadNotificationsForRo(session, ro, requests)),
  ]);

  const archiveId = await saveArchive(session, {
    kind: "repair-order",
    note,
    roId: ro.id,
    roNumber: ro.roNumber || "",
    tagNumber: ro.tagNumber || "",
    ro,
    activityLog,
    requests,
    notificationRequests,
  });

  await deleteDocs(NOTIFICATIONS_COLLECTION, notificationRequests);
  await deleteDocs(REQUESTS_COLLECTION, requests);
  await deleteRO(ro.id);

  return {
    archiveId,
    requests: requests.length,
    notifications: notificationRequests.length,
  };
}

export async function removeRequestFromLive(requestId, note = "") {
  const session = requireAdminSession();
  const snapshot = await getDoc(doc(db, REQUESTS_COLLECTION, text(requestId)));

  if (!snapshot.exists()) {
    throw new Error("Request not found.");
  }

  const row = withId(snapshot);

  if (!sameDealer(row, session)) {
    throw new Error("Request not found.");
  }

  if (row.roId && (await loadRo(session, row.roId))) {
    return removeRepairOrderFromLive(row.roId, note);
  }

  const notifications = dedupe(
    [
      await loadNotificationById(row.notificationRequestId),
      ...(await docsWhere(NOTIFICATIONS_COLLECTION, "sourceId", row.id, session.dealerId)),
    ].filter(Boolean),
  ).filter((item) => sameDealer(item, session));

  const ro = row.roId ? await loadRo(session, row.roId) : null;

  const archiveId = await saveArchive(session, {
    kind: "request",
    note,
    roId: row.roId || "",
    roNumber: row.roNumber || ro?.roNumber || "",
    tagNumber: row.tagNumber || ro?.tagNumber || "",
    ro,
    activityLog: [],
    requests: [row],
    notificationRequests: notifications,
  });

  await deleteDocs(NOTIFICATIONS_COLLECTION, notifications);
  await deleteDocs(REQUESTS_COLLECTION, [row]);

  if (ro && text(ro.activeRequestId) === text(row.id)) {
    const updates = {
      activeRequestId: "",
      activeRequestNotificationId: "",
      activeRequestType: "",
      activeRequestTitle: "",
      activeRequestStatus: "",
      activeRequestTargetGroupId: "",
      activeRequestTargetGroupName: "",
      activeRequestRequestedByUid: "",
      activeRequestRequestedByName: "",
      activeRequestRequestedByCompanyId: "",
      activeRequestCreatedAtMs: null,
      activeRequestStartedAtMs: null,
      activeRequestStartedByUid: "",
      activeRequestStartedByName: "",
    };
    const kind = text(row.title || row.requestType).toLowerCase();

    if (kind.includes("pickup") || kind.includes("pick up")) {
      updates.pickupStatus = "";
      updates.pickupRequestedAtMs = null;
      updates.pickupRequestedBy = "";
      updates.pickupRequestedByName = "";
    }

    await updateRO(ro.id, updates, {
      skipAdvisorCheck: true,
      eventType: "request_sent_for_diagnosis",
      module: "dispatch",
      message: "Request sent for diagnosis",
    });
  }

  return {
    archiveId,
    requests: 1,
    notifications: notifications.length,
  };
}

export async function removeNotificationFromLive(notificationId, note = "") {
  const session = requireAdminSession();
  const notification = await loadNotificationById(notificationId);

  if (!notification || !sameDealer(notification, session)) {
    throw new Error("Notification not found.");
  }

  const roId = text(
    notification.relatedRoId || notification.routeParams?.roId || "",
  );

  if (roId && (await loadRo(session, roId))) {
    return removeRepairOrderFromLive(roId, note);
  }

  const requestId = text(
    (notification.sourceType === "request" && notification.sourceId) ||
      notification.data?.requestId ||
      notification.routeParams?.requestId ||
      "",
  );

  if (requestId) {
    const requestSnap = await getDoc(doc(db, REQUESTS_COLLECTION, requestId));

    if (requestSnap.exists()) {
      const request = withId(requestSnap);

      if (request.roId && (await loadRo(session, request.roId))) {
        return removeRepairOrderFromLive(request.roId, note);
      }

      if (sameDealer(request, session)) {
        return removeRequestFromLive(request.id, note);
      }
    }
  }

  const archiveId = await saveArchive(session, {
    kind: "notification",
    note,
    roId,
    roNumber: notification.relatedRoNumber || "",
    tagNumber: notification.relatedTagNumber || "",
    ro: null,
    activityLog: [],
    requests: [],
    notificationRequests: [notification],
  });

  await deleteDocs(NOTIFICATIONS_COLLECTION, [notification]);

  return {
    archiveId,
    requests: 0,
    notifications: 1,
  };
}

export async function sendRequestForDiagnosis(requestId, note = "") {
  const session = requireAdminSession();
  const snapshot = await getDoc(doc(db, REQUESTS_COLLECTION, text(requestId)));

  if (!snapshot.exists()) {
    throw new Error("Request not found.");
  }

  const row = withId(snapshot);

  if (!sameDealer(row, session)) {
    throw new Error("Request not found.");
  }

  const notifications = dedupe(
    [
      await loadNotificationById(row.notificationRequestId),
      ...(await docsWhere(
        NOTIFICATIONS_COLLECTION,
        "sourceId",
        row.id,
        session.dealerId,
      )),
    ].filter(Boolean),
  ).filter((item) => sameDealer(item, session));

  const archiveId = await saveArchive(session, {
    kind: "request",
    note,
    roId: row.roId || "",
    roNumber: row.roNumber || "",
    tagNumber: row.tagNumber || "",
    ro: null,
    activityLog: [],
    requests: [row],
    notificationRequests: notifications,
  });

  await deleteDocs(NOTIFICATIONS_COLLECTION, notifications);
  await deleteDocs(REQUESTS_COLLECTION, [row]);

  return {
    archiveId,
    requests: 1,
    notifications: notifications.length,
  };
}

export async function sendNotificationForDiagnosis(notificationId, note = "") {
  const session = requireAdminSession();
  const notification = await loadNotificationById(notificationId);

  if (!notification || !sameDealer(notification, session)) {
    throw new Error("Notification not found.");
  }

  const archiveId = await saveArchive(session, {
    kind: "alert",
    note,
    roId: text(notification.relatedRoId || notification.routeParams?.roId || ""),
    roNumber: notification.relatedRoNumber || "",
    tagNumber: notification.relatedTagNumber || "",
    ro: null,
    activityLog: [],
    requests: [],
    notificationRequests: [notification],
  });

  await deleteDocs(NOTIFICATIONS_COLLECTION, [notification]);

  return {
    archiveId,
    requests: 0,
    notifications: 1,
  };
}

export async function sendMoveForDiagnosis(roId, note = "") {
  const session = requireAdminSession();
  const ro = await loadRo(session, roId);

  if (!ro) {
    throw new Error("Repair order not found.");
  }

  const archiveId = await saveArchive(session, {
    kind: "move",
    note,
    roId: ro.id,
    roNumber: ro.roNumber || "",
    tagNumber: ro.tagNumber || "",
    ro,
    activityLog: [],
    requests: [],
    notificationRequests: [],
    move: {
      moveStatus: ro.moveStatus || "",
      moveStartedAt: ro.moveStartedAt || null,
      moveStartedBy: ro.moveStartedBy || "",
      moveStartedByUid: ro.moveStartedByUid || "",
      moveStartedDeviceId: ro.moveStartedDeviceId || "",
    },
  });

  await updateRO(
    ro.id,
    {
      moveStatus: "",
      moveStartedAt: null,
      moveStartedBy: "",
      moveStartedByUid: "",
      moveStartedDeviceId: "",
    },
    {
      skipAdvisorCheck: true,
      eventType: "move_sent_for_diagnosis",
      module: "dispatch",
      message: "Move sent for diagnosis",
    },
  );

  return {
    archiveId,
    requests: 0,
    notifications: 0,
  };
}

function groupRows(rosById, requests, notifications) {
  const groups = new Map();

  function groupFor(roId, fallback) {
    const id = text(roId);
    const key = id || `loose-${fallback.id}`;

    if (!groups.has(key)) {
      groups.set(key, {
        ro: id ? rosById.get(id) || null : null,
        requests: [],
        notifications: [],
      });
    }

    return groups.get(key);
  }

  for (const request of requests) {
    groupFor(request.roId, request).requests.push(request);
  }

  for (const notification of notifications) {
    const roId = notification.relatedRoId || notification.routeParams?.roId || "";
    groupFor(roId, notification).notifications.push(notification);
  }

  for (const ro of rosById.values()) {
    if (!groups.has(ro.id)) {
      groups.set(ro.id, {
        ro,
        requests: [],
        notifications: [],
      });
    }
  }

  return Array.from(groups.values());
}

async function rosMatching(session, term) {
  const snapshot = await getDocs(
    query(
      collection(db, ROS_COLLECTION),
      where("dealerId", "==", session.dealerId),
    ),
  );
  const key = matchKey(term);

  return snapshot.docs
    .map(withId)
    .filter((ro) => {
      return matchKey(ro.roNumber) === key || matchKey(ro.tagNumber) === key;
    });
}

async function loadOpenRequests(session) {
  const snapshot = await getDocs(
    query(
      collection(db, REQUESTS_COLLECTION),
      where("dealerId", "==", session.dealerId),
      where("status", "in", OPEN_REQUEST_STATUSES),
      orderBy("createdAtMs", "desc"),
      limit(100),
    ),
  );

  return snapshot.docs.map(withId);
}

async function loadOpenNotifications(session) {
  const rows = [];

  for (const status of OPEN_REQUEST_STATUSES) {
    try {
      const snapshot = await getDocs(
        query(
          collection(db, NOTIFICATIONS_COLLECTION),
          where("dealerId", "==", session.dealerId),
          where("status", "==", status),
          orderBy("createdAtMs", "desc"),
          limit(100),
        ),
      );

      rows.push(...snapshot.docs.map(withId));
    } catch (error) {
      console.warn("Could not load notifications.", status, error);
    }
  }

  return dedupe(rows);
}

export async function findLiveSets(term = "") {
  const session = requireAdminSession();
  const clean = text(term);

  if (!clean) {
    const requests = await loadOpenRequests(session);
    const notifications = await loadOpenNotifications(session);
    const rosById = new Map();

    for (const row of [...requests, ...notifications]) {
      const roId = text(row.roId || row.relatedRoId || row.routeParams?.roId);

      if (roId && !rosById.has(roId)) {
        const ro = await loadRo(session, roId);

        if (ro) {
          rosById.set(ro.id, ro);
        }
      }
    }

    return groupRows(rosById, requests, notifications);
  }

  const ros = await rosMatching(session, clean);
  const rosById = new Map(ros.map((ro) => [ro.id, ro]));
  const requests = [];
  const notifications = [];

  for (const ro of ros) {
    const roRequests = await loadRequestsForRo(session, ro.id);
    requests.push(...roRequests);
    notifications.push(...(await loadNotificationsForRo(session, ro, roRequests)));
  }

  if (!ros.length) {
    const requestMatches = dedupe([
      ...(await docsWhere(REQUESTS_COLLECTION, "roNumber", clean, session.dealerId)),
      ...(await docsWhere(REQUESTS_COLLECTION, "tagNumber", clean, session.dealerId)),
    ]).filter((row) => sameDealer(row, session));
    const notificationMatches = dedupe([
      ...(await docsWhere(NOTIFICATIONS_COLLECTION, "relatedRoNumber", clean, session.dealerId)),
      ...(await docsWhere(NOTIFICATIONS_COLLECTION, "relatedTagNumber", clean, session.dealerId)),
    ]).filter((row) => sameDealer(row, session));

    requests.push(...requestMatches);
    notifications.push(...notificationMatches);
  }

  return groupRows(rosById, dedupe(requests), dedupe(notifications));
}

export async function listDiagnosisArchive() {
  const session = requireAdminSession();
  const snapshot = await getDocs(
    query(
      collection(db, ARCHIVE_COLLECTION),
      where("dealerId", "==", session.dealerId),
      limit(200),
    ),
  );

  return snapshot.docs
    .map(withId)
    .sort((a, b) => Number(b.removedAtMs || 0) - Number(a.removedAtMs || 0))
    .slice(0, 40);
}