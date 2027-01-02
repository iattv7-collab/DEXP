// public/js/services/firestore/notification-requests-service.js
// Central Firestore service for DEXP notification requests.

import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  deleteDoc,
  setDoc,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

import { db } from "../firebase/firestore.js";
import { getSession } from "../../core/session.js";
import { getRO } from "./ros-service.js";

const NOTIFICATION_REQUESTS_COLLECTION = "notificationRequests";

export const NOTIFICATION_STATUS = {
  ACTIVE: "active",
  IN_PROGRESS: "in_progress",
  RESOLVED: "resolved",
  EXPIRED: "expired",
};

export const NOTIFICATION_TARGET_TYPE = {
  USER: "user",
  GROUP: "group",
};

export async function createNotificationRequest(data = {}) {
  const session = getSession();

  if (!session?.dealerId) {
    throw new Error("Missing dealer session.");
  }

  const targetType = String(data.targetType || "").trim();

  if (
    targetType !== NOTIFICATION_TARGET_TYPE.USER &&
    targetType !== NOTIFICATION_TARGET_TYPE.GROUP
  ) {
    throw new Error("Invalid notification target type.");
  }

  if (targetType === NOTIFICATION_TARGET_TYPE.USER && !data.targetUserId) {
    throw new Error("Missing target user.");
  }

  if (targetType === NOTIFICATION_TARGET_TYPE.GROUP && !data.targetGroupId) {
    throw new Error("Missing target group.");
  }

  const notificationRef = doc(collection(db, NOTIFICATION_REQUESTS_COLLECTION));

  const notificationData = {
    id: notificationRef.id,

    dealerId: session.dealerId,

    module: String(data.module || "").trim(),
    eventType: String(data.eventType || "").trim(),

    targetType,
    targetUserId: data.targetUserId || "",
    targetGroupId: data.targetGroupId || "",

    title: String(data.title || "").trim(),
    message: String(data.message || "").trim(),

    route: String(data.route || "").trim(),

    routeParams: {
      ...(typeof data.routeParams === "object" && data.routeParams
        ? data.routeParams
        : {}),
      notificationId: notificationRef.id,
    },

    status: NOTIFICATION_STATUS.ACTIVE,

    sourceType: String(data.sourceType || "").trim(),
    sourceId: String(data.sourceId || "").trim(),

    relatedRoId: data.relatedRoId || "",
    relatedRoNumber: data.relatedRoNumber || "",
    relatedTagNumber: data.relatedTagNumber || "",

    data: data.data || {},

    createdAt: serverTimestamp(),
    createdAtMs: Date.now(),
    createdBy: session.uid || "",
    createdByName: session.displayName || session.email || "",

    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now(),
    updatedBy: session.uid || "",

    resolvedAt: null,
    resolvedAtMs: null,
    resolvedBy: "",

    expiresAtMs: data.expiresAtMs || null,

    openedBy: "",
    openedByName: "",
    openedAtMs: null,

    dismissedBy: {},
  };

  if (!notificationData.module) {
    throw new Error("Notification module is required.");
  }

  if (!notificationData.eventType) {
    throw new Error("Notification event type is required.");
  }

  if (!notificationData.title) {
    throw new Error("Notification title is required.");
  }

  if (!notificationData.message) {
    throw new Error("Notification message is required.");
  }

  await setDoc(notificationRef, notificationData);

  return notificationData;
}

export function listenToActiveNotificationRequests(callback) {
  const session = getSession();

  if (!session?.dealerId) {
    throw new Error("Missing dealer session.");
  }

  const notificationQuery = query(
    collection(db, NOTIFICATION_REQUESTS_COLLECTION),
    where("dealerId", "==", session.dealerId),
    where("status", "==", NOTIFICATION_STATUS.ACTIVE),
    orderBy("createdAtMs", "desc"),
  );

  return onSnapshot(notificationQuery, (snapshot) => {
    const rows = snapshot.docs.map((docSnap) => ({
      id: docSnap.id,
      ...docSnap.data(),
    }));

    callback(rows);
  });
}

export function watchDealerNotifications(callback) {
  const session = getSession();

  if (!session?.dealerId) {
    throw new Error("Missing dealer session.");
  }

  const notificationQuery = query(
    collection(db, NOTIFICATION_REQUESTS_COLLECTION),
    where("dealerId", "==", session.dealerId),
    orderBy("createdAtMs", "desc"),
  );

  return onSnapshot(notificationQuery, (snapshot) => {
    const rows = snapshot.docs.map((docSnap) => ({
      id: docSnap.id,
      ...docSnap.data(),
    }));

    callback(rows);
  });
}

