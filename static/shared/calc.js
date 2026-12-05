/**
 * Shared math, area conversion, GST breakdown, and formatting helpers.
 */

const UNIT_TO_FEET = {
  ft: 1.0,
  in: 1.0 / 12.0,
  cm: 1.0 / 30.48,
  mm: 1.0 / 304.8,
};

const SQFT_TO_SQM = 0.09290304;
const GLASS_KG_PER_SQM_PER_MM = 2.5;

export function parseThicknessMm(thickness) {
  if (typeof thickness === "number") return Math.max(0, thickness);
  const m = String(thickness || "").match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : 0;
}

export function calcItemArea(width, height, unit = "in", quantity = 1, roundingInches = 0) {
  const w = Math.max(0, Number(width) || 0);
  const h = Math.max(0, Number(height) || 0);
  const qty = Math.max(1, parseInt(quantity, 10) || 1);
  const factor = UNIT_TO_FEET[unit] || UNIT_TO_FEET.in;

  let wFt = w * factor;
  let hFt = h * factor;
  const actualPieceSqft = wFt * hFt;

  let roundedApplied = false;
  let billedInLabel = "";
  const step = Number(roundingInches) || 0;
  if (step > 0 && wFt > 0 && hFt > 0) {
    const rawWIn = wFt * 12;
    const rawHIn = hFt * 12;
    const billedWIn = Math.ceil((rawWIn - 1e-7) / step) * step;
    const billedHIn = Math.ceil((rawHIn - 1e-7) / step) * step;
    if (Math.abs(billedWIn - rawWIn) > 0.01 || Math.abs(billedHIn - rawHIn) > 0.01) {
      roundedApplied = true;
    }
    wFt = billedWIn / 12;
    hFt = billedHIn / 12;
    billedInLabel = `${billedWIn}" × ${billedHIn}"`;
  }

  const pieceSqft = wFt * hFt;
  const totalSqft = pieceSqft * qty;
  const totalSqm = totalSqft * SQFT_TO_SQM;
  const actualTotalSqft = actualPieceSqft * qty;
  const actualTotalSqm = actualTotalSqft * SQFT_TO_SQM;
  return {
    pieceSqft: Number(pieceSqft.toFixed(3)),
    totalSqft: Number(totalSqft.toFixed(2)),
    totalSqm: Number(totalSqm.toFixed(3)),
    actualTotalSqft: Number(actualTotalSqft.toFixed(2)),
    actualTotalSqm: Number(actualTotalSqm.toFixed(3)),
    roundedApplied,
    billedInLabel,
  };
}

export function calcGlassWeightKg(totalSqm, thickness) {
  const mm = parseThicknessMm(thickness);
  return Number((Math.max(0, Number(totalSqm) || 0) * mm * GLASS_KG_PER_SQM_PER_MM).toFixed(2));
}

export function fmtShortDate(isoStr) {
  if (!isoStr) return "";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

export function formatOrderTimeline(order) {
  const parts = [];
  if (order.created_at) parts.push(`Requested on ${fmtShortDate(order.created_at)}`);
  if (order.quote_sent_at) parts.push(`Quoted on ${fmtShortDate(order.quote_sent_at)}`);
  if (order.placed_at) parts.push(`Placed on ${fmtShortDate(order.placed_at)}`);
  const prepEv = (order.status_events || []).find((e) => e.status === "IN_PREPARATION");
  if (prepEv) parts.push(`In Prep on ${fmtShortDate(prepEv.created_at)}`);
  if (order.completed_at) parts.push(`Ready on ${fmtShortDate(order.completed_at)}`);
  return parts.join(" • ");
}

export function calcGstBreakdown(subtotal, delivery, discount, gstMode, taxRate) {
  const sub = Math.max(0, Number(subtotal) || 0);
  const del = Math.max(0, Number(delivery) || 0);
  const disc = Math.max(0, Number(discount) || 0);
  const taxable = Math.max(0, sub + del - disc);
  const mode = (gstMode || "CGST_SGST").toUpperCase();
  const rate = mode === "NONE" ? 0 : Math.max(0, Number(taxRate) || 0);
  const tax = Number((taxable * (rate / 100)).toFixed(2));
  const cgst = mode === "CGST_SGST" ? Number((tax / 2).toFixed(2)) : 0;
  const sgst = mode === "CGST_SGST" ? Number((tax - cgst).toFixed(2)) : 0;
  const igst = mode === "IGST" ? tax : 0;
  const grandTotal = Number((taxable + tax).toFixed(2));
  return { taxable, mode, rate, tax, cgst, sgst, igst, grandTotal };
}

export function fmtMoney(amount, currency = "₹") {
  const num = Number(amount || 0);
  return `${currency}${num.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function fmtDate(isoStr) {
  if (!isoStr) return "—";
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function statusPillClass(status) {
  if (status === "QUOTE_REQUESTED" || status === "QUOTATION_SENT" || status === "CHANGES_REQUESTED") {
    return "pill-amber";
  }
  if (status === "ORDER_PLACED" || status === "IN_PREPARATION") {
    return "pill-sky";
  }
  if (status === "COMPLETED_READY") {
    return "pill-emerald";
  }
  return "pill-muted";
}

export function paymentPillHtml(order) {
  if (!order.is_billed) return "";
  if (order.payment_status === "PAID") {
    return `<span class="pill pill-emerald">PAID</span>`;
  }
  if (order.due_status === "OVERDUE") {
    return `<span class="pill pill-rose">DUE · OVERDUE (${order.overdue_days}d)</span>`;
  }
  if (order.payment_status === "PARTIALLY_PAID") {
    return `<span class="pill pill-rose">PARTIAL DUE</span>`;
  }
  return `<span class="pill pill-rose">PAYMENT DUE</span>`;
}
