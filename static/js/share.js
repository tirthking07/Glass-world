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
    ...order.items.map(
      (it, idx) =>
        `${idx + 1}. ${it.glass_type} (${it.thickness}) ${it.width}x${it.height} ${it.unit} x ${it.quantity} = ${it.total_sqft} sq.ft (${fmtMoney(it.line_total, cur)})`
    ),
    "",
    `Subtotal: ${fmtMoney(order.subtotal, cur)}`,
    `Delivery/Install: ${fmtMoney(order.delivery_charge, cur)}`,
  ];
  if (order.discount_amount > 0) {
    lines.push(`Discount: -${fmtMoney(order.discount_amount, cur)}`);
  }
  lines.push(`Tax (${order.tax_rate}%): ${fmtMoney(order.tax_amount, cur)}`);
  lines.push(`*Grand Total: ${fmtMoney(order.grand_total, cur)}*`);
  if (order.is_billed) {
    lines.push(`Paid So Far: ${fmtMoney(order.amount_paid, cur)}`);
    lines.push(`*Balance Due: ${fmtMoney(order.balance_due, cur)}*`);
    if (order.due_date) lines.push(`Due Date: ${order.due_date}`);
  }
  return lines.join("\n");
}

export async function copyText(text, showToast) {
  try {
    await navigator.clipboard.writeText(text);
    showToast("Copied to clipboard!", "success");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast("Copied to clipboard!", "success");
  }
}

export function openWhatsApp(text, phone = "") {
  const cleanPhone = String(phone || "").replace(/[^\d]/g, "");
  const encoded = encodeURIComponent(text);
  const url = cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  window.open(url, "_blank", "noopener");
}

export function openSms(text, phone = "") {
  const cleanPhone = String(phone || "").replace(/[^\d+]/g, "");
  window.location.href = `sms:${cleanPhone}?body=${encodeURIComponent(text)}`;
}

export function openEmail(subject, body) {
  window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export async function nativeShare(title, text, showToast) {
  if (navigator.share) {
    try {
      await navigator.share({ title, text });
      return;
    } catch {
      // User cancelled or unsupported fallback
    }
  }
  await copyText(text, showToast);
}

export function openPrintView(docType, orderId, customerId = "") {
  const qs = customerId ? `?customer_id=${encodeURIComponent(customerId)}` : "";
  window.open(`/print/${docType}/${orderId}${qs}`, "_blank", "noopener");
}
