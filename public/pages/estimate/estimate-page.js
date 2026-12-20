// public/pages/estimate/estimate-page.js

import { protectRoute } from "/js/core/router.js";
import { renderAppHeader } from "/js/shared/app-header.js";
import { getSession } from "/js/core/session.js";
import { saveEstimateDraft, listEstimates, getEstimate } from "/js/services/firestore/estimate-service.js";
import { db } from "/js/services/firebase/firestore.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";
import { findROByNumber, findROsByVin } from "/js/services/firestore/ros-service.js";

protectRoute();

const jobsEl = document.getElementById("jobs");
const messageEl = document.getElementById("estimateMessage");

let jobs = [];
let started = false;
let estimateId = "";
let estimateStatus = "draft";
let estimateRevision = 1;
let parentId = "";
let focusPart = null;
let dirty = false;
let laborModalJob = null;
let previewMode = false;
let originalAdvisorName = "";
let dealerSettings = { validityDays: 30, warrantyStatement: "", legalFooter: "", address: "", phone: "" };
let showPartNumbers = true;
let showLaborDetail = true;

function openLaborModal(job) {
    laborModalJob = job;
    const box = document.getElementById("laborModalText");
    if (box) box.value = job.labor[0]?.description || "";
    document.getElementById("laborModal")?.classList.remove("hidden");
    box?.focus();
}

function closeLaborModal() {
    laborModalJob = null;
    document.getElementById("laborModal")?.classList.add("hidden");
}

function saveLaborModal() {
    if (!laborModalJob) return;
    const text = document.getElementById("laborModalText")?.value || "";
    const current = laborModalJob.labor[0] || { description: "", hours: "", rate: "" };
    laborModalJob.labor = [{ ...current, description: text }];
    closeLaborModal();
    dirty = true;
    render();
}

window.addEventListener("dexp-session-ready", init);
if (document.readyState !== "loading") init();

async function init() {
    if (started) return;
    started = true;

    renderAppHeader({ title: "Estimate" });

    const session = getSession();
    document.getElementById("dealerName").textContent =
        session?.dealerName || session?.dealer?.name || session?.dealerId || "Dealer";
    const advisorName = document.getElementById("advisorName");
    if (advisorName) advisorName.textContent = session?.displayName || session?.email || "";
    document.getElementById("estimateDate").textContent =
        new Date().toLocaleDateString();
    document.getElementById("estimateNo").textContent =
        `E-${String(Date.now()).slice(-8)}`;

    document.getElementById("btnAddJob")?.addEventListener("click", () => addJob());
    document.getElementById("btnCancel")?.addEventListener("click", () => {
        window.location.href = "/pages/dashboard/index.html";
    });
    document.getElementById("btnSaveDraft")?.addEventListener("click", saveDraft);
    document.getElementById("btnPreview")?.addEventListener("click", togglePreview);
    document.getElementById("btnPrint")?.addEventListener("click", printEstimate);
    document.getElementById("showPartNumbers")?.addEventListener("change", (event) => {
        showPartNumbers = event.target.checked;
        applyDisplayOptions();
        dirty = true;
    });
    document.getElementById("showLaborDetail")?.addEventListener("change", (event) => {
        showLaborDetail = event.target.checked;
        applyDisplayOptions();
        dirty = true;
    });
    await loadDealerSettings();
    paintLegal();
    document.getElementById("laborModalCancel")?.addEventListener("click", closeLaborModal);
    document.getElementById("laborModalSave")?.addEventListener("click", saveLaborModal);
    document.addEventListener("input", () => { dirty = true; });
    window.addEventListener("pagehide", () => {
        if (dirty) saveDraft();
    });
    const roInput = document.getElementById("roNumber");
    const vinInput = document.getElementById("vin");
    roInput?.addEventListener("keydown", (event) => {
        if (event.key !== "Tab" && event.key !== "Enter") return;
        lookupRO();
    });
    roInput?.addEventListener("blur", lookupRO);
    vinInput?.addEventListener("keydown", (event) => {
        if (event.key !== "Tab" && event.key !== "Enter") return;
        lookupVIN();
    });
    vinInput?.addEventListener("blur", lookupVIN);
    addJob();
    wireEstimateSearch();
}

