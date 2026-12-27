// public/pages/estimate/estimate-page.js

import { protectRoute } from "/js/core/router.js";
import { renderAppHeader } from "/js/shared/app-header.js";
import { getSession } from "/js/core/session.js";
import { saveEstimateDraft, listEstimates, getEstimate, listRevisions, deleteEstimate } from "/js/services/firestore/estimate-service.js";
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
let skipLeaveSave = false;
let laborModalJob = null;
let previewMode = false;
let previewPdfUrl = "";
let originalAdvisorName = "";
let dealerSettings = { validityDays: 30, warrantyStatement: "", legalFooter: "", address: "", phone: "", shopSuppliesPercent: 0, shopSuppliesMax: 0, taxPercent: 0 };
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

function formatPhoneInput(value) {
  const digits = String(value || "")
    .replace(/\D/g, "")
    .slice(0, 10);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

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
    document.getElementById("estimateNo").textContent = "New";

    document.getElementById("btnAddJob")?.addEventListener("click", () => addJob());
    document.getElementById("btnBack")?.addEventListener("click", () => {
        skipLeaveSave = true;
        dirty = false;
        window.location.href = "/pages/dashboard/index.html";
    });
    document.getElementById("btnSaveDraft")?.addEventListener("click", saveDraft);
    document.getElementById("btnPreview")?.addEventListener("click", togglePreview);
    document.getElementById("btnPrint")?.addEventListener("click", async () => {
        const win = window.open("about:blank", "_blank");
        showMessage("Building print…");
        const pdfDoc = await buildEstimatePdf();
        if (!pdfDoc) {
            if (win) win.close();
            showMessage("Could not build print.");
            return;
        }
        const url = URL.createObjectURL(pdfDoc.output("blob"));
        if (!win) {
            pdfDoc.save("estimate.pdf");
            showMessage("Popup blocked. PDF downloaded instead.");
            return;
        }
        win.location = url;
        showMessage("");
    });
    document.getElementById("btnDownload")?.addEventListener("click", downloadEstimate);
    document.getElementById("btnDelete")?.addEventListener("click", deleteCurrent);
    document.getElementById("btnRevisions")?.addEventListener("click", showRevisions);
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
        if (dirty && !skipLeaveSave) saveDraft();
    });
    const phoneInput = document.getElementById("customerPhone");
    if (phoneInput) {
        phoneInput.addEventListener("input", () => {
            phoneInput.value = formatPhoneInput(phoneInput.value);
        });
    }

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
    syncRevisionButton();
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
        shopSuppliesPercent: Math.max(0, Number(data.estimateShopSuppliesPercent || 0)),
        shopSuppliesMax: Math.max(0, Number(data.estimateShopSuppliesMax || 0)),
        taxPercent: Math.max(0, Number(data.estimateTaxPercent || 0)),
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
    const lastRow = document.getElementById("lastModifiedRow");
    const lastBy = document.getElementById("lastModifiedBy");
    if (lastRow && lastBy) {
        const name = window._lastModifiedBy || "";
        lastBy.textContent = name;
        lastRow.style.display = name ? "" : "none";
    }
}

