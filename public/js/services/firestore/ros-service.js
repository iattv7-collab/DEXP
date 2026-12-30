// public/js/services/firestore/ros-service.js

import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  orderBy,
  onSnapshot,
  serverTimestamp,
  Timestamp,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

import { db } from "../firebase/firestore.js";
import { getSession } from "../../core/session.js";
import { ROS_FIELDS } from "../../config/ros-fields.js";
import { ROS_STATUS } from "../../config/ros-statuses.js";
import { ROLES } from "../../config/roles.js";
import { loadDealerFollowupSettings } from "../../modules/ro-tracker/ro-tracker-followup-settings.js";

const ROS_COLLECTION = "ros";
const USERS_COLLECTION = "users";
const ACTIVITY_LOG_COLLECTION = "activityLog";

const DEALER_WIDE_ROLES = [ROLES.PLATFORM_ADMIN, ROLES.ADMIN, ROLES.MANAGER];

export async function createRO(data = {}, options = {}) {
  const session = requireDealerSession();

  const roNumber = String(data[ROS_FIELDS.roNumber] || "").trim();
  const tagNumber = String(data[ROS_FIELDS.tagNumber] || "").trim();

  if (roNumber) {
    const existingRO = await findROByNumber(roNumber);

    if (existingRO) {
      throw new Error("RO number already exists.");
    }
  }

  if (tagNumber) {
    const existingTag = await findActiveROByTag(tagNumber);

    if (existingTag) {
      throw new Error("Tag number already exists in active RO list.");
    }
  }

  const advisorCompanyId = String(
    data[ROS_FIELDS.advisorCompanyId] || "",
  ).trim();

  if (!advisorCompanyId) {
    throw new Error("Advisor number is required.");
  }

  const assignedAdvisor = await findActiveAdvisorByCompanyId(advisorCompanyId);

  if (!assignedAdvisor) {
    throw new Error(`Advisor number ${advisorCompanyId} was not found.`);
  }

  const normalizedRONumber = roNumber.replace(/\s+/g, "").toUpperCase();
  const normalizedTagNumber = tagNumber.replace(/\s+/g, "").toUpperCase();

  let roDocId =
    normalizedRONumber || `TAG-${normalizedTagNumber}` || crypto.randomUUID();

  let roRef = doc(db, ROS_COLLECTION, roDocId);
  const existingDoc = await getDoc(roRef);

  if (existingDoc.exists()) {
    const existingStatus = String(existingDoc.data()?.status || "").toLowerCase();

    if (existingStatus !== ROS_STATUS.ARCHIVED) {
      throw new Error("Tag number already exists in active RO list.");
    }

    roDocId = `TAG-${normalizedTagNumber || "RO"}-${Date.now()}`;
    roRef = doc(db, ROS_COLLECTION, roDocId);
  }

  const roData = {
    [ROS_FIELDS.id]: roRef.id,
    [ROS_FIELDS.roNumber]: roNumber,
    [ROS_FIELDS.tagNumber]: tagNumber,

    [ROS_FIELDS.vin]: data[ROS_FIELDS.vin] || "",
    [ROS_FIELDS.vinLast8]: buildVinLast8(data[ROS_FIELDS.vin]),
    [ROS_FIELDS.year]: data[ROS_FIELDS.year] || "",
    [ROS_FIELDS.make]: data[ROS_FIELDS.make] || "",
    [ROS_FIELDS.model]: data[ROS_FIELDS.model] || "",
    [ROS_FIELDS.color]: data[ROS_FIELDS.color] || "",

    [ROS_FIELDS.customerName]: data[ROS_FIELDS.customerName] || "",
    [ROS_FIELDS.customerPhone]: data[ROS_FIELDS.customerPhone] || "",
    [ROS_FIELDS.customerEmail]: data[ROS_FIELDS.customerEmail] || "",

    [ROS_FIELDS.advisorId]: assignedAdvisor.uid,
    [ROS_FIELDS.advisorName]: assignedAdvisor.displayName || "",
    [ROS_FIELDS.advisorCompanyId]: assignedAdvisor.companyId || "",

    [ROS_FIELDS.status]: ROS_STATUS.NEW,
    [ROS_FIELDS.dealerId]: session.dealerId,

    [ROS_FIELDS.sharedWithAdvisorIds]: [],
    [ROS_FIELDS.sharedWithCompanyIds]: [],

    [ROS_FIELDS.isWaiter]: Boolean(data[ROS_FIELDS.isWaiter]),
    customerWaiting: Boolean(data.customerWaiting),
    [ROS_FIELDS.concern]: data[ROS_FIELDS.concern] || "",

    roDate: data.roDate || formatRoDateToday(),

    [ROS_FIELDS.scanSource]: data[ROS_FIELDS.scanSource] || "manual",
    [ROS_FIELDS.rawOcrText]: data[ROS_FIELDS.rawOcrText] || "",

    [ROS_FIELDS.createdBy]: session.uid,
    createdByName: session.displayName || session.email || "",
    createdByCompanyId: session.companyId || "",

    [ROS_FIELDS.updatedBy]: session.uid,
    [ROS_FIELDS.createdAt]: serverTimestamp(),
    [ROS_FIELDS.updatedAt]: serverTimestamp(),
  };

  await setDoc(roRef, roData);

  await addROActivity(roRef.id, {
    eventType: options.eventType || "ro_created",
    module: options.module || "master-ro",
    message: "RO created",
    after: roData,
  });

  return roData;
}