export async function resolveNotificationRequest(notificationId) {
  const session = getSession();

  if (!session?.uid) {
    throw new Error("Missing user session.");
  }

  if (!notificationId) {
    throw new Error("Missing notification ID.");
  }

  const notificationRef = doc(
    db,
    NOTIFICATION_REQUESTS_COLLECTION,
    notificationId,
  );

  const snapshot = await getDoc(notificationRef);

  if (!snapshot.exists()) {
    return;
  }

  const status = String(snapshot.data()?.status || "");

  if (
    status === NOTIFICATION_STATUS.RESOLVED ||
    status === NOTIFICATION_STATUS.EXPIRED
  ) {
    return;
  }

  await updateDoc(notificationRef, {
    status: NOTIFICATION_STATUS.RESOLVED,
    resolvedAt: serverTimestamp(),
    resolvedAtMs: Date.now(),
    resolvedBy: session.uid,
    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now(),
    updatedBy: session.uid,
  });
}

export async function openNotificationRequest(notificationId) {
  const session = getSession();

  if (!session?.uid) {
    throw new Error("Missing user session.");
  }

  if (!notificationId) {
    throw new Error("Missing notification ID.");
  }

  const notificationRef = doc(
    db,
    NOTIFICATION_REQUESTS_COLLECTION,
    notificationId,
  );

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(notificationRef);

    if (!snapshot.exists()) {
      throw new Error("Notification not found.");
    }

    const notification = snapshot.data();

    if (notification.openedBy && notification.openedBy !== session.uid) {
      const name = notification.openedByName || "another valet";
      throw new Error(`Already in progress by ${name}.`);
    }

    transaction.update(notificationRef, {
      openedBy: session.uid,
      openedByName: session.displayName || session.email || session.uid,

      openedAtMs: Date.now(),

      updatedAt: serverTimestamp(),
      updatedAtMs: Date.now(),
      updatedBy: session.uid,
    });
  });

  const snap = await getDoc(notificationRef);
  const data = snap.exists() ? snap.data() : {};
  const requestId = String(
    data.data?.requestId ||
    data.routeParams?.requestId ||
    data.sourceId ||
    ""
  ).trim();

  // History is written by markRequestInProgress. Do not write here.
}

export async function markNotificationInProgress(notificationId) {
  const session = getSession();

  if (!session?.uid) {
    throw new Error("Missing user session.");
  }

  if (!notificationId) {
    throw new Error("Missing notification ID.");
  }

  const notificationRef = doc(
    db,
    NOTIFICATION_REQUESTS_COLLECTION,
    notificationId,
  );

  await updateDoc(notificationRef, {
    status: NOTIFICATION_STATUS.IN_PROGRESS,

    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now(),
    updatedBy: session.uid,
  });
}

export async function releaseNotificationRequest(notificationId) {
  const session = getSession();

  if (!session?.uid) {
    throw new Error("Missing user session.");
  }

  if (!notificationId) {
    throw new Error("Missing notification ID.");
  }

  const notificationRef = doc(
    db,
    NOTIFICATION_REQUESTS_COLLECTION,
    notificationId,
  );
  const existingSnap = await getDoc(notificationRef);
  const existingStatus = String(existingSnap.data()?.status || "");

  if (
    !existingSnap.exists() ||
    existingStatus === NOTIFICATION_STATUS.EXPIRED ||
    existingStatus === NOTIFICATION_STATUS.RESOLVED
  ) {
    return;
  }

  await updateDoc(notificationRef, {
    status: NOTIFICATION_STATUS.ACTIVE,

    openedBy: "",
    openedByName: "",
    openedAtMs: null,

    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now(),
    updatedBy: session.uid,
  });
}

export async function releaseStaleOpenedNotificationRequest(
  notificationId,
  maxOpenedMs = 5 * 60 * 1000,
) {
  const session = getSession();

  if (!session?.uid) {
    throw new Error("Missing user session.");
  }

  if (!notificationId) {
    throw new Error("Missing notification ID.");
  }

  const notificationRef = doc(
    db,
    NOTIFICATION_REQUESTS_COLLECTION,
    notificationId,
  );

  await runTransaction(db, async (transaction) => {
    const snapshot = await transaction.get(notificationRef);

    if (!snapshot.exists()) {
      return;
    }

    const notification = snapshot.data();

    if (notification.status !== NOTIFICATION_STATUS.ACTIVE) {
      return;
    }

    if (!notification.openedBy || !notification.openedAtMs) {
      return;
    }

    const openedTooLong =
      Date.now() - Number(notification.openedAtMs) > maxOpenedMs;

    if (!openedTooLong) {
      return;
    }

    transaction.update(notificationRef, {
      openedBy: "",
      openedByName: "",
      openedAtMs: null,

      updatedAt: serverTimestamp(),
      updatedAtMs: Date.now(),
      updatedBy: session.uid,
    });
  });
}

