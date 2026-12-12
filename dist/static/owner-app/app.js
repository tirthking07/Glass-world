import { apiRequest, closeRealtime, subscribeRealtime } from "/static/shared/api.js";
import {
  calcGstBreakdown,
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

let _estMod = null;
async function loadEstMod() {
  if (!_estMod) _estMod = await import("/static/shared/estimator.js");
  return _estMod;
}

const DEFAULT_RATE_PRESETS = [
  { label: "5mm Clear Float", rate: 68 },
  { label: "6mm Mirror", rate: 130 },
  { label: "8mm Toughened", rate: 195 },
  { label: "10mm Toughened", rate: 235 },
  { label: "12mm Toughened", rate: 285 },
  { label: "Frosted Glass", rate: 145 },
];

const DEFAULT_PROCESSING_PRESETS = {
  polish_per_rft: 18,
  hole_per_unit: 85,
  cutout_charge: 150,
};

const state = {
  authenticated: false,
  dashboard: null,
  settings: {
    currency: "₹",
    business_name: "Shree Glass & Toughened Works",
    rounding_inches: 0,
    rate_presets: DEFAULT_RATE_PRESETS,
    processing_presets: DEFAULT_PROCESSING_PRESETS,
  },
  tab: "inbox",
  orderFilter: "ALL",
  orderSearch: "",
  ledgerSearch: "",
  online: false,
  modalOrderId: null,
  modalMode: "manage", // quote | manage | pay | estimator | ios-install
  quoteDraft: null,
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

function getRatePresets() {
  return Array.isArray(state.settings.rate_presets) && state.settings.rate_presets.length
    ? state.settings.rate_presets
    : DEFAULT_RATE_PRESETS;
}

function getProcPresets() {
  return state.settings.processing_presets || DEFAULT_PROCESSING_PRESETS;
}

async function loadData() {
  try {
    state.dashboard = await apiRequest("/api/owner/dashboard");
    state.authenticated = true;
    state.settings = state.dashboard.settings || state.settings;
    state.estimator.rounding = Number(state.settings.rounding_inches || 0);
  } catch (err) {
    if (err.status === 401) {
      state.authenticated = false;
      state.dashboard = null;
      try {
        const h = await apiRequest("/api/health");
        state.settings = h.settings || state.settings;
      } catch {
        // ignore offline fallback
      }
    } else {
      toast(err.message || "Connection error", "error");
    }
  }
}

/* ============================================================================
   RENDERING
   ============================================================================ */
function render() {
  if (!state.authenticated) {
    appEl.innerHTML = renderPinGate();
    return;
  }

  const dash = state.dashboard;
  if (!dash) {
    appEl.innerHTML = `<main class="gate-shell"><p style="color:var(--muted)">Loading workshop dashboard...</p></main>`;
    return;
  }

  const waitingCount = dash.kpis.quote_requests_waiting || 0;
  let bodyHtml = "";
  if (state.tab === "orders") bodyHtml = renderOrdersTab();
  else if (state.tab === "ledger") bodyHtml = renderLedgerTab();
  else if (state.tab === "settings") bodyHtml = renderSettingsTab();
  else bodyHtml = renderInboxTab();

  appEl.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <div class="brand-mark" style="background:var(--ink)" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
              <rect x="3" y="3" width="12" height="18" rx="2"/>
              <rect x="9" y="3" width="12" height="18" rx="2"/>
            </svg>
          </div>
          <div style="min-width:0">
            <div class="brand-title">${escapeHtml(state.settings.business_name)}</div>
            <div style="display:flex;align-items:center;gap:6px;margin-top:2px">
              <span class="brand-sub">Owner Console</span>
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
          <button type="button" class="btn btn-outline btn-sm" data-action="logout">Lock</button>
        </div>
      </div>
    </header>

    <main class="page-wrap">${bodyHtml}</main>

    <nav class="bottom-nav" aria-label="Owner Navigation">
      <div class="bottom-nav-inner">
        <button type="button" class="nav-tab ${state.tab === "inbox" ? "active" : ""}" data-tab="inbox">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 13h5l2 3h4l2-3h5"/></svg>
          <span>Inbox</span>
          ${waitingCount > 0 ? `<span class="nav-count">${waitingCount}</span>` : ""}
        </button>

        <button type="button" class="nav-tab ${state.tab === "orders" ? "active" : ""}" data-tab="orders">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="1"/><path d="M9 12h6M9 16h4"/></svg>
          <span>Orders</span>
        </button>

        <button type="button" class="nav-tab ${state.tab === "ledger" ? "active" : ""}" data-tab="ledger">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          <span>Ledger</span>
        </button>

        <button type="button" class="nav-tab ${state.tab === "settings" ? "active" : ""}" data-tab="settings">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
          <span>Settings</span>
        </button>
      </div>
    </nav>
  `;
}

function renderPinGate() {
  return `
    <main class="gate-shell">
      <div class="gate-card">
        <div class="row-between" style="margin-bottom:18px">
          <div class="brand">
            <div class="brand-mark" style="background:var(--ink)" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
                <rect x="3" y="3" width="12" height="18" rx="2"/>
                <rect x="9" y="3" width="12" height="18" rx="2"/>
              </svg>
            </div>
            <div>
              <div class="brand-title">${escapeHtml(state.settings.business_name)}</div>
              <div class="brand-sub">Owner App · PIN Protected</div>
            </div>
          </div>
          ${canShowInstallButton() ? `<button type="button" class="btn btn-soft-teal btn-sm" data-action="install-app">Install</button>` : ""}
        </div>
        <form id="owner-login-form" class="stack">
          <label class="field">
            <span class="field-label">Owner PIN</span>
            <input type="password" inputmode="numeric" name="pin" class="input mono" placeholder="••••" required autofocus style="font-size:20px;letter-spacing:0.25em;text-align:center" />
          </label>
          <div style="font-size:12px;color:var(--muted);text-align:center">Default Demo PIN: <strong class="mono">2468</strong></div>
          <button type="submit" class="btn btn-primary btn-block">Unlock Owner Console</button>
        </form>
      </div>
    </main>
  `;
}

function getDashboardOrders(dash) {
  if (!dash) return [];
  if (Array.isArray(dash.orders)) return dash.orders;
  if (Array.isArray(dash.all_orders)) return dash.all_orders;
  return [];
}

function renderInboxTab() {
  const dash = state.dashboard;
  const k = dash.kpis || {};
  const cur = state.settings.currency || "₹";
  const orders = getDashboardOrders(dash);
  const incomingQuotes =
    Array.isArray(dash.quotes) && dash.quotes.length
      ? dash.quotes
      : orders.filter((o) => {
          const st = String(o.status || "").trim().toUpperCase();
          return st === "QUOTE_REQUESTED" || st === "CHANGES_REQUESTED";
        });
  const dues = orders.filter((o) => o.is_billed && o.balance_due > 0);
  const incomingCount = k.quote_requests_waiting ?? incomingQuotes.length;

  return `
    <div class="kpi-grid-2">
      <div class="kpi-tile">
        <div class="kpi-tile-label">Incoming Quotes</div>
        <div class="kpi-tile-val mono" style="color:var(--amber-fg)">${incomingCount}</div>
        <div style="font-size:12px;color:var(--muted)">${k.pending_quotes ?? incomingQuotes.length} total pending</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-tile-label">Active Orders</div>
        <div class="kpi-tile-val mono" style="color:var(--sky-fg)">${k.active_orders}</div>
        <div style="font-size:12px;color:var(--muted)">${k.completed_orders} ready / done</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-tile-label">Collected</div>
        <div class="kpi-tile-val mono" style="color:var(--emerald-fg)">${fmtMoney(k.business_paid, cur)}</div>
        <div style="font-size:12px;color:var(--muted)">of ${fmtMoney(k.business_billed, cur)}</div>
      </div>
      <div class="kpi-tile">
        <div class="kpi-tile-label">Total Due</div>
        <div class="kpi-tile-val mono" style="color:${k.business_outstanding > 0 ? "var(--rose-fg)" : "var(--ink)"}">${fmtMoney(k.business_outstanding, cur)}</div>
        <div style="font-size:12px;color:var(--muted)">${k.overdue_orders} overdue · ${k.partially_paid_orders} partial</div>
      </div>
    </div>

    <div class="section-head">
      <div>
        <h2 class="section-title">Incoming Quote Requests (${incomingQuotes.length})</h2>
        <p class="section-sub">Tap Build Quote to apply saved rate presets &amp; GST</p>
      </div>
    </div>

    ${
      incomingQuotes.length
        ? incomingQuotes
            .map((o) => {
              const locations = [...new Set((o.items || []).map((i) => i.location_tag).filter(Boolean))];
              return `
                <div class="card card-tight">
                  <div class="row-between">
                    <div>
                      <strong class="mono">${escapeHtml(o.order_number)}</strong> · <strong>${escapeHtml(o.customer_name)}</strong>
                      <div class="tabular" style="font-size:12px;color:var(--muted)"><span class="mono">${escapeHtml(o.customer_id)}</span> · ${(o.items || []).length} item(s) · ${o.total_sqft ?? 0} sq.ft · ~${o.total_weight_kg || 0} kg</div>
                    </div>
                    <span class="pill pill-amber">${escapeHtml(o.status_label)}</span>
                  </div>
                  ${locations.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${locations.map((loc) => `<span class="location-tag">${escapeHtml(loc)}</span>`).join("")}</div>` : ""}
                  <div style="margin-top:10px;display:flex;gap:8px">
                    <button type="button" class="btn btn-primary btn-sm" style="flex:1" data-action="open-quote" data-id="${o.id}">Build Quote</button>
                    <button type="button" class="btn btn-outline btn-sm" data-action="open-manage" data-id="${o.id}">Details</button>
                  </div>
                </div>
              `;
            })
            .join("")
        : `<div class="empty-box" style="margin-bottom:14px">All caught up — no pending customer quote requests right now.</div>`
    }

    <div class="section-head">
      <div>
        <h2 class="section-title">Payment Dues &amp; Reminders (${dues.length})</h2>
        <p class="section-sub">Record payments or send 1-tap WhatsApp reminders</p>
      </div>
    </div>

    ${
      dues.length
        ? dues
            .slice(0, 8)
            .map(
              (o) => `
          <div class="card card-tight">
            <div class="row-between">
              <div>
                <strong class="mono">${escapeHtml(o.invoice_number || o.order_number)}</strong> · <strong>${escapeHtml(o.customer_name)}</strong>
                <div class="tabular" style="font-size:12px;color:var(--muted)">Paid ${fmtMoney(o.amount_paid, cur)} / ${fmtMoney(o.grand_total, cur)} · Due <strong class="mono" style="color:var(--rose-fg)">${fmtMoney(o.balance_due, cur)}</strong></div>
              </div>
              ${paymentPillHtml(o)}
            </div>
            <div style="margin-top:10px;display:flex;gap:8px">
              <button type="button" class="btn btn-primary btn-sm" style="flex:1" data-action="open-pay" data-id="${o.id}">Record Payment</button>
              <button type="button" class="btn btn-soft-rose btn-sm" data-action="remind-wa" data-id="${o.id}">WhatsApp Remind</button>
            </div>
          </div>
        `
            )
            .join("")
        : `<div class="empty-box">All billed invoices are settled in full.</div>`
    }
  `;
}

function renderOrdersTab() {
  const cur = state.settings.currency || "₹";
  const all = getDashboardOrders(state.dashboard);
  const q = state.orderSearch.trim().toLowerCase();

  const filtered = all.filter((o) => {
    const f = state.orderFilter;
    let okStatus = true;
    if (f === "QUOTES") okStatus = ["QUOTE_REQUESTED", "QUOTATION_SENT", "CHANGES_REQUESTED"].includes(o.status);
    else if (f === "ACTIVE") okStatus = ["ORDER_PLACED", "IN_PREPARATION"].includes(o.status);
    else if (f === "READY") okStatus = o.status === "COMPLETED_READY";
    else if (f === "DUE") okStatus = o.is_billed && o.balance_due > 0;

    const okSearch =
      !q ||
      o.order_number.toLowerCase().includes(q) ||
      (o.invoice_number || "").toLowerCase().includes(q) ||
      o.customer_id.toLowerCase().includes(q) ||
      o.customer_name.toLowerCase().includes(q) ||
      (o.items || []).some((it) => (it.location_tag || "").toLowerCase().includes(q));
    return okStatus && okSearch;
  });

  const filters = [
    { key: "ALL", label: "All" },
    { key: "QUOTES", label: "Quotes" },
    { key: "ACTIVE", label: "Active" },
    { key: "READY", label: "Ready" },
    { key: "DUE", label: "Payment Due" },
  ];

  return `
    <div class="stack" style="margin-bottom:12px">
      <input type="search" class="input" id="owner-order-search" placeholder="Search order #, Customer ID, name, room..." value="${escapeHtml(state.orderSearch)}" />
      <div class="chip-row">
        ${filters.map((f) => `<button type="button" class="chip ${state.orderFilter === f.key ? "active" : ""}" data-action="filter-orders" data-filter="${f.key}">${f.label}</button>`).join("")}
      </div>
    </div>

    ${
      filtered.length
        ? filtered
            .map((o) => {
              const timeline = formatOrderTimeline(o);
              const locations = [...new Set((o.items || []).map((i) => i.location_tag).filter(Boolean))];
              return `
                <div class="card card-tight">
                  <div class="row-between">
                    <div>
                      <strong class="mono">${escapeHtml(o.order_number)}</strong>
                      ${o.invoice_number ? `<span class="mono" style="font-size:12px;color:var(--muted)"> · ${escapeHtml(o.invoice_number)}</span>` : ""}
                      <div style="font-size:13.5px;font-weight:700;margin-top:2px">${escapeHtml(o.customer_name)} <span class="mono" style="color:var(--muted);font-size:12px">(${escapeHtml(o.customer_id)})</span></div>
                    </div>
                    <span class="pill ${statusPillClass(o.status)}">${escapeHtml(o.status_label)}</span>
                  </div>

                  ${locations.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${locations.map((loc) => `<span class="location-tag">${escapeHtml(loc)}</span>`).join("")}</div>` : ""}

                  <div class="row-between tabular" style="margin-top:8px;font-size:12.5px;color:var(--muted)">
                    <span>${o.items.length} item(s) · ${o.total_sqft} sq.ft · ~${o.total_weight_kg || 0} kg</span>
                    ${o.grand_total > 0 ? `<strong class="mono" style="color:var(--ink)">${fmtMoney(o.grand_total, cur)}</strong>` : `<span>Not priced</span>`}
                  </div>
                  ${timeline ? `<div class="timeline-line">${escapeHtml(timeline)}</div>` : ""}

                  <div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap">
                    ${
                      ["QUOTE_REQUESTED", "QUOTATION_SENT", "CHANGES_REQUESTED"].includes(o.status)
                        ? `<button type="button" class="btn btn-primary btn-sm" style="flex:1" data-action="open-quote" data-id="${o.id}">${o.status === "QUOTATION_SENT" ? "Edit Quote" : "Build Quote"}</button>`
                        : `<button type="button" class="btn btn-primary btn-sm" style="flex:1" data-action="open-manage" data-id="${o.id}">Status / Pay</button>`
                    }
                    <button type="button" class="btn btn-outline btn-sm" data-action="open-manage" data-id="${o.id}">View</button>
                    ${o.is_billed ? `<button type="button" class="btn btn-outline btn-sm" data-action="print-doc" data-doc="invoice" data-id="${o.id}">Invoice</button>` : ""}
                  </div>
                </div>
              `;
            })
            .join("")
        : `<div class="empty-box">No orders match this filter — try clearing your search or switching tabs.</div>`
    }
    ${
      state.dashboard.has_more_orders
        ? `<button type="button" class="btn btn-outline btn-block" data-action="load-more-orders">Load All Past Orders (${state.dashboard.total_orders_count - all.length} older)</button>`
        : ""
    }
  `;
}

function renderLedgerTab() {
  const cur = state.settings.currency || "₹";
  const customers = state.dashboard.customers || [];
  const q = state.ledgerSearch.trim().toLowerCase();
  const filtered = customers.filter(
    (c) =>
      !q ||
      c.customer_id.toLowerCase().includes(q) ||
      c.name.toLowerCase().includes(q) ||
      c.phone.toLowerCase().includes(q)
  );

  return `
    <div style="margin-bottom:12px">
      <input type="search" class="input" id="owner-ledger-search" placeholder="Search Customer ID, name, phone..." value="${escapeHtml(state.ledgerSearch)}" />
    </div>

    ${
      filtered.length
        ? filtered
            .map((c) => {
              const l = c.ledger;
              const orderCount = c.orders_count ?? (c.orders ? c.orders.length : 0);
              const dueOrderId = c.first_due_order_id ?? c.pending_payment_orders?.[0]?.id ?? null;
              return `
                <div class="card card-tight">
                  <div class="row-between">
                    <div>
                      <strong class="mono" style="color:var(--teal)">${escapeHtml(c.customer_id)}</strong> · <strong>${escapeHtml(c.name)}</strong>
                      <div style="font-size:12px;color:var(--muted)">${escapeHtml(c.phone)}</div>
                    </div>
                    <span class="pill ${l.remaining_balance > 0 ? "pill-rose" : "pill-emerald"}">${l.remaining_balance > 0 ? "Balance Due" : "Settled"}</span>
                  </div>

                  <div class="grid-3" style="margin-top:10px;background:var(--bg);padding:9px 10px;border-radius:8px;border:1px solid var(--border)">
                    <div><div style="font-size:11px;color:var(--muted)">Billed</div><strong class="mono">${fmtMoney(l.total_billed, cur)}</strong></div>
                    <div><div style="font-size:11px;color:var(--muted)">Paid</div><strong class="mono" style="color:var(--emerald-fg)">${fmtMoney(l.total_paid, cur)}</strong></div>
                    <div><div style="font-size:11px;color:var(--muted)">Due</div><strong class="mono" style="color:${l.remaining_balance > 0 ? "var(--rose-fg)" : "var(--ink)"}">${fmtMoney(l.remaining_balance, cur)}</strong></div>
                  </div>

                  <div style="margin-top:10px;display:flex;gap:8px">
                    <button type="button" class="btn btn-outline btn-sm" style="flex:1" data-action="ledger-orders" data-cid="${escapeHtml(c.customer_id)}">View Orders (${orderCount})</button>
                    ${
                      dueOrderId
                        ? `<button type="button" class="btn btn-soft-rose btn-sm" data-action="remind-wa" data-id="${dueOrderId}">WhatsApp Remind</button>`
                        : ""
                    }
                  </div>
                </div>
              `;
            })
            .join("")
        : `<div class="empty-box">No customers found.</div>`
    }
  `;
}

function renderSettingsTab() {
  const s = state.settings;
  const cur = s.currency || "₹";
  const gstMode = s.default_gst_mode || "CGST_SGST";
  const presets = getRatePresets();
  const proc = getProcPresets();

  return `
    <div class="section-head">
      <div>
        <h1 class="section-title" style="font-size:18px">Shop, Rate Presets &amp; UPI Settings</h1>
        <p class="section-sub">Saved glass rates, processing charges, billing rounding &amp; UPI QR</p>
      </div>
    </div>

    <form id="settings-form" class="card stack">
      <label class="field">
        <span class="field-label">Shop / Business Name</span>
        <input class="input" name="business_name" value="${escapeHtml(s.business_name)}" required />
      </label>
      <div class="grid-2">
        <label class="field">
          <span class="field-label">Phone Number</span>
          <input class="input" name="business_phone" value="${escapeHtml(s.business_phone)}" />
        </label>
        <label class="field">
          <span class="field-label">GSTIN (optional)</span>
          <input class="input mono" name="gstin" value="${escapeHtml(s.gstin || "")}" placeholder="27AABCC..." />
        </label>
      </div>
      <label class="field">
        <span class="field-label">Workshop Address</span>
        <input class="input" name="business_address" value="${escapeHtml(s.business_address)}" />
      </label>

      <hr class="divider" />
      <div style="font-weight:800;font-size:13.5px;color:var(--teal)">Saved Glass Rate Presets (${escapeHtml(cur)} / sq.ft)</div>
      <div class="stack" id="rate-presets-editor">
        ${presets
          .map(
            (p, idx) => `
          <div class="grid-2" style="align-items:center">
            <input type="text" class="input js-preset-label" data-idx="${idx}" value="${escapeHtml(p.label)}" placeholder="Glass preset name" />
            <div style="display:flex;gap:6px">
              <input type="number" step="any" min="0" class="input mono js-preset-rate" data-idx="${idx}" value="${p.rate}" />
              <button type="button" class="btn btn-soft-rose btn-sm" data-action="remove-preset" data-idx="${idx}">×</button>
            </div>
          </div>
        `
          )
          .join("")}
        <button type="button" class="btn btn-outline btn-sm" data-action="add-preset">+ Add Rate Preset</button>
      </div>

      <div style="font-weight:800;font-size:13.5px;color:var(--teal);margin-top:6px">Standard Processing Add-On Rates</div>
      <div class="grid-3">
        <label class="field">
          <span class="field-label">Polish (${escapeHtml(cur)}/rft)</span>
          <input type="number" step="any" min="0" class="input mono" name="proc_polish" value="${proc.polish_per_rft ?? 18}" />
        </label>
        <label class="field">
          <span class="field-label">Hole (${escapeHtml(cur)}/hole)</span>
          <input type="number" step="any" min="0" class="input mono" name="proc_hole" value="${proc.hole_per_unit ?? 85}" />
        </label>
        <label class="field">
          <span class="field-label">Cutout (${escapeHtml(cur)})</span>
          <input type="number" step="any" min="0" class="input mono" name="proc_cutout" value="${proc.cutout_charge ?? 150}" />
        </label>
      </div>

      <hr class="divider" />
      <div style="font-weight:800;font-size:13.5px;color:var(--teal)">Dynamic UPI QR Details (for Customer Bills)</div>
      <div class="grid-2">
        <label class="field">
          <span class="field-label">UPI ID (VPA)</span>
          <input class="input mono" name="upi_id" value="${escapeHtml(s.upi_id || "")}" placeholder="shopname@upi" />
        </label>
        <label class="field">
          <span class="field-label">UPI Payee Name</span>
          <input class="input" name="upi_name" value="${escapeHtml(s.upi_name || s.business_name)}" />
        </label>
      </div>

      <hr class="divider" />
      <div class="grid-3">
        <label class="field">
          <span class="field-label">Default GST Mode</span>
          <select class="select" name="default_gst_mode">
            <option value="NONE" ${gstMode === "NONE" ? "selected" : ""}>No GST</option>
            <option value="CGST_SGST" ${gstMode === "CGST_SGST" ? "selected" : ""}>CGST + SGST</option>
            <option value="IGST" ${gstMode === "IGST" ? "selected" : ""}>IGST</option>
          </select>
        </label>
        <label class="field">
          <span class="field-label">Default GST %</span>
          <input type="number" step="0.5" min="0" max="28" class="input mono" name="default_tax_rate" value="${s.default_tax_rate ?? 18}" />
        </label>
        <label class="field">
          <span class="field-label">Area Rounding</span>
          <select class="select" name="rounding_inches">
            <option value="0" ${Number(s.rounding_inches) === 0 ? "selected" : ""}>Exact</option>
            <option value="3" ${Number(s.rounding_inches) === 3 ? "selected" : ""}>Nearest 3"</option>
            <option value="6" ${Number(s.rounding_inches) === 6 ? "selected" : ""}>Nearest 6"</option>
          </select>
        </label>
      </div>

      <label class="field">
        <span class="field-label">Change Owner PIN (leave blank to keep current)</span>
        <input type="password" inputmode="numeric" class="input mono" name="new_pin" placeholder="New 4+ digit PIN" />
      </label>

      <button type="submit" class="btn btn-primary btn-block">Save All Settings</button>
    </form>
  `;
}

/* ============================================================================
   MODALS: QUOTATION BUILDER (WITH PRESETS), STATUS, PAYMENT & ESTIMATOR
   ============================================================================ */
function findOrderById(id) {
  return getDashboardOrders(state.dashboard).find((o) => String(o.id) === String(id));
}

function openOrderModal(orderId, mode) {
  const order = findOrderById(orderId);
  if (!order) return;
  state.modalOrderId = order.id;
  state.modalMode = mode;

  if (mode === "quote") {
    state.quoteDraft = {
      rounding_inches: Number(state.settings.rounding_inches || 0),
      items: order.items.map((it) => ({
        id: it.id,
        rate_per_unit: it.rate_per_unit || 180,
        processing_charge: it.processing_charge || 0,
      })),
      delivery_charge: order.delivery_charge || 0,
      discount_amount: order.discount_amount || 0,
      gst_mode: order.gst_mode || state.settings.default_gst_mode || "CGST_SGST",
      tax_rate: order.tax_rate > 0 ? order.tax_rate : (state.settings.default_tax_rate ?? 18),
      estimated_turnaround: order.estimated_turnaround || "3–4 working days",
      owner_notes: order.owner_notes || "",
    };
  }
  renderModal();
}

function getBilledSqftForItem(it, roundingInches) {
  return calcItemArea(it.width, it.height, it.unit, it.quantity, roundingInches).totalSqft;
}

function getItemPerimeterRft(it) {
  const area = calcItemArea(it.width, it.height, it.unit, 1, 0);
  // Estimate perimeter using exact conversion via width/height factor
  const unitFactor = it.unit === "ft" ? 1 : it.unit === "cm" ? 1 / 30.48 : it.unit === "mm" ? 1 / 304.8 : 1 / 12;
  const perimFt = 2 * ((Number(it.width) || 0) * unitFactor + (Number(it.height) || 0) * unitFactor);
  return Number((perimFt * (Number(it.quantity) || 1)).toFixed(2));
}

function computeQuotePreview(order) {
  const d = state.quoteDraft;
  let sub = 0;
  order.items.forEach((it, idx) => {
    const di = d.items[idx] || {};
    const sqft = getBilledSqftForItem(it, d.rounding_inches);
    const mat = sqft * (Number(di.rate_per_unit) || 0);
    const proc = Number(di.processing_charge) || 0;
    sub += mat + proc;
  });
  return calcGstBreakdown(sub, d.delivery_charge, d.discount_amount, d.gst_mode, d.tax_rate);
}

async function renderModal() {
  if (state.modalMode === "estimator") {
    const estMod = await loadEstMod();
    modalEl.innerHTML = estMod.renderEstimatorModalHtml(state.estimator, false);
    return;
  }
  if (state.modalMode === "ios-install") {
    const estMod = await loadEstMod();
    modalEl.innerHTML = estMod.renderIosInstallModalHtml(state.settings.business_name || "Glass Owner");
    return;
  }
  if (!state.modalOrderId) {
    modalEl.innerHTML = "";
    return;
  }
  const order = findOrderById(state.modalOrderId);
  if (!order) {
    modalEl.innerHTML = "";
    return;
  }
  const cur = state.settings.currency || "₹";
  const presets = getRatePresets();
  const proc = getProcPresets();

  let contentHtml = "";
  if (state.modalMode === "quote") {
    const d = state.quoteDraft;
    const tot = computeQuotePreview(order);
    contentHtml = `
      <form id="quote-form" class="stack">
        <div class="field">
          <span class="field-label">Dimension Rounding Rule</span>
          <div class="seg-group">
            <button type="button" class="seg-btn ${d.rounding_inches === 0 ? "active" : ""}" data-action="set-quote-round" data-val="0">Exact</button>
            <button type="button" class="seg-btn ${d.rounding_inches === 3 ? "active" : ""}" data-action="set-quote-round" data-val="3">Nearest 3"</button>
            <button type="button" class="seg-btn ${d.rounding_inches === 6 ? "active" : ""}" data-action="set-quote-round" data-val="6">Nearest 6"</button>
          </div>
        </div>

        ${order.items
          .map((it, idx) => {
            const di = d.items[idx];
            const sqft = getBilledSqftForItem(it, d.rounding_inches);
            const perim = getItemPerimeterRft(it);
            const lineTotal = sqft * (Number(di.rate_per_unit) || 0) + (Number(di.processing_charge) || 0);
            return `
              <div style="padding:12px;border:1px solid var(--border);border-radius:10px;background:var(--bg)">
                <div class="row-between" style="margin-bottom:6px">
                  <div>
                    <strong>${escapeHtml(it.glass_type)} (${escapeHtml(it.thickness)})</strong>
                    ${it.location_tag ? ` <span class="location-tag">${escapeHtml(it.location_tag)}</span>` : ""}
                    <div class="tabular" style="font-size:12px;color:var(--muted)">${it.width}×${it.height} ${escapeHtml(it.unit)} × ${it.quantity} = <strong class="mono">${sqft.toFixed(2)} sq.ft</strong> · ~${it.estimated_weight_kg || 0} kg</div>
                  </div>
                  <strong class="mono js-q-line" data-idx="${idx}" style="color:var(--teal)">${fmtMoney(lineTotal, cur)}</strong>
                </div>

                <div class="chip-row" style="margin-bottom:8px">
                  ${presets
                    .map(
                      (p) =>
                        `<button type="button" class="preset-chip" data-action="apply-rate-preset" data-idx="${idx}" data-rate="${p.rate}">${escapeHtml(p.label)} (${escapeHtml(cur)}${p.rate})</button>`
                    )
                    .join("")}
                </div>

                <div class="grid-2">
                  <label class="field">
                    <span class="field-label">Rate (${escapeHtml(cur)} / sq.ft)</span>
                    <input type="number" step="any" min="0" class="input mono js-q-item" data-idx="${idx}" data-key="rate_per_unit" value="${di.rate_per_unit}" required />
                  </label>
                  <label class="field">
                    <span class="field-label">Processing / Holes (${escapeHtml(cur)})</span>
                    <input type="number" step="any" min="0" class="input mono js-q-item" data-idx="${idx}" data-key="processing_charge" value="${di.processing_charge}" />
                  </label>
                </div>

                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
                  <button type="button" class="preset-chip" data-action="add-proc-charge" data-idx="${idx}" data-amt="${Math.round(perim * (proc.polish_per_rft || 18))}">+ Polish (${perim} rft)</button>
                  <button type="button" class="preset-chip" data-action="add-proc-charge" data-idx="${idx}" data-amt="${proc.hole_per_unit || 85}">+ 1 Hole (${escapeHtml(cur)}${proc.hole_per_unit || 85})</button>
                  <button type="button" class="preset-chip" data-action="add-proc-charge" data-idx="${idx}" data-amt="${proc.cutout_charge || 150}">+ Cutout (${escapeHtml(cur)}${proc.cutout_charge || 150})</button>
                </div>
              </div>
            `;
          })
          .join("")}

        <div class="grid-2">
          <label class="field">
            <span class="field-label">Delivery / Extra (${escapeHtml(cur)})</span>
            <input type="number" step="any" min="0" class="input mono js-q-field" data-key="delivery_charge" value="${d.delivery_charge}" />
          </label>
          <label class="field">
            <span class="field-label">Discount (${escapeHtml(cur)})</span>
            <input type="number" step="any" min="0" class="input mono js-q-field" data-key="discount_amount" value="${d.discount_amount}" />
          </label>
        </div>

        <div class="field">
          <span class="field-label">GST Option</span>
          <div class="seg-group">
            <button type="button" class="seg-btn ${d.gst_mode === "NONE" ? "active" : ""}" data-action="set-gst-mode" data-mode="NONE">No GST</button>
            <button type="button" class="seg-btn ${d.gst_mode === "CGST_SGST" ? "active" : ""}" data-action="set-gst-mode" data-mode="CGST_SGST">CGST + SGST</button>
            <button type="button" class="seg-btn ${d.gst_mode === "IGST" ? "active" : ""}" data-action="set-gst-mode" data-mode="IGST">IGST</button>
          </div>
        </div>

        <div class="grid-2">
          <label class="field">
            <span class="field-label">GST %</span>
            <input type="number" step="0.5" min="0" max="28" class="input mono js-q-field" data-key="tax_rate" value="${d.gst_mode === "NONE" ? 0 : d.tax_rate}" ${d.gst_mode === "NONE" ? "disabled" : ""} />
          </label>
          <label class="field">
            <span class="field-label">Turnaround</span>
            <input type="text" class="input js-q-field" data-key="estimated_turnaround" value="${escapeHtml(d.estimated_turnaround)}" />
          </label>
        </div>

        <div id="quote-live-total" style="padding:12px;border-radius:10px;background:var(--teal-soft);color:var(--teal-hover);display:flex;justify-content:space-between;align-items:center">
          <div>
            <div style="font-size:12px;font-weight:700">${d.gst_mode === "NONE" ? "No GST" : d.gst_mode === "IGST" ? `Incl. IGST ${tot.rate}% (${fmtMoney(tot.igst, cur)})` : `Incl. CGST+SGST ${tot.rate}% (${fmtMoney(tot.tax, cur)})`}</div>
          </div>
          <strong class="mono" style="font-size:19px">${fmtMoney(tot.grandTotal, cur)}</strong>
        </div>

        <button type="submit" class="btn btn-primary btn-block">Send Quotation to Customer</button>
      </form>
    `;
  } else if (state.modalMode === "pay") {
    contentHtml = `
      <form id="pay-form" class="stack">
        <div class="row-between" style="padding:10px 12px;background:var(--bg);border-radius:8px;border:1px solid var(--border)">
          <span>Remaining Balance</span>
          <strong class="mono" style="color:var(--rose-fg);font-size:17px">${fmtMoney(order.balance_due, cur)}</strong>
        </div>
        <label class="field">
          <span class="field-label">Amount Received (${escapeHtml(cur)})</span>
          <input type="number" step="0.01" min="1" class="input mono" name="amount" value="${order.balance_due}" required />
        </label>
        <div class="grid-2">
          <label class="field">
            <span class="field-label">Payment Method</span>
            <select class="select" name="method">
              <option value="UPI">UPI</option>
              <option value="Cash">Cash</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Card">Card</option>
            </select>
          </label>
          <label class="field">
            <span class="field-label">Payment Date</span>
            <input type="date" class="input" name="payment_date" value="${new Date().toISOString().slice(0, 10)}" />
          </label>
        </div>
        <label class="field">
          <span class="field-label">Reference / Note</span>
          <input type="text" class="input" name="reference_note" placeholder="GPay / UTR / Cash receipt" />
        </label>
        <button type="submit" class="btn btn-primary btn-block">Record Payment</button>
      </form>
    `;
  } else {
    const timeline = formatOrderTimeline(order);
    contentHtml = `
      <div class="stack">
        <div class="row-between">
          <div>
            <strong>${escapeHtml(order.customer_name)}</strong> (<span class="mono">${escapeHtml(order.customer_id)}</span>)
            <div style="font-size:12px;color:var(--muted)">${escapeHtml(order.customer_phone)} · ${escapeHtml(order.delivery_preference)} · ~${order.total_weight_kg || 0} kg</div>
          </div>
          <span class="pill ${statusPillClass(order.status)}">${escapeHtml(order.status_label)}</span>
        </div>

        ${timeline ? `<div class="timeline-line" style="margin-top:0">${escapeHtml(timeline)}</div>` : ""}

        <div style="border-top:1px solid var(--border);padding-top:8px">
          ${order.items
            .map(
              (it) => `
            <div class="item-mini-row">
              <div>
                <strong>${escapeHtml(it.glass_type)} (${escapeHtml(it.thickness)})</strong>
                ${it.location_tag ? ` <span class="location-tag">${escapeHtml(it.location_tag)}</span>` : ""}
                <div class="tabular" style="font-size:12px;color:var(--muted)">${it.width}×${it.height} ${escapeHtml(it.unit)} × ${it.quantity} (${it.total_sqft} sq.ft · ~${it.estimated_weight_kg || 0} kg)</div>
              </div>
              <strong class="mono">${fmtMoney(it.line_total, cur)}</strong>
            </div>
          `
            )
            .join("")}
        </div>

        <div>
          <div class="field-label" style="margin-bottom:6px">Quick Status Update</div>
          <div class="grid-3">
            <button type="button" class="btn btn-outline btn-sm" data-action="set-status" data-status="ORDER_PLACED" data-id="${order.id}">Order Placed</button>
            <button type="button" class="btn btn-outline btn-sm" data-action="set-status" data-status="IN_PREPARATION" data-id="${order.id}">In Prep</button>
            <button type="button" class="btn btn-primary btn-sm" data-action="set-status" data-status="COMPLETED_READY" data-id="${order.id}">Completed</button>
          </div>
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-outline btn-sm" style="flex:1" data-action="open-quote" data-id="${order.id}">Edit Quote</button>
          ${order.is_billed && order.balance_due > 0 ? `<button type="button" class="btn btn-primary btn-sm" style="flex:1" data-action="open-pay" data-id="${order.id}">Record Payment</button>` : ""}
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn btn-outline btn-sm" style="flex:1" data-action="print-doc" data-doc="${order.is_billed ? "invoice" : "quote"}" data-id="${order.id}">Print ${order.is_billed ? "Invoice" : "Quote"}</button>
          ${order.is_billed && order.balance_due > 0 ? `<button type="button" class="btn btn-soft-rose btn-sm" data-action="remind-wa" data-id="${order.id}">WhatsApp Remind</button>` : ""}
          <button type="button" class="btn btn-outline btn-sm" data-action="copy-order" data-id="${order.id}">Copy</button>
        </div>
      </div>
    `;
  }

  modalEl.innerHTML = `
    <div class="modal-backdrop" id="modal-backdrop">
      <div class="modal-sheet">
        <div class="modal-head">
          <h3>${escapeHtml(order.order_number)} · ${state.modalMode === "quote" ? "Quotation Builder" : state.modalMode === "pay" ? "Record Payment" : "Manage Order"}</h3>
          <button type="button" class="btn btn-outline btn-sm" data-action="close-modal">Close</button>
        </div>
        <div class="modal-body">${contentHtml}</div>
      </div>
    </div>
  `;
}

function closeModal() {
  state.modalOrderId = null;
  state.modalMode = "manage";
  modalEl.innerHTML = "";
}

/* ============================================================================
   EVENTS
   ============================================================================ */
appEl.addEventListener("input", (e) => {
  const t = e.target;
  if (t.id === "owner-order-search") {
    state.orderSearch = t.value;
    render();
    const el = document.getElementById("owner-order-search");
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  } else if (t.id === "owner-ledger-search") {
    state.ledgerSearch = t.value;
    render();
    const el = document.getElementById("owner-ledger-search");
    if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
  } else if (t.classList.contains("js-preset-label") || t.classList.contains("js-preset-rate")) {
    const idx = Number(t.dataset.idx);
    const presets = getRatePresets();
    if (!presets[idx]) return;
    if (t.classList.contains("js-preset-label")) presets[idx].label = t.value;
    else presets[idx].rate = Number(t.value) || 0;
  }
});

modalEl.addEventListener("input", async (e) => {
  const t = e.target;
  if (t.classList.contains("js-est-input")) {
    state.estimator[t.dataset.key] = t.value;
    const box = document.getElementById("est-results-box");
    if (box) {
      const estMod = await loadEstMod();
      const area = calcItemArea(state.estimator.width, state.estimator.height, state.estimator.unit, state.estimator.quantity, state.estimator.rounding);
      const kg = Number((area.actualTotalSqm * (parseInt(state.estimator.thickness, 10) || 0) * 2.5).toFixed(2));
      const pieceKg = Number((kg / Math.max(1, parseInt(state.estimator.quantity, 10) || 1)).toFixed(2));
      box.innerHTML = estMod.renderEstimatorResultsInner(area, kg, pieceKg, state.estimator.rounding);
    }
    return;
  }

  const order = findOrderById(state.modalOrderId);
  if (!order || !state.quoteDraft) return;
  const cur = state.settings.currency || "₹";

  if (t.classList.contains("js-q-item")) {
    const idx = Number(t.dataset.idx);
    state.quoteDraft.items[idx][t.dataset.key] = t.value;
    const it = order.items[idx];
    const di = state.quoteDraft.items[idx];
    const sqft = getBilledSqftForItem(it, state.quoteDraft.rounding_inches);
    const lineVal = sqft * (Number(di.rate_per_unit) || 0) + (Number(di.processing_charge) || 0);
    const lineEl = modalEl.querySelector(`.js-q-line[data-idx="${idx}"]`);
    if (lineEl) lineEl.textContent = fmtMoney(lineVal, cur);
  } else if (t.classList.contains("js-q-field")) {
    state.quoteDraft[t.dataset.key] = t.value;
  }

  const tot = computeQuotePreview(order);
  const box = document.getElementById("quote-live-total");
  if (box) {
    box.innerHTML = `
      <div><div style="font-size:12px;font-weight:700">${state.quoteDraft.gst_mode === "NONE" ? "No GST" : state.quoteDraft.gst_mode === "IGST" ? `Incl. IGST ${tot.rate}% (${fmtMoney(tot.igst, cur)})` : `Incl. CGST+SGST ${tot.rate}% (${fmtMoney(tot.tax, cur)})`}</div></div>
      <strong class="mono" style="font-size:19px">${fmtMoney(tot.grandTotal, cur)}</strong>
    `;
  }
});

modalEl.addEventListener("change", (e) => {
  const t = e.target;
  if (t.classList.contains("js-est-input")) {
    state.estimator[t.dataset.key] = t.value;
    renderModal();
  }
});

appEl.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;

  if (form.id === "owner-login-form") {
    const pin = new FormData(form).get("pin");
    try {
      await apiRequest("/api/owner/login", { method: "POST", body: { pin } });
      await loadData();
      syncRealtimeSubscription();
      render();
      toast("Owner console unlocked", "success");
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (form.id === "settings-form") {
    const fd = new FormData(form);
    const body = Object.fromEntries(fd.entries());
    body.rate_presets = getRatePresets().filter((p) => p.label.trim());
    body.processing_presets = {
      polish_per_rft: Number(fd.get("proc_polish")) || 0,
      hole_per_unit: Number(fd.get("proc_hole")) || 0,
      cutout_charge: Number(fd.get("proc_cutout")) || 0,
    };
    delete body.proc_polish;
    delete body.proc_hole;
    delete body.proc_cutout;

    try {
      const res = await apiRequest("/api/owner/settings", { method: "PUT", body });
      state.settings = res.settings;
      await loadData();
      render();
      toast("Settings & rate presets saved", "success");
    } catch (err) {
      toast(err.message, "error");
    }
  }
});

modalEl.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const order = findOrderById(state.modalOrderId);
  if (!order) return;

  if (form.id === "quote-form") {
    const d = state.quoteDraft;
    try {
      await apiRequest(`/api/owner/orders/${order.id}/quote`, {
        method: "POST",
        body: {
          rounding_inches: d.rounding_inches,
          items: d.items.map((x) => ({
            id: x.id,
            pricing_unit: "sqft",
            rate_per_unit: Number(x.rate_per_unit) || 0,
            processing_charge: Number(x.processing_charge) || 0,
          })),
          delivery_charge: Number(d.delivery_charge) || 0,
          discount_amount: Number(d.discount_amount) || 0,
          gst_mode: d.gst_mode,
          tax_rate: d.gst_mode === "NONE" ? 0 : Number(d.tax_rate) || 0,
          estimated_turnaround: d.estimated_turnaround,
          owner_notes: d.owner_notes,
        },
      });
      closeModal();
      await loadData();
      render();
      toast(`Quotation sent for ${order.order_number}`, "success");
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (form.id === "pay-form") {
    const fd = new FormData(form);
    try {
      await apiRequest(`/api/owner/orders/${order.id}/payments`, {
        method: "POST",
        body: {
          amount: Number(fd.get("amount")),
          method: fd.get("method"),
          payment_date: fd.get("payment_date"),
          reference_note: fd.get("reference_note"),
        },
      });
      closeModal();
      await loadData();
      render();
      toast("Payment recorded", "success");
    } catch (err) {
      toast(err.message, "error");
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

  if (action === "install-app") {
    await promptInstall(() => {
      state.modalMode = "ios-install";
      renderModal();
    }, "Glass Owner");
  } else if (action === "open-estimator") {
    state.modalMode = "estimator";
    renderModal();
  } else if (action === "est-round") {
    state.estimator.rounding = Number(el.dataset.val) || 0;
    renderModal();
  } else if (action === "logout") {
    closeRealtime();
    await apiRequest("/api/owner/logout", { method: "POST" });
    state.authenticated = false;
    state.dashboard = null;
    state.online = false;
    render();
  } else if (action === "filter-orders") {
    state.orderFilter = el.dataset.filter;
    render();
  } else if (action === "open-quote") {
    openOrderModal(el.dataset.id, "quote");
  } else if (action === "open-manage") {
    openOrderModal(el.dataset.id, "manage");
  } else if (action === "open-pay") {
    openOrderModal(el.dataset.id, "pay");
  } else if (action === "close-modal") {
    closeModal();
  } else if (action === "set-quote-round") {
    state.quoteDraft.rounding_inches = Number(el.dataset.val) || 0;
    renderModal();
  } else if (action === "apply-rate-preset") {
    const idx = Number(el.dataset.idx);
    state.quoteDraft.items[idx].rate_per_unit = Number(el.dataset.rate) || 0;
    renderModal();
  } else if (action === "add-proc-charge") {
    const idx = Number(el.dataset.idx);
    const current = Number(state.quoteDraft.items[idx].processing_charge) || 0;
    state.quoteDraft.items[idx].processing_charge = current + (Number(el.dataset.amt) || 0);
    renderModal();
  } else if (action === "add-preset") {
    const presets = getRatePresets();
    presets.push({ label: "New Glass Preset", rate: 150 });
    state.settings.rate_presets = presets;
    render();
  } else if (action === "remove-preset") {
    const presets = getRatePresets();
    presets.splice(Number(el.dataset.idx), 1);
    state.settings.rate_presets = presets;
    render();
  } else if (action === "set-gst-mode") {
    state.quoteDraft.gst_mode = el.dataset.mode;
    if (el.dataset.mode !== "NONE" && (!state.quoteDraft.tax_rate || Number(state.quoteDraft.tax_rate) === 0)) {
      state.quoteDraft.tax_rate = state.settings.default_tax_rate ?? 18;
    }
    renderModal();
  } else if (action === "set-status") {
    try {
      await apiRequest(`/api/owner/orders/${el.dataset.id}/status`, {
        method: "POST",
        body: { status: el.dataset.status },
      });
      await loadData();
      render();
      renderModal();
      toast("Order status updated", "success");
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (action === "remind-wa") {
    try {
      const res = await apiRequest(`/api/owner/orders/${el.dataset.id}/remind`, { method: "POST", body: {} });
      openWhatsApp(res.reminder_message, res.order.customer_phone);
      await loadData();
      render();
      toast("Reminder logged & WhatsApp opened", "success");
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (action === "print-doc") {
    openPrintView(el.dataset.doc || "invoice", el.dataset.id);
  } else if (action === "copy-order") {
    const ord = findOrderById(el.dataset.id);
    if (ord) await copyText(formatOrderSummaryText(ord, state.settings, ord.is_billed ? "invoice" : "quote"), toast);
  } else if (action === "load-more-orders") {
    try {
      const full = await apiRequest("/api/owner/dashboard?include_all=1");
      state.dashboard = full;
      render();
    } catch (err) {
      toast(err.message, "error");
    }
  } else if (action === "ledger-orders") {
    if (state.dashboard?.has_more_orders) {
      try {
        state.dashboard = await apiRequest("/api/owner/dashboard?include_all=1");
      } catch {
        // fallback to already loaded orders
      }
    }
    state.orderSearch = el.dataset.cid;
    state.orderFilter = "ALL";
    state.tab = "orders";
    render();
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
  if (!state.authenticated) {
    closeRealtime();
    return;
  }
  subscribeRealtime(
    async () => {
      if (!state.authenticated) return;
      await loadData();
      if (state.tab !== "settings") render();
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
  initPwa("/owner-app/sw.js", "/owner-app/", () => render());
  await loadData();
  render();
  syncRealtimeSubscription();
}

boot();
