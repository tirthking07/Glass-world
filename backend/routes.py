from __future__ import annotations

import json
import os
import queue
import time
import uuid
from datetime import date, datetime, timezone
from functools import wraps
from pathlib import Path
from typing import Any

from flask import (
    Blueprint,
    Response,
    current_app,
    jsonify,
    render_template,
    request,
    send_from_directory,
    session,
    stream_with_context,
)
from werkzeug.utils import secure_filename

from backend.calculations import calculate_item_area
from backend.models import AppSetting, Customer, Notification, Order, OrderItem, Payment, db
from backend.realtime import broker
from backend.workflow import (
    add_status_event,
    apply_quotation_pricing,
    approve_quotation,
    build_reminder_message,
    compute_ledgers_and_kpis_sql,
    create_notification,
    generate_order_number,
    get_settings_dict,
    is_valid_customer_id,
    load_orders_with_relations,
    normalize_customer_id,
    serialize_customer_summary,
    serialize_customer_with_ledger,
    serialize_order,
    serialize_payment,
    suggest_next_customer_id,
    update_owner_pin,
    update_order_status,
    verify_owner_pin,
)

api_bp = Blueprint("api", __name__)
ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}


def owner_required(fn):
    @wraps(fn)
    def wrapper(*args, **kwargs):
        if not session.get("is_owner"):
            return jsonify({"error": "Owner authentication required."}), 401
        return fn(*args, **kwargs)

    return wrapper


def _serialize_notification(n: Notification) -> dict[str, Any]:
    return {
        "id": n.id,
        "target_role": n.target_role,
        "customer_id": n.customer.customer_id if n.customer else None,
        "order_id": n.order_id,
        "kind": n.kind,
        "title": n.title,
        "message": n.message,
        "is_read": n.is_read,
        "created_at": n.created_at.isoformat(),
    }


@api_bp.route("/")
def index():
    return render_template("portal.html", settings=get_settings_dict())


@api_bp.route("/customer-app")
@api_bp.route("/customer-app/")
def customer_app():
    return render_template("customer_app.html", settings=get_settings_dict())


@api_bp.route("/customer-app/manifest.json")
def customer_manifest():
    return send_from_directory(
        Path(current_app.static_folder) / "customer-app",
        "manifest.json",
        mimetype="application/manifest+json",
    )


@api_bp.route("/customer-app/sw.js")
def customer_sw():
    resp = send_from_directory(
        Path(current_app.static_folder) / "customer-app",
        "sw.js",
        mimetype="application/javascript",
    )
    resp.headers["Cache-Control"] = "no-cache"
    resp.headers["Service-Worker-Allowed"] = "/customer-app/"
    return resp


@api_bp.route("/owner-app")
@api_bp.route("/owner-app/")
def owner_app():
    return render_template("owner_app.html", settings=get_settings_dict())


@api_bp.route("/owner-app/manifest.json")
def owner_manifest():
    return send_from_directory(
        Path(current_app.static_folder) / "owner-app",
        "manifest.json",
        mimetype="application/manifest+json",
    )


@api_bp.route("/owner-app/sw.js")
def owner_sw():
    resp = send_from_directory(
        Path(current_app.static_folder) / "owner-app",
        "sw.js",
        mimetype="application/javascript",
    )
    resp.headers["Cache-Control"] = "no-cache"
    resp.headers["Service-Worker-Allowed"] = "/owner-app/"
    return resp


@api_bp.route("/print/<doc_type>/<int:order_id>")
def print_document(doc_type: str, order_id: int):
    if doc_type not in {"invoice", "quote"}:
        return "Invalid document type", 404
    order = db.session.get(Order, order_id)
    if not order:
        return "Order not found", 404

    # Access check: owner or matching customer query param
    req_cid = normalize_customer_id(request.args.get("customer_id", ""))
    if not session.get("is_owner") and req_cid != order.customer.customer_id:
        return "Unauthorized to view this document", 403

    settings = get_settings_dict()
    order_data = serialize_order(order, settings=settings)
    return render_template(
        "print_document.html",
        doc_type=doc_type,
        order=order_data,
        settings=settings,
    )