export async function updateROLocation(roId, updates = {}, options = {}) {
  const session = requireDealerSession();
  const roRef = doc(db, ROS_COLLECTION, roId);
  const snapshot = await getDoc(roRef);

  if (!snapshot.exists()) {
    throw new Error("RO not found.");
  }

  const before = snapshot.data();

  if (before[ROS_FIELDS.dealerId] !== session.dealerId) {
    throw new Error("Access denied.");
  }

  if (String(before[ROS_FIELDS.status] || "").toLowerCase() === ROS_STATUS.ARCHIVED) {
    throw new Error("This RO is archived. Location updates are only for active Tracker ROs.");
  }

  const updateData = {
    [ROS_FIELDS.currentLocation]: updates.currentLocation || updates[ROS_FIELDS.currentLocation] || "",
    currentLocation: updates.currentLocation || updates[ROS_FIELDS.currentLocation] || "",
    currentLocationArea: updates.currentLocationArea || "",
    locationUpdatedAt: updates.locationUpdatedAt || Date.now(),
    locationUpdatedByUid: session.uid || "",
    locationUpdatedByName: session.displayName || session.email || "",
    [ROS_FIELDS.updatedBy]: session.uid,
    [ROS_FIELDS.updatedAt]: serverTimestamp(),
  };

  if (Object.prototype.hasOwnProperty.call(updates, "blockedByTag")) {
    updateData.blockedByTag = updates.blockedByTag || "";
  }

  await updateDoc(roRef, updateData);

  await addROActivity(roId, {
    eventType: options.eventType || "location_updated",
    module: options.module || "move-locate",
    message: options.message || "Location updated",
    before,
    after: { ...before, ...updateData },
  });
}

export async function updateRO(roId, updates = {}, options = {}) {
  const session = requireDealerSession();

  const before = await getROForWrite(roId, session, options);

  if (!before) {
    const roRef = doc(db, ROS_COLLECTION, roId);
    const snapshot = await getDoc(roRef);
    if (!snapshot.exists()) {
      throw new Error("RO not found.");
    }
    throw new Error("Access denied. Let the advisor.");
  }

  const roRef = doc(db, ROS_COLLECTION, roId);

  const updateData = {
    ...updates,
    [ROS_FIELDS.updatedBy]: session.uid,
    [ROS_FIELDS.updatedAt]: serverTimestamp(),
  };

  if (
    Object.prototype.hasOwnProperty.call(updates, "currentLocation") ||
    Object.prototype.hasOwnProperty.call(updates, ROS_FIELDS.currentLocation)
  ) {
    updateData.locationUpdatedAt = updates.locationUpdatedAt || Date.now();
    updateData.locationUpdatedByUid = session.uid || "";
    updateData.locationUpdatedByName = session.displayName || session.email || "";
  }

  await updateDoc(roRef, updateData);

  await addROActivity(roId, {
    eventType: options.eventType || "ro_updated",
    module: options.module || "master-ro",
    message: options.message || "RO updated",
    before,
    after: {
      ...before,
      ...updates,
    },
  });
}

