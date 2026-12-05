import { escapeHtml, fmtDate, fmtMoney } from "./calc.js";
import {
  renderMilestoneHistory,
  renderOrderItemsTable,
  renderPaymentBadge,
  renderShareToolbar,
  renderStatusBadge,
  renderStepper,
} from "./components.js";

export function renderOwnerPinGate() {
  return `
    <div class="onboarding-shell">
      <div class="onboarding-card" style="max-width:420px">
        <div class="row-between" style="margin-bottom:14px">
          <div style="display:flex;align-items:center;gap:10px">
            <img src="/static/icons/glassflow-icon.svg" alt="GlassFlow" class="brand-icon" />
            <div>
              <div style="font-weight:800;font-size:18px">Owner Admin Portal</div>
              <div style="font-size:12px;color:var(--muted)">PIN-Protected Glass Business Control</div>
            </div>
          </div>
          <button class="btn btn-outline btn-sm" data-action="switch-to-customer">Customer View</button>
        </div>

        <form id="owner-login-form" style="display:flex;flex-direction:column;gap:12px">
          <div class="field">
            <label>Enter Owner PIN</label>
            <input type="password" inputmode="numeric" name="pin" id="owner-pin-input" class="input mono" placeholder="••••" required autofocus style="font-size:18px;letter-spacing:0.25em" />
          </div>
          <div style="font-size:12px;color:var(--muted)">
            Demo PIN: <strong class="mono">2468</strong> (can be changed inside Owner Settings)
          </div>
          <button type="submit" class="btn btn-navy btn-lg">Unlock Owner Dashboard</button>
        </form>
      </div>
    </div>
  `;
}

export function renderOwnerView(state) {
  const dash = state.ownerDashboard;
  if (!dash) {
    return `<div class="card"><p>Loading Owner Dashboard...</p></div>`;
  }
  const cur = dash.settings?.currency || "₹";
  const tab = state.ownerTab || "overview";

  if (tab === "orders") return renderOwnerOrdersTab(state, dash, cur);
  if (tab === "customers") return renderOwnerCustomersTab(state, dash, cur);
  if (tab === "payments") return renderOwnerPaymentsTab(state, dash, cur);
  return renderOwnerOverviewTab(dash, cur);
}