@api_bp.route("/uploads/<path:filename>")
def uploaded_file(filename: str):
    return send_from_directory(current_app.config["UPLOAD_FOLDER"], filename)


@api_bp.route("/health")
def lightweight_health():
    """Zero-DB liveness check for uptime monitors and low-RAM hosts."""
    return jsonify({"status": "ok"}), 200


@api_bp.route("/api/health")
def health():
    return jsonify({"status": "ok", "settings": get_settings_dict()})


@api_bp.route("/events")
@api_bp.route("/api/events")
def sse_events():
    max_seconds = min(24.0, max(0.1, float(current_app.config.get("SSE_MAX_SECONDS", 20.0))))
    heartbeat_seconds = max(0.1, float(current_app.config.get("SSE_HEARTBEAT_SECONDS", 5.0)))

    # Ensure no SQLAlchemy session/connection is held while streaming
    db.session.remove()

    @stream_with_context
    def event_stream():
        q = broker.subscribe()
        deadline = time.monotonic() + max_seconds
        try:
            db.session.remove()
            yield "retry: 2000\nevent: connected\ndata: {\"ok\": true}\n\n"
            while True:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                wait_for = min(heartbeat_seconds, remaining)
                try:
                    msg = q.get(timeout=wait_for)
                    yield msg
                except queue.Empty:
                    yield ": ping\n\n"
        finally:
            broker.unsubscribe(q)
            db.session.remove()

    return Response(
        event_stream(),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        },
    )


# -------------------- Customer Onboarding & Profile --------------------

@api_bp.route("/api/customers/suggest-id")
def suggest_customer_id():
    return jsonify({"suggested_id": suggest_next_customer_id()})


@api_bp.route("/api/customers/check-id")
def check_customer_id():
    cid = normalize_customer_id(request.args.get("customer_id", ""))
    if not is_valid_customer_id(cid):
        return jsonify({
            "customer_id": cid,
            "valid": False,
            "available": False,
            "reason": "Use 4-24 characters (letters, numbers, hyphens), e.g. GLS-1042.",
        })
    exists = Customer.query.filter_by(customer_id=cid).first() is not None
    return jsonify({
        "customer_id": cid,
        "valid": True,
        "available": not exists,
        "reason": "Already taken." if exists else "Available!",
    })


@api_bp.route("/api/customers/register", methods=["POST"])
def register_customer():
    data = request.get_json(silent=True) or {}
    cid = normalize_customer_id(data.get("customer_id") or suggest_next_customer_id())
    name = (data.get("name") or "").strip()
    phone = (data.get("phone") or "").strip()
    address = (data.get("address") or "").strip()

    if not is_valid_customer_id(cid):
        return jsonify({"error": "Customer ID must be 4-24 alphanumeric/hyphen characters (e.g., GLS-1042)."}), 400
    if not name or not phone:
        return jsonify({"error": "Name and phone number are required."}), 400
    if Customer.query.filter_by(customer_id=cid).first():
        return jsonify({"error": f"Customer ID {cid} is already registered. Choose another or sign in."}), 409

    customer = Customer(customer_id=cid, name=name, phone=phone, address=address)
    db.session.add(customer)
    db.session.flush()
    create_notification(
        target_role="OWNER",
        kind="NEW_CUSTOMER",
        title=f"New Customer Registered: {cid}",
        message=f"{name} ({phone}) registered with Customer ID {cid}.",
        customer_pk=customer.id,
    )
    db.session.commit()
    broker.publish("customer_registered", {"customer_id": cid})
    return jsonify({"customer": serialize_customer_with_ledger(customer)}), 201


