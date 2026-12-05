from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from backend.calculations import calculate_item_area, calculate_line_total, calculate_order_totals
from backend.models import Customer, Notification, Order, OrderItem, Payment, StatusEvent, db
from backend.workflow import ensure_owner_pin_initialized


def seed_database_if_empty() -> None:
    ensure_owner_pin_initialized()
    if Customer.query.count() > 0:
        return

    now = datetime.now(timezone.utc)
    today = date.today()

    # 1. Customer GLS-1001: Has an overdue partially paid completed order + an active in-preparation order
    c1 = Customer(
        customer_id="GLS-1001",
        name="Rohan Mehta",
        phone="+91 98111 45001",
        address="Skyline Interiors, Plot 22, Baner Road",
        notes="Regular commercial partition & shower enclosure contractor",
        created_at=now - timedelta(days=28),
    )
    # 2. Customer GLS-1002: Has a sent quotation waiting approval + a settled past order
    c2 = Customer(
        customer_id="GLS-1002",
        name="Ananya Sharma",
        phone="+91 98222 77880",
        address="402 Emerald Heights, Civil Lines",
        notes="Residential balcony & wardrobe mirror client",
        created_at=now - timedelta(days=15),
    )
    # 3. Customer GLS-1003: Fresh quote request waiting for Uncle's pricing
    c3 = Customer(
        customer_id="GLS-1003",
        name="Vikram Patel",
        phone="+91 98980 33119",
        address="Patel Opticals & Showroom, MG Road",
        notes="Showroom storefront glass replacement",
        created_at=now - timedelta(days=2),
    )
    db.session.add_all([c1, c2, c3])
    db.session.flush()

    # Order 1: GLS-1001 Completed & Partially Paid + OVERDUE
    o1 = Order(
        order_number="ORD-1001",
        invoice_number="INV-2026-1001",
        customer_pk=c1.id,
        status="COMPLETED_READY",
        delivery_preference="Site Delivery + Installation",
        customer_notes="Master bathroom frameless shower cubicle. Need beveled vertical edges.",
        owner_notes="Installed on site. Balance pending from final handover.",
        delivery_charge=1200.0,
        discount_amount=0.0,
        tax_rate=18.0,
        estimated_turnaround="4-5 working days",
        quote_sent_at=now - timedelta(days=18),
        placed_at=now - timedelta(days=17),
        completed_at=now - timedelta(days=10),
        due_date=today - timedelta(days=3),
        created_at=now - timedelta(days=19),
    )
    db.session.add(o1)
    db.session.flush()

    o1_area = calculate_item_area(42, 84, "in", 2)
    o1_line = calculate_line_total(o1_area["total_sqft"], o1_area["total_sqm"], 240.0, "sqft", 950.0)
    db.session.add(
        OrderItem(
            order_id=o1.id,
            glass_type="Toughened / Tempered",
            thickness="10mm",
            width=42,
            height=84,
            unit="in",
            quantity=2,
            edge_work="Beveled Edge",
            cutouts_holes="4 Hinge Cutouts + 2 Handle Holes",
            item_notes="Clear Saint-Gobain toughened",
            piece_sqft=o1_area["piece_sqft"],
            total_sqft=o1_area["total_sqft"],
            total_sqm=o1_area["total_sqm"],
            pricing_unit="sqft",
            rate_per_unit=240.0,
            material_cost=o1_line["material_cost"],
            processing_charge=o1_line["processing_charge"],
            line_total=o1_line["line_total"],
        )
    )
    t1 = calculate_order_totals([o1_line["line_total"]], o1.delivery_charge, o1.discount_amount, o1.tax_rate)
    o1.subtotal, o1.tax_amount, o1.grand_total = t1["subtotal"], t1["tax_amount"], t1["grand_total"]
    db.session.add(
        Payment(
            order_id=o1.id,
            customer_pk=c1.id,
            amount=8000.0,
            method="UPI",
            reference_note="GPay Ref #448912 - Advance 50%",
            payment_date=today - timedelta(days=16),
        )
    )
    for st, note, actor, dt in [
        ("QUOTE_REQUESTED", "Customer submitted shower enclosure specs.", "CUSTOMER", now - timedelta(days=19)),
        ("QUOTATION_SENT", "Sent quotation with 10mm toughened rate & hinge cutouts.", "OWNER", now - timedelta(days=18)),
        ("ORDER_PLACED", "Customer approved quotation and paid advance.", "CUSTOMER", now - timedelta(days=17)),
        ("IN_PREPARATION", "Cutting & CNC hinge cutouts completed; sent for tempering.", "OWNER", now - timedelta(days=14)),
        ("COMPLETED_READY", "Delivered and installed at Baner Road site.", "OWNER", now - timedelta(days=10)),
    ]:
        db.session.add(StatusEvent(order_id=o1.id, status=st, note=note, actor=actor, created_at=dt))

    # Order 2: GLS-1001 Active In Preparation & Partially Paid (Due Soon)
    o2 = Order(
        order_number="ORD-1002",
        invoice_number="INV-2026-1002",
        customer_pk=c1.id,
        status="IN_PREPARATION",
        delivery_preference="Site Delivery",
        customer_notes="Conference room frosted acoustic partition panels.",
        owner_notes="In tempering furnace batch #19.",
        delivery_charge=800.0,
        discount_amount=500.0,
        tax_rate=18.0,
        estimated_turnaround="5 working days",
        quote_sent_at=now - timedelta(days=4),
        placed_at=now - timedelta(days=3),
        due_date=today + timedelta(days=2),
        created_at=now - timedelta(days=5),
    )
    db.session.add(o2)
    db.session.flush()
    o2_area = calculate_item_area(4, 7, "ft", 3)
    o2_line = calculate_line_total(o2_area["total_sqft"], o2_area["total_sqm"], 210.0, "sqft", 600.0)
    db.session.add(
        OrderItem(
            order_id=o2.id,
            glass_type="Frosted / Acid-Etched",
            thickness="12mm",
            width=4,
            height=7,
            unit="ft",
            quantity=3,
            edge_work="Flat Polish",
            cutouts_holes="2 Patch Fitting Notches",
            item_notes="Acid-etched privacy finish",
            piece_sqft=o2_area["piece_sqft"],
            total_sqft=o2_area["total_sqft"],
            total_sqm=o2_area["total_sqm"],
            pricing_unit="sqft",
            rate_per_unit=210.0,
            material_cost=o2_line["material_cost"],
            processing_charge=o2_line["processing_charge"],
            line_total=o2_line["line_total"],
        )
    )
    t2 = calculate_order_totals([o2_line["line_total"]], o2.delivery_charge, o2.discount_amount, o2.tax_rate)
    o2.subtotal, o2.tax_amount, o2.grand_total = t2["subtotal"], t2["tax_amount"], t2["grand_total"]
    db.session.add(
        Payment(
            order_id=o2.id,
            customer_pk=c1.id,
            amount=10000.0,
            method="Bank Transfer",
            reference_note="NEFT #882311 - Production booking",
            payment_date=today - timedelta(days=3),
        )
    )
    for st, note, actor, dt in [
        ("QUOTE_REQUESTED", "Submitted 3 partition panels.", "CUSTOMER", now - timedelta(days=5)),
        ("QUOTATION_SENT", "Quoted 12mm frosted toughened.", "OWNER", now - timedelta(days=4)),
        ("ORDER_PLACED", "Approved by Rohan Mehta.", "CUSTOMER", now - timedelta(days=3)),
        ("IN_PREPARATION", "Cutting & edge polishing done; currently in tempering.", "OWNER", now - timedelta(days=1)),
    ]:
        db.session.add(StatusEvent(order_id=o2.id, status=st, note=note, actor=actor, created_at=dt))

    # Order 3: GLS-1002 Completed & Fully Paid (Past history)
    o3 = Order(
        order_number="ORD-1003",
        invoice_number="INV-2026-1003",
        customer_pk=c2.id,
        status="COMPLETED_READY",
        delivery_preference="Workshop Pickup",
        customer_notes="Dressing room full-length mirror.",
        owner_notes="Picked up by customer.",
        delivery_charge=0.0,
        discount_amount=0.0,
        tax_rate=18.0,
        estimated_turnaround="2 working days",
        quote_sent_at=now - timedelta(days=13),
        placed_at=now - timedelta(days=12),
        completed_at=now - timedelta(days=10),
        due_date=today - timedelta(days=10),
        created_at=now - timedelta(days=14),
    )
    db.session.add(o3)
    db.session.flush()
    o3_area = calculate_item_area(60, 180, "cm", 1)
    o3_line = calculate_line_total(o3_area["total_sqft"], o3_area["total_sqm"], 145.0, "sqft", 350.0)
    db.session.add(
        OrderItem(
            order_id=o3.id,
            glass_type="Mirror",
            thickness="5mm",
            width=60,
            height=180,
            unit="cm",
            quantity=1,
            edge_work="Pencil Polish",
            cutouts_holes="None",
            item_notes="Moisture-resistant copper-free mirror",
            piece_sqft=o3_area["piece_sqft"],
            total_sqft=o3_area["total_sqft"],
            total_sqm=o3_area["total_sqm"],
            pricing_unit="sqft",
            rate_per_unit=145.0,
            material_cost=o3_line["material_cost"],
            processing_charge=o3_line["processing_charge"],
            line_total=o3_line["line_total"],
        )
    )
    t3 = calculate_order_totals([o3_line["line_total"]], o3.delivery_charge, o3.discount_amount, o3.tax_rate)
    o3.subtotal, o3.tax_amount, o3.grand_total = t3["subtotal"], t3["tax_amount"], t3["grand_total"]
    db.session.add(
        Payment(
            order_id=o3.id,
            customer_pk=c2.id,
            amount=t3["grand_total"],
            method="Cash",
            reference_note="Settled in full at workshop pickup",
            payment_date=today - timedelta(days=10),
        )
    )
    for st, note, actor, dt in [
        ("QUOTE_REQUESTED", "Requested custom mirror size.", "CUSTOMER", now - timedelta(days=14)),
        ("QUOTATION_SENT", "Quoted 5mm copper-free mirror.", "OWNER", now - timedelta(days=13)),
        ("ORDER_PLACED", "Approved.", "CUSTOMER", now - timedelta(days=12)),
        ("COMPLETED_READY", "Picked up & paid in full.", "OWNER", now - timedelta(days=10)),
    ]:
        db.session.add(StatusEvent(order_id=o3.id, status=st, note=note, actor=actor, created_at=dt))

    # Order 4: GLS-1002 Quotation Sent awaiting Customer approval
    o4 = Order(
        order_number="ORD-1004",
        customer_pk=c2.id,
        status="QUOTATION_SENT",
        delivery_preference="Site Delivery + Installation",
        customer_notes="Balcony tinted laminated safety glass railing panels.",
        owner_notes="Includes stainless steel spigot cutout allowance. Valid for 7 days.",
        delivery_charge=900.0,
        discount_amount=300.0,
        tax_rate=18.0,
        estimated_turnaround="6 working days",
        quote_sent_at=now - timedelta(hours=5),
        created_at=now - timedelta(days=1),
    )
    db.session.add(o4)
    db.session.flush()
    o4_area = calculate_item_area(1200, 1050, "mm", 4)
    o4_line = calculate_line_total(o4_area["total_sqft"], o4_area["total_sqm"], 310.0, "sqft", 1200.0)
    db.session.add(
        OrderItem(
            order_id=o4.id,
            glass_type="Laminated",
            thickness="12mm",
            width=1200,
            height=1050,
            unit="mm",
            quantity=4,
            edge_work="Flat Polish",
            cutouts_holes="8 Spigot Base Clamps",
            item_notes="PVB laminated bronze tint",
            piece_sqft=o4_area["piece_sqft"],
            total_sqft=o4_area["total_sqft"],
            total_sqm=o4_area["total_sqm"],
            pricing_unit="sqft",
            rate_per_unit=310.0,
            material_cost=o4_line["material_cost"],
            processing_charge=o4_line["processing_charge"],
            line_total=o4_line["line_total"],
        )
    )
    t4 = calculate_order_totals([o4_line["line_total"]], o4.delivery_charge, o4.discount_amount, o4.tax_rate)
    o4.subtotal, o4.tax_amount, o4.grand_total = t4["subtotal"], t4["tax_amount"], t4["grand_total"]
    for st, note, actor, dt in [
        ("QUOTE_REQUESTED", "Submitted balcony railing specs.", "CUSTOMER", now - timedelta(days=1)),
        ("QUOTATION_SENT", "Quotation sent by Uncle with bronze laminated rate.", "OWNER", now - timedelta(hours=5)),
    ]:
        db.session.add(StatusEvent(order_id=o4.id, status=st, note=note, actor=actor, created_at=dt))

    # Order 5: GLS-1003 Fresh Quote Request awaiting Owner pricing
    o5 = Order(
        order_number="ORD-1005",
        customer_pk=c3.id,
        status="QUOTE_REQUESTED",
        delivery_preference="Site Delivery + Installation",
        customer_notes="Urgent showroom display front glass + 2 acoustic inner cabin panes.",
        created_at=now - timedelta(hours=2),
    )
    db.session.add(o5)
    db.session.flush()
    o5_a1 = calculate_item_area(96, 72, "in", 1)
    o5_a2 = calculate_item_area(36, 72, "in", 2)
    db.session.add_all([
        OrderItem(
            order_id=o5.id,
            glass_type="Clear Float",
            thickness="12mm",
            width=96,
            height=72,
            unit="in",
            quantity=1,
            edge_work="Flat Polish",
            cutouts_holes="2 Floor Spring Patch Cutouts",
            item_notes="Main showroom frontage",
            piece_sqft=o5_a1["piece_sqft"],
            total_sqft=o5_a1["total_sqft"],
            total_sqm=o5_a1["total_sqm"],
        ),
        OrderItem(
            order_id=o5.id,
            glass_type="Acoustic",
            thickness="10mm",
            width=36,
            height=72,
            unit="in",
            quantity=2,
            edge_work="Flat Polish",
            cutouts_holes="2 Handle Holes",
            item_notes="Eye-testing cabin doors",
            piece_sqft=o5_a2["piece_sqft"],
            total_sqft=o5_a2["total_sqft"],
            total_sqm=o5_a2["total_sqm"],
        ),
    ])
    db.session.add(
        StatusEvent(
            order_id=o5.id,
            status="QUOTE_REQUESTED",
            note="New custom glass quote requested by Vikram Patel.",
            actor="CUSTOMER",
            created_at=now - timedelta(hours=2),
        )
    )

    db.session.add_all([
        Notification(
            target_role="OWNER",
            customer_pk=c3.id,
            order_id=o5.id,
            kind="QUOTE_REQUESTED",
            title="New Quote Request: ORD-1005",
            message="Vikram Patel (GLS-1003) requested a quote for 12mm Clear Float + 10mm Acoustic glass.",
            created_at=now - timedelta(hours=2),
        ),
        Notification(
            target_role="CUSTOMER",
            customer_pk=c2.id,
            order_id=o4.id,
            kind="QUOTATION_SENT",
            title="Quotation Ready: ORD-1004",
            message="Your quotation for balcony railing laminated glass is ready to review and approve.",
            created_at=now - timedelta(hours=5),
        ),
        Notification(
            target_role="CUSTOMER",
            customer_pk=c1.id,
            order_id=o1.id,
            kind="PAYMENT_ALERT",
            title="Overdue Balance: INV-2026-1001",
            message="Partial payment received. Remaining balance is overdue on ORD-1001.",
            created_at=now - timedelta(days=1),
        ),
    ])

    db.session.commit()