export async function archiveRO(roId, options = {}) {
  const session = requireDealerSession();

  const before = await getROForWrite(roId, session);
  const archivedTag = String(
    before?.[ROS_FIELDS.tagNumber] || before?.tagNumber || "",
  )
    .trim()
    .toUpperCase();

  const archiveReason = String(options.archiveReason || "").trim();
  const archivedAtMs = Date.now();
  const settings = await loadDealerFollowupSettings();

  const followUpDelayDays = Number(settings.followUpDelayDays ?? 3);
  const followUpTime = String(settings.followUpTime || "10:00");
  const followUpDay2 = Number(settings.followUpDay2 || 0);
  const followUpTime2 = String(settings.followUpTime2 || "14:00");

  const followupDueAtMs = buildFollowupDueAtMs(
    archivedAtMs,
    followUpDelayDays,
    followUpTime,
  );

  const followup2DueAtMs =
    followUpDay2 > 0
      ? buildFollowupDueAtMs(archivedAtMs, followUpDay2, followUpTime2)
      : null;

  await updateRO(
    roId,
    {
      [ROS_FIELDS.status]: ROS_STATUS.ARCHIVED,
      [ROS_FIELDS.archivedAt]: Timestamp.fromMillis(archivedAtMs),
      [ROS_FIELDS.archivedAtMs]: archivedAtMs,
      [ROS_FIELDS.archivedBy]: session.uid,
      [ROS_FIELDS.archivedByName]: session.displayName || session.email || "",
      [ROS_FIELDS.archivedByCompanyId]: session.companyId || "",
      [ROS_FIELDS.archiveReason]: archiveReason,
      [ROS_FIELDS.followupStatus]: "pending",
      [ROS_FIELDS.followupDueAtMs]: followupDueAtMs,
      followup2DueAtMs,
      [ROS_FIELDS.followupCompletedAtMs]: null,
      [ROS_FIELDS.followupCompletedBy]: "",
      [ROS_FIELDS.followupCompletedByName]: "",
      [ROS_FIELDS.followupTextSentAtMs]: null,

      moveStatus: "",
      moveStartedAt: null,
      moveStartedBy: "",
      moveStartedByUid: "",
      moveStartedDeviceId: "",
      moveGroupId: "",
      moveGroupTargetId: "",
      moveGroupTargetTag: "",
      moveGroupOrder: null,
      finishMoveLeftAtMs: null,
      finishMoveNagAtMs: null,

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

      keyMissingAtWash: false,
      keyMissingAtWashAtMs: null,
      keyMissingAtWashBy: "",
      keyMissingAtWashByName: "",

      blockedByTag: "",
    },
    {
      module: options.module || "ro-tracker",
      eventType: "ro_archived",
      message: archiveReason ? `RO archived: ${archiveReason}` : "RO archived",
    },
  );

  if (archivedTag) {
    await clearCarsBlockedByTag(archivedTag, session);
  }

  await cancelOpenRequestsForArchivedRO(roId, session);
}

async function clearCarsBlockedByTag(tag, session) {
  const currentTag = String(tag || "").trim().toUpperCase();
  if (!currentTag) return;

  const rosRef = collection(db, ROS_COLLECTION);
  const q = query(
    rosRef,
    where(ROS_FIELDS.dealerId, "==", session.dealerId),
    where(ROS_FIELDS.status, "!=", ROS_STATUS.ARCHIVED),
  );

  const snapshot = await getDocs(q);
  const blockedCars = snapshot.docs
    .map((docSnap) => docSnap.data())
    .filter((ro) => {
      return String(ro.blockedByTag || "").trim().toUpperCase() === currentTag;
    });

  for (const blockedCar of blockedCars) {
    if (!blockedCar.id) continue;
    await updateRO(
      blockedCar.id,
      { blockedByTag: "" },
      {
        eventType: "blocked_by_cleared",
        module: "ro-tracker",
        message: `Blocked by tag ${currentTag} cleared because that vehicle left`,
      },
    );
  }
}

