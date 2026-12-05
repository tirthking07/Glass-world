export const UNIT_TO_FEET = {
  ft: 1.0,
  in: 1.0 / 12.0,
  cm: 1.0 / 30.48,
  mm: 1.0 / 304.8,
};

export const SQFT_TO_SQM = 0.09290304;

export function calcItemArea(width, height, unit, quantity) {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  const q = Math.max(1, parseInt(quantity || 1, 10));
  const factor = UNIT_TO_FEET[(unit || "in").toLowerCase()] || UNIT_TO_FEET.in;
  const pieceSqft = w * factor * (h * factor);
  const totalSqft = pieceSqft * q;
  const totalSqm = totalSqft * SQFT_TO_SQM;
  return {
    pieceSqft: Number(pieceSqft.toFixed(3)),
    totalSqft: Number(totalSqft.toFixed(2)),
    totalSqm: Number(totalSqm.toFixed(3)),
  };
}

export function fmtMoney(value, currency = "₹") {
  const n = Number(value || 0);
  return `${currency}${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtDate(iso) {
  if (!iso) return "—";
  return String(iso).slice(0, 10);
}

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