@api_bp.route("/api/customers/login", methods=["POST"])
def customer_login():
    data = request.get_json(silent=True) or {}
    cid = normalize_customer_id(data.get("customer_id", ""))
    customer = Customer.query.filter_by(customer_id=cid).first()
    if not customer:
        return jsonify({"error": f"No customer account found for ID '{cid}'."}), 404
    return jsonify({"customer": serialize_customer_with_ledger(customer)})


@api_bp.route("/api/customers/<customer_id>/profile")
def get_customer_profile(customer_id: str):
    cid = normalize_customer_id(customer_id)
    customer = Customer.query.filter_by(customer_id=cid).first()
    if not customer:
        return jsonify({"error": f"Customer '{cid}' not found."}), 404

    settings = get_settings_dict()
    include_history = request.args.get("include_history") == "1"
    profile = serialize_customer_with_ledger(
        customer,
        settings=settings,
        active_recent_only=not include_history,
        recent_limit=10,
    )
    notifs = (
        Notification.query.filter_by(target_role="CUSTOMER", customer_pk=customer.id)
        .order_by(Notification.created_at.desc())
        .limit(15)
        .all()
    )
    profile["notifications"] = [_serialize_notification(n) for n in notifs]
    profile["unread_notifications"] = sum(1 for n in notifs if not n.is_read)
    profile["settings"] = settings
    return jsonify(profile)


@api_bp.route("/api/customers/<customer_id>/orders")
def get_customer_orders_page(customer_id: str):
    """Lazy-load full/paginated order history for a customer."""
    cid = normalize_customer_id(customer_id)
    customer = Customer.query.filter_by(customer_id=cid).first()
    if not customer:
        return jsonify({"error": f"Customer '{cid}' not found."}), 404

    offset = max(0, request.args.get("offset", default=0, type=int) or 0)
    limit = min(50, max(1, request.args.get("limit", default=20, type=int) or 20))
    settings = get_settings_dict()

    q = load_orders_with_relations(
        Order.query.filter_by(customer_pk=customer.id).order_by(Order.created_at.desc(), Order.id.desc())
    )
    total = Order.query.filter_by(customer_pk=customer.id).count()
    rows = q.offset(offset).limit(limit).all()
    return jsonify({
        "orders": [serialize_order(o, settings=settings) for o in rows],
        "total_count": total,
        "has_more": (offset + len(rows)) < total,
    })


# -------------------- Uploads & Customer Orders --------------------

@api_bp.route("/api/uploads", methods=["POST"])
def upload_reference_photo():
    if "file" not in request.files:
        return jsonify({"error": "No file uploaded."}), 400
    file = request.files["file"]
    if not file.filename:
        return jsonify({"error": "Empty filename."}), 400
    ext = Path(secure_filename(file.filename)).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        return jsonify({"error": "Supported image formats: PNG, JPG, WEBP, GIF."}), 400

    upload_dir = Path(current_app.config["UPLOAD_FOLDER"])
    upload_dir.mkdir(parents=True, exist_ok=True)
    unique_name = f"ref_{uuid.uuid4().hex[:12]}{ext}"
    file.save(upload_dir / unique_name)
    return jsonify({"url": f"/uploads/{unique_name}"}), 201


