// public/js/services/firestore/estimate-service.js

import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db } from "/js/services/firebase/firestore.js";
import { getSession } from "/js/core/session.js";

const COLLECTION = "estimates";

export async function saveEstimateDraft(estimate = {}) {
  const session = getSession();
  if (!session?.dealerId) throw new Error("Missing dealer session.");

  const dealerSnap = await getDoc(doc(db, "dealers", session.dealerId));
  const dealer = dealerSnap.data() || {};
  const validityDays = Math.max(1, Number(dealer.estimateValidityDays || 30));

  // Next sequential estimate number (starts at 1 → "01")
  let nextNumber = Math.max(1, Number(dealer.nextEstimateNumber || 1));
  let estimateNo = estimate.estimateNo || "";
  if (!estimateNo || estimateNo === "New") {
    estimateNo = `E-${String(nextNumber).padStart(2, "0")}`;
    // Advance the counter for the next estimate
    await setDoc(
      doc(db, "dealers", session.dealerId),
      { nextEstimateNumber: nextNumber + 1 },
      { merge: true }
    );
  }

  const id = estimate.id || `est-${Date.now()}`;
  const ref = doc(db, COLLECTION, id);
  const existing = await getDoc(ref);
  const before = existing.exists() ? existing.data() : null;

  const now = Date.now();
  let revision = before ? Number(before.revision || 1) : 1;
  if (before) {
    const changed =
      JSON.stringify(before.jobs || []) !== JSON.stringify(estimate.jobs || []) ||
      (before.customerName || "") !== (estimate.customerName || "") ||
      (before.customerPhone || "") !== (estimate.customerPhone || "") ||
      (before.customerEmail || "") !== (estimate.customerEmail || "") ||
      (before.vin || "") !== (estimate.vin || "") ||
      (before.roNumber || "") !== (estimate.roNumber || "") ||
      Number(before.subtotal || 0) !== Number(estimate.subtotal || 0) ||
      Number(before.grandTotal || 0) !== Number(estimate.grandTotal || 0);
    if (changed) revision = Number(before.revision || 1) + 1;
  }

  if (before) {
    const changed =
      JSON.stringify(before.jobs || []) !== JSON.stringify(estimate.jobs || []) ||
      (before.customerName || "") !== (estimate.customerName || "") ||
      (before.customerPhone || "") !== (estimate.customerPhone || "") ||
      (before.customerEmail || "") !== (estimate.customerEmail || "") ||
      (before.vin || "") !== (estimate.vin || "") ||
      (before.roNumber || "") !== (estimate.roNumber || "") ||
      Number(before.subtotal || 0) !== Number(estimate.subtotal || 0) ||
      Number(before.grandTotal || 0) !== Number(estimate.grandTotal || 0);

    if (changed) {
      const revRef = doc(db, COLLECTION, id, "revisions", String(before.revision || 1));
      await setDoc(revRef, {
        ...before,
        savedAtMs: now,
        updatedByName: before.updatedByName || before.advisorName || "",
      });
    }
  }

  const data = {
    id,
    dealerId: session.dealerId,
    status: "draft",
    customerName: estimate.customerName || "",
    customerPhone: estimate.customerPhone || "",
    customerEmail: estimate.customerEmail || "",
    vin: estimate.vin || "",
    roNumber: estimate.roNumber || "",
    estimateNo,
    advisorId: before?.advisorId || session.uid || "",
    advisorName: before?.advisorName || session.displayName || session.email || "",
    jobs: estimate.jobs || [],
    showPartNumbers: estimate.showPartNumbers !== false,
    showLaborDetail: estimate.showLaborDetail !== false,
    subtotal: Number(estimate.subtotal || 0),
    grandTotal: Number(estimate.grandTotal || 0),
    validityDays,
    validUntilMs: now + validityDays * 24 * 60 * 60 * 1000,
    parentId: estimate.parentId || "",
    revision,
    createdAt: before?.createdAt || serverTimestamp(),
    createdBy: before?.createdBy || session.uid || "",
    updatedAt: serverTimestamp(),
    updatedBy: session.uid || "",
    updatedByName: session.displayName || session.email || "",
  };

  await setDoc(ref, data);
  return data;
}

export async function listEstimates() {
  const session = getSession();
  if (!session?.dealerId) return [];

  const q = query(
    collection(db, COLLECTION),
    where("dealerId", "==", session.dealerId),
  );
  const snapshot = await getDocs(q);
  return snapshot.docs
    .map((docSnap) => docSnap.data())
    .sort((a, b) => Number(b.updatedAt?.seconds || b.validUntilMs || 0) - Number(a.updatedAt?.seconds || a.validUntilMs || 0));
}

export async function getEstimate(id) {
  if (!id) return null;
  const snapshot = await getDoc(doc(db, COLLECTION, id));
  return snapshot.exists() ? snapshot.data() : null;
}

export async function listRevisions(estimateId) {
  if (!estimateId) return [];
  const snap = await getDocs(collection(db, COLLECTION, estimateId, "revisions"));
  return snap.docs
    .map((d) => d.data())
    .sort((a, b) => Number(b.revision || 0) - Number(a.revision || 0));
}

export async function deleteEstimate(id) {
  if (!id) return;
  const session = getSession();
  if (!session?.dealerId) throw new Error("Missing dealer session.");

  const ref = doc(db, COLLECTION, id);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  if (snap.data()?.dealerId !== session.dealerId) {
    throw new Error("Not your dealer.");
  }

  const revs = await getDocs(collection(db, COLLECTION, id, "revisions"));
  for (const rev of revs.docs) {
    await deleteDoc(rev.ref);
  }

  await deleteDoc(ref);
}