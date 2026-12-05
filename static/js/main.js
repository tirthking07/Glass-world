import {
  apiRequest,
  getStoredCustomerId,
  getStoredRole,
  setStoredCustomerId,
  setStoredRole,
  subscribeRealtime,
} from "./api.js";
import { calcItemArea, escapeHtml, fmtMoney } from "./calc.js";
import {
  createBlankDraftItem,
  renderCustomerView,
  renderOnboardingScreen,
} from "./customerView.js";
import { renderOwnerPinGate, renderOwnerView } from "./ownerView.js";
import {
  copyText,
  formatOrderSummaryText,
  nativeShare,
  openEmail,
  openPrintView,
  openSms,
  openWhatsApp,
} from "./share.js";

const state = {
  role: getStoredRole(), // "CUSTOMER" or "OWNER"
  customerId: getStoredCustomerId(),
  customerProfile: null,
  customerTab: "home",
  selectedCustomerOrderId: null,
  onboardingMode: "register",
  suggestedCustomerId: "GLS-1042",
  regCustomerId: "",
  idCheckResult: null,

  draftItems: [createBlankDraftItem()],
  draftNotes: "",
  draftImageUrl: "",

  ownerAuthenticated: false,
  ownerDashboard: null,
  ownerTab: "overview",
  ownerOrderFilter: "ALL",
  ownerOrderSearch: "",
  ownerCustomerSearch: "",
  selectedOwnerOrderId: null,
  selectedOwnerCustomerId: null,

  realtimeConnected: false,
  settings: { currency: "₹", business_name: "GlassFlow" },
};

const appRoot = document.getElementById("app");
const modalRoot = document.getElementById("modal-root");
const toastRoot = document.getElementById("toast-root");

export function showToast(message, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  toastRoot.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/static/sw.js").catch(() => {});
  }
}

async function refreshActiveData() {
  try {
    const health = await apiRequest("/api/health");
    state.settings = health.settings || state.settings;
  } catch {
    // ignore transient network check
  }

  if (state.role === "OWNER") {
    const sess = await apiRequest("/api/owner/session");
    state.ownerAuthenticated = sess.authenticated;
    if (state.ownerAuthenticated) {
      state.ownerDashboard = await apiRequest("/api/owner/dashboard");
      state.settings = state.ownerDashboard.settings || state.settings;
    }
  } else {
    if (state.customerId) {
      try {
        state.customerProfile = await apiRequest(`/api/customers/${encodeURIComponent(state.customerId)}/profile`);
        state.settings = state.customerProfile.settings || state.settings;
      } catch (err) {
        if (err.status === 404) {
          setStoredCustomerId("");
          state.customerId = "";
          state.customerProfile = null;
        }
      }
    }
    if (!state.customerId) {
      const sug = await apiRequest("/api/customers/suggest-id");
      state.suggestedCustomerId = sug.suggested_id;
      if (!state.regCustomerId) state.regCustomerId = sug.suggested_id;
    }
  }
  render();
}

function getOrderById(orderId) {
  const idNum = Number(orderId);
  if (state.role === "OWNER" && state.ownerDashboard) {
    return state.ownerDashboard.all_orders.find((o) => o.id === idNum);
  }
  if (state.customerProfile) {
    return state.customerProfile.orders.find((o) => o.id === idNum);
  }
  return null;
}

