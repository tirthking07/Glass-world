from __future__ import annotations

import math
import re
from datetime import date
from typing import Iterable, Mapping, Any

UNIT_TO_FEET = {
    "ft": 1.0,
    "in": 1.0 / 12.0,
    "cm": 1.0 / 30.48,
    "mm": 1.0 / 304.8,
}

SQFT_TO_SQM = 0.09290304
GLASS_KG_PER_SQM_PER_MM = 2.5

BILLABLE_STATUSES = {"ORDER_PLACED", "IN_PREPARATION", "COMPLETED_READY"}


def parse_thickness_mm(thickness: str | float | int) -> float:
    if isinstance(thickness, (int, float)):
        return max(0.0, float(thickness))
    m = re.search(r"(\d+(?:\.\d+)?)", str(thickness or ""))
    return float(m.group(1)) if m else 0.0


def calculate_glass_weight_kg(total_sqm: float, thickness: str | float | int) -> float:
    mm = parse_thickness_mm(thickness)
    return round(max(0.0, float(total_sqm or 0.0)) * mm * GLASS_KG_PER_SQM_PER_MM, 2)


def to_feet(value: float, unit: str) -> float:
    unit_key = (unit or "in").strip().lower()
    if unit_key not in UNIT_TO_FEET:
        raise ValueError(f"Unsupported dimension unit: {unit}")
    if value < 0:
        raise ValueError("Dimension value cannot be negative")
    return float(value) * UNIT_TO_FEET[unit_key]


def _round_up_feet(feet: float, rounding_inches: int) -> float:
    if not rounding_inches or rounding_inches <= 0 or feet <= 0:
        return feet
    inches = feet * 12.0
    step = float(rounding_inches)
    rounded_in = math.ceil((inches - 1e-7) / step) * step
    return rounded_in / 12.0


def calculate_item_area(
    width: float,
    height: float,
    unit: str,
    quantity: int,
    rounding_inches: int = 0,
) -> dict[str, float]:
    """Return single-piece and total area in sq. ft. and sq. m."""
    if quantity < 1:
        raise ValueError("Quantity must be at least 1")
    w_ft = _round_up_feet(to_feet(width, unit), rounding_inches)
    h_ft = _round_up_feet(to_feet(height, unit), rounding_inches)
    piece_sqft = w_ft * h_ft
    total_sqft = piece_sqft * quantity
    piece_sqm = piece_sqft * SQFT_TO_SQM
    total_sqm = total_sqft * SQFT_TO_SQM
    return {
        "piece_sqft": round(piece_sqft, 3),
        "total_sqft": round(total_sqft, 2),
        "piece_sqm": round(piece_sqm, 4),
        "total_sqm": round(total_sqm, 3),
    }


def calculate_line_total(
    total_sqft: float,
    total_sqm: float,
    rate_per_unit: float,
    pricing_unit: str = "sqft",
    processing_charge: float = 0.0,
) -> dict[str, float]:
    unit_key = (pricing_unit or "sqft").strip().lower()
    area = total_sqm if unit_key == "sqm" else total_sqft
    material_cost = round(max(0.0, area) * max(0.0, float(rate_per_unit or 0.0)), 2)
    proc = round(max(0.0, float(processing_charge or 0.0)), 2)
    line_total = round(material_cost + proc, 2)
    return {
        "material_cost": material_cost,
        "processing_charge": proc,
        "line_total": line_total,
    }


def calculate_order_totals(
    line_totals: Iterable[float],
    delivery_charge: float = 0.0,
    discount_amount: float = 0.0,
    tax_rate: float = 0.0,
    gst_mode: str = "CGST_SGST",
) -> dict[str, Any]:
    subtotal = round(sum(max(0.0, float(x or 0.0)) for x in line_totals), 2)
    delivery = round(max(0.0, float(delivery_charge or 0.0)), 2)
    discount = round(max(0.0, float(discount_amount or 0.0)), 2)
    taxable = round(max(0.0, subtotal + delivery - discount), 2)
    mode = (gst_mode or "CGST_SGST").strip().upper()
    if mode not in {"NONE", "CGST_SGST", "IGST"}:
        mode = "CGST_SGST"
    rate = 0.0 if mode == "NONE" else max(0.0, float(tax_rate or 0.0))
    if rate <= 0:
        mode = "NONE"
    tax_amount = round(taxable * (rate / 100.0), 2)
    cgst_amount = round(tax_amount / 2.0, 2) if mode == "CGST_SGST" else 0.0
    sgst_amount = round(tax_amount - cgst_amount, 2) if mode == "CGST_SGST" else 0.0
    igst_amount = tax_amount if mode == "IGST" else 0.0
    grand_total = round(taxable + tax_amount, 2)
    return {
        "subtotal": subtotal,
        "delivery_charge": delivery,
        "discount_amount": discount,
        "taxable_amount": taxable,
        "gst_mode": mode,
        "tax_rate": round(rate, 2),
        "tax_amount": tax_amount,
        "cgst_amount": cgst_amount,
        "sgst_amount": sgst_amount,
        "igst_amount": igst_amount,
        "grand_total": grand_total,
    }


