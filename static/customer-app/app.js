import { apiRequest, closeRealtime, subscribeRealtime } from "/static/shared/api.js";
import {
  calcGlassWeightKg,
  calcItemArea,
  escapeHtml,
  fmtDate,
  fmtMoney,
  formatOrderTimeline,
  paymentPillHtml,
  statusPillClass,
} from "/static/shared/calc.js";
import { canShowInstallButton, initPwa, promptInstall } from "/static/shared/pwa.js";
import { copyText, formatOrderSummaryText, openPrintView, openWhatsApp } from "/static/shared/share.js";

let _qrMod = null;
let _estMod = null;
async function loadQrMod() {
  if (!_qrMod) _qrMod = await import("/static/shared/qr.js");
  return _qrMod;
}
async function loadEstMod() {
  if (!_estMod) _estMod = await import("/static/shared/estimator.js");
  return _estMod;
}

const STORAGE_KEY = "glassflow_customer_id";
const GLASS_TYPES = [
  "Toughened / Tempered",
  "Clear Float",
  "Tinted",
  "Frosted / Acid-Etched",
  "Laminated",
  "Mirror",
  "Acoustic",
];
const THICKNESSES = ["4mm", "5mm", "6mm", "8mm", "10mm", "12mm", "15mm", "19mm"];
const UNITS = ["in", "ft", "cm", "mm"];
const EDGE_OPTIONS = ["Flat Polish", "Beveled Edge", "Rough Grind", "None"];
const LOCATION_SUGGESTIONS = [
  "Main Hall Window",
  "Bathroom Partition",
  "Office Cabin Door",
  "Balcony Railing",
  "Wardrobe Mirror",
];
const TRACKER_STEPS = [
  { key: "QUOTE_REQUESTED", label: "Requested" },
  { key: "QUOTATION_SENT", label: "Quoted" },
  { key: "ORDER_PLACED", label: "Placed" },
  { key: "IN_PREPARATION", label: "Making" },
  { key: "COMPLETED_READY", label: "Ready" },
];

function createBlankItem() {
  return {
    glass_type: "Toughened / Tempered",
    thickness: "10mm",
    width: 36,
    height: 72,
    unit: "in",
    quantity: 1,
    location_tag: "",
    edge_polish: true,
    edge_work: "Flat Polish",
    has_holes: false,
    cutouts_holes: "None",
    item_notes: "",
  };
}

const state = {
  customerId: localStorage.getItem(STORAGE_KEY) || "",
  profile: null,
  settings: { currency: "₹", business_name: "Shree Glass & Toughened Works", upi_id: "", rounding_inches: 0 },
  tab: "home",
  onboardingMode: "register",
  suggestedId: "GLS-1042",
  regCustomerId: "",
  idCheck: null,
  draftItems: [createBlankItem()],
  draftNotes: "",
  deliveryPreference: "Site Delivery",
  draftImageUrl: "",
  online: false,
  submitting: false,
  historyLoaded: false,
  loadError: "",
  modalType: null, // "order" | "estimator" | "ios-install"
  modalOrderId: null,
  qrSvgs: {}, // lazy-generated UPI QR SVGs keyed by order.id
  estimator: { width: 36, height: 72, unit: "in", thickness: "10mm", quantity: 1, rounding: 0 },
};

const appEl = document.getElementById("app");
const modalEl = document.getElementById("modal-root");
const toastEl = document.getElementById("toast-root");

