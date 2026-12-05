import { escapeHtml, fmtDate, fmtMoney } from "./calc.js";

export const MILESTONE_ORDER = [
  { key: "QUOTE_REQUESTED", label: "Quote Requested" },
  { key: "QUOTATION_SENT", label: "Quotation Sent" },
  { key: "ORDER_PLACED", label: "Order Placed" },
  { key: "IN_PREPARATION", label: "In Preparation" },
  { key: "COMPLETED_READY", label: "Completed / Ready" },
];

export function renderStatusBadge(status, label) {
  const clsMap = {
    QUOTE_REQUESTED: "badge-quote-requested",
    QUOTATION_SENT: "badge-quotation-sent",
    CHANGES_REQUESTED: "badge-changes-requested",
    ORDER_PLACED: "badge-order-placed",
    IN_PREPARATION: "badge-in-preparation",
    COMPLETED_READY: "badge-completed-ready",
    DECLINED: "badge-declined",
  };
  return `<span class="badge ${clsMap[status] || "badge-declined"}">${escapeHtml(label || status)}</span>`;
}

export function renderPaymentBadge(paymentStatus, dueStatus, overdueDays = 0) {
  const parts = [];
  if (paymentStatus === "PARTIALLY_PAID") {
    parts.push(`<span class="badge badge-partially-paid">PARTIALLY PAID</span>`);
  } else if (paymentStatus === "PAID") {
    parts.push(`<span class="badge badge-paid">PAID IN FULL</span>`);
  } else if (paymentStatus === "UNPAID") {
    parts.push(`<span class="badge badge-unpaid">UNPAID</span>`);
  }
  if (dueStatus === "OVERDUE") {
    parts.push(`<span class="badge badge-overdue">OVERDUE (${overdueDays}d)</span>`);
  } else if (dueStatus === "DUE_SOON") {
    parts.push(`<span class="badge badge-due-soon">DUE SOON</span>`);
  }
  return parts.join(" ");
}

export function renderStepper(currentStatus) {
  const idxMap = {
    QUOTE_REQUESTED: 0,
    CHANGES_REQUESTED: 0,
    QUOTATION_SENT: 1,
    ORDER_PLACED: 2,
    IN_PREPARATION: 3,
    COMPLETED_READY: 4,
  };
  const activeIdx = idxMap[currentStatus] ?? -1;
  if (currentStatus === "DECLINED") {
    return `<div class="alert-banner alert-danger"><strong>Quotation Declined</strong><span>This request was declined and is closed.</span></div>`;
  }
  return `
    <div class="stepper">
      ${MILESTONE_ORDER.map((step, i) => {
        const cls = i < activeIdx ? "done" : i === activeIdx ? "current" : "";
        const icon = i < activeIdx ? "✓" : i + 1;
        return `
          <div class="step-node ${cls}">
            <div class="step-dot">${icon}</div>
            <div class="step-label">${escapeHtml(step.label)}</div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

export function renderOrderItemsTable(items, currency = "₹", showPricing = true) {
  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Glass Spec</th>
            <th>Dimensions</th>
            <th>Qty</th>
            <th>Area</th>
            ${showPricing ? "<th>Rate</th><th>Process</th><th>Line Total</th>" : ""}
          </tr>
        </thead>
        <tbody>
          ${items
            .map(
              (it) => `
            <tr>
              <td>
                <strong>${escapeHtml(it.glass_type)}</strong> · ${escapeHtml(it.thickness)}<br />
                <small style="color:var(--muted)">${escapeHtml(it.edge_work)} · Holes: ${escapeHtml(it.cutouts_holes)}</small>
                ${it.item_notes ? `<br /><small style="color:var(--muted)">${escapeHtml(it.item_notes)}</small>` : ""}
              </td>
              <td class="mono">${it.width} × ${it.height} ${escapeHtml(it.unit)}</td>
              <td class="num">${it.quantity}</td>
              <td class="mono">${it.total_sqft.toFixed(2)} sq.ft<br /><small style="color:var(--muted)">${it.total_sqm.toFixed(2)} sq.m</small></td>
              ${
                showPricing
                  ? `<td class="mono">${fmtMoney(it.rate_per_unit, currency)}/${escapeHtml(it.pricing_unit)}</td>
                     <td class="mono">${fmtMoney(it.processing_charge, currency)}</td>
                     <td class="mono"><strong>${fmtMoney(it.line_total, currency)}</strong></td>`
                  : ""
              }
            </tr>
          `
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

export function renderShareToolbar(order, { isOwner = false } = {}) {
  const docType = order.is_billed ? "invoice" : "quote";
  const docLabel = order.is_billed ? "Invoice / Bill" : "Quotation";
  return `
    <div class="row-actions" style="margin-top:10px">
      <button class="btn btn-outline btn-sm" data-action="print-doc" data-doc="${docType}" data-order-id="${order.id}">Print / PDF ${docLabel}</button>
      <button class="btn btn-outline btn-sm" data-action="copy-doc" data-doc="${docType}" data-order-id="${order.id}">Copy Summary</button>
      <button class="btn btn-whatsapp btn-sm" data-action="wa-doc" data-doc="${docType}" data-order-id="${order.id}">WhatsApp</button>
      <button class="btn btn-outline btn-sm" data-action="email-doc" data-doc="${docType}" data-order-id="${order.id}">Email</button>
      <button class="btn btn-outline btn-sm" data-action="native-share-doc" data-doc="${docType}" data-order-id="${order.id}">Share Sheet</button>
      ${
        isOwner && order.is_billed && order.balance_due > 0
          ? `<button class="btn btn-warning btn-sm" data-action="send-reminder" data-order-id="${order.id}">Send Payment Reminder</button>`
          : ""
      }
    </div>
  `;
}

export function renderMilestoneHistory(events) {
  if (!events || !events.length) return "";
  return `
    <div style="margin-top:14px">
      <div style="font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:6px">Status Timeline</div>
      <div style="display:flex;flex-direction:column;gap:6px">
        ${events
          .slice()
          .reverse()
          .map(
            (ev) => `
          <div style="display:flex;justify-content:space-between;gap:10px;font-size:12.5px;padding:7px 10px;background:var(--surface-alt);border-radius:8px;border:1px solid var(--border)">
            <div>
              <strong>${escapeHtml(ev.status_label)}</strong>
              ${ev.note ? ` — <span style="color:var(--ink-secondary)">${escapeHtml(ev.note)}</span>` : ""}
            </div>
            <span class="mono" style="color:var(--muted);font-size:11.5px;white-space:nowrap">${fmtDate(ev.created_at)} ${ev.created_at.slice(11, 16)}</span>
          </div>
        `
          )
          .join("")}
      </div>
    </div>
  `;
}
