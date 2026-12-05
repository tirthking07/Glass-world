/**
 * Shared Instant Glass Area & Weight Estimator + iOS PWA Install Modal.
 */
import { calcGlassWeightKg, calcItemArea, escapeHtml } from "./calc.js";

const THICKNESSES = ["4mm", "5mm", "6mm", "8mm", "10mm", "12mm", "15mm", "19mm"];
const UNITS = ["in", "ft", "cm", "mm"];

export function createEstimatorState(defaultRounding = 0) {
  return {
    width: 36,
    height: 72,
    unit: "in",
    thickness: "10mm",
    quantity: 1,
    rounding: Number(defaultRounding) || 0,
  };
}

export function renderEstimatorModalHtml(est, allowUseInOrder = false) {
  const area = calcItemArea(est.width, est.height, est.unit, est.quantity, est.rounding);
  const weightKg = calcGlassWeightKg(area.actualTotalSqm, est.thickness);
  const pieceWeightKg = Number((weightKg / Math.max(1, parseInt(est.quantity, 10) || 1)).toFixed(2));

  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet">
        <div class="modal-head">
          <h3>Quick Glass Area &amp; Weight</h3>
          <button type="button" class="btn btn-outline btn-sm" data-action="close-modal">Close</button>
        </div>
        <div class="modal-body stack">
          <div class="grid-3">
            <label class="field">
              <span class="field-label">Width</span>
              <input type="number" step="any" min="0.1" class="input mono js-est-input" data-key="width" value="${est.width}" />
            </label>
            <label class="field">
              <span class="field-label">Height</span>
              <input type="number" step="any" min="0.1" class="input mono js-est-input" data-key="height" value="${est.height}" />
            </label>
            <label class="field">
              <span class="field-label">Unit</span>
              <select class="select js-est-input" data-key="unit">
                ${UNITS.map((u) => `<option value="${u}" ${est.unit === u ? "selected" : ""}>${u}</option>`).join("")}
              </select>
            </label>
          </div>

          <div class="grid-2">
            <label class="field">
              <span class="field-label">Thickness</span>
              <select class="select js-est-input" data-key="thickness">
                ${THICKNESSES.map((t) => `<option value="${t}" ${est.thickness === t ? "selected" : ""}>${t}</option>`).join("")}
              </select>
            </label>
            <label class="field">
              <span class="field-label">Quantity</span>
              <input type="number" min="1" step="1" class="input mono js-est-input" data-key="quantity" value="${est.quantity}" />
            </label>
          </div>

          <div class="field">
            <span class="field-label">Billing Dimension Rounding</span>
            <div class="seg-group">
              <button type="button" class="seg-btn ${est.rounding === 0 ? "active" : ""}" data-action="est-round" data-val="0">Exact</button>
              <button type="button" class="seg-btn ${est.rounding === 3 ? "active" : ""}" data-action="est-round" data-val="3">Nearest 3"</button>
              <button type="button" class="seg-btn ${est.rounding === 6 ? "active" : ""}" data-action="est-round" data-val="6">Nearest 6"</button>
            </div>
          </div>

          <div id="est-results-box" style="background:var(--bg);border:1px solid var(--border);border-radius:12px;padding:14px">
            ${renderEstimatorResultsInner(area, weightKg, pieceWeightKg, est.rounding)}
          </div>

          ${
            allowUseInOrder
              ? `<button type="button" class="btn btn-primary btn-block" data-action="est-use-in-order">Use Dimensions in New Order</button>`
              : ""
          }
        </div>
      </div>
    </div>
  `;
}

export function renderEstimatorResultsInner(area, weightKg, pieceWeightKg, rounding) {
  return `
    <div class="grid-3">
      <div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">BILLABLE AREA</div>
        <div class="mono" style="font-size:17px;font-weight:800;color:var(--teal)">${area.totalSqft.toFixed(2)} sq.ft</div>
        ${rounding > 0 && area.roundedApplied ? `<div style="font-size:11px;color:var(--muted)">Actual: ${area.actualTotalSqft.toFixed(2)} sf (${escapeHtml(area.billedInLabel)})</div>` : ""}
      </div>
      <div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">METRIC AREA</div>
        <div class="mono" style="font-size:17px;font-weight:800;color:var(--ink)">${area.totalSqm.toFixed(3)} m²</div>
      </div>
      <div>
        <div style="font-size:11px;color:var(--muted);font-weight:700">EST. WEIGHT</div>
        <div class="mono" style="font-size:17px;font-weight:800;color:var(--ink)">${weightKg.toFixed(1)} kg</div>
        <div style="font-size:11px;color:var(--muted)">${pieceWeightKg.toFixed(1)} kg/pc</div>
      </div>
    </div>
    <div class="helper-hint" style="margin-top:8px">Calculated at ~2.5 kg per m² per mm thickness for safe transport planning.</div>
  `;
}

export function renderIosInstallModalHtml(appName) {
  return `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet">
        <div class="modal-head">
          <h3>Install ${escapeHtml(appName)} on iPhone / iPad</h3>
          <button type="button" class="btn btn-outline btn-sm" data-action="close-modal">Close</button>
        </div>
        <div class="modal-body stack" style="font-size:14px">
          <div>1. Tap the <strong>Share</strong> icon in Safari’s toolbar.</div>
          <div>2. Scroll down and tap <strong>Add to Home Screen</strong>.</div>
          <div>3. Tap <strong>Add</strong> in the top-right corner to launch it like a native app.</div>
        </div>
      </div>
    </div>
  `;
}
