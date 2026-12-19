// public/js/shared/app-header.js

import { logoutUser } from "/js/services/firebase/auth-service.js";
import { clearSession, getSession } from "/js/core/session.js";

import {
  getCurrentDeviceNotificationPreferences,
  getCurrentNotificationStatus,
  unregisterCurrentDeviceForNotifications,
  updateCurrentDeviceNotificationPreferences,
} from "/js/services/firebase/messaging-service.js";

import { getDueFollowUpCount } from "/js/services/firestore/ros-service.js";
import { MODULE_CONFIG } from "/js/config/modules.js";
import { canAccessModule } from "/js/core/session.js";
import {
  initPickupRequestPanel,
  openPickupSearch,
} from "/js/modules/pickup-request/pickup-request-panel.js";
import { initMessageFloat, setMessageCountListener, openMessageFloat } from "/js/modules/message/message-float.js";

let unsubscribeHeaderFollowUps = null;

export function renderAppHeader(options = {}) {
  const viewport = document.querySelector('meta[name="viewport"]');

  if (viewport && !String(viewport.content || "").includes("viewport-fit=cover")) {
    viewport.content = `${viewport.content}, viewport-fit=cover`;
  }

  const { showHome = true, platformMode = false } = options;

  const session = getSession();

  const dealerName = platformMode
    ? "DEXP Platform"
    : session?.dealerName ||
    session?.dealer?.name ||
    session?.dealerId ||
    "Dealer";

  const userName = session?.displayName || session?.email || "";

  const roleMap = {
    advisor: "Advisor",
    admin: "Admin",
    "platform-admin": "Platform Admin",
    manager: "Manager",
    foreman: "Foreman",
    tech: "Technician",
    wash: "Wash",
    valet: "Valet",
    qc: "QC",
    booker: "Booker",
    loaner: "Loaner",
    staff: "Staff",
    pending: "Pending",
  };

  const roleLabel = platformMode
    ? "Owner Console"
    : roleMap[session?.role] || session?.role || "";

  const showFollowUpCounter =
    !platformMode && session?.role === "advisor" && Boolean(session?.uid);

  const showRequestPickup = showFollowUpCounter;

  const header = document.createElement("header");
  header.id = "appHeader";
  const ua = navigator.userAgent || "";
  const iphone = /iPhone|iPad/i.test(ua);
  const androidApp = /Android/i.test(ua);

  if (iphone) {
    header.style.paddingTop = "54px";
  } else if (androidApp) {
    header.style.paddingTop = "59px";
  }

  header.innerHTML = `
    <div class="app-header-left">

      <button
        id="dexpLogoButton"
        type="button"
        class="app-logo-button"
      >
        <img
          src="/assets/dexp-header-logo-blue.png"
          alt="DEXP"
          class="app-header-logo-image"
        />
      </button>

      <div class="app-header-divider">|</div>

      <div class="app-header-info">
        <h1>${dealerName}</h1>
        <p>${userName}${roleLabel ? ` • ${roleLabel}` : ""}</p>
      </div>

    </div>

    <div id="headerShortcuts" class="header-shortcuts" style="display:none;"></div>

    <nav class="app-header-nav">

      ${showHome
      ? `
            <button
              id="homeButton"
              type="button"
            >
              Home
            </button>
          `
      : ""
    }

      <button
        id="refreshAppButton"
        type="button"
        title="Reload this page and pull the latest files"
      >
        Refresh
      </button>

      ${showFollowUpCounter
      ? `
            <button
              id="roReminderCounterButton"
              type="button"
              title="Due RO follow-ups"
            >
              Follow Ups
              (<span id="roReminderCounter">0</span>)
            </button>
          `
      : ""
    }

      ${showRequestPickup
      ? `
            <button
              id="requestPickupButton"
              type="button"
              title="Request a customer pickup"
            >
              Request Pickup
            </button>
          `
      : ""
    }

      <button
        id="headerAlertsButton"
        type="button"
        title="Shop alerts"
        style="display:none"
      >
        Alerts
        (<span id="headerAlertsCount">0</span>)
      </button>

      <button
        id="notificationStatusButton"
        type="button"
        title="Checking notification status..."
      >
        Notifications
      </button>

      <button
        id="logoutButton"
        type="button"
      >
        Sign Out
      </button>

    </nav>
  `;

  const existingHeader = document.getElementById("appHeader");

  if (existingHeader) {
    existingHeader.replaceWith(header);
  } else {
    document.body.prepend(header);
  }

  // Desktop header shortcuts
  const isDesktop = window.innerWidth >= 900 && !iphone && !androidApp;
  if (isDesktop && !platformMode && session) {
    const shortcutsEl = document.getElementById("headerShortcuts");
    if (shortcutsEl) {
      shortcutsEl.style.display = "flex";
      renderHeaderShortcuts(shortcutsEl, session);
    }

    // Add customize button
    const nav = header.querySelector(".app-header-nav");
    if (nav) {
      const customizeBtn = document.createElement("button");
      customizeBtn.type = "button";
      customizeBtn.textContent = "Customize";
      customizeBtn.title = "Pin modules to the header";
      customizeBtn.addEventListener("click", () => openHeaderShortcutsPicker(session));
      nav.insertBefore(customizeBtn, nav.firstChild);
    }
  }

  // Message button on every screen
  const nav = header.querySelector(".app-header-nav");
  if (nav && !platformMode && session) {
    const messageBtn = document.createElement("button");
    messageBtn.type = "button";
    messageBtn.id = "headerMessageButton";
    messageBtn.innerHTML = `Message <span id="headerMessageBadge" style="display:none;background:#c00;color:#fff;border-radius:10px;padding:1px 6px;font-size:11px;margin-left:4px;"></span>`;
    messageBtn.title = "Send an internal message";
    messageBtn.addEventListener("click", () => {
      openMessageFloat();
    });
    const first = nav.firstElementChild;
    if (first) {
      nav.insertBefore(messageBtn, first);
    } else {
      nav.appendChild(messageBtn);
    }

    setMessageCountListener((count) => {
      const badge = document.getElementById("headerMessageBadge");
      if (!badge) return;
      if (count > 0) {
        badge.textContent = count;
        badge.style.display = "inline";
        messageBtn.style.background = "#c00";
        messageBtn.style.color = "#fff";
      } else {
        badge.style.display = "none";
        messageBtn.style.background = "";
        messageBtn.style.color = "";
      }
    });
  }

  function renderHeaderShortcuts(container, session) {
    const key = `dexp_header_shortcuts_${session.uid || "local"}`;
    let keys = [];
    try {
      keys = JSON.parse(localStorage.getItem(key) || "[]");
    } catch {}
    keys = Array.isArray(keys) ? keys : [];

    const available = Object.entries(MODULE_CONFIG)
      .filter(([mod]) => canAccessModule(mod))
      .map(([mod, cfg]) => ({ key: mod, label: cfg.label, route: cfg.route }));

    if (canAccessModule("advisor")) {
      available.push({
        key: "advisor-wash-queue",
        label: "Wash Queue",
        route: "/pages/advisor/wash-queue.html",
      });
    }

    const selected = keys
      .map((k) => available.find((m) => m.key === k))
      .filter(Boolean);

    container.innerHTML = selected
      .map(
        (m) =>
          `<button type="button" class="header-shortcut-btn" data-route="${m.route}">${m.label}</button>`,
      )
      .join("");

    container.querySelectorAll(".header-shortcut-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.location.href = btn.dataset.route;
      });
    });
  }

  function openHeaderShortcutsPicker(session) {
    const key = `dexp_header_shortcuts_${session.uid || "local"}`;
    let current = [];
    try {
      current = JSON.parse(localStorage.getItem(key) || "[]");
    } catch {}
    const selected = new Set(Array.isArray(current) ? current : []);

    const available = Object.entries(MODULE_CONFIG)
      .filter(([mod]) => canAccessModule(mod))
      .map(([mod, cfg]) => ({ key: mod, label: cfg.label }));

    if (canAccessModule("advisor")) {
      available.push({
        key: "advisor-wash-queue",
        label: "Wash Queue",
      });
    }

    const box = document.createElement("div");
    box.style.cssText =
      "position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:9999;display:flex;align-items:center;justify-content:center;";
    box.innerHTML = `
      <div style="background:#fff;padding:20px;border-radius:8px;min-width:280px;max-height:80vh;overflow:auto;">
        <h3 style="margin-top:0">Pin to header</h3>
        <p style="font-size:13px;color:#555;margin-top:0">Only the ones you check will appear.</p>
        ${available
          .map(
            (m) => `
          <label style="display:block;margin:6px 0;">
            <input type="checkbox" value="${m.key}" ${selected.has(m.key) ? "checked" : ""}>
            ${m.label}
          </label>`,
          )
          .join("")}
        <div style="margin-top:16px;">
          <button id="hdrShortSave" type="button">Save</button>
          <button id="hdrShortCancel" type="button" style="margin-left:8px;">Cancel</button>
        </div>
      </div>
    `;
    document.body.appendChild(box);

    box.querySelector("#hdrShortCancel").onclick = () => box.remove();
    box.querySelector("#hdrShortSave").onclick = () => {
      const keys = [...box.querySelectorAll("input:checked")].map((el) => el.value);
      localStorage.setItem(key, JSON.stringify(keys));
      box.remove();
      const el = document.getElementById("headerShortcuts");
      if (el) renderHeaderShortcuts(el, session);
    };
  }

  ensureNotificationSettingsStyles();

  const existingNotificationPanel = document.getElementById(
    "dexpNotificationSettingsPanel",
  );

  if (existingNotificationPanel) {
    existingNotificationPanel.remove();
  }

  const dexpLogoButton = document.getElementById("dexpLogoButton");

  if (dexpLogoButton) {
    dexpLogoButton.addEventListener("click", () => {
      if (platformMode) {
        window.location.href = "/pages/platform-admin/platform-admin.html";

        return;
      }

      window.location.href = "/pages/dashboard/index.html";
    });
  }

  const homeButton = document.getElementById("homeButton");

  if (homeButton) {
    homeButton.addEventListener("click", () => {
      if (platformMode) {
        window.location.href = "/pages/platform-admin/platform-admin.html";

        return;
      }

      window.location.href = "/pages/dashboard/index.html";
    });
  }

  document.getElementById("refreshAppButton")?.addEventListener("click", () => {
    hardRefreshApp();
  });

  const roReminderCounterButton = document.getElementById(
    "roReminderCounterButton",
  );

  const roReminderCounter = document.getElementById("roReminderCounter");

  if (roReminderCounterButton) {
    roReminderCounterButton.addEventListener("click", () => {
      window.location.href = "/pages/ro-followup/index.html";
    });
  }

  if (unsubscribeHeaderFollowUps) {
    unsubscribeHeaderFollowUps();
    unsubscribeHeaderFollowUps = null;
  }

  if (showFollowUpCounter && roReminderCounterButton && roReminderCounter) {
    loadFollowUpCountOnce(session.uid, roReminderCounter, roReminderCounterButton);
  }

  async function loadFollowUpCountOnce(advisorId, counterEl, buttonEl) {
  const today = new Date().toLocaleDateString("en-CA");
  const dayKey = "dexp_followup_count_day";
  const countKey = "dexp_followup_count";

  if (localStorage.getItem(dayKey) === today) {
    const cached = Number(localStorage.getItem(countKey) || 0);
    counterEl.textContent = String(cached);
    buttonEl.title = cached === 1 ? "1 due RO follow-up" : `${cached} due RO follow-ups`;
    return;
  }

  try {
    const count = await getDueFollowUpCount(advisorId);
    localStorage.setItem(dayKey, today);
    localStorage.setItem(countKey, String(count));
    counterEl.textContent = String(count);
    buttonEl.title = count === 1 ? "1 due RO follow-up" : `${count} due RO follow-ups`;
  } catch (error) {
    console.error("Follow-up count failed:", error);
  }
}

  const notificationStatusButton = document.getElementById(
    "notificationStatusButton",
  );

  async function refreshNotificationButton() {
    if (!notificationStatusButton) {
      return;
    }

    const status = await getCurrentNotificationStatus();

    notificationStatusButton.textContent = status.label;

    notificationStatusButton.title = status.title;
  }

  if (notificationStatusButton) {
    refreshNotificationButton();

    notificationStatusButton.addEventListener("click", async () => {
      try {
        await toggleNotificationSettingsPanel(
          notificationStatusButton,
          refreshNotificationButton,
        );
      } catch (error) {
        console.error("Could not open notification settings:", error);

        alert("Could not open notification settings on this device.");
      }
    });
  }

  if (showRequestPickup) {
    initPickupRequestPanel();
    document.getElementById("requestPickupButton")?.addEventListener("click", () => {
      openPickupSearch();
    });
  }

  const logoutButton = document.getElementById("logoutButton");

  if (logoutButton) {
    logoutButton.addEventListener("click", async () => {
      const logoutDealerId = platformMode ? "" : session?.dealerId || "";

      if (logoutDealerId) {
        sessionStorage.setItem("dexp_last_dealer_id", logoutDealerId);

        localStorage.setItem("dexp_last_dealer_id", logoutDealerId);
      }

      if (unsubscribeHeaderFollowUps) {
        unsubscribeHeaderFollowUps();
        unsubscribeHeaderFollowUps = null;
      }

      try {
        await unregisterCurrentDeviceForNotifications();
      } catch (error) {
        console.error("Could not unregister this device before logout.", error);

        // Non-blocking, but visible so device cleanup issues are noticed
        alert(
          "Signed out, but this device could not be fully removed from notification list.\n\nIt may still receive alerts until cleaned up.",
        );
      }

      clearSession();

      sessionStorage.removeItem("dexp_platform_selected_dealer");

      await logoutUser();

      if (platformMode) {
        window.location.href = "/pages/auth/platform-login.html";

        return;
      }

      if (logoutDealerId) {
        window.location.href = `/pages/auth/login.html?dealerId=${encodeURIComponent(
          logoutDealerId,
        )}`;

        return;
      }

      window.location.href = "/pages/auth/login.html";
    });
  }

  initMessageFloat();
}