async function cancelOpenRequestsForArchivedRO(roId, session) {
  const openStatuses = ["active", "in_progress"];

  const requestsQuery = query(
    collection(db, "requests"),
    where("dealerId", "==", session.dealerId),
    where("status", "in", openStatuses),
    limit(50),
  );

  const snapshot = await getDocs(requestsQuery);
  const nowMs = Date.now();

  for (const docSnap of snapshot.docs) {
    const request = docSnap.data() || {};
    if (request.roId !== roId) continue;

    await updateDoc(docSnap.ref, {
      status: "cancelled",
      cancelledAt: serverTimestamp(),
      cancelledAtMs: nowMs,
      cancelledBy: session.uid || "",
      cancelledByName: session.displayName || session.email || "",
      updatedAt: serverTimestamp(),
      updatedAtMs: nowMs,
    });

    if (request.notificationRequestId) {
      const notificationRef = doc(
        db,
        "notificationRequests",
        request.notificationRequestId,
      );

      await updateDoc(notificationRef, {
        status: "expired",
        resolvedAt: serverTimestamp(),
        resolvedAtMs: nowMs,
        resolvedBy: session.uid || "",
        updatedAt: serverTimestamp(),
        updatedAtMs: nowMs,
        updatedBy: session.uid || "",
      });
    }
  }

  // Also expire the standalone Key not at wash advisor alert for this RO
  const keyMissingAlertId = `key-missing-advisor-${roId}`;
  try {
    const keyMissingRef = doc(db, "notificationRequests", keyMissingAlertId);
    const keyMissingSnap = await getDoc(keyMissingRef);
    if (keyMissingSnap.exists() && keyMissingSnap.data()?.status === "active") {
      await updateDoc(keyMissingRef, {
        status: "expired",
        resolvedAt: serverTimestamp(),
        resolvedAtMs: nowMs,
        resolvedBy: session.uid || "",
        updatedAt: serverTimestamp(),
        updatedAtMs: nowMs,
        updatedBy: session.uid || "",
      });
    }
  } catch {
    // ignore if it does not exist
  }
}

export async function deleteRO(roId) {
  const session = requireDealerSession();
  const before = await getROForWrite(roId, session);

  if (!before) {
    throw new Error("RO not found or access denied.");
  }

  const tag = String(before.tagNumber || "").trim().toUpperCase();

  if (tag) {
    await clearCarsBlockedByTag(tag, session);
  }

  await cancelOpenRequestsForArchivedRO(roId, session);

  const logSnap = await getDocs(
    collection(db, ROS_COLLECTION, roId, ACTIVITY_LOG_COLLECTION),
  );

  for (const logDoc of logSnap.docs) {
    await deleteDoc(logDoc.ref);
  }

  await deleteDoc(doc(db, ROS_COLLECTION, roId));
}

export async function restoreArchivedRO(roId, options = {}) {
  const session = requireDealerSession();

  const restoredAtMs = Date.now();

  await updateRO(
    roId,
    {
      [ROS_FIELDS.status]: ROS_STATUS.NEW,
      [ROS_FIELDS.archivedAt]: null,
      [ROS_FIELDS.archivedAtMs]: null,
      [ROS_FIELDS.archivedBy]: "",
      [ROS_FIELDS.archivedByName]: "",
      [ROS_FIELDS.archivedByCompanyId]: "",
      [ROS_FIELDS.archiveReason]: "",

      restoredAt: Timestamp.fromMillis(restoredAtMs),
      restoredAtMs,
      restoredBy: session.uid,
      restoredByName: session.displayName || session.email || "",
      restoredByCompanyId: session.companyId || "",
    },
    {
      module: options.module || "ro-archive",
      eventType: "ro_restored",
      message: "RO restored from archive",
    },
  );
}

export async function getRO(roId) {
  const session = requireDealerSession();

  const roRef = doc(db, ROS_COLLECTION, roId);
  const snapshot = await getDoc(roRef);

  if (!snapshot.exists()) {
    return null;
  }

  const ro = snapshot.data();

  if (!canAccessRO(ro, session)) {
    return null;
  }

  return ro;
}

export async function getDealerROs() {
  const session = getSession();

  if (!session?.dealerId) {
    return [];
  }

  const rosRef = collection(db, ROS_COLLECTION);
  const q = buildROVisibilityQuery(rosRef, session);

  const snapshot = await getDocs(q);

  return snapshot.docs
    .map((doc) => doc.data())
    .filter((ro) => ro[ROS_FIELDS.status] !== ROS_STATUS.ARCHIVED);
}