@api_bp.route("/api/orders", methods=["POST"])
def create_order_request():
    data = request.get_json(silent=True) or {}
    cid = normalize_customer_id(data.get("customer_id", ""))
    customer = Customer.query.filter_by(customer_id=cid).first()
    if not customer:
        return jsonify({"error": "Valid registered Customer ID is required."}), 400

    raw_items = data.get("items") or []
    if not raw_items:
        return jsonify({"error": "At least one glass specification item is required."}), 400

    order = Order(
        order_number=generate_order_number(),
        customer_pk=customer.id,
        status="QUOTE_REQUESTED",
        delivery_preference=(data.get("delivery_preference") or "Site Delivery").strip(),
        customer_notes=(data.get("customer_notes") or "").strip(),
        reference_image_url=(data.get("reference_image_url") or "").strip(),
    )
    db.session.add(order)
    db.session.flush()

    for raw in raw_items:
        try:
            width = float(raw.get("width", 0))
            height = float(raw.get("height", 0))
            quantity = int(raw.get("quantity", 1))
            if width <= 0 or height <= 0 or quantity < 1:
                raise ValueError("Width, height, and quantity must be positive.")
            unit = (raw.get("unit") or "in").strip().lower()
            area = calculate_item_area(width, height, unit, quantity)
        except (TypeError, ValueError) as exc:
            db.session.rollback()
            return jsonify({"error": str(exc)}), 400

        item = OrderItem(
            order_id=order.id,
            glass_type=(raw.get("glass_type") or "Toughened / Tempered").strip(),
            thickness=(raw.get("thickness") or "10mm").strip(),
            width=width,
            height=height,
            unit=unit,
            quantity=quantity,
            edge_work=(raw.get("edge_work") or "Flat Polish").strip(),
            cutouts_holes=(raw.get("cutouts_holes") or "None").strip(),
            location_tag=(raw.get("location_tag") or "").strip(),
            item_notes=(raw.get("item_notes") or "").strip(),
            piece_sqft=area["piece_sqft"],
            total_sqft=area["total_sqft"],
            total_sqm=area["total_sqm"],
        )
        db.session.add(item)

    add_status_event(order, "QUOTE_REQUESTED", "Customer submitted custom glass quote request.", "CUSTOMER")
    create_notification(
        target_role="OWNER",
        kind="QUOTE_REQUESTED",
        title=f"New Quote Request: {order.order_number}",
        message=f"{customer.name} ({customer.customer_id}) submitted {len(raw_items)} glass item(s) for quotation.",
        customer_pk=customer.id,
        order_id=order.id,
    )
    db.session.commit()
    broker.publish("order_created", {"order_id": order.id, "customer_id": customer.customer_id})
    return jsonify({"order": serialize_order(order)}), 201


@api_bp.route("/api/orders/<int:order_id>/approve", methods=["POST"])
def customer_approve_order(order_id: int):
    data = request.get_json(silent=True) or {}
    cid = normalize_customer_id(data.get("customer_id", ""))
    order = db.session.get(Order, order_id)
    if not order:
        return jsonify({"error": "Order not found."}), 404
    if not session.get("is_owner") and order.customer.customer_id != cid:
        return jsonify({"error": "Unauthorized for this order."}), 403

    try:
        approve_quotation(order, actor="CUSTOMER")
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    db.session.commit()
    broker.publish("order_updated", {"order_id": order.id, "customer_id": order.customer.customer_id, "status": order.status})
    return jsonify({"order": serialize_order(order)})


@api_bp.route("/api/orders/<int:order_id>/request-changes", methods=["POST"])
def customer_request_changes(order_id: int):
    data = request.get_json(silent=True) or {}
    cid = normalize_customer_id(data.get("customer_id", ""))
    note = (data.get("note") or "").strip() or "Customer requested revised quotation."
    order = db.session.get(Order, order_id)
    if not order:
        return jsonify({"error": "Order not found."}), 404
    if order.customer.customer_id != cid:
        return jsonify({"error": "Unauthorized for this order."}), 403
    if order.status != "QUOTATION_SENT":
        return jsonify({"error": "Changes can only be requested on a sent quotation."}), 400

    order.status = "CHANGES_REQUESTED"
    add_status_event(order, "CHANGES_REQUESTED", note, "CUSTOMER")
    create_notification(
        target_role="OWNER",
        kind="CHANGES_REQUESTED",
        title=f"Revision Requested: {order.order_number}",
        message=f"{order.customer.name} ({order.customer.customer_id}): {note}",
        customer_pk=order.customer_pk,
        order_id=order.id,
    )
    db.session.commit()
    broker.publish("order_updated", {"order_id": order.id, "customer_id": order.customer.customer_id, "status": order.status})
    return jsonify({"order": serialize_order(order)})