async function togglePreview() {
    const doc = document.querySelector(".estimate-doc");
    const previewBox = document.getElementById("estimatePdfPreview");
    const frame = document.getElementById("estimatePdfFrame");
    const btn = document.getElementById("btnPreview");
    if (!doc || !previewBox || !frame || !btn) return;

    if (previewMode) {
        // Back to edit
        previewMode = false;
        if (previewPdfUrl) {
            URL.revokeObjectURL(previewPdfUrl);
            previewPdfUrl = "";
        }
        frame.src = "";
        previewBox.style.display = "none";
        doc.classList.remove("hidden-for-pdf");
        btn.textContent = "Preview";
        showMessage("");
        return;
    }

    // Enter real PDF preview
    showMessage("Building preview…");
    const pdfDoc = await buildEstimatePdf();
    if (!pdfDoc) {
        showMessage("Could not build preview.");
        return;
    }
    const blob = pdfDoc.output("blob");
    if (previewPdfUrl) URL.revokeObjectURL(previewPdfUrl);
    previewPdfUrl = URL.createObjectURL(blob);
    frame.src = previewPdfUrl + "#toolbar=0&navpanes=0&scrollbar=0";
    previewBox.style.display = "";
    doc.classList.add("hidden-for-pdf");
    previewMode = true;
    btn.textContent = "Edit";
    showMessage("");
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
    if (phone) phone.value = formatPhoneInput(ro.customerPhone || "");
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
    document.getElementById("customerPhone").value = formatPhoneInput(saved.customerPhone || "");
    document.getElementById("customerEmail").value = saved.customerEmail || "";
    document.getElementById("vin").value = saved.vin || "";
    document.getElementById("roNumber").value = saved.roNumber || "";
    document.getElementById("estimateNo").textContent = saved.estimateNo || saved.id || "";
    jobs = Array.isArray(saved.jobs) ? saved.jobs : [];
    originalAdvisorName = saved.advisorName || "";
    window._lastModifiedBy = saved.updatedByName || "";
    showPartNumbers = saved.showPartNumbers !== false;
    showLaborDetail = saved.showLaborDetail !== false;
    const partBox = document.getElementById("showPartNumbers");
    const laborBox = document.getElementById("showLaborDetail");
    if (partBox) partBox.checked = showPartNumbers;
    if (laborBox) laborBox.checked = showLaborDetail;
    applyDisplayOptions();
    paintLegal();
    render();
    syncRevisionButton();
    showMessage(`Opened. Revision ${estimateRevision}.`);
}

async function showRevisions() {
    if (!estimateId) {
        showMessage("Save the estimate first.");
        return;
    }
    const list = document.getElementById("revisionsList");
    if (!list) return;
    list.innerHTML = "Loading…";
    const revs = await listRevisions(estimateId);
    if (!revs.length) {
        list.innerHTML = "<span>No previous revisions.</span>";
        return;
    }
    list.innerHTML = revs.map((r) => {
        const when = r.savedAtMs ? new Date(r.savedAtMs).toLocaleString() : "";
        return `<button type="button" data-rev="${escapeHtml(r.revision)}" style="display:block;margin:4px 0;text-align:left;">Revision ${r.revision} · ${escapeHtml(r.updatedByName || "—")} · ${escapeHtml(when)}</button>`;
    }).join("");
    list.querySelectorAll("[data-rev]").forEach((btn) => {
        btn.addEventListener("click", () => loadRevision(btn.dataset.rev));
    });
}

async function loadRevision(rev) {
    const revs = await listRevisions(estimateId);
    const found = revs.find((r) => String(r.revision) === String(rev));
    if (!found) return;
    document.getElementById("customerName").value = found.customerName || "";
    document.getElementById("customerPhone").value = formatPhoneInput(found.customerPhone || "");
    document.getElementById("customerEmail").value = found.customerEmail || "";
    document.getElementById("vin").value = found.vin || "";
    document.getElementById("roNumber").value = found.roNumber || "";
    jobs = Array.isArray(found.jobs) ? found.jobs : [];
    render();
    showMessage(`Loaded Revision ${rev}. Save to keep it as the current version.`);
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
    if (phone) phone.value = formatPhoneInput(ro.customerPhone || "");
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
    const jobCards = document.querySelectorAll(".estimate-job");
    const last = jobCards[jobCards.length - 1];
    if (last) {
        last.scrollIntoView({ behavior: "smooth", block: "center" });
    }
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
            <td colspan="2"><input data-entry="laborDescription" type="text" placeholder="Labor" value="${escapeHtml(labor.description)}" /></td>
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
    const field = input.dataset.partField;
    const part = job.parts[index];
    if (!part) return;
    if (field === "unitPrice") {
        part.unitPrice = String(input.value || "").replace(/[^0-9.]/g, "");
    } else {
        part[field] = input.value;
    }
    const amountEl = input.closest("tr")?.querySelector(`[data-part-amount="${index}"]`);
    if (amountEl) {
        const amount = Number(part.qty || 0) * Number(part.unitPrice || 0);
        amountEl.textContent = amount ? money(amount) : "";
    }
    paintTotals();
}

