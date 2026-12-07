from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import quote

import bcrypt
from sqlalchemy import func
from sqlalchemy.orm import selectinload

from backend.calculations import (
    BILLABLE_STATUSES,
    calculate_customer_ledger,
    calculate_glass_weight_kg,
    calculate_item_area,
    calculate_line_total,
    calculate_order_totals,
    calculate_payment_summary,
)
from backend.config import Config
from backend.models import AppSetting, Customer, Notification, Order, OrderItem, Payment, StatusEvent, db

CUSTOMER_ID_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9-]{2,22}[A-Z0-9]$")

STATUS_LABELS = {
    "QUOTE_REQUESTED": "Quote Requested",
    "QUOTATION_SENT": "Quotation Sent",
    "CHANGES_REQUESTED": "Changes Requested",
    "DECLINED": "Declined",
    "ORDER_PLACED": "Order Placed",
    "IN_PREPARATION": "In Preparation",
    "COMPLETED_READY": "Completed / Ready",
}

MILESTONE_STEPS = [
    {"key": "QUOTE_REQUESTED", "label": "Quote Requested"},
    {"key": "QUOTATION_SENT", "label": "Quotation Sent"},
    {"key": "ORDER_PLACED", "label": "Order Placed"},
    {"key": "IN_PREPARATION", "label": "In Preparation"},
    {"key": "COMPLETED_READY", "label": "Completed / Ready"},
]


def normalize_customer_id(raw_id: str) -> str:
    return re.sub(r"\s+", "", (raw_id or "").strip().upper())


def is_valid_customer_id(customer_id: str) -> bool:
    return bool(CUSTOMER_ID_PATTERN.match(customer_id))


def suggest_next_customer_id() -> str:
    existing = {row[0] for row in db.session.query(Customer.customer_id).all()}
    num = 1042
    while f"GLS-{num}" in existing:
        num += 1
    return f"GLS-{num}"


def generate_order_number() -> str:
    max_id = db.session.query(func.max(Order.id)).scalar() or 0
    candidate = 1001 + max_id
    while Order.query.filter_by(order_number=f"ORD-{candidate}").first():
        candidate += 1
    return f"ORD-{candidate}"


def generate_invoice_number(order: Order) -> str:
    if order.invoice_number:
        return order.invoice_number
    year = datetime.now(timezone.utc).year
    suffix = order.order_number.replace("ORD-", "")
    inv = f"INV-{year}-{suffix}"
    counter = 1
    while Order.query.filter_by(invoice_number=inv).first():
        inv = f"INV-{year}-{suffix}-{counter}"
        counter += 1
    return inv


def _parse_json_setting(raw: str | None, fallback: Any) -> Any:
    if not raw:
        return fallback
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return fallback


def get_settings_dict() -> dict[str, Any]:
    rows = {row.key: row.value for row in AppSetting.query.all()}
    return {
        "business_name": rows.get("business_name", Config.DEFAULT_BUSINESS_NAME),
        "business_phone": rows.get("business_phone", Config.DEFAULT_BUSINESS_PHONE),
        "business_address": rows.get("business_address", Config.DEFAULT_BUSINESS_ADDRESS),
        "currency": rows.get("currency", Config.DEFAULT_CURRENCY),
        "default_tax_rate": float(rows.get("default_tax_rate", Config.DEFAULT_TAX_RATE)),
        "default_gst_mode": rows.get("default_gst_mode", Config.DEFAULT_GST_MODE),
        "upi_id": rows.get("upi_id", Config.DEFAULT_UPI_ID),
        "upi_name": rows.get("upi_name", Config.DEFAULT_UPI_NAME),
        "gstin": rows.get("gstin", Config.DEFAULT_GSTIN),
        "rounding_inches": int(float(rows.get("rounding_inches", Config.DEFAULT_ROUNDING_INCHES))),
        "rate_presets": _parse_json_setting(rows.get("rate_presets"), Config.DEFAULT_RATE_PRESETS),
        "processing_presets": _parse_json_setting(rows.get("processing_presets"), Config.DEFAULT_PROCESSING_PRESETS),
    }


