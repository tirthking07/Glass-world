import { apiRequest } from "./api.js";
import { calcItemArea, escapeHtml, fmtDate, fmtMoney } from "./calc.js";
import {
  renderMilestoneHistory,
  renderOrderItemsTable,
  renderPaymentBadge,
  renderShareToolbar,
  renderStatusBadge,
  renderStepper,
} from "./components.js";
import {
  copyText,
  formatOrderSummaryText,
  nativeShare,
  openEmail,
  openPrintView,
  openWhatsApp,
} from "./share.js";

const GLASS_TYPES = [
  "Toughened / Tempered",
  "Clear Float",
  "Tinted (Bronze/Grey/Blue)",
  "Frosted / Acid-Etched",
  "Laminated",
  "Mirror",
  "Acoustic",
];

const THICKNESSES = ["4mm", "5mm", "6mm", "8mm", "10mm", "12mm", "15mm", "19mm"];
const UNITS = ["in", "ft", "cm", "mm"];
const EDGE_WORKS = ["Flat Polish", "Beveled Edge", "Pencil Polish", "Rough Grind / Seamed", "Mitered Edge"];

export function createBlankDraftItem() {
  return {
    glass_type: "Toughened / Tempered",
    thickness: "10mm",
    width: 36,
    height: 72,
    unit: "in",
    quantity: 1,
    edge_work: "Flat Polish",
    cutouts_holes: "None",
    item_notes: "",
  };
}

export function renderOnboardingScreen(state) {
  const mode = state.onboardingMode || "register";
  const suggested = state.suggestedCustomerId || "GLS-1042";
  const check = state.idCheckResult;

  return `
    <div class="onboarding-shell">
      <div class="onboarding-card">
        <div class="row-between" style="margin-bottom:14px">
          <div style="display:flex;align-items:center;gap:10px">
            <img src="/static/icons/glassflow-icon.svg" alt="GlassFlow" class="brand-icon" />
            <div>
              <div style="font-weight:800;font-size:18px;color:var(--ink)">GlassFlow</div>
              <div style="font-size:12px;color:var(--muted)">Precision Glass Ordering & Ledger</div>
            </div>
          </div>
          <button class="btn btn-outline btn-sm" data-action="switch-to-owner">Owner Portal</button>
        </div>

        <div class="filter-chips" style="margin-bottom:16px">
          <button class="chip ${mode === "register" ? "active" : ""}" data-action="onboarding-mode" data-mode="register">Create Customer ID</button>
          <button class="chip ${mode === "login" ? "active" : ""}" data-action="onboarding-mode" data-mode="login">Existing Customer ID</button>
        </div>

        ${
          mode === "register"
            ? `
          <h2 style="margin:0 0 6px;font-size:19px">Create Your Unique Customer ID</h2>
          <p style="margin:0 0 16px;font-size:13px;color:var(--muted)">
            Your Customer ID tracks every quote, order status, invoice, and payment balance across devices.
          </p>
          <form id="register-customer-form" style="display:flex;flex-direction:column;gap:12px">
            <div class="field">
              <label>Unique Customer ID (Auto-suggested or customize)</label>
              <div style="display:flex;gap:8px;align-items:center">
                <input class="input mono" name="customer_id" id="reg-customer-id" value="${escapeHtml(state.regCustomerId || suggested)}" required style="text-transform:uppercase;font-weight:700" />
                <button type="button" class="btn btn-outline btn-sm" data-action="suggest-new-id">Suggest</button>
              </div>
              <div id="id-check-feedback" style="font-size:12px;margin-top:2px;color:${check ? (check.available ? "var(--success)" : "var(--danger)") : "var(--muted)"}">
                ${check ? escapeHtml(check.reason) : "Format: GLS-1042 (letters, numbers, hyphens)"}
              </div>
            </div>
            <div class="form-grid">
              <div class="field">
                <label>Full Name *</label>
                <input class="input" name="name" placeholder="e.g., Arjun Verma" required />
              </div>
              <div class="field">
                <label>Phone Number *</label>
                <input class="input" name="phone" placeholder="+91 98XXX XXXXX" required />
              </div>
            </div>
            <div class="field">
              <label>Business / Site Address (Optional)</label>
              <input class="input" name="address" placeholder="Shop, site, or delivery address" />
            </div>
            <button type="submit" class="btn btn-primary btn-lg" style="margin-top:4px">Create Customer ID & Enter App</button>
          </form>
        `
            : `
          <h2 style="margin:0 0 6px;font-size:19px">Sign In With Customer ID</h2>
          <p style="margin:0 0 14px;font-size:13px;color:var(--muted)">
            Enter your existing Customer ID to access your synced orders, invoices, and dues.
          </p>
          <form id="login-customer-form" style="display:flex;flex-direction:column;gap:12px">
            <div class="field">
              <label>Customer ID</label>
              <input class="input mono" name="customer_id" placeholder="e.g., GLS-1001" required style="text-transform:uppercase;font-weight:700" />
            </div>
            <button type="submit" class="btn btn-primary btn-lg">Load My Account</button>
          </form>
        `
        }

        <div class="divider"></div>
        <div style="font-size:12px;color:var(--muted);margin-bottom:8px;font-weight:600">Quick Demo Customer Accounts:</div>
        <div class="row-actions">
          <button class="btn btn-outline btn-sm mono" data-action="quick-customer" data-cid="GLS-1001">GLS-1001 (Overdue & Active)</button>
          <button class="btn btn-outline btn-sm mono" data-action="quick-customer" data-cid="GLS-1002">GLS-1002 (Quote Ready)</button>
          <button class="btn btn-outline btn-sm mono" data-action="quick-customer" data-cid="GLS-1003">GLS-1003 (Pending Quote)</button>
        </div>
      </div>
    </div>
  `;
}