function updateLabor(job, card) {
    const hours = card.querySelector('[data-entry="laborHours"]')?.value || "";
    const rate = String(card.querySelector('[data-entry="laborRate"]')?.value || "").replace(/[^0-9.]/g, "");
    const description = card.querySelector('[data-entry="laborDescription"]')?.value || "";
    job.labor = [{ description, hours, rate }];
    const amountEl = card.querySelector("[data-labor-amount]");
    if (amountEl) amountEl.textContent = money(Number(hours || 0) * Number(rate || 0));
    paintTotals();
}

function jobSubtotal(job) {
    const parts = (job.parts || []).reduce((sum, part) => sum + Number(part.qty || 0) * Number(part.unitPrice || 0), 0);
    const labor = job.labor?.[0] || {};
    return parts + Number(labor.hours || 0) * Number(labor.rate || 0);
}

function partProblem(part) {
    if (!(Number(part.qty) > 0)) return "incomplete";
    if (!(Number(part.unitPrice) > 0)) return "incomplete";
    return "";
}

function paintTotals() {
    const sub = jobs.reduce((sum, job) => sum + jobSubtotal(job), 0);

    let shopSupplies = 0;
    if (sub >= 600 && dealerSettings.shopSuppliesMax > 0) {
        shopSupplies = dealerSettings.shopSuppliesMax;
    } else {
        shopSupplies = sub * (dealerSettings.shopSuppliesPercent / 100);
    }

    const afterSupplies = sub + shopSupplies;
    const tax = afterSupplies * (dealerSettings.taxPercent / 100);
    const grand = afterSupplies + tax;

    document.getElementById("subtotal").textContent = money(sub);

    const shopRow = document.getElementById("shopSuppliesRow");
    const shopEl = document.getElementById("shopSupplies");
    if (shopRow && shopEl) {
        shopEl.textContent = money(shopSupplies);
        shopRow.style.display = shopSupplies > 0 ? "" : "none";
    }

    const taxRow = document.getElementById("taxRow");
    const taxEl = document.getElementById("tax");
    if (taxRow && taxEl) {
        taxEl.textContent = money(tax);
        taxRow.style.display = tax > 0 ? "" : "none";
    }

    document.getElementById("grandTotal").textContent = money(grand);
}

async function onPartsFile(job, file) {
    if (!file) return;
    job.sourceName = file.name;
    showMessage("Reading parts list…");

    try {
        const parts = await extractPartsFromImage(file);
        if (!parts.length) {
            showMessage("No parts found. Try a clearer screenshot of the table.");
            render();
            return;
        }
        // Drop the blank starter line if it is still empty
        job.parts = job.parts.filter((p) => p.partNumber || p.description || p.qty || p.unitPrice);
        if (!job.parts.length) job.parts = [];
        job.parts.push(...parts);
        showMessage(`Added ${parts.length} part${parts.length === 1 ? "" : "s"}. Review and edit.`);
        render();
    } catch (err) {
        console.error(err);
        showMessage(`Could not read the parts list: ${err?.message || err}`);
        render();
    }
}

async function extractPartsFromImage(file) {
    const img = await loadImage(file);
    const canvas = preprocessForOcr(img);

    // Load Tesseract via script tag so the worker paths resolve cleanly
    if (!window.Tesseract) {
        await new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
            script.onload = resolve;
            script.onerror = () => reject(new Error("Could not load OCR library"));
            document.head.appendChild(script);
        });
    }

    const worker = await window.Tesseract.createWorker("eng", 1, {
        workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/worker.min.js",
        corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5",
        langPath: "https://tessdata.projectnaptha.com/4.0.0",
        logger: (m) => console.log("ocr", m),
    });

    await worker.setParameters({ tessedit_pageseg_mode: "4" });
    const { data } = await worker.recognize(canvas);
    await worker.terminate();

    const text = data?.text || "";
    console.log("OCR text:", text);
    if (!text.trim()) throw new Error("OCR returned empty text");

    return parsePartsText(text);
}

