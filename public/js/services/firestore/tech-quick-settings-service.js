// public/js/services/firestore/tech-quick-settings-service.js
// Dealer setting: three lots for the simple Tech page (Park, Wash, Park Roof).

import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

import { db } from "/js/services/firebase/firestore.js";
import { getSession } from "/js/core/session.js";

export async function getTechQuickSettings() {
  const session = requireDealerSession();
  const dealerRef = doc(db, "dealers", session.dealerId);
  const snapshot = await getDoc(dealerRef);
  const dealer = snapshot.exists() ? snapshot.data() : {};
  return dealer?.settings?.techQuick || {};
}

export async function updateTechQuickSettings(settingsPatch = {}) {
  const session = requireDealerSession();
  const current = await getTechQuickSettings();
  const dealerRef = doc(db, "dealers", session.dealerId);

  await setDoc(
    dealerRef,
    {
      settings: {
        techQuick: {
          ...current,
          ...settingsPatch,
        },
      },
      updatedAt: serverTimestamp(),
    },
    { merge: true },
  );

  return {
    ...current,
    ...settingsPatch,
  };
}

function requireDealerSession() {
  const session = getSession();
  if (!session?.dealerId) {
    throw new Error("Missing dealer session.");
  }
  return session;
}