function renderShell(contentHtml) {
  const isOwner = state.role === "OWNER";
  const unreadCount = isOwner
    ? state.ownerDashboard?.unread_notifications || 0
    : state.customerProfile?.unread_notifications || 0;

  const navItems = isOwner
    ? [
        { key: "overview", label: "Overview", badge: state.ownerDashboard?.kpis?.quote_requests_waiting || 0 },
        { key: "orders", label: "Orders & Quotes", badge: state.ownerDashboard?.kpis?.active_orders || 0 },
        { key: "customers", label: "Customers", badge: 0 },
        { key: "payments", label: "Payments & Dues", badge: state.ownerDashboard?.kpis?.overdue_orders || 0 },
      ]
    : [
        { key: "home", label: "Home", badge: unreadCount },
        { key: "new-order", label: "New Order", badge: 0 },
        { key: "orders", label: "Orders", badge: state.customerProfile?.ledger?.pending_quotes || 0 },
        { key: "ledger", label: "Ledger & Bills", badge: 0 },
      ];

  const activeTab = isOwner ? state.ownerTab : state.customerTab;
  const currentTitle = navItems.find((n) => n.key === activeTab)?.label || "GlassFlow";

  return `
    <div class="app-layout">
      <aside class="sidebar">
        <div class="brand-block">
          <img src="/static/icons/glassflow-icon.svg" alt="GlassFlow" class="brand-icon" />
          <div>
            <div class="brand-title">${escapeHtml(state.settings?.business_name || "GlassFlow")}</div>
            <div class="brand-sub">${isOwner ? "Owner Admin Portal" : `Customer: ${escapeHtml(state.customerId)}`}</div>
          </div>
        </div>

        <nav class="nav-list">
          ${navItems
            .map(
              (item) => `
            <button class="nav-btn ${activeTab === item.key ? "active" : ""}" data-action="${isOwner ? "switch-owner-tab" : "switch-customer-tab"}" data-tab="${item.key}">
              <span>${item.label}</span>
              ${item.badge > 0 ? `<span class="nav-pill">${item.badge}</span>` : ""}
            </button>
          `
            )
            .join("")}
        </nav>

        <div class="sidebar-footer">
          <div class="sync-indicator">
            <span class="sync-dot ${state.realtimeConnected ? "" : "offline"}"></span>
            <span>${state.realtimeConnected ? "Live Sync Active" : "Reconnecting..."}</span>
          </div>
          ${
            isOwner
              ? `
            <button class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.08);color:#fff;border-color:rgba(255,255,255,0.2)" data-action="switch-to-customer">Switch to Customer View</button>
            <button class="btn btn-ghost btn-sm" style="color:#fca5a5" data-action="owner-logout">Lock Owner Portal</button>
          `
              : `
            <button class="btn btn-outline btn-sm" style="background:rgba(255,255,255,0.08);color:#fff;border-color:rgba(255,255,255,0.2)" data-action="switch-to-owner">Owner / Admin Login</button>
            <button class="btn btn-ghost btn-sm" style="color:#94a3b8" data-action="switch-customer-account">Switch Customer ID</button>
          `
          }
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-left">
            <div class="mobile-brand-badge">
              <img src="/static/icons/glassflow-icon.svg" alt="GlassFlow" style="width:28px;height:28px;border-radius:7px" />
            </div>
            <h1 class="page-title">${escapeHtml(currentTitle)}</h1>
          </div>
          <div class="topbar-actions">
            <span class="badge ${isOwner ? "badge-order-placed" : "badge-quotation-sent"} mono">
              ${isOwner ? "OWNER" : escapeHtml(state.customerId)}
            </span>
            <button class="btn btn-outline btn-sm" data-action="${isOwner ? "switch-to-customer" : "switch-to-owner"}">
              ${isOwner ? "Customer View" : "Owner Portal"}
            </button>
          </div>
        </header>

        <main class="content-wrap">
          ${contentHtml}
        </main>
      </div>

      <nav class="bottom-nav">
        ${navItems
          .map(
            (item) => `
          <button class="bottom-nav-btn ${activeTab === item.key ? "active" : ""}" data-action="${isOwner ? "switch-owner-tab" : "switch-customer-tab"}" data-tab="${item.key}">
            <span>${item.label}</span>
            ${item.badge > 0 ? `<span class="bottom-nav-dot">${item.badge}</span>` : ""}
          </button>
        `
          )
          .join("")}
      </nav>
    </div>
  `;
}

