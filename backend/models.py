from __future__ import annotations

from datetime import datetime, timezone
from flask_sqlalchemy import SQLAlchemy

db = SQLAlchemy()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class AppSetting(db.Model):
    __tablename__ = "app_settings"

    key = db.Column(db.String(64), primary_key=True)
    value = db.Column(db.Text, nullable=False)
    updated_at = db.Column(db.DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class Customer(db.Model):
    __tablename__ = "customers"

    id = db.Column(db.Integer, primary_key=True)
    customer_id = db.Column(db.String(32), unique=True, nullable=False, index=True)
    name = db.Column(db.String(120), nullable=False)
    phone = db.Column(db.String(40), nullable=False)
    address = db.Column(db.Text, default="", nullable=False)
    notes = db.Column(db.Text, default="", nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)

    orders = db.relationship("Order", back_populates="customer", cascade="all, delete-orphan", order_by="Order.created_at.desc()")
    payments = db.relationship("Payment", back_populates="customer", cascade="all, delete-orphan", order_by="Payment.payment_date.desc(), Payment.id.desc()")
    notifications = db.relationship("Notification", back_populates="customer", cascade="all, delete-orphan", order_by="Notification.created_at.desc()")


class Order(db.Model):
    __tablename__ = "orders"

    id = db.Column(db.Integer, primary_key=True)
    order_number = db.Column(db.String(32), unique=True, nullable=False, index=True)
    invoice_number = db.Column(db.String(32), unique=True, nullable=True, index=True)
    customer_pk = db.Column(db.Integer, db.ForeignKey("customers.id"), nullable=False, index=True)

    status = db.Column(db.String(32), default="QUOTE_REQUESTED", nullable=False, index=True)
    delivery_preference = db.Column(db.String(48), default="Site Delivery", nullable=False)
    customer_notes = db.Column(db.Text, default="", nullable=False)
    owner_notes = db.Column(db.Text, default="", nullable=False)
    reference_image_url = db.Column(db.Text, default="", nullable=False)

    # Quote / Invoice monetary fields
    subtotal = db.Column(db.Float, default=0.0, nullable=False)
    delivery_charge = db.Column(db.Float, default=0.0, nullable=False)
    discount_amount = db.Column(db.Float, default=0.0, nullable=False)
    gst_mode = db.Column(db.String(16), default="CGST_SGST", nullable=False)  # NONE | CGST_SGST | IGST
    tax_rate = db.Column(db.Float, default=0.0, nullable=False)
    tax_amount = db.Column(db.Float, default=0.0, nullable=False)
    grand_total = db.Column(db.Float, default=0.0, nullable=False)
    estimated_turnaround = db.Column(db.String(80), default="", nullable=False)

    quote_sent_at = db.Column(db.DateTime(timezone=True), nullable=True)
    placed_at = db.Column(db.DateTime(timezone=True), nullable=True)
    completed_at = db.Column(db.DateTime(timezone=True), nullable=True)
    due_date = db.Column(db.Date, nullable=True)
    last_reminder_at = db.Column(db.DateTime(timezone=True), nullable=True)

    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)
    updated_at = db.Column(db.DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False)

    customer = db.relationship("Customer", back_populates="orders")
    items = db.relationship("OrderItem", back_populates="order", cascade="all, delete-orphan", order_by="OrderItem.id.asc()")
    payments = db.relationship("Payment", back_populates="order", cascade="all, delete-orphan", order_by="Payment.payment_date.desc(), Payment.id.desc()")
    status_events = db.relationship("StatusEvent", back_populates="order", cascade="all, delete-orphan", order_by="StatusEvent.created_at.asc(), StatusEvent.id.asc()")


class OrderItem(db.Model):
    __tablename__ = "order_items"

    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.Integer, db.ForeignKey("orders.id"), nullable=False, index=True)

    glass_type = db.Column(db.String(80), nullable=False)
    thickness = db.Column(db.String(24), nullable=False)
    width = db.Column(db.Float, nullable=False)
    height = db.Column(db.Float, nullable=False)
    unit = db.Column(db.String(10), default="in", nullable=False)
    quantity = db.Column(db.Integer, default=1, nullable=False)

    edge_work = db.Column(db.String(80), default="Flat Polish", nullable=False)
    cutouts_holes = db.Column(db.String(120), default="None", nullable=False)
    location_tag = db.Column(db.String(120), default="", nullable=False)
    item_notes = db.Column(db.Text, default="", nullable=False)

    piece_sqft = db.Column(db.Float, default=0.0, nullable=False)
    total_sqft = db.Column(db.Float, default=0.0, nullable=False)
    total_sqm = db.Column(db.Float, default=0.0, nullable=False)

    pricing_unit = db.Column(db.String(10), default="sqft", nullable=False)
    rate_per_unit = db.Column(db.Float, default=0.0, nullable=False)
    material_cost = db.Column(db.Float, default=0.0, nullable=False)
    processing_charge = db.Column(db.Float, default=0.0, nullable=False)
    line_total = db.Column(db.Float, default=0.0, nullable=False)

    order = db.relationship("Order", back_populates="items")


class Payment(db.Model):
    __tablename__ = "payments"

    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.Integer, db.ForeignKey("orders.id"), nullable=False, index=True)
    customer_pk = db.Column(db.Integer, db.ForeignKey("customers.id"), nullable=False, index=True)

    amount = db.Column(db.Float, nullable=False)
    method = db.Column(db.String(40), default="UPI", nullable=False)
    reference_note = db.Column(db.String(200), default="", nullable=False)
    payment_date = db.Column(db.Date, nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)

    order = db.relationship("Order", back_populates="payments")
    customer = db.relationship("Customer", back_populates="payments")


class StatusEvent(db.Model):
    __tablename__ = "status_events"

    id = db.Column(db.Integer, primary_key=True)
    order_id = db.Column(db.Integer, db.ForeignKey("orders.id"), nullable=False, index=True)
    status = db.Column(db.String(32), nullable=False)
    note = db.Column(db.Text, default="", nullable=False)
    actor = db.Column(db.String(32), default="SYSTEM", nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)

    order = db.relationship("Order", back_populates="status_events")


class Notification(db.Model):
    __tablename__ = "notifications"

    id = db.Column(db.Integer, primary_key=True)
    target_role = db.Column(db.String(16), nullable=False, index=True)  # "OWNER" or "CUSTOMER"
    customer_pk = db.Column(db.Integer, db.ForeignKey("customers.id"), nullable=True, index=True)
    order_id = db.Column(db.Integer, db.ForeignKey("orders.id"), nullable=True)

    kind = db.Column(db.String(40), nullable=False)
    title = db.Column(db.String(160), nullable=False)
    message = db.Column(db.Text, nullable=False)
    is_read = db.Column(db.Boolean, default=False, nullable=False)
    created_at = db.Column(db.DateTime(timezone=True), default=utcnow, nullable=False)

    customer = db.relationship("Customer", back_populates="notifications")