export async function dismissNotificationRequest(notificationId) {
  const session = getSession();

  if (!session?.uid) {
    throw new Error("Missing user session.");
  }

  if (!notificationId) {
    throw new Error("Missing notification ID.");
  }

  const notificationRef = doc(
    db,
    NOTIFICATION_REQUESTS_COLLECTION,
    notificationId,
  );

  const existing = await getDoc(notificationRef);

  if (
    existing.exists() &&
    String(existing.data()?.eventType || "") === "waiter_alert"
  ) {
    await deleteDoc(notificationRef);
    return;
  }

  await updateDoc(notificationRef, {
    [`dismissedBy.${session.uid}`]: Date.now(),
    updatedAt: serverTimestamp(),
    updatedAtMs: Date.now(),
    updatedBy: session.uid,
  });
}

export function followupDueNotificationId(roId) {
  return `followup-${String(roId || "").trim()}-1`;
}

/**
 * Resolve the follow-up due alert(s) tied to one RO.
 * Primary link: deterministic id followup-{roId}-1 from followUpDuePush.
 * Also resolves any other active followup_due rows with the same relatedRoId.
 */
export async function resolveFollowupDueAlertsForRo(roId) {
  const session = getSession();
  const safeRoId = String(roId || "").trim();

  if (!session?.uid) {
    throw new Error("Missing user session.");
  }

  if (!safeRoId) {
    return;
  }

  const primaryId = followupDueNotificationId(safeRoId);
  await resolveNotificationRequestIfActive(primaryId);

  if (!session.dealerId) {
    return;
  }

  const relatedQuery = query(
    collection(db, NOTIFICATION_REQUESTS_COLLECTION),
    where("dealerId", "==", session.dealerId),
    where("eventType", "==", "followup_due"),
    where("relatedRoId", "==", safeRoId),
    where("status", "==", NOTIFICATION_STATUS.ACTIVE),
  );

  try {
    const snapshot = await getDocs(relatedQuery);

    for (const docSnap of snapshot.docs) {
      if (docSnap.id === primaryId) {
        continue;
      }

      await resolveNotificationRequestIfActive(docSnap.id);
    }
  } catch (error) {
    console.warn(
      "Could not query extra follow-up alerts for RO.",
      safeRoId,
      error,
    );
  }
}

export async function resolveNeedByLateIfDone(notification = {}) {
  if (notification.eventType !== "needby_late" || !notification.relatedRoId) {
    return;
  }

  const ro = await getRO(notification.relatedRoId);

  if (!shouldClearNeedByLate(ro, notification)) {
    return;
  }

  await resolveNotificationRequestIfActive(notification.id);
}

function shouldClearNeedByLate(ro, notification = {}) {
  if (!ro) {
    return true;
  }

  const status = String(ro.status || "").toLowerCase();

  if (status === "archived" || status === "ready called" || ro.readyCalled) {
    return true;
  }

  if (ro.pickedUpAtMs) {
    return true;
  }

  const needBy = Number(ro.needByAtMs || 0);

  if (!needBy) {
    return true;
  }

  const prefix = `needby-late-${notification.relatedRoId}-`;
  const alertNeedBy = Number(String(notification.id || "").slice(prefix.length));

  if (alertNeedBy && alertNeedBy !== needBy) {
    return true;
  }

  const washStatus = String(ro.washStatus || "").toLowerCase();

  if (!["pending", "washing", "rewash_requested"].includes(washStatus)) {
    return true;
  }

  const projected = Number(ro.projectedFinishAtMs || 0);

  if (projected && projected <= needBy) {
    return true;
  }

  return false;
}

async function resolveNotificationRequestIfActive(notificationId) {
  if (!notificationId) {
    return;
  }

  const notificationRef = doc(
    db,
    NOTIFICATION_REQUESTS_COLLECTION,
    notificationId,
  );

  const snapshot = await getDoc(notificationRef);

  if (!snapshot.exists()) {
    return;
  }

  const data = snapshot.data() || {};

  if (String(data.status || "") === NOTIFICATION_STATUS.RESOLVED) {
    return;
  }

  await resolveNotificationRequest(notificationId);
}