function loadImage(file) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = URL.createObjectURL(file);
    });
}

function preprocessForOcr(img) {
    const canvas = document.createElement("canvas");
    const scale = Math.min(2, 1600 / Math.max(img.width, img.height));
    canvas.width = img.width * scale;
    canvas.height = img.height * scale;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imageData.data;
    for (let i = 0; i < d.length; i += 4) {
        const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        const contrast = Math.min(255, Math.max(0, (gray - 128) * 1.6 + 128));
        d[i] = d[i + 1] = d[i + 2] = contrast;
    }
    ctx.putImageData(imageData, 0, 0);
    return canvas;
}

function parsePartsText(text) {
    const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parts = [];
    const priceRe = /([\d,]+\.\d{2})/g;

    for (const line of lines) {
        const priceMatches = [...line.matchAll(priceRe)];
        if (priceMatches.length < 1) continue;

        // Prefer the last two prices as unit and extended
        const prices = priceMatches.map((m) => Number(m[1].replace(/,/g, "")));
        const unitPrice = prices.length >= 2 ? prices[prices.length - 2] : prices[0];
        const extended = prices[prices.length - 1];
        if (!(unitPrice > 0)) continue;

        // Recover qty from extended / unit when the math is clean
        let qty = 1;
        if (extended > unitPrice && unitPrice > 0) {
            const calculated = extended / unitPrice;
            const rounded = Math.round(calculated);
            if (rounded >= 1 && rounded <= 99 && Math.abs(calculated - rounded) < 0.05) {
                qty = rounded;
            }
        }

        // Part number: longest-looking alphanumeric with digit + hyphen
        const tokens = line.split(/\s+/);
        let partNumber = "";
        let partIndex = -1;
        for (let i = 0; i < tokens.length; i++) {
            const clean = tokens[i].replace(/[^A-Z0-9-]/gi, "");
            if (clean.length >= 5 && /\d/.test(clean) && (clean.includes("-") || clean.length >= 8)) {
                partNumber = clean;
                partIndex = i;
                break;
            }
        }
        if (!partNumber) continue;

        // Description = tokens after the part number, stopping before the first price-like token
        const descTokens = [];
        for (let i = partIndex + 1; i < tokens.length; i++) {
            const t = tokens[i];
            if (/^[\d,]+\.\d{2}$/.test(t) || /^[\d,]+$/.test(t)) break;
            descTokens.push(t);
        }

        let description = descTokens
            .join(" ")
            .replace(/[^A-Z0-9 \-/]/gi, " ")
            // Aggressive removal of the specific OCR junk we keep seeing
            .replace(/\b(FrEEmEE|FEEEmEE|FEEEmEEE|FEEEmE|EmEEE|EmEE|wEwmw|mmmw|mmm|v\s*\d*|v\s*w\w*)\b/gi, " ")
            .replace(/\b(Cc|FEE|Emm|Ess|sss|xxx)\b/gi, " ")
            .replace(/\b\d+\b/g, " ")
            .replace(/\s+/g, " ")
            .trim();

        // Protect known good words and strip only true junk at the end
        description = description
            .replace(/\s+(Fr|FEE|Em|wE|mm|v)\w*$/i, "")
            .trim();

        parts.push({
            partNumber,
            description: description || "",
            qty: String(qty),
            unitPrice: String(unitPrice),
        });
    }

    // Deduplicate by part number, keep first
    const seen = new Set();
    return parts.filter((p) => {
        if (seen.has(p.partNumber)) return false;
        seen.add(p.partNumber);
        return true;
    });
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
        shopSuppliesPercent: dealerSettings.shopSuppliesPercent,
        shopSuppliesMax: dealerSettings.shopSuppliesMax,
        shopSupplies: (() => {
            if (sub >= 600 && dealerSettings.shopSuppliesMax > 0) {
                return dealerSettings.shopSuppliesMax;
            }
            return sub * (dealerSettings.shopSuppliesPercent / 100);
        })(),
        taxPercent: dealerSettings.taxPercent,
        tax: (() => {
            let ss = (sub >= 600 && dealerSettings.shopSuppliesMax > 0)
                ? dealerSettings.shopSuppliesMax
                : sub * (dealerSettings.shopSuppliesPercent / 100);
            return (sub + ss) * (dealerSettings.taxPercent / 100);
        })(),
        grandTotal: (() => {
            let ss = (sub >= 600 && dealerSettings.shopSuppliesMax > 0)
                ? dealerSettings.shopSuppliesMax
                : sub * (dealerSettings.shopSuppliesPercent / 100);
            const tax = (sub + ss) * (dealerSettings.taxPercent / 100);
            return sub + ss + tax;
        })(),
    };
}