async function loadDealerSettings() {
  const session = getSession();
  if (!session?.dealerId) return;
  const snap = await getDoc(doc(db, "dealers", session.dealerId));
  const data = snap.data() || {};
  dealerSettings = {
    validityDays: Math.max(1, Number(data.estimateValidityDays || 30)),
    warrantyStatement: data.estimateWarrantyStatement || "",
    legalFooter: data.estimateLegalFooter ||
      "This is an estimate only, not a repair order or invoice. Valid for the period shown. Full warranty terms appear on the final invoice.",
    address: data.estimateDealerAddress || "",
    phone: data.estimateDealerPhone || "",
  };
}

function paintLegal() {
  const legal = document.getElementById("estimateLegal");
  if (legal) legal.textContent = dealerSettings.legalFooter;
  const warranty = document.getElementById("estimateWarranty");
  if (warranty) {
    warranty.textContent = dealerSettings.warrantyStatement || "";
    warranty.style.display = dealerSettings.warrantyStatement ? "" : "none";
  }
  const prepared = document.getElementById("preparedBy");
  if (prepared) prepared.textContent = originalAdvisorName || getSession()?.displayName || getSession()?.email || "";
  const store = document.getElementById("dealerStore");
  if (store) {
    const parts = [dealerSettings.address, dealerSettings.phone].filter(Boolean);
    store.textContent = parts.join(" · ");
  }
}

function togglePreview() {
  previewMode = !previewMode;
  document.querySelector(".estimate-doc")?.classList.toggle("is-preview", previewMode);
  const btn = document.getElementById("btnPreview");
  if (btn) btn.textContent = previewMode ? "Edit" : "Preview";
  showMessage(previewMode ? "Preview — this is how the PDF looks." : "Editing.");
}

function applyDisplayOptions() {
  const doc = document.querySelector(".estimate-doc");
  if (!doc) return;
  doc.classList.toggle("hide-part-numbers", !showPartNumbers);
  doc.classList.toggle("hide-labor-detail", !showLaborDetail);
}

async function lookupRO() {
    const input = document.getElementById("roNumber");
    const roNumber = String(input?.value || "").trim();
    if (!roNumber) return;

    showMessage("Looking up RO...");
    const ro = await findROByNumber(roNumber);
    if (!ro) {
        showMessage("RO not found.");
        return;
    }

    const name = document.getElementById("customerName");
    const vin = document.getElementById("vin");
    const phone = document.getElementById("customerPhone");
    const email = document.getElementById("customerEmail");
    if (name) name.value = ro.customerName || "";
    if (vin) vin.value = ro.vin || "";
    if (phone) phone.value = ro.customerPhone || "";
    if (email) email.value = ro.customerEmail || "";
    showMessage(ro.status === "archived" ? "Loaded from archive." : "Loaded from active RO.");
}

async function lookupVIN() {
    const input = document.getElementById("vin");
    const vin = String(input?.value || "").trim();
    if (!vin) return;

    showMessage("Looking up VIN...");
    const matches = await findROsByVin(vin);
    if (!matches.length) {
        showMessage("VIN not found.");
        return;
    }
    if (matches.length === 1) {
        applyRO(matches[0], "Loaded.");
        return;
    }
    showVinChoices(matches);
}

function wireEstimateSearch() {
    const input = document.getElementById("estimateSearchInput");
    const button = document.getElementById("estimateSearchButton");
    button?.addEventListener("click", searchEstimates);
    input?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") searchEstimates();
    });
}