@api_bp.route("/api/orders/<int:order_id>/decline", methods=["POST"])
def customer_decline_quote(order_id: int):
    data = request.get_json(silent=True) or {}
    cid = normalize_customer_id(data.get("customer_id", ""))
    note = (data.get("note") or "").strip() or "Customer declined quotation."
    order = db.session.get(Order, order_id)
    if not order:
        return jsonify({"error": "Order not found."}), 404
    if order.customer.customer_id != cid:
        return jsonify({"error": "Unauthorized for this order."}), 403
    if order.status not in {"QUOTATION_SENT", "QUOTE_REQUESTED", "CHANGES_REQUESTED"}:
        return jsonify({"error": "Only pending quotes can be declined."}), 400

    order.status = "DECLINED"
    add_status_event(order, "DECLINED", note, "CUSTOMER")
    create_notification(
        target_role="OWNER",
        kind="QUOTE_DECLINED",
        title=f"Quote Declined: {order.order_number}",
        message=f"{order.customer.name} ({order.customer.customer_id}): {note}",
        customer_pk=order.customer_pk,
        order_id=order.id,
    )
    db.session.commit()
    broker.publish("order_updated", {"order_id": order.id, "customer_id": order.customer.customer_id, "status": order.status})
    return jsonify({"order": serialize_order(order)})


# -------------------- Owner Authentication & Settings --------------------

@api_bp.route("/api/owner/session")
def owner_session_status():
    return jsonify({"authenticated": bool(session.get("is_owner"))})


@api_bp.route("/api/owner/login", methods=["POST"])
def owner_login():
    data = request.get_json(silent=True) or {}
    pin = str(data.get("pin") or "").strip()
    if not verify_owner_pin(pin):
        return jsonify({"error": "Invalid Owner PIN."}), 401
    session["is_owner"] = True
    return jsonify({"authenticated": True})


@api_bp.route("/api/owner/logout", methods=["POST"])
def owner_logout():
    session.pop("is_owner", None)
    return jsonify({"authenticated": False})


@api_bp.route("/api/owner/settings", methods=["PUT"])
@owner_required
def update_settings():
    data = request.get_json(silent=True) or {}
    allowed_keys = [
        "business_name",
        "business_phone",
        "business_address",
        "currency",
        "default_tax_rate",
        "default_gst_mode",
        "upi_id",
        "upi_name",
        "gstin",
        "rounding_inches",
        "rate_presets",
        "processing_presets",
    ]
    for key in allowed_keys:
        if key in data and data[key] is not None:
            raw_val = data[key]
            val = json.dumps(raw_val) if isinstance(raw_val, (list, dict)) else str(raw_val).strip()
            row = AppSetting.query.filter_by(key=key).first()
            if row:
                row.value = val
            else:
                db.session.add(AppSetting(key=key, value=val))
    new_pin = str(data.get("new_pin") or "").strip()
    if new_pin:
        if len(new_pin) < 4:
            return jsonify({"error": "PIN must be at least 4 characters."}), 400
        update_owner_pin(new_pin)

    db.session.commit()
    broker.publish("settings_updated", {})
    return jsonify({"settings": get_settings_dict()})


# -------------------- Owner Dashboard, Quoting, Status & Payments --------------------