export function watchArchivedROs(callback, advisorId = null) {
  const session = getSession();

  if (!session?.dealerId) {
    callback([]);
    return () => { };
  }

  const rosRef = collection(db, ROS_COLLECTION);

  const q = buildROVisibilityQuery(rosRef, session, {
    includeArchived: true,
  });

  return onSnapshot(
    q,
    (snapshot) => {
      let ros = snapshot.docs.map((docSnap) => docSnap.data());

      if (advisorId) {
        ros = ros.filter((ro) => ro.advisorId === advisorId);
      }

      ros.sort(
        (a, b) => Number(b.archivedAtMs || 0) - Number(a.archivedAtMs || 0),
      );

      callback(ros);
    },
    (error) => {
      console.error(error);
      callback(null);
    },
  );
}

export async function getDueFollowUpCount(advisorId) {
  const session = getSession();
  if (!session?.dealerId || !advisorId) return 0;

  const q = query(
    collection(db, ROS_COLLECTION),
    where(ROS_FIELDS.dealerId, "==", session.dealerId),
    where(ROS_FIELDS.status, "==", ROS_STATUS.ARCHIVED),
    where(ROS_FIELDS.advisorId, "==", advisorId),
    where(ROS_FIELDS.followupStatus, "==", "pending"),
    limit(200),
  );

  const snapshot = await getDocs(q);
  const now = Date.now();

  return snapshot.docs.filter((docSnap) => {
    const due = Number(docSnap.data()?.followupDueAtMs || 0);
    return due > 0 && due <= now;
  }).length;
}

export async function getPendingFollowUps(advisorId = null) {
  const session = getSession();
  if (!session?.dealerId) return [];

  const constraints = [
    where(ROS_FIELDS.dealerId, "==", session.dealerId),
    where(ROS_FIELDS.status, "==", ROS_STATUS.ARCHIVED),
    where(ROS_FIELDS.followupStatus, "==", "pending"),
  ];

  if (advisorId) {
    constraints.push(where(ROS_FIELDS.advisorId, "==", advisorId));
  }

  const snapshot = await getDocs(
    query(collection(db, ROS_COLLECTION), ...constraints, limit(200)),
  );

  return snapshot.docs
    .map((docSnap) => docSnap.data())
    .sort((a, b) => Number(a.followupDueAtMs || 0) - Number(b.followupDueAtMs || 0));
}

export function watchDealerROs(callback) {
  const session = getSession();

  if (!session?.dealerId) {
    callback([]);
    return () => { };
  }

  const rosRef = collection(db, ROS_COLLECTION);
  const q = buildROVisibilityQuery(rosRef, session);

  return onSnapshot(q, (snapshot) => {
    const ros = snapshot.docs
      .map((doc) => doc.data())
      .filter((ro) => ro[ROS_FIELDS.status] !== ROS_STATUS.ARCHIVED);

    callback(ros);
  });
}

export function watchAdvisorROs(callback) {
  const session = getSession();

  if (!session?.dealerId || !session?.uid) {
    callback([]);
    return () => { };
  }

  const rosRef = collection(db, ROS_COLLECTION);

  const q = query(
    rosRef,
    where(ROS_FIELDS.dealerId, "==", session.dealerId),

    where(ROS_FIELDS.advisorId, "==", session.uid),

    limit(100),
  );

  return onSnapshot(q, (snapshot) => {
    const ros = snapshot.docs
      .map((doc) => doc.data())
      .filter((ro) => ro[ROS_FIELDS.status] !== ROS_STATUS.ARCHIVED);

    callback(ros);
  });
}

export function watchROsByAdvisorId(advisorId, callback) {
  const session = getSession();

  if (!session?.dealerId || !advisorId) {
    callback([]);

    return () => { };
  }

  const rosRef = collection(db, ROS_COLLECTION);

  const q = query(
    rosRef,

    where(ROS_FIELDS.dealerId, "==", session.dealerId),

    where(ROS_FIELDS.advisorId, "==", advisorId),

    where(ROS_FIELDS.status, "!=", ROS_STATUS.ARCHIVED),

    limit(500),
  );

  return onSnapshot(q, (snapshot) => {
    const ros = snapshot.docs
      .map((doc) => doc.data())
      .sort((a, b) => {
        const aNum = String(a.roNumber || a.id || "");
        const bNum = String(b.roNumber || b.id || "");
        return aNum.localeCompare(bNum, undefined, { numeric: true });
      });

    callback(ros);
  });
}