function render() {
  if (state.role === "OWNER") {
    if (!state.ownerAuthenticated) {
      appRoot.innerHTML = renderOwnerPinGate();
    } else {
      appRoot.innerHTML = renderShell(renderOwnerView(state));
    }
  } else {
    if (!state.customerId || !state.customerProfile) {
      appRoot.innerHTML = renderOnboardingScreen(state);
    } else {
      appRoot.innerHTML = renderShell(renderCustomerView(state));
    }
  }
}

function openModal(html) {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-action="close-modal-backdrop"><div class="modal-panel">${html}</div></div>`;
}

function closeModal() {
  modalRoot.innerHTML = "";
}

function openReminderModal(order, defaultMessage) {
  const cur = state.settings?.currency || "₹";
  openModal(`
    <div class="row-between" style="margin-bottom:10px">
      <h3 style="margin:0">Payment Reminder Ready</h3>
      <button class="btn btn-outline btn-sm" data-action="close-modal">Close</button>
    </div>
    <p style="font-size:13px;color:var(--muted);margin-top:0">
      In-app reminder sent to <strong>${escapeHtml(order.customer_name)} (${escapeHtml(order.customer_id)})</strong>.
      Remaining Balance: <strong class="mono">${fmtMoney(order.balance_due, cur)}</strong>.
    </p>
    <textarea id="reminder-message-box" class="textarea" style="min-height:145px">${escapeHtml(defaultMessage)}</textarea>
    <div class="row-actions" style="margin-top:12px">
      <button class="btn btn-whatsapp btn-sm" id="modal-remind-wa">Send via WhatsApp</button>
      <button class="btn btn-primary btn-sm" id="modal-remind-sms">Send SMS</button>
      <button class="btn btn-outline btn-sm" id="modal-remind-email">Email</button>
      <button class="btn btn-outline btn-sm" id="modal-remind-copy">Copy Message</button>
    </div>
  `);

  document.getElementById("modal-remind-wa")?.addEventListener("click", () => {
    const txt = document.getElementById("reminder-message-box").value;
    openWhatsApp(txt, order.customer_phone);
  });
  document.getElementById("modal-remind-sms")?.addEventListener("click", () => {
    const txt = document.getElementById("reminder-message-box").value;
    openSms(txt, order.customer_phone);
  });
  document.getElementById("modal-remind-email")?.addEventListener("click", () => {
    const txt = document.getElementById("reminder-message-box").value;
    openEmail(`Payment Reminder: ${order.invoice_number || order.order_number}`, txt);
  });
  document.getElementById("modal-remind-copy")?.addEventListener("click", () => {
    const txt = document.getElementById("reminder-message-box").value;
    copyText(txt, showToast);
  });
}

function openRequestChangesModal(orderId) {
  openModal(`
    <div class="row-between" style="margin-bottom:10px">
      <h3 style="margin:0">Request Quotation Changes</h3>
      <button class="btn btn-outline btn-sm" data-action="close-modal">Close</button>
    </div>
    <form id="request-changes-form" data-order-id="${orderId}" style="display:flex;flex-direction:column;gap:12px">
      <div class="field">
        <label>What changes do you need?</label>
        <textarea class="textarea" name="note" placeholder="e.g., Change thickness to 8mm, or adjust cutout count..." required></textarea>
      </div>
      <div class="row-actions" style="justify-content:flex-end">
        <button type="button" class="btn btn-outline" data-action="close-modal">Cancel</button>
        <button type="submit" class="btn btn-warning">Send Change Request</button>
      </div>
    </form>
  `);
}

function recalcLiveQuoteForm(form) {
  const cur = state.settings?.currency || "₹";
  let subtotal = 0;
  const rateInputs = form.querySelectorAll('input[name^="rate_"]');
  rateInputs.forEach((rateEl) => {
    const idx = rateEl.dataset.idx;
    const itemId = rateEl.name.replace("rate_", "");
    const unitSel = form.querySelector(`select[name="pricing_unit_${itemId}"]`);
    const procEl = form.querySelector(`input[name="proc_${itemId}"]`);
    const sqft = Number(rateEl.dataset.sqft || 0);
    const sqm = Number(rateEl.dataset.sqm || 0);
    const area = unitSel?.value === "sqm" ? sqm : sqft;
    const rate = Math.max(0, Number(rateEl.value || 0));
    const proc = Math.max(0, Number(procEl?.value || 0));
    const lineTotal = area * rate + proc;
    subtotal += lineTotal;
    const lineOut = document.getElementById(`quote-line-total-${idx}`);
    if (lineOut) lineOut.textContent = fmtMoney(lineTotal, cur);
  });

  const delivery = Math.max(0, Number(form.querySelector('input[name="delivery_charge"]')?.value || 0));
  const discount = Math.max(0, Number(form.querySelector('input[name="discount_amount"]')?.value || 0));
  const taxRate = Math.max(0, Number(form.querySelector('input[name="tax_rate"]')?.value || 0));
  const taxable = Math.max(0, subtotal + delivery - discount);
  const grandTotal = taxable + taxable * (taxRate / 100);
  const grandOut = document.getElementById("quote-live-grand-total");
  if (grandOut) grandOut.textContent = fmtMoney(grandTotal, cur);
}

// -------------------- Global Event Delegation --------------------

document.addEventListener("click", async (e) => {
  const target = e.target.closest("[data-action]");
  if (!target) return;
  const action = target.dataset.action;

  try {
    if (action === "close-modal" || (action === "close-modal-backdrop" && e.target === target)) {
      closeModal();
      return;
    }

    if (action === "switch-to-owner") {
      state.role = "OWNER";
      setStoredRole("OWNER");
      await refreshActiveData();
      return;
    }

    if (action === "switch-to-customer") {
      state.role = "CUSTOMER";
      setStoredRole("CUSTOMER");
      await refreshActiveData();
      return;
    }

    if (action === "owner-logout") {
      await apiRequest("/api/owner/logout", { method: "POST" });
      state.ownerAuthenticated = false;
      state.ownerDashboard = null;
      render();
      return;
    }

    if (action === "onboarding-mode") {
      state.onboardingMode = target.dataset.mode;
      render();
      return;
    }

    if (action === "suggest-new-id") {
      const sug = await apiRequest("/api/customers/suggest-id");
      state.suggestedCustomerId = sug.suggested_id;
      state.regCustomerId = sug.suggested_id;
      const check = await apiRequest(`/api/customers/check-id?customer_id=${encodeURIComponent(sug.suggested_id)}`);
      state.idCheckResult = check;
      render();
      return;
    }

    if (action === "quick-customer") {
      const cid = target.dataset.cid;
      await apiRequest("/api/customers/login", { method: "POST", body: { customer_id: cid } });
      state.customerId = cid;
      setStoredCustomerId(cid);
      state.customerTab = "home";
      await refreshActiveData();
      showToast(`Signed in as ${cid}`, "success");
      return;
    }

    if (action === "switch-customer-account") {
      setStoredCustomerId("");
      state.customerId = "";
      state.customerProfile = null;
      await refreshActiveData();
      return;
    }

    if (action === "switch-customer-tab") {
      state.customerTab = target.dataset.tab;
      render();
      return;
    }

    if (action === "select-customer-order" || action === "goto-customer-order") {
      state.selectedCustomerOrderId = Number(target.dataset.orderId);
      state.customerTab = "orders";
      render();
      return;
    }

    if (action === "add-draft-item") {
      state.draftItems.push(createBlankDraftItem());
      render();
      return;
    }

    if (action === "remove-draft-item") {
      const idx = Number(target.dataset.index);
      state.draftItems.splice(idx, 1);
      render();
      return;
    }

    if (action === "approve-quote") {
      const orderId = Number(target.dataset.orderId);
      await apiRequest(`/api/orders/${orderId}/approve`, {
        method: "POST",
        body: { customer_id: state.customerId },
      });
      showToast("Quotation approved & Order placed! Invoice generated.", "success");
      await refreshActiveData();
      return;
    }

    if (action === "request-changes-modal") {
      openRequestChangesModal(Number(target.dataset.orderId));
      return;
    }

    if (action === "decline-quote") {
      const orderId = Number(target.dataset.orderId);
      await apiRequest(`/api/orders/${orderId}/decline`, {
        method: "POST",
        body: { customer_id: state.customerId },
      });
      showToast("Quotation declined.", "info");
      await refreshActiveData();
      return;
    }

    if (action === "mark-customer-read") {
      await apiRequest("/api/notifications/mark-read", {
        method: "POST",
        body: { role: "CUSTOMER", customer_id: state.customerId },
      });
      await refreshActiveData();
      return;
    }

    if (action === "mark-owner-read") {
      await apiRequest("/api/notifications/mark-read", {
        method: "POST",
        body: { role: "OWNER" },
      });
      await refreshActiveData();
      return;
    }

    if (action === "switch-owner-tab") {
      state.ownerTab = target.dataset.tab;
      render();
      return;
    }

    if (action === "owner-order-filter") {
      state.ownerOrderFilter = target.dataset.filter;
      render();
      return;
    }

    if (action === "select-owner-order" || action === "goto-owner-order") {
      state.selectedOwnerOrderId = Number(target.dataset.orderId);
      state.ownerTab = "orders";
      render();
      return;
    }

    if (action === "select-owner-customer" || action === "goto-owner-customer") {
      state.selectedOwnerCustomerId = target.dataset.cid;
      state.ownerTab = "customers";
      render();
      return;
    }

    // One-tap Sharing & Reminders
    if (["print-doc", "copy-doc", "wa-doc", "email-doc", "native-share-doc"].includes(action)) {
      const order = getOrderById(target.dataset.orderId);
      if (!order) return;
      const docType = target.dataset.doc || (order.is_billed ? "invoice" : "quote");
      const summary = formatOrderSummaryText(order, state.settings, docType);
      const docNo = order.invoice_number || order.order_number;

      if (action === "print-doc") {
        openPrintView(docType, order.id, state.role === "CUSTOMER" ? state.customerId : "");
      } else if (action === "copy-doc") {
        await copyText(summary, showToast);
      } else if (action === "wa-doc") {
        openWhatsApp(summary, state.role === "OWNER" ? order.customer_phone : state.settings?.business_phone);
      } else if (action === "email-doc") {
        openEmail(`${docType.toUpperCase()} ${docNo} — ${state.settings?.business_name || "GlassFlow"}`, summary);
      } else if (action === "native-share-doc") {
        await nativeShare(`${docType.toUpperCase()} ${docNo}`, summary, showToast);
      }
      return;
    }

    if (action === "send-reminder") {
      const orderId = Number(target.dataset.orderId);
      const res = await apiRequest(`/api/owner/orders/${orderId}/remind`, { method: "POST", body: {} });
      showToast("In-app payment reminder sent to customer!", "success");
      openReminderModal(res.order, res.reminder_message);
      await refreshActiveData();
      return;
    }
  } catch (err) {
    showToast(err.message || "Action failed", "error");
  }
});

let idCheckTimer = null;
document.addEventListener("input", async (e) => {
  const t = e.target;

  if (t.id === "reg-customer-id") {
    state.regCustomerId = t.value.toUpperCase();
    clearTimeout(idCheckTimer);
    idCheckTimer = setTimeout(async () => {
      try {
        const res = await apiRequest(`/api/customers/check-id?customer_id=${encodeURIComponent(state.regCustomerId)}`);
        state.idCheckResult = res;
        const fb = document.getElementById("id-check-feedback");
        if (fb) {
          fb.textContent = res.reason;
          fb.style.color = res.available ? "var(--success)" : "var(--danger)";
        }
      } catch {
        // ignore
      }
    }, 250);
    return;
  }

  if (t.classList.contains("draft-field")) {
    const idx = Number(t.dataset.index);
    const field = t.dataset.field;
    if (state.draftItems[idx]) {
      state.draftItems[idx][field] = t.type === "number" ? Number(t.value) : t.value;
      const item = state.draftItems[idx];
      const area = calcItemArea(item.width, item.height, item.unit, item.quantity);
      const pill = document.getElementById(`item-area-pill-${idx}`);
      if (pill) pill.textContent = `${area.totalSqft.toFixed(2)} sq.ft (${area.totalSqm.toFixed(2)} sq.m)`;
    }
    return;
  }

  if (t.id === "order-customer-notes") {
    state.draftNotes = t.value;
    return;
  }

  if (t.classList.contains("quote-calc-input")) {
    const form = t.closest("form");
    if (form) recalcLiveQuoteForm(form);
    return;
  }

  if (t.id === "owner-order-search") {
    state.ownerOrderSearch = t.value;
    render();
    const el = document.getElementById("owner-order-search");
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
    return;
  }

  if (t.id === "owner-customer-search") {
    state.ownerCustomerSearch = t.value;
    render();
    const el = document.getElementById("owner-customer-search");
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  }
});

document.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "order-photo-input" && t.files?.length) {
    const fd = new FormData();
    fd.append("file", t.files[0]);
    try {
      const res = await apiRequest("/api/uploads", { method: "POST", body: fd });
      state.draftImageUrl = res.url;
      showToast("Reference photo uploaded!", "success");
      render();
    } catch (err) {
      showToast(err.message, "error");
    }
  }
  if (t.classList.contains("quote-calc-input")) {
    const form = t.closest("form");
    if (form) recalcLiveQuoteForm(form);
  }
});

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;

  try {
    if (form.id === "register-customer-form") {
      const fd = new FormData(form);
      const res = await apiRequest("/api/customers/register", {
        method: "POST",
        body: {
          customer_id: fd.get("customer_id"),
          name: fd.get("name"),
          phone: fd.get("phone"),
          address: fd.get("address"),
        },
      });
      state.customerId = res.customer.customer_id;
      setStoredCustomerId(state.customerId);
      state.customerTab = "home";
      showToast(`Customer ID ${state.customerId} created!`, "success");
      await refreshActiveData();
      return;
    }

    if (form.id === "login-customer-form") {
      const fd = new FormData(form);
      const res = await apiRequest("/api/customers/login", {
        method: "POST",
        body: { customer_id: fd.get("customer_id") },
      });
      state.customerId = res.customer.customer_id;
      setStoredCustomerId(state.customerId);
      state.customerTab = "home";
      showToast(`Signed in as ${state.customerId}`, "success");
      await refreshActiveData();
      return;
    }

    if (form.id === "owner-login-form") {
      const fd = new FormData(form);
      await apiRequest("/api/owner/login", { method: "POST", body: { pin: fd.get("pin") } });
      state.ownerAuthenticated = true;
      showToast("Owner Portal unlocked", "success");
      await refreshActiveData();
      return;
    }

    if (form.id === "new-order-form") {
      const delivery = document.getElementById("order-delivery-pref")?.value || "Site Delivery";
      const notes = document.getElementById("order-customer-notes")?.value || "";
      const res = await apiRequest("/api/orders", {
        method: "POST",
        body: {
          customer_id: state.customerId,
          delivery_preference: delivery,
          customer_notes: notes,
          reference_image_url: state.draftImageUrl,
          items: state.draftItems,
        },
      });
      state.draftItems = [createBlankDraftItem()];
      state.draftNotes = "";
      state.draftImageUrl = "";
      state.selectedCustomerOrderId = res.order.id;
      state.customerTab = "orders";
      showToast(`Quote request ${res.order.order_number} submitted!`, "success");
      await refreshActiveData();
      return;
    }

    if (form.id === "request-changes-form") {
      const orderId = Number(form.dataset.orderId);
      const fd = new FormData(form);
      await apiRequest(`/api/orders/${orderId}/request-changes`, {
        method: "POST",
        body: { customer_id: state.customerId, note: fd.get("note") },
      });
      closeModal();
      showToast("Change request sent to Owner.", "success");
      await refreshActiveData();
      return;
    }

    if (form.id === "owner-quote-form") {
      const orderId = Number(form.dataset.orderId);
      const order = getOrderById(orderId);
      const fd = new FormData(form);
      const items = order.items.map((it) => ({
        id: it.id,
        pricing_unit: fd.get(`pricing_unit_${it.id}`),
        rate_per_unit: Number(fd.get(`rate_${it.id}`) || 0),
        processing_charge: Number(fd.get(`proc_${it.id}`) || 0),
      }));
      await apiRequest(`/api/owner/orders/${orderId}/quote`, {
        method: "POST",
        body: {
          items,
          delivery_charge: Number(fd.get("delivery_charge") || 0),
          discount_amount: Number(fd.get("discount_amount") || 0),
          tax_rate: Number(fd.get("tax_rate") || 0),
          estimated_turnaround: fd.get("estimated_turnaround"),
          owner_notes: fd.get("owner_notes"),
        },
      });
      showToast("Formal quotation sent to customer!", "success");
      await refreshActiveData();
      return;
    }

    if (form.id === "owner-status-form") {
      const orderId = Number(form.dataset.orderId);
      const fd = new FormData(form);
      await apiRequest(`/api/owner/orders/${orderId}/status`, {
        method: "POST",
        body: {
          status: fd.get("status"),
          note: fd.get("note"),
          due_date: fd.get("due_date"),
        },
      });
      showToast("Order milestone status updated!", "success");
      await refreshActiveData();
      return;
    }

    if (form.id === "owner-payment-form") {
      const orderId = Number(form.dataset.orderId);
      const fd = new FormData(form);
      await apiRequest(`/api/owner/orders/${orderId}/payments`, {
        method: "POST",
        body: {
          amount: Number(fd.get("amount")),
          method: fd.get("method"),
          payment_date: fd.get("payment_date"),
          due_date: fd.get("due_date"),
          reference_note: fd.get("reference_note"),
        },
      });
      showToast("Payment recorded & customer ledger updated!", "success");
      await refreshActiveData();
      return;
    }

    if (form.id === "owner-settings-form") {
      const fd = new FormData(form);
      await apiRequest("/api/owner/settings", {
        method: "PUT",
        body: {
          business_name: fd.get("business_name"),
          business_phone: fd.get("business_phone"),
          business_address: fd.get("business_address"),
          currency: fd.get("currency"),
          default_tax_rate: Number(fd.get("default_tax_rate") || 0),
          new_pin: fd.get("new_pin"),
        },
      });
      showToast("Business settings saved!", "success");
      await refreshActiveData();
    }
  } catch (err) {
    showToast(err.message || "Operation failed", "error");
  }
});

// -------------------- Bootstrap & Real-Time SSE --------------------

registerServiceWorker();
subscribeRealtime(
  async (ev) => {
    // Live cross-device & cross-tab synchronization
    await refreshActiveData();
    if (ev?.type === "quotation_sent" && state.role === "CUSTOMER") {
      showToast("New quotation received from the glass workshop!", "success");
    } else if (ev?.type === "order_created" && state.role === "OWNER") {
      showToast("New custom glass quote request arrived!", "info");
    } else if (ev?.type === "payment_reminder" && state.role === "CUSTOMER") {
      showToast("Payment due reminder received.", "info");
    }
  },
  (connected) => {
    state.realtimeConnected = connected;
    const dot = document.querySelector(".sync-dot");
    if (dot) dot.classList.toggle("offline", !connected);
  }
);

refreshActiveData();
