// public/js/services/firestore/estimate-service.js

import {
  doc,
  getDoc,
  getDocs,
  setDoc,
  collection,
  query,
  where,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db } from "/js/services/firebase/firestore.js";
import { getSession } from "/js/core/session.js";

const COLLECTION = "estimates";
const VALID_DAYS = 30;

export async function saveEstimateDraft(estimate = {}) {
  const session = getSession();
  if (!session?.dealerId) throw new Error("Missing dealer session.");

  const id = estimate.id || `est-${Date.now()}`;
  const ref = doc(db, COLLECTION, id);
  const existing = await getDoc(ref);
  const before = existing.exists() ? existing.data() : null;

  if (before?.status === "finalized") {
    throw new Error("LOCKED");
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
    estimateNo: estimate.estimateNo || "",
    advisorId: session.uid || "",
    advisorName: session.displayName || session.email || "",
    jobs: estimate.jobs || [],
    subtotal: Number(estimate.subtotal || 0),
    grandTotal: Number(estimate.grandTotal || 0),
    validityDays: VALID_DAYS,
    parentId: estimate.parentId || "",
    revision: Number(estimate.revision || 1),
    createdAt: before?.createdAt || serverTimestamp(),
    createdBy: before?.createdBy || session.uid || "",
    updatedAt: serverTimestamp(),
    updatedBy: session.uid || "",
  };

  await setDoc(ref, data);
  return data;
}

export async function finalizeEstimate(estimate = {}) {
  const session = getSession();
  if (!session?.dealerId) throw new Error("Missing dealer session.");
  if (!estimate.id) throw new Error("Save a draft first.");

  const ref = doc(db, COLLECTION, estimate.id);
  const existing = await getDoc(ref);
  if (!existing.exists()) throw new Error("Save a draft first.");
  if (existing.data()?.status === "finalized") {
    throw new Error("This estimate is already locked.");
  }

  const now = Date.now();
  const data = {
    ...existing.data(),
    ...estimate,
    id: estimate.id,
    dealerId: session.dealerId,
    status: "finalized",
    validityDays: VALID_DAYS,
    finalizedAtMs: now,
    validUntilMs: now + VALID_DAYS * 24 * 60 * 60 * 1000,
    finalizedBy: session.uid || "",
    finalizedByName: session.displayName || session.email || "",
    updatedAt: serverTimestamp(),
    updatedBy: session.uid || "",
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
    .sort((a, b) => Number(b.finalizedAtMs || b.updatedAtMs || 0) - Number(a.finalizedAtMs || a.updatedAtMs || 0));
}

export async function getEstimate(id) {
  if (!id) return null;
  const snapshot = await getDoc(doc(db, COLLECTION, id));
  return snapshot.exists() ? snapshot.data() : null;
}