async function searchEstimates() {
    const host = document.getElementById("estimateSearchResults");
    const term = String(document.getElementById("estimateSearchInput")?.value || "").trim().toUpperCase();
    if (!host) return;
    if (!term) {
        host.innerHTML = "";
        return;
    }

    const rows = await listEstimates();
    const matches = rows.filter((row) => {
        const text = `${row.customerName || ""} ${row.roNumber || ""} ${row.vin || ""}`.toUpperCase();
        return text.includes(term);
    });

    host.innerHTML = matches.length
        ? matches.map((row) => {
            const label = `${row.customerName || "No name"} · ${row.roNumber || "no RO"} · ${row.status || "draft"}`;
            return `<button type="button" data-open="${escapeHtml(row.id)}">${escapeHtml(label)}</button>`;
        }).join("")
        : `<span>No match.</span>`;

    host.querySelectorAll("[data-open]").forEach((button) => {
        button.addEventListener("click", () => openEstimate(button.dataset.open));
    });
}

async function openEstimate(id) {
    const saved = await getEstimate(id);
    if (!saved) {
        showMessage("Estimate not found.");
        return;
    }
    estimateId = saved.id || "";
    estimateStatus = saved.status || "draft";
    estimateRevision = Number(saved.revision || 1);
    parentId = saved.parentId || "";
    document.getElementById("customerName").value = saved.customerName || "";
    document.getElementById("customerPhone").value = saved.customerPhone || "";
    document.getElementById("customerEmail").value = saved.customerEmail || "";
    document.getElementById("vin").value = saved.vin || "";
    document.getElementById("roNumber").value = saved.roNumber || "";
    document.getElementById("estimateNo").textContent = saved.estimateNo || saved.id || "";
    jobs = Array.isArray(saved.jobs) ? saved.jobs : [];
    originalAdvisorName = saved.advisorName || "";
    showPartNumbers = saved.showPartNumbers !== false;
    showLaborDetail = saved.showLaborDetail !== false;
    const partBox = document.getElementById("showPartNumbers");
    const laborBox = document.getElementById("showLaborDetail");
    if (partBox) partBox.checked = showPartNumbers;
    if (laborBox) laborBox.checked = showLaborDetail;
    applyDisplayOptions();
    paintLegal();
    render();
    showMessage(`Opened. Revision ${estimateRevision}.`);
}

function showVinChoices(matches) {
    const host = document.getElementById("estimateMessage");
    if (!host) return;
    host.innerHTML = `<div>More than one match. Pick the customer.</div>` +
        matches.map((ro, index) => {
            const where = String(ro.status || "").toLowerCase() === "archived" ? "archive" : "active";
            const label = `${ro.customerName || "No name"} · RO ${ro.roNumber || "—"} · ${where}`;
            return `<button type="button" data-pick="${index}" style="display:block;margin:6px 0;text-align:left;">${escapeHtml(label)}</button>`;
        }).join("");

    host.querySelectorAll("[data-pick]").forEach((button) => {
        button.addEventListener("click", () => {
            applyRO(matches[Number(button.dataset.pick)], "Loaded.");
        });
    });
}

function applyRO(ro, note) {
    const name = document.getElementById("customerName");
    const roNumber = document.getElementById("roNumber");
    const vin = document.getElementById("vin");
    if (name) name.value = ro.customerName || "";
    if (roNumber) roNumber.value = ro.roNumber || "";
    if (vin && ro.vin) vin.value = ro.vin;
    const phone = document.getElementById("customerPhone");
    const email = document.getElementById("customerEmail");
    if (phone) phone.value = ro.customerPhone || "";
    if (email) email.value = ro.customerEmail || "";
    showMessage(note);
}

function blankPart() {
    return { partNumber: "", description: "", qty: "", unitPrice: "" };
}

function addJob() {
    jobs.push({
        id: `job-${Date.now()}-${jobs.length + 1}`,
        title: "",
        parts: [blankPart()],
        labor: [],
        sourceName: "",
    });
    render();
}

