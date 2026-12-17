// public/js/shared/working.js
// Shared working circle for any button that saves or loads.

export function showWorking(button, text = "Working…") {
  if (!button) return;
  if (!button.dataset.workingLabel) {
    button.dataset.workingLabel = button.textContent || "";
  }
  button.disabled = true;
  button.innerHTML = `<span class="dexp-spinner"></span> ${text}`;
}

export function clearWorking(button, text = "") {
  if (!button) return;
  button.disabled = false;
  button.textContent = text || button.dataset.workingLabel || "Done";
}