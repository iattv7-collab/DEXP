// public/js/modules/message/message-float.js

import { getSession } from "/js/core/session.js";
import { createNotificationRequest, NOTIFICATION_TARGET_TYPE } from "/js/services/firestore/notification-requests-service.js";
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  setDoc,
  serverTimestamp,
  updateDoc,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db } from "/js/services/firebase/firestore.js";

let unsubscribe = null;
let box = null;
let minimized = localStorage.getItem("dexp_msg_minimized") === "1";
let lastUnviewed = 0;
let messages = [];
let currentThreadUid = null;
let onCountChange = null;
let peopleList = [];
let peopleLoaded = false;

export function initMessageFloat() {
  const session = getSession();
  if (!session?.uid || !session?.dealerId) return;
  if (document.getElementById("messageFloat")) return;

  box = document.createElement("div");
  box.id = "messageFloat";
  const isPhone = window.innerWidth < 700;
  box.style.cssText = `
    position: fixed;
    ${isPhone ? "top: 0; left: 0; right: 0; bottom: 0; width: 100%; height: 100%; max-width: 100%; max-height: 100%; border-radius: 0;" : "bottom: 16px; right: 16px; width: 760px; max-width: 95vw; height: 70vh; max-height: 70vh; border-radius: 10px;"}
    z-index: 10000;
    background: #fff;
    border: 1px solid #cfd6df;
    box-shadow: 0 12px 28px rgba(0,0,0,.18);
    font-family: system-ui, -apple-system, sans-serif;
    font-size: 14px;
    display: flex;
    flex-direction: ${isPhone ? "column" : "row"};
    overflow: hidden;
    align-items: stretch;
  `;
  box.style.display = "none";
  document.body.appendChild(box);

  const qIn = query(
    collection(db, "messages"),
    where("dealerId", "==", session.dealerId),
    where("toUid", "==", session.uid)
  );

  const qOut = query(
    collection(db, "messages"),
    where("dealerId", "==", session.dealerId),
    where("fromUid", "==", session.uid)
  );

  let incoming = [];
  let outgoing = [];

  function mergeAndRender() {
    messages = [...incoming, ...outgoing];
    messages.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    const unviewed = incoming.filter((m) => !m.viewed).length;
    if (unviewed > lastUnviewed) {
      minimized = false;
      localStorage.setItem("dexp_msg_minimized", "0");
    }
    lastUnviewed = unviewed;
    render();
    if (onCountChange) {
      onCountChange(unviewed);
    }
  }

  onSnapshot(qIn, (snap) => {
    incoming = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    mergeAndRender();
  });

  onSnapshot(qOut, (snap) => {
    outgoing = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    mergeAndRender();
  });

  document.addEventListener("click", (e) => {
    const messageBtn = document.getElementById("headerMessageButton");
    if (messageBtn && messageBtn.contains(e.target)) return;
    if (box && box.style.display !== "none" && !box.contains(e.target)) {
      box.style.display = "none";
    }
  });
}

export function setMessageCountListener(fn) {
  onCountChange = fn;
}

export function openMessageFloat() {
  minimized = false;
  localStorage.setItem("dexp_msg_minimized", "0");
  currentThreadUid = null;
  if (box) {
    box.style.display = "block";
    if (!peopleLoaded) {
      loadPeople();
    } else {
      render();
    }
  }
}

async function loadPeople() {
  try {
    const { getAllUsers } = await import("/js/services/firestore/users-service.js");
    const users = await getAllUsers();
    const session = getSession();
    peopleList = users
      .filter((u) => u.active !== false && u.uid !== session.uid)
      .sort((a, b) => (a.displayName || "").localeCompare(b.displayName || ""));
    peopleLoaded = true;
  } catch (err) {
    console.error(err);
  }
  render();
}