function render() {
    jobsEl.innerHTML = "";
    jobs.forEach((job, index) => {
        const labor = job.labor[0] || { description: "", hours: "", rate: "" };
        const card = document.createElement("section");
        card.className = "estimate-job";
        card.innerHTML = `
      <div class="estimate-job-head">
        <input class="estimate-job-title" data-field="title" type="text" placeholder="Job ${index + 1} name" value="${escapeHtml(job.title)}" />
        <button type="button" class="estimate-source-btn" data-action="source" title="Upload a photo or file of the parts list">Add parts</button>
        <button type="button" class="estimate-source-btn" data-action="remove">Remove</button>
      </div>
      <input id="source-${job.id}" type="file" accept="image/*,application/pdf" hidden />
      ${job.sourceName ? `<div class="estimate-source-name">${escapeHtml(job.sourceName)}</div>` : ""}

      <table class="estimate-parts">
        <colgroup>
          <col class="c1"><col class="c2"><col class="c3"><col class="c4"><col class="c5"><col class="c6">
        </colgroup>
        <thead>
          <tr>
            <th>Part Description</th>
            <th class="col-part">Part</th>
            <th class="num">Qty</th>
            <th class="num">Unit</th>
            <th class="num">Amount</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${renderParts(job)}
          <tr>
            <td colspan="6">
              <button type="button" class="estimate-plus" data-action="add-part" title="Add another part line">+</button>
            </td>
          </tr>
        </tbody>
      </table>

      <table class="estimate-parts estimate-labor">
        <colgroup>
          <col class="c1"><col class="c2"><col class="c3"><col class="c4"><col class="c5"><col class="c6">
        </colgroup>
        <thead>
          <tr>
            <th colspan="2">Labor</th>
            <th class="num col-hours">Hours</th>
            <th class="num col-rate">Rate</th>
             <th class="num col-amount">Amount</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colspan="2"><input data-entry="laborDescription"type="text" placeholder="Labor" value="${escapeHtml(labor.description)}" /></td>
            <td class="num col-hours"><input data-entry="laborHours" type="number" min="0" step="0.1" placeholder="Hours" value="${labor.hours}" /></td>
            <td class="num col-rate"><input data-entry="laborRate" type="text" inputmode="decimal" placeholder="$0.00" value="${labor.rate ? money(labor.rate) : ""}" /></td>
            <td class="num col-amount" data-labor-amount>${money(Number(labor.hours || 0) * Number(labor.rate || 0))}</td>
            <td></td>
          </tr>
        </tbody>
      </table>

      <div class="estimate-job-sub">Job subtotal ${money(jobSubtotal(job))}</div>
    `;

        card.querySelector('[data-field="title"]').addEventListener("input", (event) => {
            job.title = event.target.value;
        });
        card.querySelector('[data-action="remove"]').addEventListener("click", () => {
            if (jobs.length === 1) return;
            jobs = jobs.filter((item) => item.id !== job.id);
            render();
        });
        card.querySelector('[data-action="add-part"]').addEventListener("click", () => {
            job.parts.push(blankPart());
            focusPart = { jobId: job.id, index: job.parts.length - 1 };
            render();
        });

        card.querySelectorAll("[data-part-index]").forEach((input) => {
            input.addEventListener("input", () => updatePart(job, input));
            if (input.dataset.partField === "unitPrice") {
                input.addEventListener("blur", () => {
                    const n = Number(String(input.value || "").replace(/[^0-9.]/g, ""));
                    input.value = n ? money(n) : "";
                });
            }
        });
        card.querySelectorAll("[data-remove-part]").forEach((button) => {
            button.addEventListener("click", () => {
                const index = Number(button.dataset.removePart);
                job.parts.splice(index, 1);
                if (!job.parts.length) job.parts.push(blankPart());
                render();
            });
        });

        card.querySelectorAll('[data-entry^="labor"]').forEach((input) => {
            input.addEventListener("input", () => updateLabor(job, card));
            if (input.dataset.entry === "laborRate") {
                input.addEventListener("blur", () => {
                    const n = Number(String(input.value || "").replace(/[^0-9.]/g, ""));
                    input.value = n ? money(n) : "";
                });
            }
        });
        card.querySelector('[data-entry="laborDescription"]')?.addEventListener("dblclick", () => {
            openLaborModal(job);
        });

        const sourceInput = card.querySelector(`#source-${job.id}`);
        card.querySelector('[data-action="source"]').addEventListener("click", () => sourceInput.click());
        sourceInput.addEventListener("change", () => onPartsFile(job, sourceInput.files?.[0]));

        jobsEl.appendChild(card);
    });
    paintTotals();
    applyDisplayOptions();

    if (focusPart) {
        const target = jobsEl.querySelector(
            `[data-job-id="${focusPart.jobId}"][data-part-index="${focusPart.index}"][data-part-field="partNumber"]`
        );
        focusPart = null;
        target?.focus();
    }
}

