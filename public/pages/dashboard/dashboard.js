// public/pages/dashboard/dashboard.js

import { canAccessModule, getSession } from "/js/core/session.js";

import { renderAppHeader } from "/js/shared/app-header.js";
import { MODULE_CONFIG } from "/js/config/modules.js";

import { navigateTo, protectRoute } from "/js/core/router.js";
import { db } from "/js/services/firebase/firestore.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

protectRoute();

let dashboardReady = false;

const welcomeText = document.getElementById("welcomeText");

const modulesContainer = document.getElementById("modulesContainer");

window.addEventListener("dexp-session-ready", () => {
  initializeDashboard();
});

// In case the event already fired (or session was reused from localStorage)
if (getSession()) {
  initializeDashboard();
}

function initializeDashboard() {
  if (dashboardReady) return;
  dashboardReady = true;

  const session = getSession();

  if (!session) {
    return;
  }

  renderAppHeader({
    title: "DEXP",
    showHome: false,
  });

  renderDealerWorkspaceBanner(session);

  renderWelcome(session);
  renderModules();
  addTeamLeaderTile(session);
  if (session.role === "platform-admin" || session.role === "admin") {
    addVinScanTestTile();
  }
}

function renderDealerWorkspaceBanner(session) {
  if (session.role !== "platform-admin") {
    return;
  }

  const selectedDealer = sessionStorage.getItem(
    "dexp_platform_selected_dealer",
  );

  if (!selectedDealer) {
    return;
  }

  const banner = document.createElement("div");

  banner.className = "dealer-workspace-banner";

  banner.innerHTML = `
    <div>
      Viewing Dealer:
      <strong>${session.dealerName}</strong>
    </div>

    <button
      id="exitDealerButton"
      type="button"
      class="small-button"
    >
      Exit Dealer
    </button>
  `;

  document.getElementById("dashboardContent").prepend(banner);

  document.getElementById("exitDealerButton").addEventListener("click", () => {
    sessionStorage.removeItem("dexp_platform_selected_dealer");

    window.location.href = "/pages/platform-admin/platform-admin.html";
  });
}

function renderWelcome(session) {
  const dealer = session.dealerName || session.dealerId || "";

  welcomeText.textContent = dealer ? dealer : "";
}

function renderModules() {
  modulesContainer.innerHTML = "";

  const loanerKeys = [
    "loaner-fleet",
    "loaner-returns",
    "loaner-wash",
    "loaner-files",
  ];
  const hasAnyLoaner = loanerKeys.some((key) => canAccessModule(key));

  if (hasAnyLoaner) {
    const landing = getLoanerLanding();
    const loanerBtn = document.createElement("button");
    loanerBtn.className = "dashboard-module-button";
    loanerBtn.innerHTML = `<div>Loaners</div>`;
    loanerBtn.addEventListener("click", () => {
      navigateTo(landing);
    });
    modulesContainer.appendChild(loanerBtn);
  }

  Object.entries(MODULE_CONFIG).forEach(([moduleKey, config]) => {
    if (loanerKeys.includes(moduleKey)) {
      return;
    }
    if (!canAccessModule(moduleKey)) {
      return;
    }

    const button = document.createElement("button");

    button.className = "dashboard-module-button";

    button.innerHTML = `
      <div>${config.label}</div>
    `;

    button.addEventListener("click", () => {
      navigateTo(config.route);
    });

    modulesContainer.appendChild(button);
  });

}

function getLoanerLanding() {
  const session = getSession();
  const choice = String(session?.profile?.loanerLanding || "returns");
  const routes = {
    returns: "/pages/loaner-returns/loaner-returns.html",
    fleet: "/pages/loaner-fleet/loaner-fleet.html",
    files: "/pages/loaner-fleet/loaner-files.html",
    manage: "/pages/loaner-fleet/loaner-manage.html",
    wash: "/pages/loaner-wash/loaner-wash.html",
  };
  return routes[choice] || routes.returns;
}

async function addTeamLeaderTile(session) {
  if (!session?.uid) return;
  const snap = await getDoc(doc(db, "users", session.uid));
  const seat = snap.exists() ? snap.data()?.shopLevel : session.profile?.shopLevel;
  if (seat !== "team_leader") return;
  const button = document.createElement("button");
  button.className = "dashboard-module-button";
  button.innerHTML = `<div>Team leader</div>`;
  button.addEventListener("click", () => {
    navigateTo("/pages/team-leader/team-leader.html");
  });
  modulesContainer.appendChild(button);
}

function addVinScanTestTile() {
  const button = document.createElement("button");
  button.className = "dashboard-module-button";
  button.innerHTML = `<div>VIN Scan Test</div>`;
  button.addEventListener("click", () => {
    navigateTo("/pages/vin-scan-test/vin-scan-test.html");
  });
  modulesContainer.appendChild(button);
}