async function toggleNotificationSettingsPanel(
  anchorButton,
  refreshNotificationButton,
) {
  const existingPanel = document.getElementById(
    "dexpNotificationSettingsPanel",
  );

  if (existingPanel) {
    existingPanel.remove();
    return;
  }

  const preferences = await getCurrentDeviceNotificationPreferences();

  const panel = document.createElement("div");

  panel.id = "dexpNotificationSettingsPanel";
  panel.className = "dexp-notification-settings-panel";

  panel.innerHTML = `
    <div class="dexp-notification-settings-title">
      This Device
    </div>

    <label class="dexp-notification-setting-row">
      <span>Notifications</span>

      <input
        id="deviceNotificationsEnabled"
        type="checkbox"
        ${preferences.notificationsEnabled ? "checked" : ""}
      />
    </label>

    <label class="dexp-notification-setting-row">
      <span>Sound</span>

      <input
        id="deviceSoundEnabled"
        type="checkbox"
        ${preferences.soundEnabled ? "checked" : ""}
      />
    </label>

    <label class="dexp-notification-setting-row">
      <span>Vibration</span>

      <input
        id="deviceVibrationEnabled"
        type="checkbox"
        ${preferences.vibrationEnabled ? "checked" : ""}
      />
    </label>

    <div
      id="deviceNotificationSettingsMessage"
      class="dexp-notification-settings-message"
    ></div>
  `;

  document.body.appendChild(panel);

  positionNotificationSettingsPanel(panel, anchorButton);

  const notificationsInput = document.getElementById(
    "deviceNotificationsEnabled",
  );

  const soundInput = document.getElementById("deviceSoundEnabled");

  const vibrationInput = document.getElementById("deviceVibrationEnabled");

  const message = document.getElementById("deviceNotificationSettingsMessage");

  function updateDependentControls() {
    const notificationsEnabled = Boolean(notificationsInput.checked);

    soundInput.disabled = !notificationsEnabled;

    vibrationInput.disabled = !notificationsEnabled;
  }

  async function saveSettings() {
    notificationsInput.disabled = true;
    soundInput.disabled = true;
    vibrationInput.disabled = true;

    message.textContent = "Saving...";

    try {
      const savedPreferences = await updateCurrentDeviceNotificationPreferences(
        {
          notificationsEnabled: notificationsInput.checked,

          soundEnabled: soundInput.checked,

          vibrationEnabled: vibrationInput.checked,
        },
      );

      notificationsInput.checked = savedPreferences.notificationsEnabled;

      soundInput.checked = savedPreferences.soundEnabled;

      vibrationInput.checked = savedPreferences.vibrationEnabled;

      message.textContent = "Saved for this device.";

      await refreshNotificationButton();
    } catch (error) {
      console.error("Could not save notification preferences:", error);

      message.textContent = "Could not save settings.";
    } finally {
      notificationsInput.disabled = false;

      updateDependentControls();
    }
  }

  notificationsInput.addEventListener("change", async () => {
    updateDependentControls();
    await saveSettings();
  });

  soundInput.addEventListener("change", saveSettings);

  vibrationInput.addEventListener("change", saveSettings);

  updateDependentControls();

  setTimeout(() => {
    document.addEventListener("click", function closeNotificationPanel(event) {
      if (panel.contains(event.target) || anchorButton.contains(event.target)) {
        return;
      }

      panel.remove();

      document.removeEventListener("click", closeNotificationPanel);
    });
  }, 0);
}

