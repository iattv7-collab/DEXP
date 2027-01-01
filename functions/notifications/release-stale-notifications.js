// functions/notifications/release-stale-notifications.js
// Releases stale opened notifications and processes waiter reminders.
// This is a direct move from functions/index.js with no workflow changes.

const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");

const admin = require("firebase-admin");

const releaseStaleNotifications = onSchedule(
  {
    schedule: "every 1 minutes",
    timeZone: "America/New_York",
  },
  async () => {
    const firestore = admin.firestore();
    const now = Date.now();
    const staleCutoff = now - 5 * 60 * 1000;

    // =========================
    // RELEASE STALE NOTIFICATIONS
    // =========================

    const staleSnapshot = await firestore
      .collection("notificationRequests")
      .where("status", "==", "active")
      .get();

    const inProgressSnapshot = await firestore
      .collection("notificationRequests")
      .where("status", "==", "in_progress")
      .get();

    const staleDocs = [];

    function collectStale(snapshot) {
      snapshot.forEach((docSnap) => {
        const notification = docSnap.data() || {};

        if (!notification.openedBy || !notification.openedAtMs) {
          return;
        }

        if (notification.openedAtMs > staleCutoff) {
          return;
        }

        staleDocs.push(docSnap);
      });
    }

    collectStale(staleSnapshot);
    collectStale(inProgressSnapshot);

    let releasedRequests = 0;

    for (const docSnap of staleDocs) {
      await docSnap.ref.update({
        status: "active",
        openedBy: "",
        openedByName: "",
        openedAtMs: null,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAtMs: now,
      });

      const requestSnapshot = await firestore
        .collection("requests")
        .where("notificationRequestId", "==", docSnap.id)
        .limit(5)
        .get();

      for (const requestDoc of requestSnapshot.docs) {
        const request = requestDoc.data() || {};

        if (request.status !== "in_progress") {
          continue;
        }

        await requestDoc.ref.update({
          status: "active",
          startedAt: null,
          startedAtMs: null,
          startedBy: "",
          startedByName: "",
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAtMs: now,
          history: admin.firestore.FieldValue.arrayUnion({
            action: "Released",
            by: "stale-timeout",
            at: now,
          }),
        });

        releasedRequests += 1;

        if (!request.roId) {
          continue;
        }

        const roRef = firestore.collection("ros").doc(request.roId);
        const roSnap = await roRef.get();

        if (!roSnap.exists) {
          continue;
        }

        const ro = roSnap.data() || {};
        const roRequestId = String(ro.activeRequestId || "");

        if (roRequestId && roRequestId !== requestDoc.id) {
          continue;
        }

        await roRef.update({
          activeRequestStatus: "active",
          activeRequestStartedAtMs: null,
          activeRequestStartedByUid: "",
          activeRequestStartedByName: "",
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }
    }

    console.log(
      `Released ${staleDocs.length} stale notifications and ${releasedRequests} requests.`,
    );

    // =========================
    // PROCESS WAITER REMINDERS
    // =========================

    const dueWaitersSnapshot =
      await firestore
        .collection("ros")
        .where(
          "waiterNextReminderAtMs",
          "<=",
          now,
        )
        .limit(100)
        .get();

    let waiterNotificationsCreated = 0;

    for (
      const waiterDoc of
      dueWaitersSnapshot.docs
    ) {
      const created =
        await firestore.runTransaction(
          async (transaction) => {
            const currentSnapshot =
              await transaction.get(
                waiterDoc.ref,
              );

            if (
              !currentSnapshot.exists
            ) {
              return false;
            }

            const ro =
              currentSnapshot.data();

            const isWaiter = Boolean(
              ro.isWaiter ||
              ro.customerWaiting,
            );

            const readyCalled = Boolean(
              ro.readyCalled ||
              String(
                ro.status || "",
              ).toLowerCase() ===
                "ready called",
            );

            const archived =
              String(
                ro.status || "",
              ).toLowerCase() ===
              "archived";

            const scheduledReminderAtMs =
              Number(
                ro.waiterNextReminderAtMs ||
                  0,
              );

            if (
              !isWaiter ||
              readyCalled ||
              archived ||
              !scheduledReminderAtMs ||
              scheduledReminderAtMs > now
            ) {
              return false;
            }

            const advisorId = String(
              ro.advisorId || "",
            ).trim();

            const dealerId = String(
              ro.dealerId || "",
            ).trim();

            if (
              !advisorId ||
              !dealerId
            ) {
              console.warn(
                `Waiter reminder skipped for RO ${currentSnapshot.id}: missing advisorId or dealerId.`,
              );

              return false;
            }

            const notificationId =
              `waiter-${currentSnapshot.id}`;

            const notificationRef =
              firestore
                .collection(
                  "notificationRequests",
                )
                .doc(notificationId);

            const roNumber =
              String(
                ro.roNumber || "",
              );

            const tagNumber =
              String(
                ro.tagNumber || "",
              );

            transaction.set(
              notificationRef,
              {
                id: notificationId,
                dealerId,

                module: "ro-tracker",
                eventType:
                  "waiter_alert",

                title:
                  "Waiter Follow-Up Due",

                message:
                  buildWaiterReminderMessage(
                    roNumber,
                    tagNumber,
                  ),

                status: "active",

                targetType: "user",
                targetUserId:
                  advisorId,

                targetUserName:
                  ro.advisorName || "",

                route:
                  "/pages/ro-tracker/index.html",

                routeParams: {
                  roId:
                    currentSnapshot.id,

                  roNumber,
                  tagNumber,
                },

                relatedRoId:
                  currentSnapshot.id,

                relatedRoNumber:
                  roNumber,

                relatedTagNumber:
                  tagNumber,

                openedBy: "",
                openedByName: "",
                openedAtMs: null,

                dismissedBy: {},

                createdAt:
                  admin.firestore
                    .FieldValue
                    .serverTimestamp(),

                createdAtMs: now,

                updatedAt:
                  admin.firestore
                    .FieldValue
                    .serverTimestamp(),

                updatedAtMs: now,
              },
              { merge: true },
            );

            let nextReminderAtMs =
              scheduledReminderAtMs +
              30 * 60 * 1000;

            // Skip missed intervals instead of creating
            // several old reminders.
            while (
              nextReminderAtMs <= now
            ) {
              nextReminderAtMs +=
                60 * 1000; // TEST: 1 minute
            }

            transaction.update(
              waiterDoc.ref,
              {
                waiterLastSentAtMs:
                  now,

                waiterReminderCount:
                  Number(
                    ro.waiterReminderCount ||
                      0,
                  ) + 1,

                waiterNextReminderAtMs:
                  nextReminderAtMs,

                updatedAt:
                  admin.firestore
                    .FieldValue
                    .serverTimestamp(),
              },
            );

            return true;
          },
        );

      if (created) {
        waiterNotificationsCreated += 1;
      }
    }

    await deleteStaleWaiterAlerts(firestore);

    console.log(
      `Created ${waiterNotificationsCreated} waiter notifications.`,
    );
  },
);

function buildWaiterReminderMessage(
  roNumber = "",
  tagNumber = "",
) {
  const identifiers = [];

  if (roNumber) {
    identifiers.push(
      `RO ${roNumber}`,
    );
  }

  if (tagNumber) {
    identifiers.push(
      `Tag ${tagNumber}`,
    );
  }

  if (!identifiers.length) {
    return "A customer is still marked as waiting.";
  }

  return `${identifiers.join(" · ")} is still marked as a waiter.`;
}

async function deleteStaleWaiterAlerts(firestore) {
  const snap = await firestore
    .collection("notificationRequests")
    .where("eventType", "==", "waiter_alert")
    .get();

  const roCache = new Map();

  async function stillWaiting(roId) {
    if (!roId) {
      return false;
    }

    if (roCache.has(roId)) {
      return roCache.get(roId);
    }

    const roSnap = await firestore.collection("ros").doc(roId).get();
    const ro = roSnap.exists ? roSnap.data() || {} : null;
    const status = String(ro?.status || "").toLowerCase();
    const waiting = Boolean(
      ro &&
        (ro.isWaiter || ro.customerWaiting) &&
        !ro.readyCalled &&
        status !== "ready called" &&
        status !== "archived",
    );

    roCache.set(roId, waiting);
    return waiting;
  }

  const newestByKey = new Map();

  snap.docs.forEach((docSnap) => {
    const data = docSnap.data() || {};
    const key = String(
      data.relatedRoId || data.relatedTagNumber || docSnap.id,
    );
    const at = Number(data.createdAtMs || 0);
    const current = newestByKey.get(key);

    if (!current || at >= current.at) {
      newestByKey.set(key, { id: docSnap.id, at });
    }
  });

  let deleted = 0;

  for (const docSnap of snap.docs) {
    const data = docSnap.data() || {};
    const roId = String(data.relatedRoId || "").trim();
    const waiting = await stillWaiting(roId);
    const key = String(roId || data.relatedTagNumber || docSnap.id);
    const keep = waiting && newestByKey.get(key)?.id === docSnap.id;

    if (!keep) {
      await docSnap.ref.delete();
      deleted += 1;
    }
  }

  console.log(`Deleted ${deleted} old waiter notifications.`);
}

module.exports = {
  releaseStaleNotifications,
};