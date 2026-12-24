// public/pages/admin/estimate-settings.js

import { renderAppHeader } from "/js/shared/app-header.js";
import { protectRoute } from "/js/core/router.js";
import { getSession } from "/js/core/session.js";
import { db } from "/js/services/firebase/firestore.js";
import { doc, getDoc, setDoc } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

protectRoute();

const DEFAULT_LEGAL =
  "This is an estimate only, not a repair order or invoice. Prices and parts may change. Any warranty information is general and available on request. Full warranty terms and limitations appear only on the final invoice.";

const $ = (id) => document.getElementById(id);

document.addEventListener("DOMContentLoaded", async () => {
  renderAppHeader({ title: "Estimate Settings" });

  const session = getSession();
  if (!session?.dealerId) return;

  const settingsRef = doc(db, "dealers", session.dealerId);
  const snap = await getDoc(settingsRef);
  const data = snap.data() || {};

  $("dealerAddress").value = data.estimateDealerAddress || "";
  $("dealerPhone").value = data.estimateDealerPhone || "";
  $("validityDays").value = Number(data.estimateValidityDays || 30);
  $("shopSuppliesPercent").value = Number(data.estimateShopSuppliesPercent || 0);
  $("shopSuppliesMax").value = Number(data.estimateShopSuppliesMax || 0);
  $("taxPercent").value = Number(data.estimateTaxPercent || 0);
  $("warrantyStatement").value = data.estimateWarrantyStatement || "";
  $("legalFooter").value = data.estimateLegalFooter || DEFAULT_LEGAL;

  $("saveBtn").addEventListener("click", async () => {
    const days = Math.max(1, Number($("validityDays").value || 30));
    await setDoc(
      settingsRef,
      {
        estimateDealerAddress: $("dealerAddress").value.trim(),
        estimateDealerPhone: $("dealerPhone").value.trim(),
        estimateValidityDays: days,
        estimateShopSuppliesPercent: Math.max(0, Number($("shopSuppliesPercent").value || 0)),
        estimateShopSuppliesMax: Math.max(0, Number($("shopSuppliesMax").value || 0)),
        estimateTaxPercent: Math.max(0, Number($("taxPercent").value || 0)),
        estimateWarrantyStatement: $("warrantyStatement").value.trim(),
        estimateLegalFooter: $("legalFooter").value.trim() || DEFAULT_LEGAL,
      },
      { merge: true },
    );
    $("msg").textContent = "Saved.";
  });
});