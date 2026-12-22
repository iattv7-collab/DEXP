// public/js/modules/message/message-float.js

import { getSession } from "/js/core/session.js";
import { createNotificationRequest, NOTIFICATION_TARGET_TYPE } from "/js/services/firestore/notification-requests-service.js";
import {
  collection, query, where, onSnapshot, doc, setDoc, serverTimestamp, updateDoc,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { db } from "/js/services/firebase/firestore.js";

let box = null;
let minimized = localStorage.getItem("dexp_msg_minimized") === "1";
let messages = [];
let currentThreadUid = null;
let onCountChange = null;
let peopleList = [];
let peopleLoaded = false;
let isPhone = window.innerWidth < 700;

function isMobile() { return window.innerWidth < 700; }

export function initMessageFloat() {
  const session = getSession();
  if (!session?.uid || !session?.dealerId) return;
  if (document.getElementById("messageFloat")) return;

  box = document.createElement("div");
  box.id = "messageFloat";
  box.style.cssText = `position:fixed;z-index:10000;background:#fff;display:none;overflow:hidden;font-family:system-ui,-apple-system,sans-serif;font-size:14px;`;
  document.body.appendChild(box);

  const qIn = query(collection(db, "messages"), where("dealerId", "==", session.dealerId), where("toUid", "==", session.uid));
  const qOut = query(collection(db, "messages"), where("dealerId", "==", session.dealerId), where("fromUid", "==", session.uid));
  let incoming = [], outgoing = [];

  function mergeAndRender() {
    messages = [...incoming, ...outgoing].sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
    const unviewed = incoming.filter(m => !m.viewed).length;
    if (unviewed > 0 && minimized) {
      minimized = false;
      localStorage.setItem("dexp_msg_minimized", "0");
    }
    render();
    if (onCountChange) onCountChange(unviewed);
  }

  onSnapshot(qIn, snap => { incoming = snap.docs.map(d => ({ id: d.id, ...d.data() })); mergeAndRender(); });
  onSnapshot(qOut, snap => { outgoing = snap.docs.map(d => ({ id: d.id, ...d.data() })); mergeAndRender(); });

  window.addEventListener("resize", () => {
    const now = isMobile();
    if (now !== isPhone) { isPhone = now; buildShell(); render(); }
  });
}

export function setMessageCountListener(fn) { onCountChange = fn; }

export function openMessageFloat() {
  minimized = false;
  localStorage.setItem("dexp_msg_minimized", "0");
  if (box) {
    box.style.display = "block";
    buildShell();
    if (!peopleLoaded) loadPeople(); else render();
  }
}

async function loadPeople() {
  try {
    const { getAllUsers } = await import("/js/services/firestore/users-service.js");
    const users = await getAllUsers();
    const session = getSession();
    peopleList = users.filter(u => u.active !== false && u.uid !== session.uid)
      .sort((a, b) => (a.displayName || "").localeCompare(b.displayName || ""));
    peopleLoaded = true;
  } catch (e) { console.error(e); }
  render();
}

function buildShell() {
  isPhone = isMobile();
  const safeTop = "env(safe-area-inset-top, 20px)";

  if (isPhone) {
    box.style.cssText = `
      position:fixed;top:0;left:0;right:0;bottom:0;width:100%;height:100%;
      z-index:10000;background:#fff;display:flex;flex-direction:column;overflow:hidden;
      font-family:system-ui,-apple-system,sans-serif;padding-top:${safeTop};
    `;
    box.innerHTML = `
      <div id="msgListView" style="display:flex;flex-direction:column;height:100%;">
        <div style="padding:12px 16px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee;background:#fff;flex-shrink:0;">
          <button id="msgClose" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;padding:10px 16px;border-radius:6px;font-size:15px;">Close</button>
          <strong style="font-size:17px;">Messages</strong>
          <div style="width:70px;"></div>
        </div>
        <div style="padding:10px 16px;border-bottom:1px solid #eee;flex-shrink:0;">
          <input id="msgSearch" type="text" placeholder="Search people…" style="width:100%;box-sizing:border-box;padding:12px;border:1px solid #ccc;border-radius:8px;font-size:16px;" />
        </div>
        <div id="msgList" style="flex:1;overflow-y:auto;"></div>
      </div>
      <div id="msgThreadView" style="display:none;flex-direction:column;height:100%;">
        <div style="padding:12px 16px;display:flex;align-items:center;gap:10px;border-bottom:1px solid #eee;background:#fff;flex-shrink:0;">
          <button id="msgBack" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;padding:10px 14px;border-radius:6px;font-size:15px;">← Back</button>
          <strong id="msgThreadName" style="flex:1;text-align:center;font-size:17px;"></strong>
          <button id="msgThreadClose" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;padding:10px 14px;border-radius:6px;font-size:16px;">×</button>
        </div>
        <div id="msgThread" style="overflow-y:auto;padding:8px 0;height:400px;background:#ffe0e0;border:2px solid red;"></div>
        <div style="padding:10px 16px calc(24px + env(safe-area-inset-bottom, 16px));border-top:1px solid #eee;background:#fff;flex-shrink:0;">
          <textarea id="msgReply" placeholder="Message…" style="width:100%;box-sizing:border-box;min-height:44px;max-height:120px;padding:10px;border:1px solid #ccc;border-radius:8px;resize:none;font-size:16px;"></textarea>
          <div style="margin-top:8px;text-align:right;">
            <button id="msgSend" type="button" style="background:#1E40AF;color:#fff;border:0;padding:10px 20px;border-radius:6px;font-size:16px;">Send</button>
          </div>
        </div>
      </div>
    `;
  } else {
    box.style.cssText = `
      position:fixed;bottom:16px;right:16px;width:760px;max-width:95vw;height:70vh;
      border-radius:10px;z-index:10000;background:#fff;border:1px solid #cfd6df;
      box-shadow:0 12px 28px rgba(0,0,0,.18);display:flex;flex-direction:row;overflow:hidden;
      font-family:system-ui,-apple-system,sans-serif;
    `;
    box.innerHTML = `
      <div style="width:280px;min-width:280px;border-right:1px solid #eee;display:flex;flex-direction:column;height:100%;">
        <div style="padding:10px 12px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee;">
          <strong>Messages</strong>
          <button id="msgClose" type="button" style="border:1px solid #1E40AF;background:#1E40AF;color:#fff;padding:4px 10px;border-radius:4px;">×</button>
        </div>
        <div style="padding:8px 12px;border-bottom:1px solid #eee;">
          <input id="msgSearch" type="text" placeholder="Search people…" style="width:100%;box-sizing:border-box;padding:6px;border:1px solid #ccc;border-radius:6px;" />
        </div>
        <div id="msgList" style="flex:1;overflow-y:auto;"></div>
      </div>
      <div style="flex:1;display:flex;flex-direction:column;height:100%;min-width:0;">
        <div style="padding:10px 12px;border-bottom:1px solid #eee;">
          <strong id="msgThreadName">Select a conversation</strong>
        </div>
        <div id="msgThread" style="flex:1;overflow-y:auto;padding:8px 0;"></div>
        <div id="msgComposer" style="padding:10px 12px;border-top:1px solid #eee;display:none;">
          <textarea id="msgReply" placeholder="Message…" style="width:100%;box-sizing:border-box;min-height:40px;max-height:120px;padding:6px;border:1px solid #ccc;border-radius:6px;resize:none;"></textarea>
          <div style="margin-top:6px;text-align:right;">
            <button id="msgSend" type="button" style="background:#1E40AF;color:#fff;border:0;padding:6px 12px;border-radius:6px;">Send</button>
          </div>
        </div>
      </div>
    `;
  }

  document.getElementById("msgClose")?.addEventListener("click", closeFloat);
  document.getElementById("msgThreadClose")?.addEventListener("click", closeFloat);
  document.getElementById("msgBack")?.addEventListener("click", () => {
    currentThreadUid = null;
    showListView();
    render();
  });
  document.getElementById("msgSearch")?.addEventListener("input", renderList);
  document.getElementById("msgSend")?.addEventListener("click", sendMessage);

  const reply = document.getElementById("msgReply");
  if (reply) {
    const markCurrentThreadRead = () => {
      if (!currentThreadUid) return;
      const session = getSession();
      const unread = messages.filter(m => {
        const otherUid = m.fromUid === session.uid ? m.toUid : m.fromUid;
        return otherUid === currentThreadUid && m.toUid === session.uid && !m.viewed;
      });
      if (unread.length) {
        Promise.all(
          unread.map(m => updateDoc(doc(db, "messages", m.id), { viewed: true }).catch(console.error))
        );
      }
    };

    reply.addEventListener("focus", markCurrentThreadRead);
    reply.addEventListener("input", () => {
      reply.style.height = "auto";
      reply.style.height = Math.min(reply.scrollHeight, 120) + "px";
      markCurrentThreadRead();
    });
    reply.addEventListener("keydown", e => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMessage(); }
    });
  }
}