function renderOwnerOverviewTab(dash, cur) {
  const kpis = dash.kpis;
  const allOrders = dash.all_orders || [];
  const quoteRequests = allOrders.filter((o) => o.status === "QUOTE_REQUESTED" || o.status === "CHANGES_REQUESTED");
  const alertOrders = allOrders.filter(
    (o) => o.is_billed && o.balance_due > 0 && (o.due_status === "OVERDUE" || o.due_status === "DUE_SOON" || o.payment_status === "PARTIALLY_PAID")
  );
  const notifs = dash.notifications || [];

  return `
    <div class="kpi-grid">
      <div class="kpi-card highlight-accent">
        <div class="kpi-label">Pending Quotes</div>
        <div class="kpi-value">${kpis.pending_quotes}</div>
        <div class="kpi-sub">${kpis.quote_requests_waiting} awaiting pricing</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Active Orders</div>
        <div class="kpi-value">${kpis.active_orders}</div>
        <div class="kpi-sub">${kpis.in_preparation} in preparation · ${kpis.completed_orders} completed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Total Billed</div>
        <div class="kpi-value">${fmtMoney(kpis.business_billed, cur)}</div>
        <div class="kpi-sub">Collected: ${fmtMoney(kpis.business_paid, cur)}</div>
      </div>
      <div class="kpi-card ${kpis.business_outstanding > 0 ? (kpis.overdue_orders > 0 ? "highlight-danger" : "highlight-warn") : ""}">
        <div class="kpi-label">Outstanding Balance</div>
        <div class="kpi-value" style="color:${kpis.business_outstanding > 0 ? "var(--partial)" : "var(--success)"}">${fmtMoney(kpis.business_outstanding, cur)}</div>
        <div class="kpi-sub">${kpis.partially_paid_orders} partial · ${kpis.overdue_orders} overdue · ${kpis.due_soon_orders} due soon</div>
      </div>
    </div>

    ${
      alertOrders.length
        ? `
      <div class="card" style="border-color:#fdba74;background:#fffbf5">
        <div class="card-header">
          <div>
            <h3 class="card-title" style="color:#9a3412">Partial Payment & Due Date Alerts (${alertOrders.length})</h3>
            <p class="card-subtitle">Outstanding balances requiring follow-up before or after delivery</p>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Order / Invoice</th>
                <th>Alert</th>
                <th>Paid / Total</th>
                <th>Balance Due</th>
                <th>Due Date</th>
                <th>Quick Actions</th>
              </tr>
            </thead>
            <tbody>
              ${alertOrders
                .map(
                  (o) => `
                <tr>
                  <td><strong>${escapeHtml(o.customer_name)}</strong><br /><span class="mono" style="font-size:12px;color:var(--muted)">${escapeHtml(o.customer_id)}</span></td>
                  <td class="mono">${escapeHtml(o.invoice_number || o.order_number)}<br /><small>${escapeHtml(o.status_label)}</small></td>
                  <td>${renderPaymentBadge(o.payment_status, o.due_status, o.overdue_days)}</td>
                  <td class="mono">${fmtMoney(o.amount_paid, cur)} / ${fmtMoney(o.grand_total, cur)}</td>
                  <td class="mono" style="color:var(--danger)"><strong>${fmtMoney(o.balance_due, cur)}</strong></td>
                  <td class="mono">${fmtDate(o.due_date)}</td>
                  <td>
                    <div class="row-actions">
                      <button class="btn btn-warning btn-sm" data-action="send-reminder" data-order-id="${o.id}">Send Reminder</button>
                      <button class="btn btn-outline btn-sm" data-action="goto-owner-order" data-order-id="${o.id}">Open</button>
                    </div>
                  </td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `
        : ""
    }

    <div class="master-detail" style="grid-template-columns:1.15fr 1fr;margin-top:14px">
      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Incoming Quote Requests (${quoteRequests.length})</h3>
            <p class="card-subtitle">Enter itemized sq.ft/sq.m pricing to send formal quotes</p>
          </div>
          <button class="btn btn-outline btn-sm" data-action="switch-owner-tab" data-tab="orders">All Orders</button>
        </div>
        ${
          quoteRequests.length
            ? `<div class="list-stack">
                ${quoteRequests
                  .map(
                    (o) => `
                  <div class="list-item-card" data-action="goto-owner-order" data-order-id="${o.id}">
                    <div class="row-between">
                      <div>
                        <strong class="mono">${escapeHtml(o.order_number)}</strong>
                        <span class="mono" style="font-size:12px;color:var(--accent-dark)"> · ${escapeHtml(o.customer_id)}</span>
                      </div>
                      ${renderStatusBadge(o.status, o.status_label)}
                    </div>
                    <div style="font-size:13px;margin-top:5px"><strong>${escapeHtml(o.customer_name)}</strong> · ${o.items.length} item(s) · ${o.total_sqft.toFixed(2)} sq.ft</div>
                    <div style="font-size:12px;color:var(--muted);margin-top:3px">${escapeHtml(o.customer_notes || o.delivery_preference)}</div>
                  </div>
                `
                  )
                  .join("")}
              </div>`
            : `<p style="color:var(--muted)">No pending quote requests right now.</p>`
        }
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h3 class="card-title">Owner Activity Feed</h3>
            <p class="card-subtitle">${dash.unread_notifications} unread</p>
          </div>
          ${
            dash.unread_notifications > 0
              ? `<button class="btn btn-outline btn-sm" data-action="mark-owner-read">Mark Read</button>`
              : ""
          }
        </div>
        ${
          notifs.length
            ? `<div class="list-stack">
                ${notifs
                  .slice(0, 7)
                  .map(
                    (n) => `
                  <div style="padding:9px 11px;border-radius:8px;border:1px solid var(--border);background:${n.is_read ? "var(--surface-alt)" : "#f0f9ff"}">
                    <div class="row-between">
                      <strong style="font-size:13px">${escapeHtml(n.title)}</strong>
                      <span class="mono" style="font-size:11px;color:var(--muted)">${fmtDate(n.created_at)}</span>
                    </div>
                    <div style="font-size:12.5px;color:var(--ink-secondary);margin-top:3px">${escapeHtml(n.message)}</div>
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

function renderOwnerOrdersTab(state, dash, cur) {
  const filter = state.ownerOrderFilter || "ALL";
  const q = (state.ownerOrderSearch || "").trim().toLowerCase();

  let orders = dash.all_orders || [];
  if (filter === "PENDING_QUOTES") {
    orders = orders.filter((o) => ["QUOTE_REQUESTED", "QUOTATION_SENT", "CHANGES_REQUESTED"].includes(o.status));
  } else if (filter === "ACTIVE_ORDERS") {
    orders = orders.filter((o) => ["ORDER_PLACED", "IN_PREPARATION"].includes(o.status));
  } else if (filter === "IN_PREPARATION") {
    orders = orders.filter((o) => o.status === "IN_PREPARATION");
  } else if (filter === "COMPLETED") {
    orders = orders.filter((o) => o.status === "COMPLETED_READY");
  } else if (filter === "PARTIALLY_PAID") {
    orders = orders.filter((o) => o.payment_status === "PARTIALLY_PAID");
  } else if (filter === "OVERDUE") {
    orders = orders.filter((o) => o.due_status === "OVERDUE");
  }

  if (q) {
    orders = orders.filter(
      (o) =>
        o.order_number.toLowerCase().includes(q) ||
        (o.invoice_number || "").toLowerCase().includes(q) ||
        o.customer_id.toLowerCase().includes(q) ||
        o.customer_name.toLowerCase().includes(q) ||
        o.customer_phone.toLowerCase().includes(q)
    );
  }

  const selected = orders.find((o) => o.id === state.selectedOwnerOrderId) || orders[0] || null;
  const chips = [
    ["ALL", "All Orders"],
    ["PENDING_QUOTES", "Pending Quotes"],
    ["ACTIVE_ORDERS", "Active Orders"],
    ["IN_PREPARATION", "In Preparation"],
    ["COMPLETED", "Completed"],
    ["PARTIALLY_PAID", "Partially Paid"],
    ["OVERDUE", "Overdue"],
  ];

  return `
    <div class="card" style="margin-bottom:14px;padding:14px">
      <div class="row-between" style="margin-bottom:10px">
        <input type="search" id="owner-order-search" class="input" style="max-width:360px" value="${escapeHtml(state.ownerOrderSearch || "")}" placeholder="Search by Order #, Invoice #, Customer ID, or Name..." />
        <span style="font-size:12.5px;color:var(--muted)">Showing ${orders.length} order(s)</span>
      </div>
      <div class="filter-chips" style="margin-bottom:0">
        ${chips
          .map(
            ([key, label]) =>
              `<button class="chip ${filter === key ? "active" : ""}" data-action="owner-order-filter" data-filter="${key}">${label}</button>`
          )
          .join("")}
      </div>
    </div>

    ${
      orders.length
        ? `<div class="master-detail">
            <div class="list-stack">
              ${orders
                .map(
                  (o) => `
                <div class="list-item-card ${selected && o.id === selected.id ? "selected" : ""}" data-action="select-owner-order" data-order-id="${o.id}">
                  <div class="row-between">
                    <div>
                      <strong class="mono">${escapeHtml(o.order_number)}</strong>
                      <span class="mono" style="font-size:12px;color:var(--accent-dark)"> · ${escapeHtml(o.customer_id)}</span>
                    </div>
                    ${renderStatusBadge(o.status, o.status_label)}
                  </div>
                  <div style="font-size:13px;font-weight:600;margin-top:4px">${escapeHtml(o.customer_name)}</div>
                  <div class="row-between" style="margin-top:6px;font-size:12.5px;color:var(--muted)">
                    <span>${o.total_sqft.toFixed(2)} sq.ft · ${o.total_pieces} pc(s)</span>
                    <span class="mono" style="color:var(--ink)"><strong>${o.grand_total > 0 ? fmtMoney(o.grand_total, cur) : "Needs quote"}</strong></span>
                  </div>
                  ${
                    o.is_billed && o.balance_due > 0
                      ? `<div style="margin-top:6px">${renderPaymentBadge(o.payment_status, o.due_status, o.overdue_days)} <span class="mono" style="font-size:12px;color:var(--partial)">Due: ${fmtMoney(o.balance_due, cur)}</span></div>`
                      : o.is_billed
                        ? `<div style="margin-top:6px">${renderPaymentBadge(o.payment_status, o.due_status, o.overdue_days)}</div>`
                        : ""
                  }
                </div>
              `
                )
                .join("")}
            </div>
            <div>
              ${selected ? renderOwnerOrderInspector(selected, dash.settings, cur) : ""}
            </div>
          </div>`
        : `<div class="card"><p style="color:var(--muted)">No orders match your filter.</p></div>`
    }
  `;
}

function renderOwnerOrderInspector(order, settings, cur) {
  const showQuoteBuilder = ["QUOTE_REQUESTED", "CHANGES_REQUESTED", "QUOTATION_SENT"].includes(order.status);
  const todayIso = new Date().toISOString().slice(0, 10);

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
          <p class="card-subtitle">
            Customer: <strong>${escapeHtml(order.customer_name)}</strong> (<span class="mono">${escapeHtml(order.customer_id)}</span>) · ${escapeHtml(order.customer_phone)}
          </p>
        </div>
        <button class="btn btn-outline btn-sm" data-action="goto-owner-customer" data-cid="${escapeHtml(order.customer_id)}">View Customer Ledger</button>
      </div>

      ${renderStepper(order.status)}

      ${order.customer_notes ? `<div class="alert-banner alert-info"><div><strong>Customer Notes:</strong> ${escapeHtml(order.customer_notes)}</div></div>` : ""}
      ${order.reference_image_url ? `<div style="margin-bottom:12px"><img src="${escapeHtml(order.reference_image_url)}" alt="Reference photo" class="thumb-preview" /></div>` : ""}

      <!-- Quotation Pricing Builder -->
      <div style="border:1px solid var(--border-strong);border-radius:10px;padding:14px;background:var(--surface-alt);margin-bottom:14px">
        <div class="row-between" style="margin-bottom:10px">
          <h3 style="margin:0;font-size:14.5px">${showQuoteBuilder ? "Quotation Pricing Builder" : "Itemized Pricing Summary"}</h3>
          <span class="mono" style="font-size:12px;color:var(--muted)">Total Area: ${order.total_sqft.toFixed(2)} sq.ft (${order.total_sqm.toFixed(2)} sq.m)</span>
        </div>

        <form id="owner-quote-form" data-order-id="${order.id}">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Glass Spec & Size</th>
                  <th>Area</th>
                  <th>Pricing Unit</th>
                  <th>Rate / Unit</th>
                  <th>Processing (${cur})</th>
                  <th>Line Total</th>
                </tr>
              </thead>
              <tbody>
                ${order.items
                  .map(
                    (it, idx) => `
                  <tr>
                    <td>
                      <strong>${escapeHtml(it.glass_type)} (${escapeHtml(it.thickness)})</strong><br />
                      <small class="mono">${it.width} × ${it.height} ${escapeHtml(it.unit)} × ${it.quantity} pc(s)</small><br />
                      <small style="color:var(--muted)">${escapeHtml(it.edge_work)} · ${escapeHtml(it.cutouts_holes)}</small>
                    </td>
                    <td class="mono">${it.total_sqft.toFixed(2)} sq.ft<br /><small>${it.total_sqm.toFixed(2)} sq.m</small></td>
                    <td>
                      <select class="select quote-calc-input" data-idx="${idx}" name="pricing_unit_${it.id}" style="min-width:85px">
                        <option value="sqft" ${it.pricing_unit === "sqft" ? "selected" : ""}>sq.ft</option>
                        <option value="sqm" ${it.pricing_unit === "sqm" ? "selected" : ""}>sq.m</option>
                      </select>
                    </td>
                    <td>
                      <input type="number" step="any" min="0" class="input mono quote-calc-input" data-idx="${idx}" data-sqft="${it.total_sqft}" data-sqm="${it.total_sqm}" name="rate_${it.id}" value="${it.rate_per_unit || ""}" placeholder="Rate" style="min-width:95px" required />
                    </td>
                    <td>
                      <input type="number" step="any" min="0" class="input mono quote-calc-input" data-idx="${idx}" name="proc_${it.id}" value="${it.processing_charge || 0}" style="min-width:95px" />
                    </td>
                    <td class="mono"><strong id="quote-line-total-${idx}">${fmtMoney(it.line_total, cur)}</strong></td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>
          </div>

          <div class="form-grid" style="margin-top:12px">
            <div class="field">
              <label>Delivery / Install Charge (${cur})</label>
              <input type="number" step="any" min="0" class="input mono quote-calc-input" name="delivery_charge" value="${order.delivery_charge || 0}" />
            </div>
            <div class="field">
              <label>Discount (${cur})</label>
              <input type="number" step="any" min="0" class="input mono quote-calc-input" name="discount_amount" value="${order.discount_amount || 0}" />
            </div>
            <div class="field">
              <label>Tax / GST (%)</label>
              <input type="number" step="any" min="0" class="input mono quote-calc-input" name="tax_rate" value="${order.tax_rate || settings.default_tax_rate || 0}" />
            </div>
            <div class="field">
              <label>Estimated Turnaround</label>
              <input class="input" name="estimated_turnaround" value="${escapeHtml(order.estimated_turnaround || "4-5 working days")}" />
            </div>
          </div>

          <div class="field" style="margin-top:10px">
            <label>Owner / Workshop Notes for Customer</label>
            <input class="input" name="owner_notes" value="${escapeHtml(order.owner_notes || "")}" placeholder="Included fittings, quote validity, edge finish..." />
          </div>

          <div class="row-between" style="margin-top:12px">
            <div class="mono" style="font-size:15px">
              Live Quote Total: <strong id="quote-live-grand-total">${fmtMoney(order.grand_total, cur)}</strong>
            </div>
            <button type="submit" class="btn btn-primary">
              ${order.status === "QUOTATION_SENT" ? "Update & Resend Quotation" : "Send Formal Quotation"}
            </button>
          </div>
        </form>
      </div>

      <!-- Status Update Workflow -->
      <div style="border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:14px">
        <h3 style="margin:0 0 10px;font-size:14.5px">Update Order Status & Milestone</h3>
        <form id="owner-status-form" data-order-id="${order.id}" class="form-grid">
          <div class="field">
            <label>Milestone Status</label>
            <select class="select" name="status">
              <option value="ORDER_PLACED" ${order.status === "ORDER_PLACED" ? "selected" : ""}>Order Placed</option>
              <option value="IN_PREPARATION" ${order.status === "IN_PREPARATION" ? "selected" : ""}>In Preparation (Cutting / Tempering)</option>
              <option value="COMPLETED_READY" ${order.status === "COMPLETED_READY" ? "selected" : ""}>Completed / Ready</option>
              <option value="QUOTE_REQUESTED" ${order.status === "QUOTE_REQUESTED" ? "selected" : ""}>Quote Requested</option>
              <option value="DECLINED" ${order.status === "DECLINED" ? "selected" : ""}>Declined</option>
            </select>
          </div>
          <div class="field">
            <label>Payment Due Date (Optional)</label>
            <input type="date" class="input mono" name="due_date" value="${order.due_date || ""}" />
          </div>
          <div class="field">
            <label>Progress Note</label>
            <input class="input" name="note" placeholder="e.g., Tempering complete, ready for dispatch" />
          </div>
          <div class="field" style="justify-content:flex-end">
            <button type="submit" class="btn btn-navy">Save Status Update</button>
          </div>
        </form>
      </div>

      <!-- Record Partial / Full Payment -->
      <div style="border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:14px">
        <div class="row-between" style="margin-bottom:10px">
          <h3 style="margin:0;font-size:14.5px">Payments & Balance Tracking</h3>
          <div class="mono" style="font-size:13px">
            Billed: <strong>${fmtMoney(order.grand_total, cur)}</strong> ·
            Paid: <strong style="color:var(--success)">${fmtMoney(order.amount_paid, cur)}</strong> ·
            Remaining: <strong style="color:${order.balance_due > 0 ? "var(--partial)" : "var(--success)"}">${fmtMoney(order.balance_due, cur)}</strong>
          </div>
        </div>

        ${
          order.is_billed
            ? `
          <form id="owner-payment-form" data-order-id="${order.id}" class="form-grid">
            <div class="field">
              <label>Payment Amount (${cur})</label>
              <input type="number" step="0.01" min="0.01" class="input mono" name="amount" id="pay-amount-input" value="${order.balance_due > 0 ? order.balance_due : ""}" placeholder="Amount" required />
            </div>
            <div class="field">
              <label>Method</label>
              <select class="select" name="method">
                <option value="UPI">UPI</option>
                <option value="Cash">Cash</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Card">Card</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>
            <div class="field">
              <label>Payment Date</label>
              <input type="date" class="input mono" name="payment_date" value="${todayIso}" required />
            </div>
            <div class="field">
              <label>Update Due Date (Optional)</label>
              <input type="date" class="input mono" name="due_date" value="${order.due_date || ""}" />
            </div>
            <div class="field">
              <label>Reference / Txn Note</label>
              <input class="input" name="reference_note" placeholder="UPI ref, cash receipt #, advance..." />
            </div>
            <div class="field" style="justify-content:flex-end">
              <button type="submit" class="btn btn-success">Record Payment</button>
            </div>
          </form>
        `
            : `<p style="color:var(--muted);font-size:13px">Payments can be recorded once the quotation is approved or marked Order Placed.</p>`
        }

        ${
          order.payments.length
            ? `<div class="table-wrap" style="margin-top:10px">
                <table class="data-table">
                  <thead><tr><th>Date</th><th>Method</th><th>Reference</th><th>Amount</th></tr></thead>
                  <tbody>
                    ${order.payments
                      .map(
                        (p) => `
                      <tr>
                        <td class="mono">${fmtDate(p.payment_date)}</td>
                        <td>${escapeHtml(p.method)}</td>
                        <td>${escapeHtml(p.reference_note || "—")}</td>
                        <td class="mono" style="color:var(--success)"><strong>${fmtMoney(p.amount, cur)}</strong></td>
                      </tr>
                    `
                      )
                      .join("")}
                  </tbody>
                </table>
              </div>`
            : ""
        }
      </div>

      ${renderShareToolbar(order, { isOwner: true })}
      ${renderMilestoneHistory(order.status_events)}
    </div>
  `;
}

function renderOwnerCustomersTab(state, dash, cur) {
  const q = (state.ownerCustomerSearch || "").trim().toLowerCase();
  let customers = dash.customers || [];
  if (q) {
    customers = customers.filter(
      (c) =>
        c.customer_id.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q)
    );
  }
  const selected = customers.find((c) => c.customer_id === state.selectedOwnerCustomerId) || customers[0] || null;

  return `
    <div class="card" style="margin-bottom:14px;padding:14px">
      <div class="row-between">
        <input type="search" id="owner-customer-search" class="input" style="max-width:380px" value="${escapeHtml(state.ownerCustomerSearch || "")}" placeholder="Search Customer ID (e.g. GLS-1001), Name, or Phone..." />
        <span style="font-size:12.5px;color:var(--muted)">${customers.length} customer account(s)</span>
      </div>
    </div>

    ${
      customers.length
        ? `<div class="master-detail">
            <div class="list-stack">
              ${customers
                .map(
                  (c) => `
                <div class="list-item-card ${selected && c.customer_id === selected.customer_id ? "selected" : ""}" data-action="select-owner-customer" data-cid="${escapeHtml(c.customer_id)}">
                  <div class="row-between">
                    <span class="id-preview-pill" style="font-size:12.5px;padding:3px 8px">${escapeHtml(c.customer_id)}</span>
                    ${
                      c.ledger.ledger_badge === "OVERDUE"
                        ? `<span class="badge badge-overdue">OVERDUE</span>`
                        : c.ledger.ledger_badge === "PARTIALLY_PAID"
                          ? `<span class="badge badge-partially-paid">PARTIALLY PAID</span>`
                          : c.ledger.ledger_badge === "SETTLED"
                            ? `<span class="badge badge-paid">SETTLED</span>`
                            : `<span class="badge badge-quote-requested">ACTIVE</span>`
                    }
                  </div>
                  <div style="font-weight:700;font-size:14.5px;margin-top:6px">${escapeHtml(c.name)}</div>
                  <div style="font-size:12px;color:var(--muted)">${escapeHtml(c.phone)}</div>
                  <div class="row-between" style="margin-top:8px;font-size:12.5px">
                    <span>Billed: <strong class="mono">${fmtMoney(c.ledger.total_billed, cur)}</strong></span>
                    <span style="color:${c.ledger.remaining_balance > 0 ? "var(--partial)" : "var(--success)"}">Owes: <strong class="mono">${fmtMoney(c.ledger.remaining_balance, cur)}</strong></span>
                  </div>
                </div>
              `
                )
                .join("")}
            </div>
            <div>
              ${selected ? renderOwnerCustomerDetail(selected, cur) : ""}
            </div>
          </div>`
        : `<div class="card"><p style="color:var(--muted)">No matching customers found.</p></div>`
    }
  `;
}

function renderOwnerCustomerDetail(customer, cur) {
  const l = customer.ledger;
  return `
    <div class="card">
      <div class="card-header">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="id-preview-pill">${escapeHtml(customer.customer_id)}</span>
            <h2 class="card-title" style="font-size:18px">${escapeHtml(customer.name)}</h2>
          </div>
          <p class="card-subtitle">${escapeHtml(customer.phone)}${customer.address ? ` · ${escapeHtml(customer.address)}` : ""}</p>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Total Billed</div>
          <div class="kpi-value">${fmtMoney(l.total_billed, cur)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Paid</div>
          <div class="kpi-value" style="color:var(--success)">${fmtMoney(l.total_paid, cur)}</div>
        </div>
        <div class="kpi-card ${l.remaining_balance > 0 ? "highlight-warn" : ""}">
          <div class="kpi-label">Remaining Balance</div>
          <div class="kpi-value" style="color:${l.remaining_balance > 0 ? "var(--partial)" : "var(--success)"}">${fmtMoney(l.remaining_balance, cur)}</div>
        </div>
      </div>

      <h3 style="margin:6px 0 8px;font-size:14.5px">Current / Pending Payment Orders</h3>
      ${
        customer.pending_payment_orders.length
          ? `<div class="table-wrap" style="margin-bottom:16px">
              <table class="data-table">
                <thead><tr><th>Order / Invoice</th><th>Status</th><th>Due Date</th><th>Total</th><th>Paid</th><th>Balance</th><th>Actions</th></tr></thead>
                <tbody>
                  ${customer.pending_payment_orders
                    .map(
                      (o) => `
                    <tr>
                      <td class="mono"><strong>${escapeHtml(o.invoice_number || o.order_number)}</strong></td>
                      <td>${renderPaymentBadge(o.payment_status, o.due_status, o.overdue_days)}</td>
                      <td class="mono">${fmtDate(o.due_date)}</td>
                      <td class="mono">${fmtMoney(o.grand_total, cur)}</td>
                      <td class="mono">${fmtMoney(o.amount_paid, cur)}</td>
                      <td class="mono" style="color:var(--partial)"><strong>${fmtMoney(o.balance_due, cur)}</strong></td>
                      <td>
                        <div class="row-actions">
                          <button class="btn btn-warning btn-sm" data-action="send-reminder" data-order-id="${o.id}">Remind</button>
                          <button class="btn btn-outline btn-sm" data-action="goto-owner-order" data-order-id="${o.id}">Manage</button>
                        </div>
                      </td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<p style="color:var(--success);font-size:13px;margin-bottom:16px">No outstanding dues for this customer.</p>`
      }

      <h3 style="margin:6px 0 8px;font-size:14.5px">Order History (${customer.orders.length})</h3>
      <div class="list-stack" style="margin-bottom:16px">
        ${customer.orders
          .map(
            (o) => `
          <div class="list-item-card" data-action="goto-owner-order" data-order-id="${o.id}">
            <div class="row-between">
              <div><strong class="mono">${escapeHtml(o.order_number)}</strong> ${o.invoice_number ? `<span class="mono" style="font-size:12px;color:var(--muted)">(${escapeHtml(o.invoice_number)})</span>` : ""}</div>
              <div class="row-actions">
                ${renderStatusBadge(o.status, o.status_label)}
                ${renderPaymentBadge(o.payment_status, o.due_status, o.overdue_days)}
              </div>
            </div>
            <div class="row-between" style="margin-top:6px;font-size:12.5px">
              <span>${o.total_sqft.toFixed(2)} sq.ft · ${fmtDate(o.created_at)}</span>
              <span class="mono">${o.grand_total > 0 ? fmtMoney(o.grand_total, cur) : "Pending quote"}</span>
            </div>
          </div>
        `
          )
          .join("")}
      </div>

      <h3 style="margin:6px 0 8px;font-size:14.5px">Past Payment History (${customer.payments.length})</h3>
      ${
        customer.payments.length
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Date</th><th>Order / Invoice</th><th>Method</th><th>Reference</th><th>Amount</th></tr></thead>
                <tbody>
                  ${customer.payments
                    .map(
                      (p) => `
                    <tr>
                      <td class="mono">${fmtDate(p.payment_date)}</td>
                      <td class="mono">${escapeHtml(p.invoice_number || p.order_number)}</td>
                      <td>${escapeHtml(p.method)}</td>
                      <td>${escapeHtml(p.reference_note || "—")}</td>
                      <td class="mono" style="color:var(--success)"><strong>${fmtMoney(p.amount, cur)}</strong></td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<p style="color:var(--muted);font-size:13px">No payments recorded yet.</p>`
      }
    </div>
  `;
}

function renderOwnerPaymentsTab(state, dash, cur) {
  const pendingOrders = (dash.all_orders || []).filter((o) => o.is_billed && o.balance_due > 0);
  const payments = dash.payments || [];
  const s = dash.settings || {};

  return `
    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Current / Pending Receivables (${pendingOrders.length})</h3>
          <p class="card-subtitle">All unpaid, partially paid, due-soon, and overdue invoices</p>
        </div>
      </div>
      ${
        pendingOrders.length
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Customer ID</th>
                    <th>Invoice / Order</th>
                    <th>Payment Alert</th>
                    <th>Due Date</th>
                    <th>Total</th>
                    <th>Paid</th>
                    <th>Balance Due</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  ${pendingOrders
                    .map(
                      (o) => `
                    <tr>
                      <td><strong class="mono">${escapeHtml(o.customer_id)}</strong><br /><small>${escapeHtml(o.customer_name)}</small></td>
                      <td class="mono">${escapeHtml(o.invoice_number || o.order_number)}</td>
                      <td>${renderPaymentBadge(o.payment_status, o.due_status, o.overdue_days)}</td>
                      <td class="mono">${fmtDate(o.due_date)}</td>
                      <td class="mono">${fmtMoney(o.grand_total, cur)}</td>
                      <td class="mono" style="color:var(--success)">${fmtMoney(o.amount_paid, cur)}</td>
                      <td class="mono" style="color:var(--partial)"><strong>${fmtMoney(o.balance_due, cur)}</strong></td>
                      <td>
                        <div class="row-actions">
                          <button class="btn btn-warning btn-sm" data-action="send-reminder" data-order-id="${o.id}">Send Reminder</button>
                          <button class="btn btn-outline btn-sm" data-action="goto-owner-order" data-order-id="${o.id}">Record Payment</button>
                        </div>
                      </td>
                    </tr>
                  `
                    )
                    .join("")}
                </tbody>
              </table>
            </div>`
          : `<p style="color:var(--success);font-weight:600">No pending receivables across the business!</p>`
      }
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Past Payment History (${payments.length})</h3>
          <p class="card-subtitle">Chronological ledger of all received payments</p>
        </div>
      </div>
      ${
        payments.length
          ? `<div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Date</th><th>Customer</th><th>Order / Invoice</th><th>Method</th><th>Reference</th><th>Amount</th></tr></thead>
                <tbody>
                  ${payments
                    .map(
                      (p) => `
                    <tr>
                      <td class="mono">${fmtDate(p.payment_date)}</td>
                      <td><strong class="mono">${escapeHtml(p.customer_id)}</strong> · ${escapeHtml(p.customer_name)}</td>
                      <td class="mono">${escapeHtml(p.invoice_number || p.order_number)}</td>
                      <td>${escapeHtml(p.method)}</td>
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

    <div class="card">
      <div class="card-header">
        <div>
          <h3 class="card-title">Business & Security Settings</h3>
          <p class="card-subtitle">Configure workshop invoice header, currency, tax rate, and Owner PIN</p>
        </div>
      </div>
      <form id="owner-settings-form" class="form-grid">
        <div class="field">
          <label>Business Name</label>
          <input class="input" name="business_name" value="${escapeHtml(s.business_name || "")}" required />
        </div>
        <div class="field">
          <label>Business Phone</label>
          <input class="input" name="business_phone" value="${escapeHtml(s.business_phone || "")}" required />
        </div>
        <div class="field">
          <label>Business Address</label>
          <input class="input" name="business_address" value="${escapeHtml(s.business_address || "")}" />
        </div>
        <div class="field">
          <label>Currency Symbol</label>
          <select class="select" name="currency">
            ${["₹", "$", "€", "£", "AED "].map((c) => `<option value="${c}" ${s.currency === c ? "selected" : ""}>${c}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label>Default Tax / GST (%)</label>
          <input type="number" step="0.1" min="0" class="input mono" name="default_tax_rate" value="${s.default_tax_rate ?? 18}" />
        </div>
        <div class="field">
          <label>Change Owner PIN (Optional)</label>
          <input type="password" inputmode="numeric" class="input mono" name="new_pin" placeholder="Leave blank to keep current" />
        </div>
        <div class="field" style="justify-content:flex-end">
          <button type="submit" class="btn btn-navy">Save Business Settings</button>
        </div>
      </form>
    </div>
  `;
}