function renderParts(job) {
    return job.parts.map((part, index) => {
        const amount = Number(part.qty || 0) * Number(part.unitPrice || 0);
        return `
      <tr>
        <td><input data-job-id="${job.id}" data-part-index="${index}" data-part-field="description" type="text" placeholder="Description" value="${escapeHtml(part.description)}" /></td>
        <td class="col-part"><input data-job-id="${job.id}" data-part-index="${index}" data-part-field="partNumber" type="text" placeholder="Part #" value="${escapeHtml(part.partNumber)}" /></td>
        <td class="num"><input data-job-id="${job.id}" data-part-index="${index}" data-part-field="qty" type="number" min="0" step="1" placeholder="Qty" value="${part.qty}" /></td>
        <td class="num"><input data-job-id="${job.id}" data-part-index="${index}" data-part-field="unitPrice" type="text" inputmode="decimal" placeholder="$0.00" value="${part.unitPrice ? money(part.unitPrice) : ""}" /></td>
        <td class="num col-amount" data-part-amount="${index}">${amount ? money(amount) : ""}</td>
        <td>${job.parts.length > 1 ? `<button type="button" data-remove-part="${index}">x</button>` : ""}</td>
      </tr>
    `;
    }).join("");
}

function updatePart(job, input) {
    const index = Number(input.dataset.partIndex);
    const part = job.parts[index];
    if (!part) return;
    const raw = input.dataset.partField === "unitPrice"
        ? String(input.value || "").replace(/[^0-9.]/g, "")
        : input.value;
    part[input.dataset.partField] = raw;
    const amount = Number(part.qty || 0) * Number(part.unitPrice || 0);
    const cell = input.closest("tr")?.querySelector(`[data-part-amount="${index}"]`);
    if (cell) cell.textContent = amount ? money(amount) : "";
    const card = input.closest(".estimate-job");
    const sub = card?.querySelector(".estimate-job-sub");
    if (sub) sub.textContent = `Job subtotal ${money(jobSubtotal(job))}`;
    paintTotals();
}

function updateLabor(job, card) {
    const description = card.querySelector('[data-entry="laborDescription"]').value.trim();
    const hours = Number(card.querySelector('[data-entry="laborHours"]').value || 0);
    const rate = Number(String(card.querySelector('[data-entry="laborRate"]').value || "").replace(/[^0-9.]/g, "") || 0);
    job.labor = description || hours || rate ? [{ description, hours, rate }] : [];
    const amount = card.querySelector("[data-labor-amount]");
    if (amount) amount.textContent = money(hours * rate);
    const sub = card.querySelector(".estimate-job-sub");
    if (sub) sub.textContent = `Job subtotal ${money(jobSubtotal(job))}`;
    paintTotals();
}

function jobSubtotal(job) {
    const parts = (job.parts || []).reduce((sum, part) => sum + Number(part.qty || 0) * Number(part.unitPrice || 0), 0);
    const labor = (job.labor || []).reduce((sum, row) => sum + Number(row.hours || 0) * Number(row.rate || 0), 0);
    return parts + labor;
}

function partProblem(part) {
    const started = [part.partNumber, part.description, part.qty, part.unitPrice]
        .some((value) => String(value || "").trim() !== "");
    if (!started) return "empty";
    if (!String(part.partNumber || "").trim()) return "incomplete";
    if (!(Number(part.qty) > 0)) return "incomplete";
    if (!(Number(part.unitPrice) > 0)) return "incomplete";
    return "";
}

function paintTotals() {
    const sub = jobs.reduce((sum, job) => sum + jobSubtotal(job), 0);
    document.getElementById("subtotal").textContent = money(sub);
    document.getElementById("grandTotal").textContent = money(sub);
}