async function saveDraft() {
    const problem = firstPartProblem();
    if (problem) {
        showMessage(problem);
        return;
    }

    const name = String(document.getElementById("customerName")?.value || "").trim();
    const vin = String(document.getElementById("vin")?.value || "").trim();
    const ro = String(document.getElementById("roNumber")?.value || "").trim();
    if (!name && !vin && !ro) {
        const msg = document.getElementById("estimateMessage");
        if (msg) {
            msg.textContent = "Enter a customer name, VIN, or RO number before saving.";
            msg.style.color = "#b91c1c";
            msg.style.fontWeight = "700";
            msg.style.fontSize = "16px";
        }
        return;
    }

    showMessage("Saving...");
    try {
        const saved = await saveEstimateDraft(readEstimate());
        estimateId = saved.id;
        estimateStatus = "draft";
        estimateRevision = Number(saved.revision || 1);
        originalAdvisorName = saved.advisorName || originalAdvisorName;
        window._lastModifiedBy = saved.updatedByName || "";
        if (saved.estimateNo) document.getElementById("estimateNo").textContent = saved.estimateNo;
        paintLegal();
        syncRevisionButton();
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

async function buildEstimatePdf() {
  const { jsPDF } = await import("https://cdn.jsdelivr.net/npm/jspdf@2.5.2/+esm");
  const doc = new jsPDF("p", "pt", "letter");
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const bottom = pageHeight - 40;
  let y = margin;

  function ensure(space) {
    if (y + space > bottom) {
      doc.addPage();
      y = margin;
    }
  }

  function line(yPos, x1, x2) {
    doc.setDrawColor(220);
    doc.setLineWidth(0.4);
    doc.line(x1, yPos, x2, yPos);
  }

  // Header
  doc.setFont("times", "bold");
  doc.setFontSize(16);
  doc.setTextColor(17);
  const dealer = document.getElementById("dealerName")?.textContent || "Dealer";
  doc.text(dealer, margin, y);
  const estNo = document.getElementById("estimateNo")?.textContent || "New";
  const estDate = document.getElementById("estimateDate")?.textContent || "";
  doc.setFontSize(11);
  doc.setFont("times", "normal");
  doc.text(`Estimate ${estNo}`, pageWidth - margin, y - 4, { align: "right" });
  doc.text(`Date ${estDate}`, pageWidth - margin, y + 10, { align: "right" });
  y += 22;

  const store = document.getElementById("dealerStore")?.textContent || "";
  if (store) {
    doc.setFontSize(10);
    doc.setTextColor(80);
    doc.text(store, margin, y);
    y += 14;
  }
  line(y, margin, pageWidth - margin);
  y += 16;

  // Customer
  doc.setFont("times", "normal");
  doc.setFontSize(11);
  doc.setTextColor(17);
  const fields = [
    ["Customer", document.getElementById("customerName")?.value || ""],
    ["Phone", document.getElementById("customerPhone")?.value || ""],
    ["Email", document.getElementById("customerEmail")?.value || ""],
    ["VIN", document.getElementById("vin")?.value || ""],
    ["RO #", document.getElementById("roNumber")?.value || ""],
  ];
  for (const [label, value] of fields) {
    if (!value) continue;
    ensure(16);
    doc.setFont("times", "bold");
    doc.text(label, margin, y);
    doc.setFont("times", "normal");
    doc.text(String(value), margin + 70, y);
    y += 15;
  }
  y += 6;
  line(y, margin, pageWidth - margin);
  y += 16;

  function jobBlockHeight(job) {
    doc.setFont("times", "normal");
    doc.setFontSize(10);
    let h = 34;
    const parts = (job.parts || []).filter((p) => p.description || p.partNumber || p.qty || p.unitPrice);
    if (parts.length) {
      h += 22;
      const descW = showPartNumbers ? 210 : 280;
      for (const part of parts) {
        const lines = doc.splitTextToSize(String(part.description || "—"), descW);
        h += Math.max(14, lines.length * 12);
      }
    }
    const labor = job.labor?.[0] || {};
    if (labor.description || labor.hours || labor.rate) {
      const lines = doc.splitTextToSize(String(labor.description || "Labor"), contentWidth - 160);
      h += 20 + Math.max(14, lines.length * 12);
    }
    h += 36;
    return h;
  }

  // Jobs
  for (let ji = 0; ji < jobs.length; ji++) {
    const job = jobs[ji];
    const needed = jobBlockHeight(job);
    if (needed <= bottom - margin && y + needed > bottom) {
      doc.addPage();
      y = margin;
    }
    ensure(28);
    doc.setFont("times", "bold");
    doc.setFontSize(13);
    doc.setTextColor(17);
    doc.text(job.title || `Job ${ji + 1}`, margin, y);
    y += 16;

    // Parts header
    if (job.parts?.some(p => p.description || p.partNumber || p.qty || p.unitPrice)) {
      const right = pageWidth - margin;
      const amountX = right;
      const unitX = right - 70;
      const qtyX = right - 130;
      const partX = margin + 230;
      const descW = showPartNumbers ? partX - margin - 10 : qtyX - margin - 40;

      ensure(18);
      doc.setFont("times", "bold");
      doc.setFontSize(9);
      doc.setTextColor(80);
      doc.text("Description", margin, y);
      if (showPartNumbers) doc.text("Part", partX, y);
      doc.text("Qty", qtyX, y, { align: "right" });
      doc.text("Unit", unitX, y, { align: "right" });
      doc.text("Amount", amountX, y, { align: "right" });
      y += 4;
      line(y, margin, right);
      y += 12;

      doc.setFont("times", "normal");
      doc.setFontSize(10);
      doc.setTextColor(17);
      for (const part of job.parts) {
        if (!(part.description || part.partNumber || part.qty || part.unitPrice)) continue;
        const desc = String(part.description || "").trim() || "—";
        const lines = doc.splitTextToSize(desc, descW);
        const rowH = Math.max(14, lines.length * 12);
        ensure(rowH + 2);
        doc.text(lines, margin, y);
        if (showPartNumbers) doc.text(String(part.partNumber || ""), partX, y);
        doc.text(String(part.qty || ""), qtyX, y, { align: "right" });
        doc.text(money(part.unitPrice), unitX, y, { align: "right" });
        doc.text(money(Number(part.qty || 0) * Number(part.unitPrice || 0)), amountX, y, { align: "right" });
        y += rowH;
      }
      y += 4;
    }

    // Labor
    const labor = job.labor?.[0] || {};
    if (labor.description || labor.hours || labor.rate) {
      ensure(28);
      doc.setFont("times", "bold");
      doc.setFontSize(10);
      doc.setTextColor(80);
      doc.text("Labor", margin, y);
      y += 12;
      doc.setFont("times", "normal");
      doc.setTextColor(17);
      const laborText = String(labor.description || "").trim() || "Labor";
      const laborLines = doc.splitTextToSize(laborText, contentWidth - 160);
      const laborH = Math.max(14, laborLines.length * 12);
      ensure(laborH + 2);
      doc.text(laborLines, margin, y);
      if (showLaborDetail) {
        doc.text(String(labor.hours || ""), pageWidth - margin - 140, y, { align: "right" });
        doc.text(money(labor.rate), pageWidth - margin - 70, y, { align: "right" });
      }
      doc.text(money(Number(labor.hours || 0) * Number(labor.rate || 0)), pageWidth - margin, y, { align: "right" });
      y += laborH + 4;
    }

    // Job subtotal
    ensure(16);
    doc.setFont("times", "bold");
    doc.setFontSize(11);
    doc.text(`Job subtotal ${money(jobSubtotal(job))}`, pageWidth - margin, y, { align: "right" });
    y += 18;
    line(y, margin, pageWidth - margin);
    y += 14;
  }

  // Totals
  const sub = jobs.reduce((sum, job) => sum + jobSubtotal(job), 0);
  let shopSupplies = 0;
  if (sub >= 600 && dealerSettings.shopSuppliesMax > 0) {
    shopSupplies = dealerSettings.shopSuppliesMax;
  } else {
    shopSupplies = sub * (dealerSettings.shopSuppliesPercent / 100);
  }
  const tax = (sub + shopSupplies) * (dealerSettings.taxPercent / 100);
  const grand = sub + shopSupplies + tax;

  ensure(60);
  doc.setFont("times", "normal");
  doc.setFontSize(11);
  doc.setTextColor(17);
  const totals = [["Subtotal", sub]];
  if (shopSupplies > 0) totals.push(["Shop supplies", shopSupplies]);
  if (tax > 0) totals.push(["Tax", tax]);
  totals.push(["Grand total", grand]);
  for (const [label, val] of totals) {
    doc.setFont("times", label === "Grand total" ? "bold" : "normal");
    doc.text(label, pageWidth - margin - 120, y);
    doc.text(money(val), pageWidth - margin, y, { align: "right" });
    y += 15;
  }
  y += 10;

  // Prepared / legal
  const prepared = document.getElementById("preparedBy")?.textContent || "";
  if (prepared) {
    ensure(16);
    doc.setFont("times", "normal");
    doc.setFontSize(10);
    doc.text(`Prepared by ${prepared}`, margin, y);
    y += 14;
  }
  const lastBy = window._lastModifiedBy || "";
  if (lastBy) {
    ensure(14);
    doc.text(`Last modified by ${lastBy}`, margin, y);
    y += 14;
  }
  const legal = document.getElementById("estimateLegal")?.textContent || "";
  if (legal) {
    const lines = doc.splitTextToSize(legal, contentWidth);
    ensure(lines.length * 11 + 4);
    doc.setFontSize(9);
    doc.setTextColor(80);
    doc.text(lines, margin, y);
    y += lines.length * 11 + 6;
  }
  const warranty = document.getElementById("estimateWarranty")?.textContent || "";
  if (warranty && warranty !== legal) {
    const lines = doc.splitTextToSize(warranty, contentWidth);
    ensure(lines.length * 11 + 4);
    doc.setFontSize(9);
    doc.text(lines, margin, y);
  }

  // Page numbers
  const total = doc.internal.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFont("times", "normal");
    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(`Page ${i} of ${total}`, pageWidth / 2, pageHeight - 22, { align: "center" });
  }

  return doc;
}

async function downloadEstimate() {
  const doc = await buildEstimatePdf();
  if (!doc) return;
  const name = document.getElementById("estimateNo")?.textContent || estimateId || "draft";
  doc.save(`estimate-${name}.pdf`);
}

async function deleteCurrent() {
  if (!estimateId) {
    showMessage("Save the estimate first.");
    return;
  }
  const ok = confirm("Delete this estimate? This cannot be undone.");
  if (!ok) return;

  try {
    await deleteEstimate(estimateId);
    showMessage("Deleted.");
    setTimeout(() => {
      window.location.href = "/pages/dashboard/index.html";
    }, 600);
  } catch (err) {
    showMessage(err.message || "Could not delete.");
  }
}

function showMessage(text) {
    if (!messageEl) return;
    messageEl.textContent = text;
    messageEl.style.color = "";
    messageEl.style.fontWeight = "";
    messageEl.style.fontSize = "";
}

function syncRevisionButton() {
    const btn = document.getElementById("btnRevisions");
    if (!btn) return;
    const show = estimateRevision > 1;
    btn.style.display = show ? "" : "none";
    if (!show) {
        const list = document.getElementById("revisionsList");
        if (list) list.innerHTML = "";
    }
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