function positionNotificationSettingsPanel(panel, anchorButton) {
  const buttonRect = anchorButton.getBoundingClientRect();

  panel.style.top = `${Math.round(buttonRect.bottom + 8)}px`;

  panel.style.right = `${Math.max(
    12,
    Math.round(window.innerWidth - buttonRect.right),
  )}px`;
}

async function hardRefreshApp() {
  try {
    if ("serviceWorker" in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((item) => item.unregister()));
    }

    if ("caches" in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((key) => window.caches.delete(key)));
    }
  } catch (error) {
    console.warn("Could not clear cached files before refresh.", error);
  }

  const url = new URL(window.location.href);
  url.searchParams.set("_r", String(Date.now()));
  window.location.replace(url.toString());
}

function ensureNotificationSettingsStyles() {
  if (document.getElementById("dexpNotificationSettingsStyles")) {
    return;
  }

  const style = document.createElement("style");

  style.id = "dexpNotificationSettingsStyles";

  style.textContent = `
    .dexp-notification-settings-panel {
      position: fixed;
      z-index: 10000;
      width: 260px;
      padding: 14px;
      border: 1px solid #cfd6df;
      border-radius: 10px;
      background: #ffffff;
      box-shadow:
        0 12px 28px rgba(0, 0, 0, 0.18);
    }

    .dexp-notification-settings-title {
      margin-bottom: 10px;
      font-weight: 700;
    }

    .dexp-notification-setting-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 18px;
      padding: 9px 0;
      border-top: 1px solid #edf0f3;
    }

    .dexp-notification-setting-row:first-of-type {
      border-top: 0;
    }

    .dexp-notification-setting-row input {
      width: 20px;
      height: 20px;
    }

    .dexp-notification-setting-row input:disabled {
      opacity: 0.45;
    }

    .dexp-notification-settings-message {
      min-height: 18px;
      margin-top: 8px;
      font-size: 12px;
      color: #4c5968;
    }

    .header-shortcuts {
      display: flex;
      align-items: center;
      gap: 6px;
      margin-right: 12px;
    }

    .header-shortcut-btn {
      padding: 6px 10px;
      font-size: 13px;
      border: 1px solid #d0d5dd;
      border-radius: 6px;
      background: #fff;
      cursor: pointer;
    }

    .header-shortcut-btn:hover {
      background: #f5f7fa;
    }
.header-shortcut-btn {
  padding: 6px 10px;
  font-size: 13px;
  border: 1px solid #d0d5dd;
  border-radius: 6px;
  background: #fff;
  color: #1a1a1a;          /* force dark text */
  cursor: pointer;
}

.header-shortcut-btn:hover {
  background: #f5f7fa;
  color: #1a1a1a;
}

  `;

  document.head.appendChild(style);
}