export async function findROByNumber(roNumber = "") {
  const session = getSession();

  if (!session?.dealerId || !roNumber) {
    return null;
  }

  const q = query(
    collection(db, ROS_COLLECTION),
    where(ROS_FIELDS.dealerId, "==", session.dealerId),
    where(ROS_FIELDS.roNumber, "==", String(roNumber).trim()),
    limit(1),
  );

  const snapshot = await getDocs(q);

  return snapshot.empty ? null : snapshot.docs[0].data();
}

export async function findROsByVin(vin = "") {
  const session = getSession();
  const value = String(vin || "").trim().toUpperCase();
  if (!session?.dealerId || !value) return [];

  const field = value.length === 8 ? ROS_FIELDS.vinLast8 : ROS_FIELDS.vin;
  const q = query(
    collection(db, ROS_COLLECTION),
    where(ROS_FIELDS.dealerId, "==", session.dealerId),
    where(field, "==", value),
    limit(10),
  );
  const snapshot = await getDocs(q);
  return snapshot.docs.map((docSnap) => docSnap.data());
}

export async function findROByVin(vin = "") {
  const matches = await findROsByVin(vin);
  return pickBestRO(matches);
}

function pickBestRO(matches = []) {
  if (!matches.length) return null;
  const active = matches.filter((ro) => String(ro.status || "").toLowerCase() !== "archived");
  const pool = active.length ? active : matches;
  pool.sort((a, b) => {
    const aMs = Number(a.archivedAtMs || a.createdAtMs || 0);
    const bMs = Number(b.archivedAtMs || b.createdAtMs || 0);
    return bMs - aMs;
  });
  return pool[0];
}

export async function findActiveROByNumber(roNumber = "") {
  const ro = await findROByNumber(roNumber);

  if (!ro) {
    return null;
  }

  if (String(ro[ROS_FIELDS.status] || "").toLowerCase() === ROS_STATUS.ARCHIVED) {
    return null;
  }

  return ro;
}

function tagKey(value) {
  return String(value || "").replace(/\s+/g, "").toUpperCase();
}

export async function findActiveROByTag(tagNumber = "") {
  const matches = await findROsByTag(tagNumber);

  const exact =
    matches.find(
      (ro) =>
        String(ro[ROS_FIELDS.status] || "").toLowerCase() !== ROS_STATUS.ARCHIVED,
    ) || null;

  if (exact) return exact;

  const key = tagKey(tagNumber);
  if (!key) return null;

  const active = await getDealerROs();

  return (
    active.find((ro) => tagKey(ro.tagNumber) === key) || null
  );
}

export async function findLatestArchivedROByTag(tagNumber = "") {
  const matches = await findROsByTag(tagNumber);
  const archived = matches.filter(
    (ro) =>
      String(ro[ROS_FIELDS.status] || "").toLowerCase() === ROS_STATUS.ARCHIVED,
  );

  archived.sort(
    (a, b) => Number(b.archivedAtMs || 0) - Number(a.archivedAtMs || 0),
  );

  return archived[0] || null;
}

async function findROsByTag(tagNumber = "") {
  const session = getSession();

  if (!session?.dealerId || !tagNumber) {
    return [];
  }

  const q = query(
    collection(db, ROS_COLLECTION),
    where(ROS_FIELDS.dealerId, "==", session.dealerId),
    where(ROS_FIELDS.tagNumber, "==", String(tagNumber).trim()),
  );

  const snapshot = await getDocs(q);

  return snapshot.docs.map((docSnap) => docSnap.data());
}

export async function addROActivity(roId, activity = {}) {
  const session = requireDealerSession();

  const activityRef = doc(
    collection(db, ROS_COLLECTION, roId, ACTIVITY_LOG_COLLECTION),
  );

  const activityData = {
    id: activityRef.id,
    roId,
    dealerId: session.dealerId,

    eventType: activity.eventType || "activity",
    module: activity.module || "master-ro",
    message: activity.message || "",

    changedBy: session.uid,
    changedByName: session.displayName || session.email || "",
    changedByCompanyId: session.companyId || "",

    before: activity.before || null,
    after: activity.after || null,

    createdAt: serverTimestamp(),
  };

  await setDoc(activityRef, activityData);

  return activityData;
}

