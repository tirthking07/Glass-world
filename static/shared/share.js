/**
 * Shared copy, WhatsApp reminder/summary, and printable invoice helpers.
 */
import { fmtMoney } from "./calc.js";

export function formatOrderSummaryText(order, settings, docType = "invoice") {
  const cur = settings?.currency || "₹";
  const biz = settings?.business_name || "GlassFlow";
  const title = docType === "quote" ? "QUOTATION" : "INVOICE / BILL";
  const docNo = order.invoice_number || order.order_number;

  const lines = [
    `*${biz} — ${title}*`,
    `Doc #: ${docNo} | Order #: ${order.order_number}`,
    `Customer: ${order.customer_name} (${order.customer_id})`,
    `Status: ${order.status_label}`,
    "",
    "*Items:*",
    ...(order.items || []).map(
      (it, idx) =>
        `${idx + 1}. ${it.glass_type} (${it.thickness}) ${it.width}×${it.height} ${it.unit} × ${it.quantity} = ${it.total_sqft} sq.ft (${fmtMoney(it.line_total, cur)})`
    ),
    "",
    `Subtotal: ${fmtMoney(order.subtotal, cur)}`,
  ];

  if (order.delivery_charge > 0) lines.push(`Extra/Delivery: ${fmtMoney(order.delivery_charge, cur)}`);
  if (order.discount_amount > 0) lines.push(`Discount: -${fmtMoney(order.discount_amount, cur)}`);

  if (order.gst_mode === "NONE" || order.tax_rate <= 0) {
    lines.push("GST: Nil (No GST)");
  } else if (order.gst_mode === "IGST") {
    lines.push(`IGST (${order.tax_rate}%): ${fmtMoney(order.tax_amount, cur)}`);
  } else {
    const half = (order.tax_rate / 2).toFixed(1).replace(/\.0$/, "");
    lines.push(`CGST (${half}%): ${fmtMoney(order.cgst_amount, cur)}`);
    lines.push(`SGST (${half}%): ${fmtMoney(order.sgst_amount, cur)}`);
  }

  lines.push(`*Grand Total: ${fmtMoney(order.grand_total, cur)}*`);
  if (order.is_billed) {
    lines.push(`Paid: ${fmtMoney(order.amount_paid, cur)}`);
    lines.push(`*Balance Due: ${fmtMoney(order.balance_due, cur)}*`);
    if (order.due_date) lines.push(`Due Date: ${order.due_date}`);
  }
  return lines.join("\n");
}

export async function copyText(text, showToast) {
  try {
    await navigator.clipboard.writeText(text);
    showToast?.("Copied to clipboard!", "success");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast?.("Copied to clipboard!", "success");
  }
}

export function openWhatsApp(text, phone = "") {
  const cleanPhone = String(phone || "").replace(/[^\d]/g, "");
  const encoded = encodeURIComponent(text);
  const url = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  window.open(url, "_blank", "noopener");
}

export function openPrintView(docType, orderId, customerId = "") {
  const qs = customerId ? `?customer_id=${encodeURIComponent(customerId)}` : "";
  window.open(`/print/${docType}/${orderId}${qs}`, "_blank", "noopener");
}