function closeFloat() {
  minimized = true;
  localStorage.setItem("dexp_msg_minimized", "1");
  if (box) box.style.display = "none";
  currentThreadUid = null;
}

function showListView() {
  if (!isPhone) return;
  const listV = document.getElementById("msgListView");
  const thrV = document.getElementById("msgThreadView");
  if (listV) listV.style.display = "flex";
  if (thrV) thrV.style.display = "none";
}

function showThreadView() {
  if (!isPhone) return;
  const listV = document.getElementById("msgListView");
  const thrV = document.getElementById("msgThreadView");
  if (listV) listV.style.display = "none";
  if (thrV) thrV.style.display = "flex";
}

function render() {
  if (!box || box.style.display === "none") return;
  renderList();
  renderThread();
}

function renderList() {
  const listEl = document.getElementById("msgList");
  if (!listEl) return;

  const session = getSession();
  const byPerson = {};
  messages.forEach(m => {
    const otherUid = m.fromUid === session.uid ? m.toUid : m.fromUid;
    const otherName = m.fromUid === session.uid ? m.toName : m.fromName;
    if (!otherUid) return;
    if (!byPerson[otherUid]) byPerson[otherUid] = { uid: otherUid, name: otherName || "Someone", msgs: [] };
    byPerson[otherUid].msgs.push(m);
  });

  const searchVal = (document.getElementById("msgSearch")?.value || "").toLowerCase();
  const filtered = peopleList
    .filter(u => (u.displayName || u.email || "").toLowerCase().includes(searchVal))
    .sort((a, b) => {
      const aLast = (byPerson[a.uid]?.msgs || [])[0]?.createdAtMs || 0;
      const bLast = (byPerson[b.uid]?.msgs || [])[0]?.createdAtMs || 0;
      if (bLast !== aLast) return bLast - aLast;
      return (a.displayName || "").localeCompare(b.displayName || "");
    });

  listEl.innerHTML = filtered.map(u => {
    const unread = (byPerson[u.uid]?.msgs || [])
      .filter(m => m.toUid === session.uid && !m.viewed)
      .length;
    const lastMsg = (byPerson[u.uid]?.msgs || [])[0];
    const preview = lastMsg ? escapeHtml(lastMsg.text || "") : "";
    const lastTime = lastMsg?.createdAtMs ? new Date(lastMsg.createdAtMs).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
    const selected = u.uid === currentThreadUid;
    return `
      <div data-uid="${u.uid}" style="padding:12px 16px;border-top:1px solid #eee;cursor:pointer;display:flex;justify-content:space-between;align-items:center;background:${selected ? "#eef4ff" : "transparent"};">
        <div style="min-width:0;flex:1;">
          <div style="font-weight:${selected ? "700" : "600"};font-size:15px;">${escapeHtml(u.displayName || u.email || "")}${u.companyId ? ` (${escapeHtml(u.companyId)})` : ""}</div>
          ${preview ? `<div style="font-size:13px;color:#666;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${preview}</div>` : ""}
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;margin-left:8px;gap:4px;">
          ${lastTime ? `<div style="font-size:12px;color:#999;">${lastTime}</div>` : ""}
          ${unread ? `<span style="background:#c00;color:#fff;border-radius:10px;padding:2px 7px;font-size:12px;">${unread}</span>` : ""}
        </div>
      </div>`;
  }).join("") || '<div style="padding:16px;color:#666;">No people</div>';

  listEl.querySelectorAll("[data-uid]").forEach(row => {
    row.onclick = () => {
      const uid = row.dataset.uid;
      currentThreadUid = uid;
      if (isPhone) showThreadView();
      render();
      const unread = (byPerson[uid]?.msgs || []).filter(m => m.toUid === session.uid && !m.viewed);
      if (unread.length) {
        Promise.all(unread.map(m => updateDoc(doc(db, "messages", m.id), { viewed: true }).catch(console.error)));
      }
    };
  });
}

function renderThread() {
  const threadEl = document.getElementById("msgThread");
  const nameEl = document.getElementById("msgThreadName");
  const composer = document.getElementById("msgComposer");
  if (!threadEl || !nameEl) return;

  if (!currentThreadUid) {
    nameEl.textContent = isPhone ? "" : "Select a conversation";
    threadEl.innerHTML = '<div style="padding:24px;color:#666;text-align:center;">Select a person to start messaging</div>';
    if (composer) composer.style.display = "none";
    return;
  }

  const session = getSession();
  const person = peopleList.find(u => u.uid === currentThreadUid) || { displayName: "Someone" };
  nameEl.textContent = person.displayName || person.name || person.email || "Someone";

  const threadMsgs = messages
    .filter(m => {
      const otherUid = m.fromUid === session.uid ? m.toUid : m.fromUid;
      return otherUid === currentThreadUid;
    })
    .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));

  console.log("threadMsgs count:", threadMsgs.length, "currentThreadUid:", currentThreadUid);
  let lastDateKey = "";
  threadEl.innerHTML = threadMsgs.map(m => {
    const mine = m.fromUid === session.uid;
    const d = m.createdAtMs ? new Date(m.createdAtMs) : null;
    const dateKey = d ? d.toDateString() : "";
    const when = d ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
    let sep = "";
    if (dateKey && dateKey !== lastDateKey) {
      lastDateKey = dateKey;
      const today = new Date().toDateString();
      const yesterday = new Date(Date.now() - 86400000).toDateString();
      const label = dateKey === today ? "Today" : dateKey === yesterday ? "Yesterday" : d.toLocaleDateString([], { month: "short", day: "numeric" });
      sep = `<div style="text-align:center;font-size:12px;color:#666;margin:10px 0;">${label}</div>`;
    }
    return `${sep}<div style="display:flex;justify-content:${mine ? "flex-end" : "flex-start"};padding:4px 14px;"><div style="max-width:78%;padding:9px 13px;border-radius:18px;background:${mine ? "#1E40AF" : "#e5e7eb"};color:${mine ? "#fff" : "#111"};"><div>${escapeHtml(m.text || "")}</div>${when ? `<div style="font-size:11px;opacity:0.75;margin-top:3px;text-align:${mine ? "right" : "left"};">${when}</div>` : ""}</div></div>`;
  }).join("") || '<div style="padding:16px;color:#666;">No messages yet</div>';

  threadEl.scrollTop = threadEl.scrollHeight;
  if (composer) composer.style.display = "block";
}

async function sendMessage() {
  const reply = document.getElementById("msgReply");
  const text = reply?.value.trim();
  if (!text || !currentThreadUid) return;
  const session = getSession();
  const person = peopleList.find(u => u.uid === currentThreadUid);
  const toName = person?.displayName || person?.name || "Someone";
  const messageRef = doc(collection(db, "messages"));
  try {
    await setDoc(messageRef, {
      id: messageRef.id, dealerId: session.dealerId,
      fromUid: session.uid, fromName: session.displayName || session.email || "",
      toUid: currentThreadUid, toName, text, tag: "", roId: "", roNumber: "",
      createdAtMs: Date.now(), createdAt: serverTimestamp(), resolved: false,
    });
    await createNotificationRequest({
      targetType: NOTIFICATION_TARGET_TYPE.USER, targetUserId: currentThreadUid,
      module: "message", eventType: "internal_message",
      title: `Message from ${session.displayName || session.email || "someone"}`,
      message: text, data: { messageId: messageRef.id },
    });
    reply.value = "";
    reply.style.height = "auto";
  } catch (err) { console.error(err); }
}

function escapeHtml(str) {
  return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}