@api_bp.route("/api/owner/dashboard")
@owner_required
def owner_dashboard():
    settings = get_settings_dict()
    limit = min(100, max(1, request.args.get("limit", default=25, type=int) or 25))
    include_all = request.args.get("include_all") == "1"

    agg = compute_ledgers_and_kpis_sql()
    customers = Customer.query.order_by(Customer.created_at.desc()).all()
    customer_summaries = [
        serialize_customer_summary(
            c,
            ledger=agg["ledgers_by_customer"].get(c.id),
            orders_count=agg["orders_count_by_customer"].get(c.id, 0),
            first_due_order_id=(agg["pending_due_ids_by_customer"].get(c.id) or [None])[0],
        )
        for c in customers
    ]

    kpis = {
        "total_customers": len(customer_summaries),
        **agg["kpis"],
    }

    total_orders_count = Order.query.count()
    base_q = load_orders_with_relations(
        Order.query.order_by(Order.updated_at.desc(), Order.id.desc())
    )
    if include_all:
        orders_orm = base_q.all()
    else:
        active_statuses = {"QUOTE_REQUESTED", "QUOTATION_SENT", "CHANGES_REQUESTED", "ORDER_PLACED", "IN_PREPARATION"}
        recent_rows = base_q.limit(limit).all()
        recent_ids = {o.id for o in recent_rows}
        extra_due_ids = [
            oid
            for ids in agg["pending_due_ids_by_customer"].values()
            for oid in ids
            if oid not in recent_ids
        ]
        extra_due = (
            load_orders_with_relations(Order.query.filter(Order.id.in_(extra_due_ids))).all()
            if extra_due_ids
            else []
        )
        extra_active = (
            load_orders_with_relations(
                Order.query.filter(Order.status.in_(active_statuses), ~Order.id.in_(recent_ids | set(extra_due_ids)))
            ).all()
        )
        orders_orm = extra_active + extra_due + recent_rows
        orders_orm.sort(key=lambda o: (o.updated_at, o.id), reverse=True)

    orders_serialized = [serialize_order(o, settings=settings) for o in orders_orm]

    notifs = (
        Notification.query.filter_by(target_role="OWNER")
        .order_by(Notification.created_at.desc())
        .limit(20)
        .all()
    )

    return jsonify({
        "settings": settings,
        "kpis": kpis,
        "orders": orders_serialized,
        "all_orders": orders_serialized,
        "total_orders_count": total_orders_count,
        "has_more_orders": len(orders_serialized) < total_orders_count,
        "customers": customer_summaries,
        "notifications": [_serialize_notification(n) for n in notifs],
        "unread_notifications": sum(1 for n in notifs if not n.is_read),
    })


@api_bp.route("/api/owner/orders")
@owner_required
def owner_orders_page():
    """Lazy-load paginated and server-filtered order history for the Owner App."""
    settings = get_settings_dict()
    status_filter = (request.args.get("status") or "ALL").strip().upper()
    search_q = (request.args.get("q") or "").strip().lower()
    offset = max(0, request.args.get("offset", default=0, type=int) or 0)
    limit = min(50, max(1, request.args.get("limit", default=25, type=int) or 25))

    q = load_orders_with_relations(Order.query.order_by(Order.updated_at.desc(), Order.id.desc()))
    if status_filter == "QUOTES":
        q = q.filter(Order.status.in_(["QUOTE_REQUESTED", "QUOTATION_SENT", "CHANGES_REQUESTED"]))
    elif status_filter == "ACTIVE":
        q = q.filter(Order.status.in_(["ORDER_PLACED", "IN_PREPARATION"]))
    elif status_filter == "READY":
        q = q.filter(Order.status == "COMPLETED_READY")
    elif status_filter not in {"ALL", "", "DUE"}:
        q = q.filter(Order.status == status_filter)

    if search_q:
        like = f"%{search_q}%"
        q = q.join(Order.customer).filter(
            db.or_(
                Order.order_number.ilike(like),
                Order.invoice_number.ilike(like),
                Customer.customer_id.ilike(like),
                Customer.name.ilike(like),
                Customer.phone.ilike(like),
            )
        )

    if status_filter == "DUE":
        all_billed = q.filter(Order.status.in_(["ORDER_PLACED", "IN_PREPARATION", "COMPLETED_READY"])).all()
        due_list = [serialize_order(o, settings=settings) for o in all_billed]
        due_list = [o for o in due_list if o["balance_due"] > 0]
        sliced = due_list[offset : offset + limit]
        return jsonify({"orders": sliced, "total_count": len(due_list), "has_more": (offset + len(sliced)) < len(due_list)})

    total = q.count()
    rows = q.offset(offset).limit(limit).all()
    return jsonify({
        "orders": [serialize_order(o, settings=settings) for o in rows],
        "total_count": total,
        "has_more": (offset + len(rows)) < total,
    })