function onPartsFile(job, file) {
    if (!file) return;
    job.sourceName = file.name;
    showMessage(`Got ${file.name}. Extraction comes next.`);
    render();
}

function readEstimate() {
    const sub = jobs.reduce((sum, job) => sum + jobSubtotal(job), 0);
    return {
        id: estimateId,
        status: estimateStatus,
        revision: estimateRevision,
        parentId,
        estimateNo: document.getElementById("estimateNo")?.textContent || "",
        customerName: document.getElementById("customerName")?.value || "",
        customerPhone: document.getElementById("customerPhone")?.value || "",
        customerEmail: document.getElementById("customerEmail")?.value || "",
        vin: document.getElementById("vin")?.value || "",
        roNumber: document.getElementById("roNumber")?.value || "",
        showPartNumbers,
        showLaborDetail,
        jobs,
        subtotal: sub,
        grandTotal: sub,
    };
}

async function saveDraft() {
    const problem = firstPartProblem();
    if (problem) {
        showMessage(problem);
        return;
    }

    showMessage("Saving...");
    try {
        const saved = await saveEstimateDraft(readEstimate());
        estimateId = saved.id;
        estimateStatus = "draft";
        estimateRevision = Number(saved.revision || 1);
        originalAdvisorName = saved.advisorName || originalAdvisorName;
        paintLegal();
        showMessage(`Saved. Revision ${estimateRevision}.`);
        dirty = false;
    } catch (err) {
        showMessage(err?.message || "Could not save.");
    }
}


function firstPartProblem() {
    for (const job of jobs) {
        for (const part of job.parts || []) {
            if (partProblem(part) === "incomplete") return "Finish adding the part or delete the line.";
        }
    }
    return "";
}

async function printEstimate() {
    const { jsPDF } = await import("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/+esm");
    const html2canvas = (await import("https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/+esm")).default;
    const node = document.querySelector(".estimate-doc");
    if (!node) return;
    const wasPreview = node.classList.contains("is-preview");
    if (!wasPreview) node.classList.add("is-preview");

    node.querySelectorAll('[data-entry="laborDescription"]').forEach((input) => {
        const full = document.createElement("div");
        full.className = "labor-full";
        full.textContent = input.value || "";
        input.replaceWith(full);
    });
    await new Promise((resolve) => requestAnimationFrame(resolve));

    const hidden = node.querySelectorAll(".estimate-doc-actions, .estimate-source-btn, .estimate-plus, .estimate-add-job, #estimateMessage, button");
    hidden.forEach((el) => { el.dataset.was = el.style.display; el.style.display = "none"; });

    const canvas = await html2canvas(node, { scale: 2, backgroundColor: "#ffffff" });
    hidden.forEach((el) => { el.style.display = el.dataset.was || ""; });
    if (!wasPreview) node.classList.remove("is-preview");

    const doc = new jsPDF("p", "pt", "letter");
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const imgWidth = pageWidth - 40;
    const imgHeight = canvas.height * imgWidth / canvas.width;
    const img = canvas.toDataURL("image/png");

    let left = imgHeight;
    let position = 20;
    doc.addImage(img, "PNG", 20, position, imgWidth, imgHeight);
    left -= pageHeight;
    while (left > 0) {
        position = left - imgHeight + 20;
        doc.addPage();
        doc.addImage(img, "PNG", 20, position, imgWidth, imgHeight);
        left -= pageHeight;
    }

  const blob = doc.output("blob");
  const file = new File([blob], `estimate-${estimateId || "draft"}.pdf`, { type: "application/pdf" });
  const canShare = navigator.share && navigator.canShare?.({ files: [file] });
  if (canShare) {
    try {
      await navigator.share({ files: [file], title: "Estimate" });
      return;
    } catch (err) {
      if (err?.name === "AbortError") return;
    }
  }
  doc.save(file.name);
  render();
}

function showMessage(text) {
    if (messageEl) messageEl.textContent = text;
}

function money(value) {
    return `$${Number(value || 0).toFixed(2)}`;
}

function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}