function toast(msg, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  toastEl.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function setCustomerId(cid) {
  state.customerId = cid || "";
  if (cid) localStorage.setItem(STORAGE_KEY, cid);
  else localStorage.removeItem(STORAGE_KEY);
}

async function loadData() {
  state.loadError = "";
  if (state.customerId) {
    try {
      const qs = state.historyLoaded ? "?include_history=1" : "";
      const prof = await apiRequest(`/api/customers/${encodeURIComponent(state.customerId)}/profile${qs}`);
      state.profile = prof;
      state.settings = prof.settings || state.settings;
      state.estimator.rounding = Number(state.settings.rounding_inches || 0);
      return;
    } catch (err) {
      if (err.status === 404) {
        setCustomerId("");
        state.profile = null;
        state.historyLoaded = false;
        closeRealtime();
      } else {
        state.loadError = err.message || "Unable to load customer profile.";
        return;
      }
    }
  }

  try {
    const h = await apiRequest("/api/health");
    state.settings = h.settings || state.settings;
    state.estimator.rounding = Number(state.settings.rounding_inches || 0);
  } catch {
    // offline fallback
  }

  if (!state.customerId) {
    try {
      const sug = await apiRequest("/api/customers/suggest-id");
      state.suggestedId = sug.suggested_id || "GLS-1042";
      if (!state.regCustomerId) state.regCustomerId = state.suggestedId;
    } catch {
      // ignore
    }
  }
}

/* ============================================================================
   RENDERING
   ============================================================================ */
function render() {
  if (!state.customerId) {
    appEl.innerHTML = renderOnboarding();
    return;
  }

  if (!state.profile) {
    appEl.innerHTML = `
      <main class="gate-shell">
        <div class="gate-card stack" style="text-align:center">
          <div style="font-weight:800;font-size:17px">${escapeHtml(state.settings.business_name)}</div>
          <div style="font-size:13px;color:var(--muted)">${escapeHtml(state.loadError || "Connecting to your customer account...")}</div>
          <div style="display:flex;gap:8px">
            <button type="button" class="btn btn-primary" style="flex:1" data-action="retry-load">Retry</button>
            <button type="button" class="btn btn-outline" data-action="logout">Switch ID</button>
          </div>
        </div>
      </main>
    `;
    return;
  }

  const orders = Array.isArray(state.profile.orders) ? state.profile.orders : [];
  const pendingQuoteCount = orders.filter((o) => o.status === "QUOTATION_SENT").length;
  const dueBillsCount = orders.filter((o) => o.is_billed && o.balance_due > 0).length;

  let bodyHtml = "";
  if (state.tab === "order") bodyHtml = renderNewOrderTab();
  else if (state.tab === "track") bodyHtml = renderTrackTab();
  else if (state.tab === "bills") bodyHtml = renderBillsTab();
  else bodyHtml = renderHomeTab();

  appEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <rect x="3" y="3" width="12" height="18" rx="2"/>
              <rect x="9" y="3" width="12" height="18" rx="2"/>
            </svg>
          </div>
          <div style="min-width:0">
            <div class="brand-title">${escapeHtml(state.settings.business_name)}</div>
            <div style="display:flex;align-items:center;gap:6px;margin-top:2px;flex-wrap:wrap">
              <button type="button" class="profile-pill" data-action="copy-cid" title="Tap to copy Customer ID">
                <span class="mono">ID: ${escapeHtml(state.profile.customer_id)}</span>
                <span>• ${escapeHtml(state.profile.name)}</span>
                <span aria-hidden="true" style="color:var(--teal)">⧉</span>
              </button>
              <span class="sync-pill ${state.online ? "online" : ""}">
                <span class="sync-dot ${state.online ? "online" : ""}"></span>
                <span class="sync-label">${state.online ? "Live" : "Sync"}</span>
              </span>
            </div>
          </div>
        </div>
        <div class="topbar-actions">
          ${canShowInstallButton() ? `<button type="button" class="btn btn-soft-teal btn-sm" data-action="install-app">Install</button>` : ""}
          <button type="button" class="btn btn-outline btn-sm" data-action="open-estimator" title="Area & Weight Calculator">Calc</button>
          <button type="button" class="btn btn-outline btn-sm" data-action="logout">Switch</button>
        </div>
      </div>
    </header>

    <main class="page-wrap">${bodyHtml}</main>

    <nav class="bottom-nav" aria-label="Customer Navigation">
      <div class="bottom-nav-inner">
        <button type="button" class="nav-tab ${state.tab === "home" ? "active" : ""}" data-tab="home">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9.5 12 3l9 6.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>
          <span>Home</span>
          ${pendingQuoteCount > 0 ? `<span class="nav-count">${pendingQuoteCount}</span>` : ""}
        </button>

        <button type="button" class="nav-tab ${state.tab === "order" ? "active" : ""}" data-tab="order">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>
          <span>New Order</span>
        </button>

        <button type="button" class="nav-tab ${state.tab === "track" ? "active" : ""}" data-tab="track">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
          <span>Track</span>
        </button>

        <button type="button" class="nav-tab ${state.tab === "bills" ? "active" : ""}" data-tab="bills">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h6"/></svg>
          <span>Bills</span>
          ${dueBillsCount > 0 ? `<span class="nav-count">${dueBillsCount}</span>` : ""}
        </button>
      </div>
    </nav>
  `;
}

function renderOnboarding() {
  const mode = state.onboardingMode;
  const check = state.idCheck;
  return `
    <main class="gate-shell">
      <div class="gate-card">
        <div class="row-between" style="margin-bottom:16px">
          <div class="brand">
            <div class="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <rect x="3" y="3" width="12" height="18" rx="2"/>
                <rect x="9" y="3" width="12" height="18" rx="2"/>
              </svg>
            </div>
            <div>
              <div class="brand-title">${escapeHtml(state.settings.business_name)}</div>
              <div class="brand-sub">Customer App · Orders, Tracking &amp; Bills</div>
            </div>
          </div>
          ${canShowInstallButton() ? `<button type="button" class="btn btn-soft-teal btn-sm" data-action="install-app">Install</button>` : ""}
        </div>

        <div class="seg-group" style="grid-template-columns:1fr 1fr;margin-bottom:16px">
          <button type="button" class="seg-btn ${mode === "register" ? "active" : ""}" data-action="onboard-mode" data-mode="register">Create Customer ID</button>
          <button type="button" class="seg-btn ${mode === "login" ? "active" : ""}" data-action="onboard-mode" data-mode="login">Existing ID</button>
        </div>

        ${
          mode === "register"
            ? `
          <form id="register-form" class="stack">
            <label class="field">
              <span class="field-label">Unique Customer ID</span>
              <div style="display:flex;gap:8px">
                <input class="input mono" id="reg-cid" name="customer_id" value="${escapeHtml(state.regCustomerId || state.suggestedId)}" required style="text-transform:uppercase;font-weight:700" />
                <button type="button" class="btn btn-outline" data-action="suggest-id">Suggest</button>
              </div>
              <small id="id-feedback" style="color:${check ? (check.available ? "var(--emerald-fg)" : "var(--rose-fg)") : "var(--muted)"}">
                ${check ? escapeHtml(check.reason) : "Example: GLS-1042 (letters, numbers, hyphens)"}
              </small>
            </label>
            <label class="field">
              <span class="field-label">Full Name / Firm Name</span>
              <input class="input" name="name" placeholder="e.g. Rohan Mehta" required />
            </label>
            <label class="field">
              <span class="field-label">Phone / WhatsApp Number</span>
              <input class="input" type="tel" name="phone" placeholder="e.g. +91 98111 45001" required />
            </label>
            <label class="field">
              <span class="field-label">Site / Delivery Address (optional)</span>
              <input class="input" name="address" placeholder="Plot / Flat / Landmark" />
            </label>
            <button type="submit" class="btn btn-primary btn-block">Continue with Customer ID</button>
          </form>
        `
            : `
          <form id="login-form" class="stack">
            <label class="field">
              <span class="field-label">Enter Your Customer ID</span>
              <input class="input mono" name="customer_id" placeholder="e.g. GLS-1001" required style="text-transform:uppercase;font-weight:700" />
            </label>
            <button type="submit" class="btn btn-primary btn-block">Sign In</button>
            <div style="margin-top:6px">
              <div class="field-label" style="margin-bottom:6px">Demo Customer IDs:</div>
              <div class="chip-row">
                <button type="button" class="chip" data-action="demo-login" data-cid="GLS-1001">GLS-1001</button>
                <button type="button" class="chip" data-action="demo-login" data-cid="GLS-1002">GLS-1002</button>
                <button type="button" class="chip" data-action="demo-login" data-cid="GLS-1003">GLS-1003</button>
              </div>
            </div>
          </form>
        `
        }
      </div>
    </main>
  `;
}

function renderHomeTab() {
  const cur = state.settings.currency || "₹";
  const p = state.profile;
  const ledger = p.ledger || { total_billed: 0, total_paid: 0, remaining_balance: 0 };
  const orders = Array.isArray(p.orders) ? p.orders : [];
  const quotesToReview = orders.filter((o) => o.status === "QUOTATION_SENT");
  const waitingQuotesCount = orders.filter((o) => o.status === "QUOTE_REQUESTED" || o.status === "CHANGES_REQUESTED").length;
  const notifs = Array.isArray(p.notifications) ? p.notifications : [];
  const unread = p.unread_notifications || 0;

  return `
    <div class="card card-teal">
      <div class="row-between">
        <div>
          <div class="muted-light" style="font-size:11.5px;font-weight:700">ACCOUNT BALANCE SUMMARY</div>
          <div class="mono" style="font-size:19px;font-weight:800;margin-top:2px">${escapeHtml(p.customer_id)} · ${escapeHtml(p.name)}</div>
        </div>
        <button type="button" class="btn btn-sm" style="background:rgba(255,255,255,0.2);color:#fff" data-tab="order">+ New Glass Order</button>
      </div>
      <div class="summary-strip">
        <div class="summary-box">
          <div class="summary-box-label">Total Billed</div>
          <div class="summary-box-val mono">${fmtMoney(ledger.total_billed, cur)}</div>
        </div>
        <div class="summary-box">
          <div class="summary-box-label">Total Paid</div>
          <div class="summary-box-val mono">${fmtMoney(ledger.total_paid, cur)}</div>
        </div>
        <div class="summary-box">
          <div class="summary-box-label">Remaining Due</div>
          <div class="summary-box-val mono">${fmtMoney(ledger.remaining_balance, cur)}</div>
        </div>
      </div>
    </div>

    ${
      ledger.remaining_balance > 0
        ? `
      <div class="card card-tight" style="border-color:#fecdd3;background:#fff1f2">
        <div class="row-between">
          <div>
            <strong class="tabular" style="color:var(--rose-fg)">Payment Due: ${fmtMoney(ledger.remaining_balance, cur)}</strong>
            <div style="font-size:12.5px;color:var(--rose-fg)">Scan UPI QR inside the Bills tab for instant settlement.</div>
          </div>
          <button type="button" class="btn btn-soft-rose btn-sm" data-tab="bills">Pay Now</button>
        </div>
      </div>
    `
        : ""
    }

    <div class="section-head">
      <div>
        <h2 class="section-title">Active Quotes (${quotesToReview.length})</h2>
        <p class="section-sub">Review &amp; approve quotes to start glass processing</p>
      </div>
    </div>

    ${
      quotesToReview.length
        ? quotesToReview.map((o) => renderQuoteApprovalCard(o, cur)).join("")
        : `
      <div class="empty-box" style="margin-bottom:14px">
        <div style="font-weight:700;color:var(--ink);margin-bottom:4px">No quotes waiting for approval</div>
        <div style="font-size:13px;margin-bottom:12px">${waitingQuotesCount > 0 ? `You have ${waitingQuotesCount} quote request(s) currently being priced by the shop.` : "Need toughened glass, mirrors, or custom partitions?"}</div>
        <button type="button" class="btn btn-primary btn-sm" data-tab="${waitingQuotesCount > 0 ? "track" : "order"}">${waitingQuotesCount > 0 ? "Track Request Status" : "+ Request a Glass Quote"}</button>
      </div>
    `
    }

    <div class="section-head">
      <div>
        <h2 class="section-title">Updates &amp; Reminders</h2>
      </div>
      ${unread > 0 ? `<button type="button" class="btn btn-outline btn-sm" data-action="mark-read">Mark Read (${unread})</button>` : ""}
    </div>

    ${
      notifs.length
        ? `<div class="card card-tight stack">
            ${notifs
              .slice(0, 6)
              .map(
                (n) => `
              <div style="border-bottom:1px solid var(--border);padding-bottom:8px">
                <div class="row-between">
                  <strong style="font-size:13.5px">${escapeHtml(n.title)}</strong>
                  ${!n.is_read ? `<span class="pill pill-amber">New</span>` : `<span style="font-size:11px;color:var(--muted)">${fmtDate(n.created_at)}</span>`}
                </div>
                <div style="font-size:12.5px;color:var(--muted);margin-top:3px;white-space:pre-line">${escapeHtml(n.message)}</div>
              </div>
            `
              )
              .join("")}
          </div>`
        : `<div class="empty-box">No updates yet — status changes and payment receipts appear here automatically.</div>`
    }
  `;
}

function renderQuoteApprovalCard(order, cur) {
  const timeline = formatOrderTimeline(order);
  const items = Array.isArray(order.items) ? order.items : [];
  return `
    <div class="card">
      <div class="row-between">
        <div>
          <strong class="mono">${escapeHtml(order.order_number)}</strong>
          <div class="tabular" style="font-size:12px;color:var(--muted)">${items.length} item(s) · ${order.total_sqft ?? 0} sq.ft · ~${order.total_weight_kg || 0} kg${order.estimated_turnaround ? ` · ${escapeHtml(order.estimated_turnaround)}` : ""}</div>
        </div>
        <span class="pill pill-amber">Quote Ready</span>
      </div>
      ${timeline ? `<div class="timeline-line">${escapeHtml(timeline)}</div>` : ""}
      <div style="margin:10px 0">
        ${items
          .map(
            (it) => `
          <div class="item-mini-row">
            <div>
              <strong>${escapeHtml(it.glass_type)}</strong> (${escapeHtml(it.thickness)}) · <span class="mono">${it.width}×${it.height} ${escapeHtml(it.unit)} × ${it.quantity}</span>
              ${it.location_tag ? `<div><span class="location-tag">${escapeHtml(it.location_tag)}</span></div>` : ""}
            </div>
            <strong class="mono">${fmtMoney(it.line_total, cur)}</strong>
          </div>
        `
          )
          .join("")}
      </div>
      <div class="row-between" style="background:var(--subtle);padding:10px 12px;border-radius:8px;margin-bottom:12px">
        <span style="font-weight:700">Quoted Total ${order.gst_mode === "NONE" ? "(No GST)" : `(Incl. ${order.tax_rate}% GST)`}</span>
        <strong class="mono" style="font-size:17px;color:var(--teal)">${fmtMoney(order.grand_total, cur)}</strong>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary" style="flex:1" data-action="approve-quote" data-id="${order.id}">Approve &amp; Place Order</button>
        <button type="button" class="btn btn-outline btn-sm" data-action="request-changes" data-id="${order.id}">Changes</button>
        <button type="button" class="btn btn-soft-rose btn-sm" data-action="decline-quote" data-id="${order.id}">Decline</button>
      </div>
    </div>
  `;
}

function renderNewOrderTab() {
  const itemsHtml = state.draftItems.map((it, idx) => renderDraftItemCard(it, idx)).join("");
  const totals = state.draftItems.reduce(
    (acc, it) => {
      const a = calcItemArea(it.width, it.height, it.unit, it.quantity);
      const w = calcGlassWeightKg(a.totalSqm, it.thickness);
      acc.sqft += a.totalSqft;
      acc.kg += w;
      return acc;
    },
    { sqft: 0, kg: 0 }
  );

  return `
    <div class="section-head">
      <div>
        <h1 class="section-title" style="font-size:18px">New Glass Order Request</h1>
        <p class="section-sub">Enter measurements &amp; room label for accurate shop pricing</p>
      </div>
      <span class="pill pill-sky mono" id="total-draft-sqft">${totals.sqft.toFixed(2)} sq.ft · ${totals.kg.toFixed(1)} kg</span>
    </div>

    <form id="new-order-form">
      <datalist id="room-suggestions">
        ${LOCATION_SUGGESTIONS.map((s) => `<option value="${escapeHtml(s)}"></option>`).join("")}
      </datalist>

      ${itemsHtml}

      <button type="button" class="btn btn-outline btn-block" style="margin-bottom:12px;border-style:dashed" data-action="add-draft-item">
        + Add Another Glass Piece
      </button>

      <div class="card stack">
        <div class="grid-2">
          <label class="field">
            <span class="field-label">Delivery / Pickup</span>
            <select class="select" name="delivery_preference" id="draft-delivery">
              <option value="Site Delivery" ${state.deliveryPreference === "Site Delivery" ? "selected" : ""}>Site Delivery</option>
              <option value="Site Delivery + Installation" ${state.deliveryPreference === "Site Delivery + Installation" ? "selected" : ""}>Delivery + Installation</option>
              <option value="Workshop Pickup" ${state.deliveryPreference === "Workshop Pickup" ? "selected" : ""}>Workshop Pickup</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">Reference Photo (optional)</span>
            <input type="file" class="input" id="draft-photo-input" accept="image/*" style="padding:7px" />
          </label>
        </div>
        ${state.draftImageUrl ? `<div style="font-size:12px;color:var(--teal);font-weight:700">✓ Photo attached</div>` : ""}

        <label class="field">
          <span class="field-label">Notes for Shop (optional)</span>
          <textarea class="textarea" id="draft-notes" placeholder="Site floor, hinge cutout placement, urgency...">${escapeHtml(state.draftNotes)}</textarea>
        </label>

        <button type="submit" class="btn btn-primary btn-block" ${state.submitting ? "disabled" : ""}>
          ${state.submitting ? "Submitting..." : "Submit Quote Request"}
        </button>
      </div>
    </form>
  `;
}

function renderDraftItemCard(it, idx) {
  const area = calcItemArea(it.width, it.height, it.unit, it.quantity);
  const weightKg = calcGlassWeightKg(area.totalSqm, it.thickness);
  return `
    <div class="card" data-draft-idx="${idx}">
      <div class="row-between" style="margin-bottom:10px">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <strong>Piece #${idx + 1}</strong>
          <span class="pill pill-emerald mono" id="item-sqft-${idx}">${area.totalSqft.toFixed(2)} sq.ft · ${weightKg.toFixed(1)} kg</span>
        </div>
        ${state.draftItems.length > 1 ? `<button type="button" class="btn btn-soft-rose btn-sm" data-action="remove-draft-item" data-idx="${idx}">Remove</button>` : ""}
      </div>

      <div class="stack">
        <label class="field">
          <span class="field-label">Room / Location Label (optional)</span>
          <input type="text" list="room-suggestions" class="input js-draft-input" data-idx="${idx}" data-field="location_tag" value="${escapeHtml(it.location_tag || "")}" placeholder="e.g. Bathroom Partition, Main Hall Window" />
        </label>

        <div class="grid-2">
          <label class="field">
            <span class="field-label">Glass Type</span>
            <select class="select js-draft-input" data-idx="${idx}" data-field="glass_type">
              ${GLASS_TYPES.map((g) => `<option value="${escapeHtml(g)}" ${it.glass_type === g ? "selected" : ""}>${escapeHtml(g)}</option>`).join("")}
            </select>
          </label>
          <label class="field">
            <span class="field-label">Thickness</span>
            <select class="select js-draft-input" data-idx="${idx}" data-field="thickness">
              ${THICKNESSES.map((t) => `<option value="${t}" ${it.thickness === t ? "selected" : ""}>${t}</option>`).join("")}
            </select>
          </label>
        </div>
        <div class="helper-hint">Tip: Doors &amp; shower partitions usually use 10mm–12mm Toughened; windows &amp; mirrors use 5mm–6mm.</div>

        <div class="grid-3">
          <label class="field">
            <span class="field-label">Width</span>
            <input type="number" step="any" min="0.1" class="input mono js-draft-input" data-idx="${idx}" data-field="width" value="${it.width}" required />
          </label>
          <label class="field">
            <span class="field-label">Height</span>
            <input type="number" step="any" min="0.1" class="input mono js-draft-input" data-idx="${idx}" data-field="height" value="${it.height}" required />
          </label>
          <label class="field">
            <span class="field-label">Unit</span>
            <select class="select js-draft-input" data-idx="${idx}" data-field="unit">
              ${UNITS.map((u) => `<option value="${u}" ${it.unit === u ? "selected" : ""}>${u}</option>`).join("")}
            </select>
          </label>
        </div>
        <div class="helper-hint">Measure exact opening Width × Height; shop applies standard billing rounding if applicable.</div>

        <div class="grid-2">
          <label class="field">
            <span class="field-label">Quantity (pcs)</span>
            <input type="number" min="1" step="1" class="input mono js-draft-input" data-idx="${idx}" data-field="quantity" value="${it.quantity}" required />
          </label>
          <label class="field">
            <span class="field-label">Edge Work</span>
            <select class="select js-draft-input" data-idx="${idx}" data-field="edge_work">
              ${EDGE_OPTIONS.map((e) => `<option value="${escapeHtml(e)}" ${it.edge_work === e ? "selected" : ""}>${escapeHtml(e)}</option>`).join("")}
            </select>
          </label>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;background:var(--bg);padding:10px 12px;border-radius:8px;border:1px solid var(--border)">
          <label style="display:flex;align-items:center;gap:8px;font-weight:700;font-size:13.5px;cursor:pointer">
            <input type="checkbox" class="js-draft-holes-toggle" data-idx="${idx}" ${it.has_holes ? "checked" : ""} style="width:18px;height:18px;accent-color:var(--teal)" />
            Need Cutouts / Holes?
          </label>
          ${
            it.has_holes
              ? `<input type="text" class="input js-draft-input" data-idx="${idx}" data-field="cutouts_holes" value="${escapeHtml(it.cutouts_holes === "None" ? "2 Hinge Cutouts" : it.cutouts_holes)}" placeholder="e.g. 2 Holes" style="max-width:170px;min-height:36px" />`
              : `<span style="font-size:12px;color:var(--muted)">Optional</span>`
          }
        </div>
      </div>
    </div>
  `;
}

function renderTrackTab() {
  const orders = state.profile.orders || [];
  const cur = state.settings.currency || "₹";
  return `
    <div class="section-head">
      <div>
        <h1 class="section-title" style="font-size:18px">Live Order Tracker</h1>
        <p class="section-sub">Real-time workshop progress from quote to ready</p>
      </div>
    </div>
    ${
      orders.length
        ? orders.map((o) => renderTrackCard(o, cur)).join("")
        : `
      <div class="empty-box">
        <div style="font-weight:700;color:var(--ink);margin-bottom:4px">No active orders yet</div>
        <div style="font-size:13px;margin-bottom:12px">Tap + New Glass Order to request a custom glass quote.</div>
        <button type="button" class="btn btn-primary btn-sm" data-tab="order">+ New Glass Order</button>
      </div>
    `
    }
    ${
      state.profile.has_more_history
        ? `<button type="button" class="btn btn-outline btn-block" data-action="load-more-history">Load Past Order History (${state.profile.total_orders_count - orders.length} older)</button>`
        : ""
    }
  `;
}

function renderTrackCard(order, cur) {
  const stepIdxMap = { QUOTE_REQUESTED: 0, CHANGES_REQUESTED: 0, QUOTATION_SENT: 1, ORDER_PLACED: 2, IN_PREPARATION: 3, COMPLETED_READY: 4 };
  const activeIdx = stepIdxMap[order.status] ?? -1;
  const timeline = formatOrderTimeline(order);
  const locations = [...new Set((order.items || []).map((i) => i.location_tag).filter(Boolean))];

  return `
    <div class="card">
      <div class="row-between">
        <div>
          <strong class="mono">${escapeHtml(order.order_number)}</strong>
          <div class="tabular" style="font-size:12px;color:var(--muted)">${order.total_pieces} pc(s) · ${order.total_sqft} sq.ft · ~${order.total_weight_kg || 0} kg</div>
        </div>
        <span class="pill ${statusPillClass(order.status)}">${escapeHtml(order.status_label)}</span>
      </div>

      ${locations.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${locations.map((loc) => `<span class="location-tag">${escapeHtml(loc)}</span>`).join("")}</div>` : ""}

      ${
        order.status === "DECLINED"
          ? `<div style="margin:10px 0;font-size:12.5px;color:var(--muted)">Quotation declined.</div>`
          : `
        <div class="tracker">
          ${TRACKER_STEPS.map((st, i) => {
            const cls = i < activeIdx ? "done" : i === activeIdx ? "current" : "";
            return `
              <div class="tracker-step ${cls}">
                <div class="tracker-dot">${i < activeIdx ? "✓" : i + 1}</div>
                <div class="tracker-label">${st.label}</div>
              </div>
            `;
          }).join("")}
        </div>
      `
      }

      ${timeline ? `<div class="timeline-line">${escapeHtml(timeline)}</div>` : ""}

      <div class="row-between" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">
        <span style="font-size:13px;color:var(--muted)">${order.grand_total > 0 ? `Total: <strong class="mono" style="color:var(--ink)">${fmtMoney(order.grand_total, cur)}</strong>` : "Awaiting shop quote"}</span>
        <div style="display:flex;gap:8px">
          ${order.status === "QUOTATION_SENT" ? `<button type="button" class="btn btn-primary btn-sm" data-action="approve-quote" data-id="${order.id}">Approve</button>` : ""}
          <button type="button" class="btn btn-outline btn-sm" data-action="view-order" data-id="${order.id}">Details</button>
        </div>
      </div>
    </div>
  `;
}

function renderBillsTab() {
  const cur = state.settings.currency || "₹";
  const ledger = state.profile.ledger || { remaining_balance: 0 };
  const orders = Array.isArray(state.profile.orders) ? state.profile.orders : [];
  const billed = orders.filter((o) => o.is_billed);

  return `
    <div class="section-head">
      <div>
        <h1 class="section-title" style="font-size:18px">Bills &amp; UPI Payments</h1>
        <p class="section-sub">Remaining Due: <strong class="mono" style="color:${ledger.remaining_balance > 0 ? "var(--rose-fg)" : "var(--emerald-fg)"}">${fmtMoney(ledger.remaining_balance, cur)}</strong></p>
      </div>
    </div>

    ${
      billed.length
        ? billed.map((o) => renderBillCard(o, cur)).join("")
        : `
      <div class="empty-box">
        <div style="font-weight:700;color:var(--ink);margin-bottom:4px">No invoices generated yet</div>
        <div style="font-size:13px">Approved quotes automatically generate itemized bills with UPI QR here.</div>
      </div>
    `
    }
    ${
      state.profile.has_more_history
        ? `<button type="button" class="btn btn-outline btn-block" data-action="load-more-history">Load Past Invoices (${(state.profile.total_orders_count || orders.length) - orders.length} older orders)</button>`
        : ""
    }
  `;
}

function renderBillCard(order, cur) {
  const qrSvg = state.qrSvgs[order.id] || "";
  const locations = [...new Set((order.items || []).map((i) => i.location_tag).filter(Boolean))];
  return `
    <div class="card">
      <div class="row-between">
        <div>
          <strong class="mono">${escapeHtml(order.invoice_number || order.order_number)}</strong>
          <div style="font-size:12px;color:var(--muted)">Order ${escapeHtml(order.order_number)}${order.due_date ? ` · Due ${fmtDate(order.due_date)}` : ""}</div>
        </div>
        ${paymentPillHtml(order)}
      </div>

      ${locations.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${locations.map((loc) => `<span class="location-tag">${escapeHtml(loc)}</span>`).join("")}</div>` : ""}

      <div class="grid-3" style="margin:12px 0;background:var(--bg);padding:10px;border-radius:8px;border:1px solid var(--border)">
        <div><div style="font-size:11px;color:var(--muted)">Billed</div><strong class="mono">${fmtMoney(order.grand_total, cur)}</strong></div>
        <div><div style="font-size:11px;color:var(--muted)">Paid</div><strong class="mono" style="color:var(--emerald-fg)">${fmtMoney(order.amount_paid, cur)}</strong></div>
        <div><div style="font-size:11px;color:var(--muted)">Due</div><strong class="mono" style="color:${order.balance_due > 0 ? "var(--rose-fg)" : "var(--ink)"}">${fmtMoney(order.balance_due, cur)}</strong></div>
      </div>

      ${
        order.balance_due > 0 && order.upi_uri
          ? qrSvg
            ? `
            <div class="upi-box" style="margin-bottom:12px">
              <div class="tabular" style="font-weight:800;font-size:13.5px;color:var(--teal)">Scan &amp; Pay ${fmtMoney(order.balance_due, cur)} via UPI</div>
              <div class="upi-qr-frame">${qrSvg}</div>
              <div style="font-size:12px;color:var(--muted)">UPI ID: <strong class="mono">${escapeHtml(state.settings.upi_id)}</strong></div>
              <div style="display:flex;gap:8px">
                <a href="${escapeHtml(order.upi_uri)}" class="btn btn-soft-teal btn-sm">Open UPI App</a>
                <button type="button" class="btn btn-outline btn-sm" data-action="hide-qr" data-id="${order.id}">Hide QR</button>
              </div>
            </div>
          `
            : `
            <div style="margin-bottom:12px;display:flex;gap:8px">
              <button type="button" class="btn btn-soft-teal btn-sm" style="flex:1" data-action="show-qr" data-id="${order.id}">Show UPI QR to Pay ${fmtMoney(order.balance_due, cur)}</button>
              <a href="${escapeHtml(order.upi_uri)}" class="btn btn-outline btn-sm">UPI App</a>
            </div>
          `
          : ""
      }

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" class="btn btn-primary btn-sm" style="flex:1" data-action="open-invoice" data-id="${order.id}">Print / PDF Invoice</button>
        <button type="button" class="btn btn-outline btn-sm" data-action="share-wa" data-id="${order.id}">WhatsApp</button>
        <button type="button" class="btn btn-outline btn-sm" data-action="copy-summary" data-id="${order.id}">Copy</button>
      </div>
    </div>
  `;
}

async function renderModal() {
  if (!state.modalType) {
    modalEl.innerHTML = "";
    return;
  }
  if (state.modalType === "estimator") {
    const estMod = await loadEstMod();
    modalEl.innerHTML = estMod.renderEstimatorModalHtml(state.estimator, true);
    return;
  }
  if (state.modalType === "ios-install") {
    const estMod = await loadEstMod();
    modalEl.innerHTML = estMod.renderIosInstallModalHtml(state.settings.business_name || "Glass Customer");
    return;
  }
  if (state.modalType === "order") {
    const order = (state.profile?.orders || []).find((o) => String(o.id) === String(state.modalOrderId));
    if (!order) {
      modalEl.innerHTML = "";
      return;
    }
    const cur = state.settings.currency || "₹";
    const timeline = formatOrderTimeline(order);
    modalEl.innerHTML = `
      <div class="modal-backdrop" id="modal-backdrop">
        <div class="modal-sheet">
          <div class="modal-head">
            <h3>${escapeHtml(order.order_number)} · ${escapeHtml(order.status_label)}</h3>
            <button type="button" class="btn btn-outline btn-sm" data-action="close-modal">Close</button>
          </div>
          <div class="modal-body stack">
            ${timeline ? `<div class="timeline-line" style="margin-top:0">${escapeHtml(timeline)}</div>` : ""}
            <div>
              ${order.items
                .map(
                  (it) => `
                <div class="item-mini-row">
                  <div>
                    <strong>${escapeHtml(it.glass_type)} (${escapeHtml(it.thickness)})</strong>
                    ${it.location_tag ? ` <span class="location-tag">${escapeHtml(it.location_tag)}</span>` : ""}
                    <div class="tabular" style="font-size:12px;color:var(--muted)">${it.width}×${it.height} ${escapeHtml(it.unit)} × ${it.quantity} (${it.total_sqft} sq.ft · ~${it.estimated_weight_kg || 0} kg) · ${escapeHtml(it.edge_work)} · Holes: ${escapeHtml(it.cutouts_holes)}</div>
                  </div>
                  ${it.line_total > 0 ? `<strong class="mono">${fmtMoney(it.line_total, cur)}</strong>` : ""}
                </div>
              `
                )
                .join("")}
            </div>
            ${order.customer_notes ? `<div style="font-size:13px;color:var(--muted)"><strong>Your Note:</strong> ${escapeHtml(order.customer_notes)}</div>` : ""}
            ${order.owner_notes ? `<div style="font-size:13px;color:var(--teal)"><strong>Shop Note:</strong> ${escapeHtml(order.owner_notes)}</div>` : ""}
            ${order.is_billed ? `<button type="button" class="btn btn-primary btn-block" data-action="open-invoice" data-id="${order.id}">View Printable Invoice</button>` : ""}
          </div>
        </div>
      </div>
    `;
  }
}

function closeModal() {
  state.modalType = null;
  state.modalOrderId = null;
  modalEl.innerHTML = "";
}

/* ============================================================================
   EVENT HANDLING
   ============================================================================ */
let idCheckTimer = null;

appEl.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "reg-cid") {
    state.regCustomerId = t.value.toUpperCase();
    clearTimeout(idCheckTimer);
    idCheckTimer = setTimeout(async () => {
      try {
        const res = await apiRequest(`/api/customers/check-id?customer_id=${encodeURIComponent(state.regCustomerId)}`);
        state.idCheck = res;
        const fb = document.getElementById("id-feedback");
        if (fb) {
          fb.textContent = res.reason;
          fb.style.color = res.available ? "var(--emerald-fg)" : "var(--rose-fg)";
        }
      } catch {
        // ignore
      }
    }, 260);
    return;
  }

  if (t.id === "draft-notes") {
    state.draftNotes = t.value;
    return;
  }

  if (t.classList.contains("js-draft-input")) {
    const idx = Number(t.dataset.idx);
    const field = t.dataset.field;
    const item = state.draftItems[idx];
    if (!item) return;
    item[field] = t.value;

    const area = calcItemArea(item.width, item.height, item.unit, item.quantity);
    const kg = calcGlassWeightKg(area.totalSqm, item.thickness);
    const badge = document.getElementById(`item-sqft-${idx}`);
    if (badge) badge.textContent = `${area.totalSqft.toFixed(2)} sq.ft · ${kg.toFixed(1)} kg`;
    const totalBadge = document.getElementById("total-draft-sqft");
    if (totalBadge) {
      const sum = state.draftItems.reduce(
        (acc, x) => {
          const a = calcItemArea(x.width, x.height, x.unit, x.quantity);
          acc.sqft += a.totalSqft;
          acc.kg += calcGlassWeightKg(a.totalSqm, x.thickness);
          return acc;
        },
        { sqft: 0, kg: 0 }
      );
      totalBadge.textContent = `${sum.sqft.toFixed(2)} sq.ft · ${sum.kg.toFixed(1)} kg`;
    }
  }
});

modalEl.addEventListener("input", async (e) => {
  const t = e.target;
  if (!t.classList.contains("js-est-input")) return;
  const key = t.dataset.key;
  state.estimator[key] = t.value;
  const box = document.getElementById("est-results-box");
  if (box) {
    const estMod = await loadEstMod();
    const area = calcItemArea(state.estimator.width, state.estimator.height, state.estimator.unit, state.estimator.quantity, state.estimator.rounding);
    const kg = calcGlassWeightKg(area.actualTotalSqm, state.estimator.thickness);
    const pieceKg = Number((kg / Math.max(1, parseInt(state.estimator.quantity, 10) || 1)).toFixed(2));
    box.innerHTML = estMod.renderEstimatorResultsInner(area, kg, pieceKg, state.estimator.rounding);
  }
});

modalEl.addEventListener("change", (e) => {
  const t = e.target;
  if (t.classList.contains("js-est-input")) {
    state.estimator[t.dataset.key] = t.value;
    renderModal();
  }
});

appEl.addEventListener("change", async (e) => {
  const t = e.target;
  if (t.id === "draft-delivery") {
    state.deliveryPreference = t.value;
    return;
  }
  if (t.id === "draft-photo-input" && t.files?.[0]) {
    const fd = new FormData();
    fd.append("file", t.files[0]);
    try {
      const res = await apiRequest("/api/uploads", { method: "POST", body: fd });
      state.draftImageUrl = res.url;
      toast("Photo attached", "success");
      render();
    } catch (err) {
      toast(err.message, "error");
    }
    return;
  }
  if (t.classList.contains("js-draft-holes-toggle")) {
    const idx = Number(t.dataset.idx);
    const item = state.draftItems[idx];
    if (!item) return;
    item.has_holes = t.checked;
    item.cutouts_holes = t.checked ? "2 Hinge Cutouts" : "None";
    render();
    return;
  }
  if (t.classList.contains("js-draft-input") && t.tagName === "SELECT") {
    const idx = Number(t.dataset.idx);
    const field = t.dataset.field;
    state.draftItems[idx][field] = t.value;
    render();
  }
});

appEl.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;

  if (form.id === "register-form") {
    const fd = new FormData(form);
    try {
      const res = await apiRequest("/api/customers/register", {
        method: "POST",
        body: {
          customer_id: fd.get("customer_id"),
          name: fd.get("name"),
          phone: fd.get("phone"),
          address: fd.get("address"),
        },
      });
      setCustomerId(res.customer.customer_id);
      state.historyLoaded = false;
      toast(`Welcome! ID ${res.customer.customer_id} created`, "success");
      await loadData();
      syncRealtimeSubscription();
      render();
    } catch (err) {
      toast(err.message, "error");
    }
    return;
  }

  if (form.id === "login-form") {
    const cid = new FormData(form).get("customer_id");
    try {
      const res = await apiRequest("/api/customers/login", { method: "POST", body: { customer_id: cid } });
      setCustomerId(res.customer.customer_id);
      state.historyLoaded = false;
      toast(`Signed in as ${res.customer.customer_id}`, "success");
      await loadData();
      syncRealtimeSubscription();
      render();
    } catch (err) {
      toast(err.message, "error");
    }
    return;
  }

  if (form.id === "new-order-form") {
    state.submitting = true;
    render();
    try {
      const payloadItems = state.draftItems.map((it) => ({
        glass_type: it.glass_type,
        thickness: it.thickness,
        width: Number(it.width),
        height: Number(it.height),
        unit: it.unit,
        quantity: Math.max(1, parseInt(it.quantity, 10) || 1),
        location_tag: (it.location_tag || "").trim(),
        edge_work: it.edge_work,
        cutouts_holes: it.has_holes ? it.cutouts_holes || "Cutouts" : "None",
        item_notes: it.item_notes || "",
      }));
      const res = await apiRequest("/api/orders", {
        method: "POST",
        body: {
          customer_id: state.customerId,
          delivery_preference: state.deliveryPreference,
          customer_notes: state.draftNotes,
          reference_image_url: state.draftImageUrl,
          items: payloadItems,
        },
      });
      state.draftItems = [createBlankItem()];
      state.draftNotes = "";
      state.draftImageUrl = "";
      state.tab = "track";
      toast(`Quote request ${res.order.order_number} submitted!`, "success");
      await loadData();
    } catch (err) {
      toast(err.message, "error");
    } finally {
      state.submitting = false;
      render();
    }
  }
});

async function handleAction(el) {
  const tab = el.dataset.tab;
  if (tab) {
    state.tab = tab;
    render();
    return;
  }

  const action = el.dataset.action;
  if (!action) return;

  if (action === "copy-cid") {
    await copyText(state.customerId, toast);
  } else if (action === "show-qr") {
    const ord = (state.profile?.orders || []).find((o) => String(o.id) === String(el.dataset.id));
    if (ord && ord.upi_uri) {
      const { renderQrSvg } = await loadQrMod();
      state.qrSvgs[ord.id] = renderQrSvg(ord.upi_uri, 160);
      render();
    }
  } else if (action === "hide-qr") {
    delete state.qrSvgs[el.dataset.id];
    render();
  } else if (action === "load-more-history") {
    try {
      state.historyLoaded = true;
      const full = await apiRequest(`/api/customers/${encodeURIComponent(state.customerId)}/profile?include_history=1`);
      state.profile = full;
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (action === "retry-load") {
    await loadData();
    syncRealtimeSubscription();
    render();
  } else if (action === "install-app") {
    await promptInstall(() => {
      state.modalType = "ios-install";
      renderModal();
    }, "Glass Customer");
  } else if (action === "open-estimator") {
    state.modalType = "estimator";
    renderModal();
  } else if (action === "est-round") {
    state.estimator.rounding = Number(el.dataset.val) || 0;
    renderModal();
  } else if (action === "est-use-in-order") {
    const newItem = createBlankItem();
    newItem.width = Number(state.estimator.width) || 36;
    newItem.height = Number(state.estimator.height) || 72;
    newItem.unit = state.estimator.unit;
    newItem.thickness = state.estimator.thickness;
    newItem.quantity = Math.max(1, parseInt(state.estimator.quantity, 10) || 1);
    state.draftItems = [newItem];
    state.tab = "order";
    closeModal();
    render();
    toast("Loaded dimensions into New Order", "success");
  } else if (action === "onboard-mode") {
    state.onboardingMode = el.dataset.mode;
    render();
  } else if (action === "suggest-id") {
    try {
      const res = await apiRequest("/api/customers/suggest-id");
      state.regCustomerId = res.suggested_id;
      state.idCheck = { available: true, reason: "Available!" };
      render();
    } catch {
      // ignore
    }
  } else if (action === "demo-login") {
    try {
      const res = await apiRequest("/api/customers/login", { method: "POST", body: { customer_id: el.dataset.cid } });
      setCustomerId(res.customer.customer_id);
      state.historyLoaded = false;
      await loadData();
      syncRealtimeSubscription();
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (action === "logout") {
    closeRealtime();
    setCustomerId("");
    state.profile = null;
    state.historyLoaded = false;
    state.loadError = "";
    state.online = false;
    state.tab = "home";
    await loadData();
    render();
  } else if (action === "add-draft-item") {
    state.draftItems.push(createBlankItem());
    render();
  } else if (action === "remove-draft-item") {
    state.draftItems.splice(Number(el.dataset.idx), 1);
    render();
  } else if (action === "approve-quote") {
    try {
      const res = await apiRequest(`/api/orders/${el.dataset.id}/approve`, {
        method: "POST",
        body: { customer_id: state.customerId },
      });
      toast(`Order ${res.order.order_number} placed!`, "success");
      await loadData();
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (action === "request-changes") {
    const note = prompt("What changes would you like in this quote?");
    if (note === null) return;
    try {
      await apiRequest(`/api/orders/${el.dataset.id}/request-changes`, {
        method: "POST",
        body: { customer_id: state.customerId, note },
      });
      toast("Change request sent to shop", "success");
      await loadData();
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (action === "decline-quote") {
    try {
      await apiRequest(`/api/orders/${el.dataset.id}/decline`, {
        method: "POST",
        body: { customer_id: state.customerId },
      });
      toast("Quotation declined", "info");
      await loadData();
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (action === "mark-read") {
    await apiRequest("/api/notifications/mark-read", {
      method: "POST",
      body: { role: "CUSTOMER", customer_id: state.customerId },
    });
    await loadData();
    render();
  } else if (action === "view-order") {
    state.modalType = "order";
    state.modalOrderId = el.dataset.id;
    renderModal();
  } else if (action === "open-invoice") {
    openPrintView("invoice", el.dataset.id, state.customerId);
  } else if (action === "share-wa") {
    const ord = (state.profile.orders || []).find((o) => String(o.id) === String(el.dataset.id));
    if (ord) openWhatsApp(formatOrderSummaryText(ord, state.settings, "invoice"));
  } else if (action === "copy-summary") {
    const ord = (state.profile.orders || []).find((o) => String(o.id) === String(el.dataset.id));
    if (ord) await copyText(formatOrderSummaryText(ord, state.settings, "invoice"), toast);
  } else if (action === "close-modal") {
    closeModal();
  }
}

appEl.addEventListener("click", (e) => {
  const target = e.target.closest("[data-tab], [data-action]");
  if (target) handleAction(target);
});

modalEl.addEventListener("click", (e) => {
  if (e.target.id === "modal-backdrop") {
    closeModal();
    return;
  }
  const target = e.target.closest("[data-action]");
  if (target) handleAction(target);
});

function syncRealtimeSubscription() {
  if (!state.customerId || !state.profile) {
    closeRealtime();
    return;
  }
  subscribeRealtime(
    async (ev) => {
      if (!state.customerId) return;
      if (!ev?.customer_id || ev.customer_id === state.customerId) {
        await loadData();
        if (state.tab !== "order") render();
      }
    },
    (online) => {
      state.online = online;
      const pill = document.querySelector(".sync-pill");
      const label = pill?.querySelector(".sync-label");
      const dot = document.querySelector(".sync-dot");
      if (pill) pill.classList.toggle("online", online);
      if (label) label.textContent = online ? "Live" : "Sync";
      if (dot) dot.classList.toggle("online", online);
    }
  );
}

async function boot() {
  initPwa("/customer-app/sw.js", "/customer-app/", () => render());
  await loadData();
  render();
  syncRealtimeSubscription();
}

boot();