def calculate_payment_summary(
    status: str,
    grand_total: float,
    payments: Iterable[float],
    due_date: date | None = None,
    today: date | None = None,
    due_soon_days: int = 3,
) -> dict[str, Any]:
    ref_today = today or date.today()
    gt = round(max(0.0, float(grand_total or 0.0)), 2)
    paid = round(sum(max(0.0, float(p or 0.0)) for p in payments), 2)

    if status not in BILLABLE_STATUSES:
        return {
            "is_billed": False,
            "billed_amount": 0.0,
            "amount_paid": paid,
            "balance_due": 0.0,
            "payment_status": "NOT_BILLED",
            "due_status": "NONE",
            "days_until_due": None,
            "overdue_days": 0,
        }

    balance_due = round(max(0.0, gt - paid), 2)
    if balance_due <= 0.01 and (gt > 0 or paid >= gt):
        payment_status = "PAID"
        balance_due = 0.0
    elif paid > 0.0:
        payment_status = "PARTIALLY_PAID"
    else:
        payment_status = "UNPAID"

    due_status = "NONE"
    days_until_due = None
    overdue_days = 0
    if balance_due > 0.01 and due_date is not None:
        days_until_due = (due_date - ref_today).days
        if days_until_due < 0:
            due_status = "OVERDUE"
            overdue_days = abs(days_until_due)
        elif days_until_due <= due_soon_days:
            due_status = "DUE_SOON"
        else:
            due_status = "ON_TRACK"

    return {
        "is_billed": True,
        "billed_amount": gt,
        "amount_paid": paid,
        "balance_due": balance_due,
        "payment_status": payment_status,
        "due_status": due_status,
        "days_until_due": days_until_due,
        "overdue_days": overdue_days,
    }


def calculate_customer_ledger(orders: Iterable[Mapping[str, Any]]) -> dict[str, Any]:
    total_billed = 0.0
    total_paid = 0.0
    active_orders = 0
    pending_quotes = 0
    completed_orders = 0
    partially_paid_orders = 0
    overdue_orders = 0
    due_soon_orders = 0

    for order in orders:
        status = order.get("status", "")
        if status in {"QUOTE_REQUESTED", "QUOTATION_SENT", "CHANGES_REQUESTED"}:
            pending_quotes += 1
        elif status in {"ORDER_PLACED", "IN_PREPARATION"}:
            active_orders += 1
        elif status == "COMPLETED_READY":
            completed_orders += 1

        if order.get("is_billed"):
            total_billed += float(order.get("grand_total", 0.0) or 0.0)
            total_paid += float(order.get("amount_paid", 0.0) or 0.0)
            if order.get("payment_status") == "PARTIALLY_PAID":
                partially_paid_orders += 1
            if order.get("due_status") == "OVERDUE":
                overdue_orders += 1
            elif order.get("due_status") == "DUE_SOON":
                due_soon_orders += 1

    total_billed = round(total_billed, 2)
    total_paid = round(total_paid, 2)
    remaining_balance = round(max(0.0, total_billed - total_paid), 2)

    if total_billed <= 0.0:
        ledger_badge = "NO_DUES"
    elif remaining_balance <= 0.01:
        ledger_badge = "SETTLED"
        remaining_balance = 0.0
    elif overdue_orders > 0:
        ledger_badge = "OVERDUE"
    elif total_paid > 0:
        ledger_badge = "PARTIALLY_PAID"
    else:
        ledger_badge = "UNPAID"

    return {
        "total_billed": total_billed,
        "total_paid": total_paid,
        "remaining_balance": remaining_balance,
        "pending_quotes": pending_quotes,
        "active_orders": active_orders,
        "completed_orders": completed_orders,
        "partially_paid_orders": partially_paid_orders,
        "overdue_orders": overdue_orders,
        "due_soon_orders": due_soon_orders,
        "ledger_badge": ledger_badge,
    }