export function renderCustomerView(state) {
  const profile = state.customerProfile;
  if (!profile) {
    return `<div class="card"><p>Loading customer profile...</p></div>`;
  }
  const cur = profile.settings?.currency || "₹";
  const tab = state.customerTab || "home";

  if (tab === "new-order") {
    return renderNewOrderTab(state, profile);
  }
  if (tab === "orders") {
    return renderCustomerOrdersTab(state, profile, cur);
  }
  if (tab === "ledger") {
    return renderCustomerLedgerTab(profile, cur);
  }
  return renderCustomerHomeTab(profile, cur);
}

function renderCustomerAlerts(profile, cur) {
  const overdueOrders = profile.orders.filter((o) => o.due_status === "OVERDUE" && o.balance_due > 0);
  const dueSoonOrders = profile.orders.filter((o) => o.due_status === "DUE_SOON" && o.balance_due > 0);
  const partialOrders = profile.orders.filter((o) => o.payment_status === "PARTIALLY_PAID");
  const quotesReady = profile.orders.filter((o) => o.status === "QUOTATION_SENT");

  let html = "";
  if (overdueOrders.length) {
    const overdueSum = overdueOrders.reduce((s, o) => s + o.balance_due, 0);
    html += `
      <div class="alert-banner alert-danger">
        <div>
          <strong>Payment Overdue Alert (${overdueOrders.length} order${overdueOrders.length > 1 ? "s" : ""})</strong>
          <div style="font-size:13px">
            Outstanding overdue balance of <strong class="mono">${fmtMoney(overdueSum, cur)}</strong>.
            ${overdueOrders.map((o) => `${escapeHtml(o.invoice_number || o.order_number)} (${o.overdue_days}d overdue)`).join(", ")}
          </div>
        </div>
        <button class="btn btn-danger btn-sm" data-action="goto-customer-order" data-order-id="${overdueOrders[0].id}">View Invoice</button>
      </div>
    `;
  }
  if (partialOrders.length) {
    const partialSum = partialOrders.reduce((s, o) => s + o.balance_due, 0);
    html += `
      <div class="alert-banner alert-partial">
        <div>
          <strong>Partial Payment Balance Due</strong>
          <div style="font-size:13px">
            You have ${partialOrders.length} partially paid order(s) with <strong class="mono">${fmtMoney(partialSum, cur)}</strong> remaining to settle.
            ${dueSoonOrders.length ? ` (${dueSoonOrders.length} due within 3 days)` : ""}
          </div>
        </div>
        <button class="btn btn-warning btn-sm" data-action="switch-customer-tab" data-tab="ledger">View Dues</button>
      </div>
    `;
  }
  if (quotesReady.length) {
    html += `
      <div class="alert-banner alert-info">
        <div>
          <strong>Quotation Ready for Approval</strong>
          <div style="font-size:13px">${quotesReady.length} quotation(s) sent by the glass workshop are awaiting your confirmation.</div>
        </div>
        <button class="btn btn-primary btn-sm" data-action="goto-customer-order" data-order-id="${quotesReady[0].id}">Review Quote</button>
      </div>
    `;
  }
  return html;
}

