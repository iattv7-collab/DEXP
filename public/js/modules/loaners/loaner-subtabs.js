// public/js/modules/loaners/loaner-subtabs.js

import { getSession, hasAssignedModule } from "/js/core/session.js";

export function showLoanerFilesTab() {
  const session = getSession();
  const role = session?.role || "";
  const isAdmin = role === "admin" || role === "platform-admin";

  const tabs = [
    ["loanerFleetTab", "loaner-fleet"],
    ["loanerReturnsTab", "loaner-returns"],
    ["loanerCheckoutTab", "loaner"],
    ["loanerWashTab", "loaner-wash"],
    ["loanerManageTab", "loaner-fleet"],
    ["loanerFilesTab", "loaner-files"],
  ];

  const hasAnyLoaner =
    isAdmin ||
    hasAssignedModule("loaner-fleet") ||
    hasAssignedModule("loaner-returns") ||
    hasAssignedModule("loaner-wash") ||
    hasAssignedModule("loaner-files");

  tabs.forEach(([id, moduleKey]) => {
    const tab = document.getElementById(id);

    if (!tab) return;

    const show =
      moduleKey === "loaner"
        ? hasAnyLoaner
        : isAdmin || hasAssignedModule(moduleKey);

    tab.style.display = show ? "" : "none";
  });
}

import { db } from "/js/services/firebase/firestore.js";
import { doc, updateDoc } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

export function addLoanerStartPicker() {
  const session = getSession();
  if (!session?.uid) return;

  const host = document.querySelector(".subtabs");
  if (!host || document.getElementById("loanerStartSelect")) return;

  const wrap = document.createElement("label");
  wrap.style.cssText = "margin-left:auto; font-size:13px; display:flex; align-items:center; gap:6px;";
  wrap.innerHTML = `Start page
    <select id="loanerStartSelect" style="font-size:13px; padding:4px 6px;">
      <option value="returns">Returns</option>
      <option value="fleet">Fleet</option>
      <option value="files">Files</option>
      <option value="manage">Manage Fleet</option>
      <option value="wash">Wash Queue</option>
    </select>`;
  host.appendChild(wrap);

  const select = document.getElementById("loanerStartSelect");
  select.value = session.profile?.loanerLanding || "returns";

  select.addEventListener("change", async () => {
    const value = select.value;
    try {
      await updateDoc(doc(db, "users", session.uid), {
        loanerLanding: value,
      });
      if (session.profile) session.profile.loanerLanding = value;
      localStorage.setItem("dexp_session", JSON.stringify(session));
    } catch (err) {
      console.error(err);
    }
  });
}