export async function getDealerLocationActivities() {
  const session = requireDealerSession();

  const activityQuery = query(
    collectionGroup(db, ACTIVITY_LOG_COLLECTION),
    where("dealerId", "==", session.dealerId),
  );

  const snapshot = await getDocs(activityQuery);

  return snapshot.docs
    .map((docSnap) => ({
      id: docSnap.id,
      ...docSnap.data(),
    }))
    .filter((row) => {
      return (
        row.eventType === "location_updated" ||
        row.eventType === "vehicle_blocked"
      );
    });
}

export async function findActiveAdvisorByCompanyId(companyId = "") {
  const session = requireDealerSession();

  const cleanCompanyId = String(companyId || "").trim();

  if (!cleanCompanyId) {
    return null;
  }

  const q = query(
    collection(db, USERS_COLLECTION),
    where("dealerId", "==", session.dealerId),
    where("companyId", "==", cleanCompanyId),
    where("role", "==", ROLES.ADVISOR),
    where("active", "==", true),
    limit(1),
  );

  const snapshot = await getDocs(q);

  if (snapshot.empty) {
    return null;
  }

  return snapshot.docs[0].data();
}

function buildROVisibilityQuery(rosRef, session, options = {}) {
  const includeArchived = options.includeArchived === true;
  const advisorId = options.advisorId || null;

  if (includeArchived) {
    return query(
      rosRef,
      where(ROS_FIELDS.dealerId, "==", session.dealerId),
      where(ROS_FIELDS.status, "==", ROS_STATUS.ARCHIVED),
    );
  }

  return query(
    rosRef,
    where(ROS_FIELDS.dealerId, "==", session.dealerId),
    where(ROS_FIELDS.status, "!=", ROS_STATUS.ARCHIVED),
  );
}

async function getROForWrite(roId, session, options = {}) {
  const roRef = doc(db, ROS_COLLECTION, roId);
  const snapshot = await getDoc(roRef);

  if (!snapshot.exists()) {
    return null;
  }

  const ro = snapshot.data();

  if (canAccessRO(ro, session, options)) {
    return ro;
  }

  // Shared tracker: current user is on the RO owner's share list
  if (session.role === ROLES.ADVISOR && ro.advisorId && session.companyId) {
    try {
      const shareSnap = await getDoc(
        doc(db, "roTrackerShares", ro.advisorId),
      );

      if (shareSnap.exists()) {
        const share = shareSnap.data() || {};
        const sharedIds = Array.isArray(share.sharedWithCompanyIds)
          ? share.sharedWithCompanyIds
          : [];

        if (share.active !== false && sharedIds.includes(session.companyId)) {
          return ro;
        }
      }
    } catch {
      // ignore and fall through to deny
    }
  }

  return null;
}

function canAccessRO(ro = {}, session = {}, options = {}) {
  if (!session?.dealerId) {
    return false;
  }

  if (ro[ROS_FIELDS.dealerId] !== session.dealerId) {
    return false;
  }

  if (options.skipAdvisorCheck) {
    return true;
  }

  if (canSeeDealerWideROs(session)) {
    return true;
  }

  if (session.role === ROLES.ADVISOR) {
    return ro[ROS_FIELDS.advisorId] === session.uid;
  }

  return true;
}

function canSeeDealerWideROs(session = {}) {
  return DEALER_WIDE_ROLES.includes(session.role);
}

function requireDealerSession() {
  const session = getSession();

  if (!session?.dealerId) {
    throw new Error("Missing dealer session");
  }

  return session;
}

function buildVinLast8(vin = "") {
  return String(vin).trim().slice(-8).toUpperCase();
}

function buildFollowupDueAtMs(archivedAtMs, delayDays, timeString) {
  const due = new Date(archivedAtMs);

  due.setDate(due.getDate() + delayDays);

  const [hours, minutes] = String(timeString || "10:00")
    .split(":")
    .map(Number);

  due.setHours(hours || 10);
  due.setMinutes(minutes || 0);
  due.setSeconds(0);
  due.setMilliseconds(0);

  return due.getTime();
}

function formatRoDateToday() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${mm}/${dd}/${d.getFullYear()}`;
}