function render() {
  if (!box) return;
  const count = messages.length;

  if (minimized) {
    const unviewed = messages.filter((m) => m.toUid === getSession()?.uid && !m.viewed).length;
    if (unviewed === 0) {
      box.style.display = "none";
      return;
    }
    box.innerHTML = `
      <div id="msgFloatMin" style="padding:10px 14px;cursor:pointer;display:flex;justify-content:space-between;align-items:center;">
        <span>Messages</span>
        <span style="background:#c00;color:#fff;border-radius:12px;padding:2px 8px;font-size:12px;">${unviewed}</span>
      </div>
    `;
    document.getElementById("msgFloatMin").onclick = () => {
      minimized = false;
      localStorage.setItem("dexp_msg_minimized", "0");
      render();
    };
    return;
  }

  const session = getSession();
  const byPerson = {};
  messages.forEach((m) => {
    const otherUid = m.fromUid === session.uid ? m.toUid : m.fromUid;
    const otherName = m.fromUid === session.uid ? m.toName : m.fromName;
    if (!otherUid) return;
    if (!byPerson[otherUid]) {
      byPerson[otherUid] = { uid: otherUid, name: otherName || "Someone", msgs: [] };
    }
    byPerson[otherUid].msgs.push(m);
  });

  if (!currentThreadUid) {
    const searchVal = (document.getElementById("msgFloatSearch")?.value || "").toLowerCase();
    const filtered = peopleList
      .filter((u) => {
        const name = (u.displayName || u.email || "").toLowerCase();
        return name.includes(searchVal);
      })
      .sort((a, b) => {
        const aMsgs = byPerson[a.uid]?.msgs || [];
        const bMsgs = byPerson[b.uid]?.msgs || [];
        const aLast = aMsgs[0]?.createdAtMs || 0;
        const bLast = bMsgs[0]?.createdAtMs || 0;
        if (aLast === 0 && bLast === 0) {
          return (a.displayName || "").localeCompare(b.displayName || "");
        }
        if (bLast !== aLast) return bLast - aLast;
        const aUnread = aMsgs.filter((m) => !m.viewed).length;
        const bUnread = bMsgs.filter((m) => !m.viewed).length;
        return bUnread - aUnread;
      });

    const list = filtered
      .map((u) => {
        const unread = (byPerson[u.uid]?.msgs || []).filter((m) => !m.viewed).length;
        const lastMsg = (byPerson[u.uid]?.msgs || [])[0];
        const preview = lastMsg ? escapeHtml(lastMsg.text || "") : "";
        const lastTime = lastMsg?.createdAtMs
          ? new Date(lastMsg.createdAtMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
          : "";
        const selected = u.uid === currentThreadUid;
        return `
        <div data-open="${u.uid}" style="padding:10px 12px;border-top:1px solid #eee;cursor:pointer;display:flex;justify-content:space-between;align-items:center;background:${selected ? "#eef4ff" : "transparent"};">
          <div style="min-width:0;flex:1;">
            <div style="font-weight:${selected ? "700" : "600"};">${escapeHtml(u.displayName || u.email || "")}${u.companyId ? ` (${escapeHtml(u.companyId)})` : ""}</div>
            ${preview ? `<div style="font-size:12px;color:#666;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${preview}</div>` : ""}
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;margin-left:8px;gap:4px;">
            ${lastTime ? `<div style="font-size:11px;color:#999;">${lastTime}</div>` : ""}
            ${unread ? `<span style="background:#c00;color:#fff;border-radius:10px;padding:1px 6px;font-size:11px;">${unread}</span>` : ""}
          </div>
        </div>`;
      })
      .join("");

    let listHeader = document.getElementById("msgFloatListHeader");
    let searchWrap = document.getElementById("msgFloatSearchWrap");
    let listEl = document.getElementById("msgFloatList");

    if (!listHeader || !searchWrap || !listEl) {
      const isPhoneNow = window.innerWidth < 700;
      box.innerHTML = isPhoneNow ? `
        <div id="msgFloatListHeader" style="padding:16px 16px 10px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee;">
          <button id="msgFloatListBack" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;cursor:pointer;font-size:15px;padding:8px 12px;border-radius:6px;min-width:70px;">← Back</button>
          <strong>Messages</strong>
          <button id="msgFloatCloseBtn" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;cursor:pointer;font-size:18px;padding:6px 12px;border-radius:6px;min-width:44px;">×</button>
        </div>
        <div id="msgFloatSearchWrap" style="padding:10px 16px;border-bottom:1px solid #eee;">
          <input id="msgFloatSearch" type="text" placeholder="Search people…" style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #ccc;border-radius:8px;font-size:16px;" />
        </div>
        <div id="msgFloatList" style="flex:1 1 auto;overflow-y:auto;min-height:0;"></div>
      ` : `
        <div id="msgFloatLeft" style="width:280px;min-width:280px;max-width:280px;border-right:1px solid #eee;display:flex;flex-direction:column;height:100%;overflow:hidden;flex-shrink:0;">
          <div id="msgFloatListHeader" style="padding:10px 12px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee;flex-shrink:0;">
            <strong>Messages</strong>
            <button id="msgFloatCloseBtn" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;cursor:pointer;font-size:16px;padding:4px 10px;border-radius:4px;">×</button>
          </div>
          <div id="msgFloatSearchWrap" style="padding:8px 12px;border-bottom:1px solid #eee;flex-shrink:0;">
            <input id="msgFloatSearch" type="text" placeholder="Search people…" style="width:100%;box-sizing:border-box;padding:6px;border:1px solid #ccc;border-radius:6px;" />
          </div>
          <div id="msgFloatList" style="flex:1;overflow-y:auto;min-height:0;"></div>
        </div>
        <div id="msgFloatRight" style="flex:1 1 auto;display:flex;flex-direction:column;height:100%;min-width:0;overflow:hidden;">
          <div id="msgFloatHeader" style="padding:10px 12px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee;flex-shrink:0;">
            <strong id="msgFloatName">Select a conversation</strong>
          </div>
          <div id="msgFloatThread" style="flex:1;overflow-y:auto;min-height:0;padding:8px 0;"></div>
          <div id="msgFloatComposer" style="padding:10px 12px;border-top:1px solid #eee;display:none;flex-shrink:0;">
            <textarea id="msgFloatReply" placeholder="Message…" style="width:100%;box-sizing:border-box;min-height:40px;max-height:120px;padding:6px;border:1px solid #ccc;border-radius:6px;resize:none;overflow-y:auto;"></textarea>
            <div style="margin-top:6px;text-align:right;">
              <button id="msgFloatSend" type="button" style="background:#1E40AF;color:#fff;border:0;padding:6px 12px;border-radius:6px;cursor:pointer;">Send</button>
            </div>
          </div>
        </div>
      `;
      listHeader = document.getElementById("msgFloatListHeader");
      searchWrap = document.getElementById("msgFloatSearchWrap");
      listEl = document.getElementById("msgFloatList");
      const listBack = document.getElementById("msgFloatListBack");
      if (listBack) {
        listBack.onclick = () => {
          minimized = true;
          localStorage.setItem("dexp_msg_minimized", "1");
          box.style.display = "none";
        };
      }
      const minBtn = document.getElementById("msgFloatMinBtn");
      if (minBtn) {
        minBtn.onclick = () => {
          minimized = true;
          localStorage.setItem("dexp_msg_minimized", "1");
          box.style.display = "none";
        };
      }
      document.getElementById("msgFloatCloseBtn").onclick = () => {
        minimized = true;
        localStorage.setItem("dexp_msg_minimized", "1");
        box.style.display = "none";
      };

      const searchInput = document.getElementById("msgFloatSearch");
      searchInput.oninput = () => render();
    }

    listEl.innerHTML = list || '<div style="padding:12px;color:#666;">No people</div>';

    const searchInput = document.getElementById("msgFloatSearch");
    if (searchInput && document.activeElement !== searchInput) {
      searchInput.value = searchVal;
    }

    listEl.querySelectorAll("[data-open]").forEach((row) => {
      row.onclick = async (e) => {
        e.stopPropagation();
        currentThreadUid = row.dataset.open;
        const unread = byPerson[currentThreadUid]?.msgs || [];
        for (const m of unread) {
          try {
            await updateDoc(doc(db, "messages", m.id), { viewed: true });
          } catch (err) {
            console.error(err);
          }
        }
        render();
      };
    });
    return;
  }

  const isPhoneNow = window.innerWidth < 700;
  if (!isPhoneNow) {
    const right = document.getElementById("msgFloatRight");
    if (!right) {
      currentThreadUid = null;
      render();
      return;
    }
  }

  let person = peopleList.find((u) => u.uid === currentThreadUid);
  if (!person && byPerson[currentThreadUid]) {
    person = byPerson[currentThreadUid];
  }
  if (!person) {
    person = { uid: currentThreadUid, displayName: "Someone", name: "Someone" };
  }

  const threadMsgs = byPerson[currentThreadUid]?.msgs || [];
  let lastDateKey = "";
  const thread = threadMsgs
    .slice()
    .reverse()
    .map((m) => {
      const mine = m.fromUid === session.uid;
      const d = m.createdAtMs ? new Date(m.createdAtMs) : null;
      const dateKey = d ? d.toDateString() : "";
      const when = d
        ? d.toLocaleTimeString([], {
            hour: "numeric",
            minute: "2-digit",
          })
        : "";
      let sep = "";
      if (dateKey && dateKey !== lastDateKey) {
        lastDateKey = dateKey;
        const today = new Date().toDateString();
        const yesterday = new Date(Date.now() - 86400000).toDateString();
        const label =
          dateKey === today
            ? "Today"
            : dateKey === yesterday
            ? "Yesterday"
            : d.toLocaleDateString([], { month: "short", day: "numeric" });
        sep = `<div style="text-align:center;font-size:12px;color:#666;margin:8px 0;">${label}</div>`;
      }
      return `
      ${sep}
      <div style="display:flex;justify-content:${mine ? "flex-end" : "flex-start"};padding:4px 12px;">
        <div style="max-width:75%;padding:8px 12px;border-radius:18px;background:${mine ? "#1E40AF" : "#e5e7eb"};color:${mine ? "#fff" : "#111"};">
          <div>${escapeHtml(m.text || "")}</div>
          ${when ? `<div style="font-size:11px;opacity:0.7;margin-top:2px;text-align:${mine ? "right" : "left"};">${when}</div>` : ""}
        </div>
      </div>`;
    })
    .join("");

  const displayName = person.displayName || person.name || person.email || "Someone";

  let header = document.getElementById("msgFloatHeader");
  let threadEl = document.getElementById("msgFloatThread");
  let composer = document.getElementById("msgFloatComposer");

  if (!header || !threadEl || !composer) {
    if (!isPhoneNow) {
      return;
    }
    box.innerHTML = `
      <div id="msgFloatHeader" style="padding:10px 12px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee;gap:8px;">
        <button id="msgFloatBack" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;cursor:pointer;font-size:13px;padding:4px 8px;border-radius:4px;">← Back</button>
        <strong id="msgFloatName" style="flex:1;text-align:center;"></strong>
        <div>
          <button id="msgFloatMinBtn" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;cursor:pointer;font-size:16px;padding:2px 8px;border-radius:4px;margin-right:4px;">−</button>
          <button id="msgFloatCloseBtn" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;cursor:pointer;font-size:16px;padding:2px 8px;border-radius:4px;">×</button>
        </div>
      </div>
      <div id="msgFloatThread" style="flex:1 1 auto;overflow-y:auto;min-height:0;max-height:calc(70vh - 140px);"></div>
      <div id="msgFloatComposer" style="padding:10px 12px;border-top:1px solid #eee;">
        <textarea id="msgFloatReply" placeholder="Message…" style="width:100%;box-sizing:border-box;min-height:40px;max-height:120px;padding:6px;border:1px solid #ccc;border-radius:6px;resize:none;overflow-y:auto;"></textarea>
        <div style="margin-top:6px;text-align:right;">
          <button id="msgFloatSend" type="button" style="background:#1E40AF;color:#fff;border:0;padding:6px 12px;border-radius:6px;cursor:pointer;">Send</button>
        </div>
      </div>
    `;
    header = document.getElementById("msgFloatHeader");
    threadEl = document.getElementById("msgFloatThread");
    composer = document.getElementById("msgFloatComposer");

    document.getElementById("msgFloatBack").onclick = () => {
      currentThreadUid = null;
      render();
    };
    document.getElementById("msgFloatMinBtn").onclick = () => {
      minimized = true;
      localStorage.setItem("dexp_msg_minimized", "1");
      box.style.display = "none";
    };
    document.getElementById("msgFloatCloseBtn").onclick = () => {
      minimized = true;
      localStorage.setItem("dexp_msg_minimized", "1");
      box.style.display = "none";
    };
    const replyBox = document.getElementById("msgFloatReply");
    replyBox.addEventListener("input", () => {
      replyBox.style.height = "auto";
      replyBox.style.height = Math.min(replyBox.scrollHeight, 120) + "px";
    });
    replyBox.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        document.getElementById("msgFloatSend").click();
      }
    });
    document.getElementById("msgFloatSend").onclick = async () => {
      const text = document.getElementById("msgFloatReply").value.trim();
      if (!text) return;
      const session = getSession();
      const messageRef = doc(collection(db, "messages"));
      const toName = displayName;
      try {
        await setDoc(messageRef, {
          id: messageRef.id,
          dealerId: session.dealerId,
          fromUid: session.uid,
          fromName: session.displayName || session.email || "",
          toUid: currentThreadUid,
          toName,
          text,
          tag: "",
          roId: "",
          roNumber: "",
          createdAtMs: Date.now(),
          createdAt: serverTimestamp(),
          resolved: false,
        });
        await createNotificationRequest({
          targetType: NOTIFICATION_TARGET_TYPE.USER,
          targetUserId: currentThreadUid,
          module: "message",
          eventType: "internal_message",
          title: `Message from ${session.displayName || session.email || "someone"}`,
          message: text,
          data: { messageId: messageRef.id },
        });
        document.getElementById("msgFloatReply").value = "";
      } catch (err) {
        console.error(err);
      }
    };
  }

  const nameEl = document.getElementById("msgFloatName");
  if (nameEl) nameEl.textContent = displayName;
  if (threadEl) {
    threadEl.innerHTML = thread || '<div style="padding:12px;color:#666;">No messages yet</div>';
    threadEl.scrollTop = threadEl.scrollHeight;
  }
  const composerEl = document.getElementById("msgFloatComposer");
  if (composerEl) composerEl.style.display = "block";
  const replyBox = document.getElementById("msgFloatReply");
  if (replyBox && document.activeElement !== replyBox) {
    replyBox.focus();
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}