@api_bp.route("/api/owner/customers/<customer_id>")
@owner_required
def owner_customer_detail(customer_id: str):
    cid = normalize_customer_id(customer_id)
    customer = Customer.query.filter_by(customer_id=cid).first()
    if not customer:
        return jsonify({"error": f"Customer {cid} not found."}), 404
    return jsonify({"customer": serialize_customer_with_ledger(customer)})


@api_bp.route("/api/owner/orders/<int:order_id>/quote", methods=["POST"])
@owner_required
def owner_send_quotation(order_id: int):
    order = db.session.get(Order, order_id)
    if not order:
        return jsonify({"error": "Order not found."}), 404

    data = request.get_json(silent=True) or {}
    try:
        apply_quotation_pricing(order, data)
    except (TypeError, ValueError) as exc:
        return jsonify({"error": str(exc)}), 400

    order.status = "QUOTATION_SENT"
    order.quote_sent_at = datetime.now(timezone.utc)
    settings = get_settings_dict()
    add_status_event(
        order,
        "QUOTATION_SENT",
        f"Quotation sent for {settings['currency']}{order.grand_total:,.2f}.",
        "OWNER",
    )
    create_notification(
        target_role="CUSTOMER",
        kind="QUOTATION_SENT",
        title=f"Quotation Ready: {order.order_number}",
        message=f"Your quote for {order.order_number} is {settings['currency']}{order.grand_total:,.2f}. Review and approve to start fabrication.",
        customer_pk=order.customer_pk,
        order_id=order.id,
    )
    db.session.commit()
    broker.publish("quotation_sent", {"order_id": order.id, "customer_id": order.customer.customer_id})
    return jsonify({"order": serialize_order(order, settings=settings)})


@api_bp.route("/api/owner/orders/<int:order_id>/status", methods=["POST"])
@owner_required
def owner_update_status(order_id: int):
    order = db.session.get(Order, order_id)
    if not order:
        return jsonify({"error": "Order not found."}), 404

    data = request.get_json(silent=True) or {}
    new_status = (data.get("status") or "").strip().upper()
    note = (data.get("note") or "").strip()
    due_date_str = (data.get("due_date") or "").strip() or None

    try:
        update_order_status(order, new_status, note=note, due_date_str=due_date_str)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    db.session.commit()
    broker.publish("order_updated", {"order_id": order.id, "customer_id": order.customer.customer_id, "status": order.status})
    return jsonify({"order": serialize_order(order)})