function renderCustomerHomeTab(profile, cur) {
  const ledger = profile.ledger;
  const recentOrders = profile.orders.slice(0, 4);
  const notifs = profile.notifications || [];

  return `
    ${renderCustomerAlerts(profile, cur)}

    <div class="card" style="margin-bottom:14px">
      <div class="row-between">
        <div>
          <div style="font-size:12px;color:var(--muted);font-weight:700;text-transform:uppercase">Customer Profile</div>
          <h2 style="margin:2px 0 4px;font-size:20px">${escapeHtml(profile.name)}</h2>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <span class="id-preview-pill">${escapeHtml(profile.customer_id)}</span>
            <span style="color:var(--muted);font-size:13px">${escapeHtml(profile.phone)}</span>
            ${profile.address ? `<span style="color:var(--muted);font-size:13px">· ${escapeHtml(profile.address)}</span>` : ""}
          </div>
        </div>
        <div class="row-actions">
          <button class="btn btn-primary" data-action="switch-customer-tab" data-tab="new-order">+ Request Custom Glass Quote</button>
          <button class="btn btn-outline btn-sm" data-action="switch-customer-account">Switch ID</button>
        </div>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Total Billed</div>
        <div class="kpi-value">${fmtMoney(ledger.total_billed, cur)}</div>
        <div class="kpi-sub">${ledger.active_orders} active · ${ledger.completed_orders} completed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Paid</div>
        <div class="kpi-value" style="color:var(--success)">${fmtMoney(ledger.total_paid, cur)}</div>
        <div class="kpi-sub">${profile.payments.length} payment(s) recorded</div>
      </div>
      <div class="kpi-card ${ledger.remaining_balance > 0 ? (ledger.overdue_orders > 0 ? "highlight-danger" : "highlight-warn") : ""}">
        <div class="kpi-label">Remaining Balance Owed</div>
        <div class="kpi-value" style="color:${ledger.remaining_balance > 0 ? "var(--partial)" : "var(--success)"}">${fmtMoney(ledger.remaining_balance, cur)}</div>
        <div class="kpi-sub">${ledger.partially_paid_orders} partially paid · ${ledger.overdue_orders} overdue</div>
      </div>
      <div class="kpi-card highlight-accent">
        <div class="kpi-label">Pending Quotes</div>
        <div class="kpi-value">${ledger.pending_quotes}</div>
        <div class="kpi-sub">Awaiting pricing or approval</div>
      </div>
    </div>

    <div class="master-detail" style="grid-template-columns: 1.2fr 1fr">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Recent Orders & Quotes</h3>
            <p class="card-subtitle">Tap any order to track progress or view invoice</p>
          </div>
          <button class="btn btn-outline btn-sm" data-action="switch-customer-tab" data-tab="orders">All Orders</button>
        </div>
        ${
          recentOrders.length
            ? `<div class="list-stack">
                ${recentOrders
                  .map(
                    (o) => `
                  <div class="list-item-card" data-action="goto-customer-order" data-order-id="${o.id}">
                    <div class="row-between">
                      <div>
                        <strong class="mono">${escapeHtml(o.order_number)}</strong>
                        ${o.invoice_number ? `<span class="mono" style="font-size:12px;color:var(--muted)"> · ${escapeHtml(o.invoice_number)}</span>` : ""}
                      </div>
                      <div class="row-actions">
                        ${renderStatusBadge(o.status, o.status_label)}
                        ${renderPaymentBadge(o.payment_status, o.due_status, o.overdue_days)}
                      </div>
                    </div>
                    <div class="row-between" style="margin-top:8px;font-size:13px;color:var(--ink-secondary)">
                      <span>${o.items.length} spec(s) · ${o.total_sqft.toFixed(2)} sq.ft</span>
                      <span class="mono">
                        ${o.grand_total > 0 ? `<strong>${fmtMoney(o.grand_total, cur)}</strong>` : "Awaiting quote"}
                        ${o.is_billed && o.balance_due > 0 ? ` · <span style="color:var(--partial)">Due: ${fmtMoney(o.balance_due, cur)}</span>` : ""}
                      </span>
                    </div>
                  </div>
                `
                  )
                  .join("")}
              </div>`
            : `<p style="color:var(--muted)">No orders yet. Click "+ Request Custom Glass Quote" to submit your first glass specification.</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Notifications & Reminders</h3>
            <p class="card-subtitle">${profile.unread_notifications} unread update(s)</p>
          </div>
          ${
            profile.unread_notifications > 0
              ? `<button class="btn btn-outline btn-sm" data-action="mark-customer-read">Mark Read</button>`
              : ""
          }
        </div>
        ${
          notifs.length
            ? `<div class="list-stack">
                ${notifs
                  .slice(0, 6)
                  .map(
                    (n) => `
                  <div style="padding:10px 12px;border-radius:9px;border:1px solid var(--border);background:${n.is_read ? "var(--surface-alt)" : "#f0f9ff"}">
                    <div class="row-between">
                      <strong style="font-size:13px">${escapeHtml(n.title)}</strong>
                      <span class="mono" style="font-size:11px;color:var(--muted)">${fmtDate(n.created_at)}</span>
                    </div>
                    <div style="font-size:12.5px;color:var(--ink-secondary);margin-top:4px;white-space:pre-line">${escapeHtml(n.message)}</div>
                  </div>
                `
                  )
                  .join("")}
              </div>`
            : `<p style="color:var(--muted)">No notifications yet.</p>`
        }
      </div>
    </div>
  `;
}

function renderNewOrderTab(state, profile) {
  const items = state.draftItems || [createBlankDraftItem()];
  const totalSqft = items.reduce((sum, it) => sum + calcItemArea(it.width, it.height, it.unit, it.quantity).totalSqft, 0);
  const totalSqm = items.reduce((sum, it) => sum + calcItemArea(it.width, it.height, it.unit, it.quantity).totalSqm, 0);

  return `
    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Request Custom Glass Quotation</h2>
          <p class="card-subtitle">Customer ID: <strong class="mono">${escapeHtml(profile.customer_id)}</strong> (${escapeHtml(profile.name)})</p>
        </div>
        <div class="id-preview-pill">Total: ${totalSqft.toFixed(2)} sq.ft (${totalSqm.toFixed(2)} sq.m)</div>
      </div>

      <form id="new-order-form" style="display:flex;flex-direction:column;gap:14px">
        ${items
          .map((it, idx) => {
            const area = calcItemArea(it.width, it.height, it.unit, it.quantity);
            return `
              <div style="border:1px solid var(--border-strong);border-radius:10px;padding:14px;background:var(--surface-alt)">
                <div class="row-between" style="margin-bottom:10px">
                  <strong>Glass Piece / Item #${idx + 1}</strong>
                  <div class="row-actions">
                    <span class="badge badge-quotation-sent mono" id="item-area-pill-${idx}">
                      ${area.totalSqft.toFixed(2)} sq.ft (${area.totalSqm.toFixed(2)} sq.m)
                    </span>
                    ${
                      items.length > 1
                        ? `<button type="button" class="btn btn-outline btn-sm" data-action="remove-draft-item" data-index="${idx}">Remove</button>`
                        : ""
                    }
                  </div>
                </div>

                <div class="form-grid">
                  <div class="field">
                    <label>Glass Type</label>
                    <select class="select draft-field" data-index="${idx}" data-field="glass_type">
                      ${GLASS_TYPES.map((g) => `<option value="${escapeHtml(g)}" ${it.glass_type === g ? "selected" : ""}>${escapeHtml(g)}</option>`).join("")}
                    </select>
                  </div>
                  <div class="field">
                    <label>Thickness</label>
                    <select class="select draft-field" data-index="${idx}" data-field="thickness">
                      ${THICKNESSES.map((t) => `<option value="${t}" ${it.thickness === t ? "selected" : ""}>${t}</option>`).join("")}
                    </select>
                  </div>
                  <div class="field">
                    <label>Width</label>
                    <input type="number" step="any" min="0.1" class="input mono draft-field" data-index="${idx}" data-field="width" value="${it.width}" required />
                  </div>
                  <div class="field">
                    <label>Height</label>
                    <input type="number" step="any" min="0.1" class="input mono draft-field" data-index="${idx}" data-field="height" value="${it.height}" required />
                  </div>
                  <div class="field">
                    <label>Dimension Unit</label>
                    <select class="select draft-field" data-index="${idx}" data-field="unit">
                      ${UNITS.map((u) => `<option value="${u}" ${it.unit === u ? "selected" : ""}>${u}</option>`).join("")}
                    </select>
                  </div>
                  <div class="field">
                    <label>Quantity (pcs)</label>
                    <input type="number" min="1" step="1" class="input mono draft-field" data-index="${idx}" data-field="quantity" value="${it.quantity}" required />
                  </div>
                  <div class="field">
                    <label>Edge Work / Polishing</label>
                    <select class="select draft-field" data-index="${idx}" data-field="edge_work">
                      ${EDGE_WORKS.map((e) => `<option value="${escapeHtml(e)}" ${it.edge_work === e ? "selected" : ""}>${escapeHtml(e)}</option>`).join("")}
                    </select>
                  </div>
                  <div class="field">
                    <label>Cutouts / Holes</label>
                    <input class="input draft-field" data-index="${idx}" data-field="cutouts_holes" value="${escapeHtml(it.cutouts_holes)}" placeholder="e.g., 2 hinge cutouts, 1 handle hole" />
                  </div>
                </div>
                <div class="field" style="margin-top:8px">
                  <label>Item Notes (Optional)</label>
                  <input class="input draft-field" data-index="${idx}" data-field="item_notes" value="${escapeHtml(it.item_notes)}" placeholder="Tinted shade, corner radius, template note..." />
                </div>
              </div>
            `;
          })
          .join("")}

        <div>
          <button type="button" class="btn btn-outline" data-action="add-draft-item">+ Add Another Glass Piece</button>
        </div>

        <div class="form-grid">
          <div class="field">
            <label>Delivery / Pickup Preference</label>
            <select class="select" name="delivery_preference" id="order-delivery-pref">
              <option value="Site Delivery">Site Delivery</option>
              <option value="Site Delivery + Installation">Site Delivery + Installation</option>
              <option value="Workshop Pickup">Workshop Pickup</option>
            </select>
          </div>
          <div class="field">
            <label>Reference Drawing / Site Photo (Optional)</label>
            <input type="file" accept="image/*" id="order-photo-input" class="input" />
            ${
              state.draftImageUrl
                ? `<div style="margin-top:6px"><img src="${escapeHtml(state.draftImageUrl)}" alt="Reference" class="thumb-preview" /></div>`
                : ""
            }
          </div>
        </div>

        <div class="field">
          <label>Order Reference Notes</label>
          <textarea class="textarea" name="customer_notes" id="order-customer-notes" placeholder="Site floor, timeline, hardware specs, or any measurements details...">${escapeHtml(state.draftNotes || "")}</textarea>
        </div>

        <div class="row-between">
          <span style="font-size:12.5px;color:var(--muted)">Submitting notifies the Glass Business Owner immediately for quotation pricing.</span>
          <button type="submit" class="btn btn-primary btn-lg">Submit Quote Request</button>
        </div>
      </form>
    </div>
  `;
}

function renderCustomerOrdersTab(state, profile, cur) {
  const orders = profile.orders || [];
  if (!orders.length) {
    return `
      <div class="card">
        <h3>No Orders Yet</h3>
        <p style="color:var(--muted)">Submit your first custom glass quote request to begin tracking.</p>
        <button class="btn btn-primary" data-action="switch-customer-tab" data-tab="new-order">+ New Glass Quote Request</button>
      </div>
    `;
  }

  const selected = orders.find((o) => o.id === state.selectedCustomerOrderId) || orders[0];

  return `
    <div class="master-detail">
      <div class="list-stack">
        ${orders
          .map(
            (o) => `
          <div class="list-item-card ${o.id === selected.id ? "selected" : ""}" data-action="select-customer-order" data-order-id="${o.id}">
            <div class="row-between">
              <strong class="mono">${escapeHtml(o.order_number)}</strong>
              ${renderStatusBadge(o.status, o.status_label)}
            </div>
            <div style="font-size:12.5px;color:var(--muted);margin-top:5px">
              ${o.items.map((i) => `${escapeHtml(i.glass_type)} (${i.thickness})`).join(", ")}
            </div>
            <div class="row-between" style="margin-top:8px;font-size:13px">
              <span>${o.total_sqft.toFixed(2)} sq.ft · ${o.total_pieces} pc(s)</span>
              <span class="mono">
                ${o.grand_total > 0 ? `<strong>${fmtMoney(o.grand_total, cur)}</strong>` : "Pending quote"}
              </span>
            </div>
            ${
              o.is_billed && o.balance_due > 0
                ? `<div style="margin-top:6px">${renderPaymentBadge(o.payment_status, o.due_status, o.overdue_days)} <span class="mono" style="font-size:12px;color:var(--partial)">Bal: ${fmtMoney(o.balance_due, cur)}</span></div>`
                : ""
            }
          </div>
        `
          )
          .join("")}
      </div>

      <div>
        ${renderCustomerOrderDetail(selected, profile, cur)}
      </div>
    </div>
  `;
}

function renderCustomerOrderDetail(order, profile, cur) {
  return `
    <div class="card">
      <div class="card-header">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <h2 class="card-title mono" style="font-size:18px">${escapeHtml(order.order_number)}</h2>
            ${order.invoice_number ? `<span class="badge badge-order-placed mono">${escapeHtml(order.invoice_number)}</span>` : ""}
            ${renderStatusBadge(order.status, order.status_label)}
            ${renderPaymentBadge(order.payment_status, order.due_status, order.overdue_days)}
          </div>
          <p class="card-subtitle">Created ${fmtDate(order.created_at)} · ${escapeHtml(order.delivery_preference)}</p>
        </div>
        ${
          order.grand_total > 0
            ? `<div style="text-align:right">
                <div style="font-size:11.5px;color:var(--muted);text-transform:uppercase">Total Amount</div>
                <div class="mono" style="font-size:20px;font-weight:800">${fmtMoney(order.grand_total, cur)}</div>
              </div>`
            : ""
        }
      </div>

      ${renderStepper(order.status)}

      ${
        order.payment_status === "PARTIALLY_PAID" || order.due_status === "OVERDUE"
          ? `
        <div class="alert-banner ${order.due_status === "OVERDUE" ? "alert-danger" : "alert-partial"}">
          <div>
            <strong>${order.due_status === "OVERDUE" ? `Invoice Overdue by ${order.overdue_days} day(s)` : "Partial Payment Alert"}</strong>
            <div style="font-size:13px">
              Paid: <strong class="mono">${fmtMoney(order.amount_paid, cur)}</strong> ·
              Remaining Balance Due: <strong class="mono">${fmtMoney(order.balance_due, cur)}</strong>
              ${order.due_date ? ` · Due Date: <strong class="mono">${order.due_date}</strong>` : ""}
            </div>
          </div>
        </div>
      `
          : ""
      }

      ${
        order.status === "QUOTATION_SENT"
          ? `
        <div class="alert-banner alert-info">
          <div>
            <strong>Quotation Received — Action Required</strong>
            <div style="font-size:13px">
              Total Quoted: <strong class="mono">${fmtMoney(order.grand_total, cur)}</strong>
              ${order.estimated_turnaround ? ` · Turnaround: ${escapeHtml(order.estimated_turnaround)}` : ""}
            </div>
          </div>
          <div class="row-actions">
            <button class="btn btn-success btn-sm" data-action="approve-quote" data-order-id="${order.id}">Approve & Place Order</button>
            <button class="btn btn-outline btn-sm" data-action="request-changes-modal" data-order-id="${order.id}">Request Changes</button>
            <button class="btn btn-outline btn-sm" data-action="decline-quote" data-order-id="${order.id}">Decline</button>
          </div>
        </div>
      `
          : ""
      }

      ${renderOrderItemsTable(order.items, cur, order.grand_total > 0 || order.status !== "QUOTE_REQUESTED")}

      ${
        order.grand_total > 0
          ? `
        <div class="form-grid" style="margin-top:14px">
          <div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:10px;padding:12px">
            <div style="font-size:12px;font-weight:700;color:var(--muted);text-transform:uppercase;margin-bottom:6px">Notes & Specs</div>
            <p style="margin:3px 0;font-size:13px"><strong>Turnaround:</strong> ${escapeHtml(order.estimated_turnaround || "Standard")}</p>
            ${order.owner_notes ? `<p style="margin:3px 0;font-size:13px"><strong>Owner Note:</strong> ${escapeHtml(order.owner_notes)}</p>` : ""}
            ${order.customer_notes ? `<p style="margin:3px 0;font-size:13px"><strong>Your Note:</strong> ${escapeHtml(order.customer_notes)}</p>` : ""}
            ${order.reference_image_url ? `<div style="margin-top:8px"><img src="${escapeHtml(order.reference_image_url)}" alt="Reference photo" class="thumb-preview" /></div>` : ""}
          </div>
          <div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:10px;padding:12px">
            <div class="row-between" style="font-size:13px;padding:3px 0"><span>Subtotal</span><span class="mono">${fmtMoney(order.subtotal, cur)}</span></div>
            <div class="row-between" style="font-size:13px;padding:3px 0"><span>Delivery / Install</span><span class="mono">${fmtMoney(order.delivery_charge, cur)}</span></div>
            ${order.discount_amount > 0 ? `<div class="row-between" style="font-size:13px;padding:3px 0"><span>Discount</span><span class="mono">-${fmtMoney(order.discount_amount, cur)}</span></div>` : ""}
            <div class="row-between" style="font-size:13px;padding:3px 0"><span>Tax (${order.tax_rate}%)</span><span class="mono">${fmtMoney(order.tax_amount, cur)}</span></div>
            <div class="divider" style="margin:6px 0"></div>
            <div class="row-between" style="font-size:15px;font-weight:800"><span>Grand Total</span><span class="mono">${fmtMoney(order.grand_total, cur)}</span></div>
            ${
              order.is_billed
                ? `<div class="row-between" style="font-size:13px;color:var(--success);margin-top:4px"><span>Paid So Far</span><span class="mono">${fmtMoney(order.amount_paid, cur)}</span></div>
                   <div class="row-between" style="font-size:14px;font-weight:700;color:${order.balance_due > 0 ? "var(--partial)" : "var(--success)"}"><span>Balance Due</span><span class="mono">${fmtMoney(order.balance_due, cur)}</span></div>`
                : ""
            }
          </div>
        </div>
        ${renderShareToolbar(order, { isOwner: false })}
      `
          : `
        <div style="margin-top:12px;font-size:13px;color:var(--muted)">
          ${order.customer_notes ? `<p><strong>Your Notes:</strong> ${escapeHtml(order.customer_notes)}</p>` : ""}
          ${order.reference_image_url ? `<img src="${escapeHtml(order.reference_image_url)}" alt="Reference photo" class="thumb-preview" />` : ""}
          <p>Waiting for the Glass Business Owner to review dimensions and send itemized pricing.</p>
        </div>
      `
      }

      ${renderMilestoneHistory(order.status_events)}
    </div>
  `;
}

function renderCustomerLedgerTab(profile, cur) {
  const ledger = profile.ledger;
  const pending = profile.pending_payment_orders || [];
  const payments = profile.payments || [];

  return `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Total Billed</div>
        <div class="kpi-value">${fmtMoney(ledger.total_billed, cur)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Paid</div>
        <div class="kpi-value" style="color:var(--success)">${fmtMoney(ledger.total_paid, cur)}</div>
      </div>
      <div class="kpi-card ${ledger.remaining_balance > 0 ? "highlight-warn" : ""}">
        <div class="kpi-label">Remaining Balance</div>
        <div class="kpi-value" style="color:${ledger.remaining_balance > 0 ? "var(--partial)" : "var(--success)"}">${fmtMoney(ledger.remaining_balance, cur)}</div>
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Current / Pending Payments</h3>
          <p class="card-subtitle">Orders and invoices with remaining balance due</p>
        </div>
      </div>
      ${
        pending.length
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Order / Invoice</th>
                    <th>Status</th>
                    <th>Due Date</th>
                    <th>Total</th>
                    <th>Paid</th>
                    <th>Balance Due</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${pending
                    .map(
                      (o) => `
                    <tr>
                      <td class="mono"><strong>${escapeHtml(o.invoice_number || o.order_number)}</strong><br /><small>${escapeHtml(o.order_number)}</small></td>
                      <td>${renderPaymentBadge(o.payment_status, o.due_status, o.overdue_days)}</td>
                      <td class="mono">${fmtDate(o.due_date)}</td>
                      <td class="mono">${fmtMoney(o.grand_total, cur)}</td>
                      <td class="mono" style="color:var(--success)">${fmtMoney(o.amount_paid, cur)}</td>
                      <td class="mono" style="color:var(--partial)"><strong>${fmtMoney(o.balance_due, cur)}</strong></td>
                      <td>
                        <button class="btn btn-outline btn-sm" data-action="print-doc" data-doc="invoice" data-order-id="${o.id}">Invoice PDF</button>
                      </td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<p style="color:var(--success);font-weight:600">All billed invoices are settled! No pending dues.</p>`
      }
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Past Payment History</h3>
          <p class="card-subtitle">All recorded payments against Customer ID ${escapeHtml(profile.customer_id)}</p>
        </div>
      </div>
      ${
        payments.length
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Order / Invoice</th>
                    <th>Method</th>
                    <th>Reference Note</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  ${payments
                    .map(
                      (p) => `
                    <tr>
                      <td class="mono">${fmtDate(p.payment_date)}</td>
                      <td class="mono">${escapeHtml(p.invoice_number || p.order_number)}</td>
                      <td><span class="badge badge-order-placed">${escapeHtml(p.method)}</span></td>
                      <td>${escapeHtml(p.reference_note || "—")}</td>
                      <td class="mono" style="color:var(--success)"><strong>${fmtMoney(p.amount, cur)}</strong></td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<p style="color:var(--muted)">No payments recorded yet.</p>`
      }
    </div>
  `;
}