def ensure_owner_pin_initialized() -> None:
    if not AppSetting.query.filter_by(key="owner_pin_hash").first():
        pin_hash = bcrypt.hashpw(Config.DEFAULT_OWNER_PIN.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
        db.session.add(AppSetting(key="owner_pin_hash", value=pin_hash))
        defaults = {
            "business_name": Config.DEFAULT_BUSINESS_NAME,
            "business_phone": Config.DEFAULT_BUSINESS_PHONE,
            "business_address": Config.DEFAULT_BUSINESS_ADDRESS,
            "currency": Config.DEFAULT_CURRENCY,
            "default_tax_rate": str(Config.DEFAULT_TAX_RATE),
            "default_gst_mode": Config.DEFAULT_GST_MODE,
            "upi_id": Config.DEFAULT_UPI_ID,
            "upi_name": Config.DEFAULT_UPI_NAME,
            "gstin": Config.DEFAULT_GSTIN,
            "rounding_inches": str(Config.DEFAULT_ROUNDING_INCHES),
            "rate_presets": json.dumps(Config.DEFAULT_RATE_PRESETS),
            "processing_presets": json.dumps(Config.DEFAULT_PROCESSING_PRESETS),
        }
        for k, v in defaults.items():
            if not AppSetting.query.filter_by(key=k).first():
                db.session.add(AppSetting(key=k, value=v))
        db.session.commit()


def verify_owner_pin(pin: str) -> bool:
    ensure_owner_pin_initialized()
    row = AppSetting.query.filter_by(key="owner_pin_hash").first()
    if not row or not pin:
        return False
    return bcrypt.checkpw(pin.encode("utf-8"), row.value.encode("utf-8"))


def update_owner_pin(new_pin: str) -> None:
    pin_hash = bcrypt.hashpw(new_pin.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")
    row = AppSetting.query.filter_by(key="owner_pin_hash").first()
    if row:
        row.value = pin_hash
    else:
        db.session.add(AppSetting(key="owner_pin_hash", value=pin_hash))


def serialize_order_item(item: OrderItem) -> dict[str, Any]:
    weight_kg = calculate_glass_weight_kg(item.total_sqm, item.thickness)
    return {
        "id": item.id,
        "glass_type": item.glass_type,
        "thickness": item.thickness,
        "width": item.width,
        "height": item.height,
        "unit": item.unit,
        "quantity": item.quantity,
        "edge_work": item.edge_work,
        "cutouts_holes": item.cutouts_holes,
        "location_tag": getattr(item, "location_tag", "") or "",
        "item_notes": item.item_notes,
        "piece_sqft": item.piece_sqft,
        "total_sqft": item.total_sqft,
        "total_sqm": item.total_sqm,
        "estimated_weight_kg": weight_kg,
        "pricing_unit": item.pricing_unit,
        "rate_per_unit": item.rate_per_unit,
        "material_cost": item.material_cost,
        "processing_charge": item.processing_charge,
        "line_total": item.line_total,
    }


def serialize_payment(payment: Payment) -> dict[str, Any]:
    return {
        "id": payment.id,
        "order_id": payment.order_id,
        "order_number": payment.order.order_number if payment.order else "",
        "invoice_number": payment.order.invoice_number if payment.order else "",
        "customer_id": payment.customer.customer_id if payment.customer else "",
        "customer_name": payment.customer.name if payment.customer else "",
        "amount": round(payment.amount, 2),
        "method": payment.method,
        "reference_note": payment.reference_note,
        "payment_date": payment.payment_date.isoformat(),
        "created_at": payment.created_at.isoformat(),
    }


def build_reminder_message(order_dict: dict[str, Any], currency: str, business_name: str) -> str:
    inv_or_ord = order_dict["invoice_number"] or order_dict["order_number"]
    due_part = f" Due Date: {order_dict['due_date']}." if order_dict.get("due_date") else ""
    overdue_note = (
        f" (Overdue by {order_dict['overdue_days']} day(s))"
        if order_dict.get("due_status") == "OVERDUE"
        else ""
    )
    return (
        f"Hello {order_dict['customer_name']} ({order_dict['customer_id']}),\n"
        f"Payment reminder from {business_name} for {inv_or_ord} (Order {order_dict['order_number']}):\n"
        f"- Total Billed: {currency}{order_dict['grand_total']:,.2f}\n"
        f"- Paid So Far: {currency}{order_dict['amount_paid']:,.2f}\n"
        f"- Balance Due: {currency}{order_dict['balance_due']:,.2f}{overdue_note}\n"
        f"{due_part}\n"
        f"Please clear the remaining balance at your convenience. Thank you!"
    ).strip()


def build_upi_uri(upi_id: str, upi_name: str, amount: float, note: str) -> str:
    pa = (upi_id or "").strip()
    if not pa or amount <= 0:
        return ""
    pn = (upi_name or "Glass Shop").strip()
    tn = (note or "Glass Order Payment").strip()
    return (
        f"upi://pay?pa={quote(pa, safe='@._-')}"
        f"&pn={quote(pn)}"
        f"&am={amount:.2f}"
        f"&cu=INR"
        f"&tn={quote(tn)}"
    )


def serialize_order(order: Order, settings: dict[str, Any] | None = None, today: date | None = None) -> dict[str, Any]:
    cfg = settings or get_settings_dict()
    payment_amounts = [p.amount for p in order.payments]
    pay_summary = calculate_payment_summary(
        status=order.status,
        grand_total=order.grand_total,
        payments=payment_amounts,
        due_date=order.due_date,
        today=today,
        due_soon_days=Config.DUE_SOON_DAYS,
    )
    total_sqft = round(sum(item.total_sqft for item in order.items), 2)
    total_sqm = round(sum(item.total_sqm for item in order.items), 3)
    total_pieces = sum(item.quantity for item in order.items)
    serialized_items = [serialize_order_item(i) for i in order.items]
    total_weight_kg = round(sum(i["estimated_weight_kg"] for i in serialized_items), 2)

    gst_mode = (getattr(order, "gst_mode", None) or ("NONE" if order.tax_rate <= 0 else "CGST_SGST")).upper()
    if order.tax_rate <= 0 or order.tax_amount <= 0:
        gst_mode = "NONE"
    cgst_amount = round(order.tax_amount / 2.0, 2) if gst_mode == "CGST_SGST" else 0.0
    sgst_amount = round(order.tax_amount - cgst_amount, 2) if gst_mode == "CGST_SGST" else 0.0
    igst_amount = round(order.tax_amount, 2) if gst_mode == "IGST" else 0.0

    doc_ref = order.invoice_number or order.order_number
    upi_uri = (
        build_upi_uri(
            cfg.get("upi_id", ""),
            cfg.get("upi_name") or cfg.get("business_name", ""),
            pay_summary["balance_due"],
            f"{doc_ref} ({order.customer.customer_id})",
        )
        if pay_summary["is_billed"] and pay_summary["balance_due"] > 0
        else ""
    )

    data = {
        "id": order.id,
        "order_number": order.order_number,
        "invoice_number": order.invoice_number,
        "customer_pk": order.customer_pk,
        "customer_id": order.customer.customer_id,
        "customer_name": order.customer.name,
        "customer_phone": order.customer.phone,
        "customer_address": order.customer.address,
        "status": order.status,
        "status_label": STATUS_LABELS.get(order.status, order.status),
        "delivery_preference": order.delivery_preference,
        "customer_notes": order.customer_notes,
        "owner_notes": order.owner_notes,
        "reference_image_url": order.reference_image_url,
        "subtotal": round(order.subtotal, 2),
        "delivery_charge": round(order.delivery_charge, 2),
        "discount_amount": round(order.discount_amount, 2),
        "gst_mode": gst_mode,
        "tax_rate": round(order.tax_rate, 2),
        "tax_amount": round(order.tax_amount, 2),
        "cgst_amount": cgst_amount,
        "sgst_amount": sgst_amount,
        "igst_amount": igst_amount,
        "grand_total": round(order.grand_total, 2),
        "upi_uri": upi_uri,
        "estimated_turnaround": order.estimated_turnaround,
        "total_sqft": total_sqft,
        "total_sqm": total_sqm,
        "total_weight_kg": total_weight_kg,
        "total_pieces": total_pieces,
        "quote_sent_at": order.quote_sent_at.isoformat() if order.quote_sent_at else None,
        "placed_at": order.placed_at.isoformat() if order.placed_at else None,
        "completed_at": order.completed_at.isoformat() if order.completed_at else None,
        "due_date": order.due_date.isoformat() if order.due_date else None,
        "last_reminder_at": order.last_reminder_at.isoformat() if order.last_reminder_at else None,
        "created_at": order.created_at.isoformat(),
        "updated_at": order.updated_at.isoformat(),
        "items": serialized_items,
        "payments": [serialize_payment(p) for p in order.payments],
        "status_events": [
            {
                "id": e.id,
                "status": e.status,
                "status_label": STATUS_LABELS.get(e.status, e.status),
                "note": e.note,
                "actor": e.actor,
                "created_at": e.created_at.isoformat(),
            }
            for e in order.status_events
        ],
        **pay_summary,
    }
    if data["is_billed"] and data["balance_due"] > 0:
        data["reminder_message"] = build_reminder_message(data, cfg["currency"], cfg["business_name"])
    else:
        data["reminder_message"] = ""
    return data


def compute_ledgers_and_kpis_sql(
    customer_pk: int | None = None,
    today: date | None = None,
) -> dict[str, Any]:
    """Compute exact per-customer ledgers and business KPIs via 2 lightweight scalar SQL queries."""
    pay_q = db.session.query(Payment.order_id, func.coalesce(func.sum(Payment.amount), 0.0))
    ord_q = db.session.query(
        Order.id, Order.customer_pk, Order.status, Order.grand_total, Order.due_date, Order.updated_at
    ).order_by(Order.updated_at.desc(), Order.id.desc())
    if customer_pk is not None:
        pay_q = pay_q.filter(Payment.customer_pk == customer_pk)
        ord_q = ord_q.filter(Order.customer_pk == customer_pk)

    paid_by_order = {oid: float(total or 0.0) for oid, total in pay_q.group_by(Payment.order_id).all()}
    order_rows = ord_q.all()

    by_customer: dict[int, list[dict[str, Any]]] = {}
    pending_due_order_ids_by_cust: dict[int, list[int]] = {}
    ordered_order_ids: list[int] = []
    active_order_ids: set[int] = set()
    due_order_ids: set[int] = set()
    active_statuses = {"QUOTE_REQUESTED", "QUOTATION_SENT", "CHANGES_REQUESTED", "ORDER_PLACED", "IN_PREPARATION"}
    biz = {
        "pending_quotes": 0,
        "quote_requests_waiting": 0,
        "active_orders": 0,
        "in_preparation": 0,
        "completed_orders": 0,
        "partially_paid_orders": 0,
        "overdue_orders": 0,
        "due_soon_orders": 0,
        "business_billed": 0.0,
        "business_paid": 0.0,
        "business_outstanding": 0.0,
    }

    for oid, cpk, status, grand_total, due_date, _updated_at in order_rows:
        ordered_order_ids.append(oid)
        if status in active_statuses:
            active_order_ids.add(oid)
        paid_amt = paid_by_order.get(oid, 0.0)
        ps = calculate_payment_summary(
            status=status,
            grand_total=grand_total,
            payments=[paid_amt] if paid_amt > 0 else [],
            due_date=due_date,
            today=today,
            due_soon_days=Config.DUE_SOON_DAYS,
        )
        summary_entry = {
            "id": oid,
            "status": status,
            "grand_total": round(float(grand_total or 0.0), 2),
            **ps,
        }
        by_customer.setdefault(cpk, []).append(summary_entry)
        if ps["is_billed"] and ps["balance_due"] > 0:
            pending_due_order_ids_by_cust.setdefault(cpk, []).append(oid)
            due_order_ids.add(oid)

        if status in {"QUOTE_REQUESTED", "QUOTATION_SENT", "CHANGES_REQUESTED"}:
            biz["pending_quotes"] += 1
        if status in {"QUOTE_REQUESTED", "CHANGES_REQUESTED"}:
            biz["quote_requests_waiting"] += 1
        if status in {"ORDER_PLACED", "IN_PREPARATION"}:
            biz["active_orders"] += 1
        if status == "IN_PREPARATION":
            biz["in_preparation"] += 1
        if status == "COMPLETED_READY":
            biz["completed_orders"] += 1
        if ps["is_billed"]:
            biz["business_billed"] += ps["billed_amount"]
            biz["business_paid"] += ps["amount_paid"]
            if ps["payment_status"] == "PARTIALLY_PAID":
                biz["partially_paid_orders"] += 1
            if ps["due_status"] == "OVERDUE":
                biz["overdue_orders"] += 1
            elif ps["due_status"] == "DUE_SOON":
                biz["due_soon_orders"] += 1

    ledgers_by_cust = {
        cpk: calculate_customer_ledger(entries) for cpk, entries in by_customer.items()
    }
    biz["business_billed"] = round(biz["business_billed"], 2)
    biz["business_paid"] = round(biz["business_paid"], 2)
    biz["business_outstanding"] = round(max(0.0, biz["business_billed"] - biz["business_paid"]), 2)

    return {
        "ledgers_by_customer": ledgers_by_cust,
        "orders_count_by_customer": {cpk: len(entries) for cpk, entries in by_customer.items()},
        "pending_due_ids_by_customer": pending_due_order_ids_by_cust,
        "ordered_order_ids": ordered_order_ids,
        "active_order_ids": active_order_ids,
        "due_order_ids": due_order_ids,
        "total_orders_count": len(ordered_order_ids),
        "kpis": biz,
    }


def serialize_customer_summary(
    customer: Any,
    ledger: dict[str, Any] | None = None,
    orders_count: int = 0,
    first_due_order_id: int | None = None,
) -> dict[str, Any]:
    return {
        "id": customer.id,
        "customer_id": customer.customer_id,
        "name": customer.name,
        "phone": customer.phone,
        "created_at": customer.created_at.isoformat() if customer.created_at else "",
        "orders_count": orders_count,
        "first_due_order_id": first_due_order_id,
        "ledger": ledger or calculate_customer_ledger([]),
    }


def load_orders_with_relations(query):
    return query.options(
        selectinload(Order.customer),
        selectinload(Order.items),
        selectinload(Order.payments),
        selectinload(Order.status_events),
    )


def serialize_customer_with_ledger(
    customer: Customer,
    settings: dict[str, Any] | None = None,
    today: date | None = None,
    active_recent_only: bool = False,
    recent_limit: int = 10,
) -> dict[str, Any]:
    cfg = settings or get_settings_dict()
    agg = compute_ledgers_and_kpis_sql(customer_pk=customer.id, today=today)
    ledger = agg["ledgers_by_customer"].get(customer.id) or calculate_customer_ledger([])
    total_orders_count = agg["orders_count_by_customer"].get(customer.id, 0)
    due_ids = agg["pending_due_ids_by_customer"].get(customer.id, [])

    base_q = load_orders_with_relations(
        Order.query.filter_by(customer_pk=customer.id).order_by(Order.created_at.desc(), Order.id.desc())
    )
    if active_recent_only and total_orders_count > recent_limit:
        active_statuses = {"QUOTE_REQUESTED", "QUOTATION_SENT", "CHANGES_REQUESTED", "ORDER_PLACED", "IN_PREPARATION"}
        recent_orders = base_q.limit(recent_limit).all()
        recent_ids = {o.id for o in recent_orders}
        extra_needed_ids = [oid for oid in due_ids if oid not in recent_ids]
        extra_orders = (
            load_orders_with_relations(
                Order.query.filter(Order.id.in_(extra_needed_ids)).order_by(Order.created_at.desc(), Order.id.desc())
            ).all()
            if extra_needed_ids
            else []
        )
        active_extra = (
            load_orders_with_relations(
                Order.query.filter(
                    Order.customer_pk == customer.id,
                    Order.status.in_(active_statuses),
                    ~Order.id.in_(recent_ids | set(extra_needed_ids)),
                ).order_by(Order.created_at.desc(), Order.id.desc())
            ).all()
        )
        combined = active_extra + extra_orders + recent_orders
        combined.sort(key=lambda o: (o.created_at, o.id), reverse=True)
        orders_orm = combined
    else:
        orders_orm = base_q.all()

    serialized_orders = [serialize_order(o, settings=cfg, today=today) for o in orders_orm]
    pending_orders = [o for o in serialized_orders if o["is_billed"] and o["balance_due"] > 0]
    return {
        "id": customer.id,
        "customer_id": customer.customer_id,
        "name": customer.name,
        "phone": customer.phone,
        "address": customer.address,
        "notes": customer.notes,
        "created_at": customer.created_at.isoformat(),
        "ledger": ledger,
        "total_orders_count": total_orders_count,
        "has_more_history": len(serialized_orders) < total_orders_count,
        "orders": serialized_orders,
        "pending_payment_orders": pending_orders,
    }


def apply_quotation_pricing(order: Order, payload: dict[str, Any]) -> None:
    """Apply owner-entered rates and charges to an order and recompute totals."""
    rounding_inches = int(payload.get("rounding_inches", 0) or 0)
    item_map = {item.id: item for item in order.items}
    for priced_item in payload.get("items", []):
        item_id = int(priced_item["id"])
        if item_id not in item_map:
            raise ValueError(f"Unknown order item id: {item_id}")
        item = item_map[item_id]
        area = calculate_item_area(
            item.width,
            item.height,
            item.unit,
            item.quantity,
            rounding_inches=rounding_inches,
        )
        item.piece_sqft = area["piece_sqft"]
        item.total_sqft = area["total_sqft"]
        item.total_sqm = area["total_sqm"]
        item.pricing_unit = (priced_item.get("pricing_unit") or item.pricing_unit or "sqft").lower()
        item.rate_per_unit = float(priced_item.get("rate_per_unit", 0.0) or 0.0)
        line = calculate_line_total(
            total_sqft=item.total_sqft,
            total_sqm=item.total_sqm,
            rate_per_unit=item.rate_per_unit,
            pricing_unit=item.pricing_unit,
            processing_charge=float(priced_item.get("processing_charge", 0.0) or 0.0),
        )
        item.material_cost = line["material_cost"]
        item.processing_charge = line["processing_charge"]
        item.line_total = line["line_total"]

    totals = calculate_order_totals(
        line_totals=[i.line_total for i in order.items],
        delivery_charge=float(payload.get("delivery_charge", 0.0) or 0.0),
        discount_amount=float(payload.get("discount_amount", 0.0) or 0.0),
        tax_rate=float(payload.get("tax_rate", 0.0) or 0.0),
        gst_mode=payload.get("gst_mode", getattr(order, "gst_mode", None) or "CGST_SGST"),
    )
    order.subtotal = totals["subtotal"]
    order.delivery_charge = totals["delivery_charge"]
    order.discount_amount = totals["discount_amount"]
    order.gst_mode = totals["gst_mode"]
    order.tax_rate = totals["tax_rate"]
    order.tax_amount = totals["tax_amount"]
    order.grand_total = totals["grand_total"]
    order.estimated_turnaround = (payload.get("estimated_turnaround") or order.estimated_turnaround or "").strip()
    if "owner_notes" in payload:
        order.owner_notes = (payload.get("owner_notes") or "").strip()
    if payload.get("due_date"):
        order.due_date = date.fromisoformat(payload["due_date"])


def create_notification(
    target_role: str,
    kind: str,
    title: str,
    message: str,
    customer_pk: int | None = None,
    order_id: int | None = None,
) -> Notification:
    notif = Notification(
        target_role=target_role,
        kind=kind,
        title=title,
        message=message,
        customer_pk=customer_pk,
        order_id=order_id,
    )
    db.session.add(notif)
    return notif


def add_status_event(order: Order, status: str, note: str, actor: str) -> None:
    db.session.add(StatusEvent(order=order, status=status, note=note, actor=actor))


def approve_quotation(order: Order, actor: str = "CUSTOMER") -> None:
    if order.status not in {"QUOTATION_SENT"}:
        raise ValueError("Only a sent quotation can be approved.")
    now = datetime.now(timezone.utc)
    order.status = "ORDER_PLACED"
    order.placed_at = now
    if not order.invoice_number:
        order.invoice_number = generate_invoice_number(order)
    if not order.due_date:
        order.due_date = date.today() + timedelta(days=7)
    add_status_event(order, "ORDER_PLACED", "Customer approved quotation and placed order.", actor)
    create_notification(
        target_role="OWNER",
        kind="ORDER_PLACED",
        title=f"Order Placed: {order.order_number}",
        message=f"{order.customer.name} ({order.customer.customer_id}) approved quotation {order.order_number}. Invoice {order.invoice_number} generated.",
        customer_pk=order.customer_pk,
        order_id=order.id,
    )


def update_order_status(order: Order, new_status: str, note: str = "", due_date_str: str | None = None) -> None:
    allowed = {"QUOTE_REQUESTED", "QUOTATION_SENT", "ORDER_PLACED", "IN_PREPARATION", "COMPLETED_READY", "DECLINED"}
    if new_status not in allowed:
        raise ValueError(f"Unsupported status: {new_status}")
    now = datetime.now(timezone.utc)
    order.status = new_status
    if new_status in BILLABLE_STATUSES and not order.invoice_number:
        order.invoice_number = generate_invoice_number(order)
    if new_status == "ORDER_PLACED" and not order.placed_at:
        order.placed_at = now
    if new_status == "COMPLETED_READY":
        order.completed_at = now
    if due_date_str:
        order.due_date = date.fromisoformat(due_date_str)
    label = STATUS_LABELS.get(new_status, new_status)
    add_status_event(order, new_status, note or f"Status updated to {label}.", "OWNER")
    create_notification(
        target_role="CUSTOMER",
        kind="STATUS_UPDATE",
        title=f"{order.order_number}: {label}",
        message=note or f"Your order {order.order_number} is now {label}.",
        customer_pk=order.customer_pk,
        order_id=order.id,
    )