@api_bp.route("/api/owner/orders/<int:order_id>/payments", methods=["POST"])
@owner_required
def owner_record_payment(order_id: int):
    order = db.session.get(Order, order_id)
    if not order:
        return jsonify({"error": "Order not found."}), 404

    data = request.get_json(silent=True) or {}
    try:
        amount = round(float(data.get("amount", 0)), 2)
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid payment amount."}), 400
    if amount <= 0:
        return jsonify({"error": "Payment amount must be greater than 0."}), 400

    method = (data.get("method") or "UPI").strip()
    reference_note = (data.get("reference_note") or "").strip()
    payment_date_str = (data.get("payment_date") or "").strip()
    due_date_str = (data.get("due_date") or "").strip()

    try:
        pay_date = date.fromisoformat(payment_date_str) if payment_date_str else date.today()
        if due_date_str:
            order.due_date = date.fromisoformat(due_date_str)
    except ValueError:
        return jsonify({"error": "Invalid date format (expected YYYY-MM-DD)."}), 400

    if not order.invoice_number and order.status in {"ORDER_PLACED", "IN_PREPARATION", "COMPLETED_READY"}:
        from backend.workflow import generate_invoice_number
        order.invoice_number = generate_invoice_number(order)

    payment = Payment(
        order_id=order.id,
        customer_pk=order.customer_pk,
        amount=amount,
        method=method,
        reference_note=reference_note,
        payment_date=pay_date,
    )
    db.session.add(payment)
    db.session.flush()

    settings = get_settings_dict()
    serialized = serialize_order(order, settings=settings)
    cur = settings["currency"]
    if serialized["payment_status"] == "PARTIALLY_PAID":
        create_notification(
            target_role="CUSTOMER",
            kind="PARTIAL_PAYMENT",
            title=f"Partial Payment Recorded ({order.order_number})",
            message=f"Received {cur}{amount:,.2f} via {method}. Remaining balance due: {cur}{serialized['balance_due']:,.2f}.",
            customer_pk=order.customer_pk,
            order_id=order.id,
        )
    elif serialized["payment_status"] == "PAID":
        create_notification(
            target_role="CUSTOMER",
            kind="PAYMENT_SETTLED",
            title=f"Payment Complete ({order.order_number})",
            message=f"Received {cur}{amount:,.2f} via {method}. Invoice {order.invoice_number or order.order_number} is now PAID in full.",
            customer_pk=order.customer_pk,
            order_id=order.id,
        )

    db.session.commit()
    broker.publish("payment_recorded", {"order_id": order.id, "customer_id": order.customer.customer_id})
    return jsonify({
        "order": serialize_order(order, settings=settings),
        "customer": serialize_customer_with_ledger(order.customer, settings=settings),
    }), 201


@api_bp.route("/api/owner/orders/<int:order_id>/remind", methods=["POST"])
@owner_required
def owner_send_payment_reminder(order_id: int):
    order = db.session.get(Order, order_id)
    if not order:
        return jsonify({"error": "Order not found."}), 404

    settings = get_settings_dict()
    order_data = serialize_order(order, settings=settings)
    if not order_data["is_billed"] or order_data["balance_due"] <= 0:
        return jsonify({"error": "No outstanding balance on this order."}), 400

    data = request.get_json(silent=True) or {}
    custom_msg = (data.get("message") or "").strip()
    message_text = custom_msg or build_reminder_message(order_data, settings["currency"], settings["business_name"])

    order.last_reminder_at = datetime.now(timezone.utc)
    create_notification(
        target_role="CUSTOMER",
        kind="PAYMENT_REMINDER",
        title=f"Payment Due Reminder: {order.invoice_number or order.order_number}",
        message=message_text,
        customer_pk=order.customer_pk,
        order_id=order.id,
    )
    db.session.commit()
    broker.publish("payment_reminder", {"order_id": order.id, "customer_id": order.customer.customer_id})
    return jsonify({
        "order": serialize_order(order, settings=settings),
        "reminder_message": message_text,
    })


@api_bp.route("/api/notifications/mark-read", methods=["POST"])
def mark_notifications_read():
    data = request.get_json(silent=True) or {}
    role = (data.get("role") or "").upper()
    if role == "OWNER":
        if not session.get("is_owner"):
            return jsonify({"error": "Owner authentication required."}), 401
        Notification.query.filter_by(target_role="OWNER", is_read=False).update({"is_read": True})
    elif role == "CUSTOMER":
        cid = normalize_customer_id(data.get("customer_id", ""))
        customer = Customer.query.filter_by(customer_id=cid).first()
        if not customer:
            return jsonify({"error": "Customer not found."}), 404
        Notification.query.filter_by(target_role="CUSTOMER", customer_pk=customer.id, is_read=False).update({"is_read": True})
    else:
        return jsonify({"error": "Invalid role."}), 400
    db.session.commit()
    return jsonify({"ok": True})
