from __future__ import annotations

import gzip
import os
import tempfile
import unittest
from datetime import date, timedelta

from sqlalchemy import event

from app import create_app, resolve_database_uri
from backend.calculations import (
    calculate_customer_ledger,
    calculate_glass_weight_kg,
    calculate_item_area,
    calculate_line_total,
    calculate_order_totals,
    calculate_payment_summary,
)
from backend.models import db


class CalculationsUnitTests(unittest.TestCase):
    def test_unit_conversions_and_area(self):
        # 24 in x 36 in = 2 ft x 3 ft = 6.0 sq.ft per piece; qty 2 => 12.0 sq.ft
        area_in = calculate_item_area(24, 36, "in", 2)
        self.assertEqual(area_in["piece_sqft"], 6.0)
        self.assertEqual(area_in["total_sqft"], 12.0)
        self.assertAlmostEqual(area_in["total_sqm"], 1.115, places=3)

        # 1000 mm x 1000 mm = 1 sq.m => ~10.76 sq.ft; 10mm weight = 1.0 * 10 * 2.5 = 25.0 kg
        area_mm = calculate_item_area(1000, 1000, "mm", 1)
        self.assertAlmostEqual(area_mm["total_sqm"], 1.0, places=2)
        self.assertAlmostEqual(area_mm["total_sqft"], 10.76, places=2)
        self.assertEqual(calculate_glass_weight_kg(1.0, "10mm"), 25.0)

        # Dimension rounding to nearest 3 inches: 25 in x 37 in -> 27 in x 39 in = 7.3125 -> 7.312 sq.ft
        rounded = calculate_item_area(25, 37, "in", 1, rounding_inches=3)
        self.assertEqual(rounded["piece_sqft"], 7.312)

    def test_pricing_and_order_totals(self):
        line = calculate_line_total(total_sqft=12.0, total_sqm=1.115, rate_per_unit=200.0, pricing_unit="sqft", processing_charge=300.0)
        self.assertEqual(line["material_cost"], 2400.0)
        self.assertEqual(line["line_total"], 2700.0)

        totals = calculate_order_totals([2700.0], delivery_charge=500.0, discount_amount=200.0, tax_rate=18.0)
        self.assertEqual(totals["subtotal"], 2700.0)
        self.assertEqual(totals["taxable_amount"], 3000.0)
        self.assertEqual(totals["tax_amount"], 540.0)
        self.assertEqual(totals["grand_total"], 3540.0)

    def test_partial_payment_and_overdue_logic(self):
        today = date(2026, 12, 3)
        summary = calculate_payment_summary(
            status="COMPLETED_READY",
            grand_total=5000.0,
            payments=[2000.0],
            due_date=today - timedelta(days=2),
            today=today,
        )
        self.assertTrue(summary["is_billed"])
        self.assertEqual(summary["amount_paid"], 2000.0)
        self.assertEqual(summary["balance_due"], 3000.0)
        self.assertEqual(summary["payment_status"], "PARTIALLY_PAID")
        self.assertEqual(summary["due_status"], "OVERDUE")
        self.assertEqual(summary["overdue_days"], 2)

        settled = calculate_payment_summary(
            status="ORDER_PLACED",
            grand_total=5000.0,
            payments=[2000.0, 3000.0],
            due_date=today - timedelta(days=2),
            today=today,
        )
        self.assertEqual(settled["payment_status"], "PAID")
        self.assertEqual(settled["balance_due"], 0.0)
        self.assertEqual(settled["due_status"], "NONE")

    def test_customer_ledger_aggregation(self):
        ledger = calculate_customer_ledger([
            {"status": "QUOTE_REQUESTED", "is_billed": False, "grand_total": 0.0, "amount_paid": 0.0},
            {"status": "ORDER_PLACED", "is_billed": True, "grand_total": 10000.0, "amount_paid": 4000.0, "payment_status": "PARTIALLY_PAID", "due_status": "OVERDUE"},
            {"status": "COMPLETED_READY", "is_billed": True, "grand_total": 5000.0, "amount_paid": 5000.0, "payment_status": "PAID", "due_status": "NONE"},
        ])
        self.assertEqual(ledger["total_billed"], 15000.0)
        self.assertEqual(ledger["total_paid"], 9000.0)
        self.assertEqual(ledger["remaining_balance"], 6000.0)
        self.assertEqual(ledger["pending_quotes"], 1)
        self.assertEqual(ledger["active_orders"], 1)
        self.assertEqual(ledger["completed_orders"], 1)
        self.assertEqual(ledger["overdue_orders"], 1)
        self.assertEqual(ledger["ledger_badge"], "OVERDUE")


class EndToEndApiTests(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        db_path = os.path.join(self.tmp_dir.name, "test.db")
        self.app = create_app(
            test_config={
                "TESTING": True,
                "SQLALCHEMY_DATABASE_URI": f"sqlite:///{db_path}",
                "UPLOAD_FOLDER": os.path.join(self.tmp_dir.name, "uploads"),
            },
            seed=True,
        )
        self.client = self.app.test_client()

    def tearDown(self):
        with self.app.app_context():
            db.session.remove()
            db.engine.dispose()
        self.tmp_dir.cleanup()

    def test_owner_pin_protection_and_full_order_lifecycle(self):
        # 1. Owner dashboard blocked without PIN
        unauth = self.client.get("/api/owner/dashboard")
        self.assertEqual(unauth.status_code, 401)

        # 2. Customer onboarding creates unique Customer ID
        sug = self.client.get("/api/customers/suggest-id").get_json()
        self.assertTrue(sug["suggested_id"].startswith("GLS-"))

        reg = self.client.post(
            "/api/customers/register",
            json={
                "customer_id": "GLS-2099",
                "name": "Priya Nair",
                "phone": "+91 90000 12345",
                "address": "Suite 12, Tech Park",
            },
        )
        self.assertEqual(reg.status_code, 201)

        # Duplicate ID rejected
        dup = self.client.post(
            "/api/customers/register",
            json={"customer_id": "GLS-2099", "name": "Other", "phone": "123"},
        )
        self.assertEqual(dup.status_code, 409)

        # 3. Customer submits custom glass order
        order_res = self.client.post(
            "/api/orders",
            json={
                "customer_id": "GLS-2099",
                "delivery_preference": "Site Delivery",
                "customer_notes": "Office door panel",
                "items": [
                    {
                        "glass_type": "Toughened / Tempered",
                        "thickness": "12mm",
                        "width": 36,
                        "height": 84,
                        "unit": "in",
                        "quantity": 2,
                        "edge_work": "Flat Polish",
                        "cutouts_holes": "2 Patch Cutouts",
                    }
                ],
            },
        )
        self.assertEqual(order_res.status_code, 201)
        order = order_res.get_json()["order"]
        self.assertEqual(order["status"], "QUOTE_REQUESTED")
        self.assertEqual(order["total_sqft"], 42.0)  # 3ft * 7ft * 2 = 42 sq.ft
        order_id = order["id"]
        item_id = order["items"][0]["id"]

        # 4. Owner logs in with PIN and sends formal quotation
        bad_login = self.client.post("/api/owner/login", json={"pin": "0000"})
        self.assertEqual(bad_login.status_code, 401)

        ok_login = self.client.post("/api/owner/login", json={"pin": "2468"})
        self.assertEqual(ok_login.status_code, 200)

        quote_res = self.client.post(
            f"/api/owner/orders/{order_id}/quote",
            json={
                "items": [{"id": item_id, "pricing_unit": "sqft", "rate_per_unit": 250.0, "processing_charge": 500.0}],
                "delivery_charge": 1000.0,
                "discount_amount": 0.0,
                "tax_rate": 10.0,
                "estimated_turnaround": "4 working days",
            },
        )
        self.assertEqual(quote_res.status_code, 200)
        quoted = quote_res.get_json()["order"]
        # 42 * 250 + 500 = 11000; + 1000 delivery = 12000; + 10% tax = 13200
        self.assertEqual(quoted["status"], "QUOTATION_SENT")
        self.assertEqual(quoted["grand_total"], 13200.0)

        # 5. Customer approves quotation -> ORDER_PLACED + invoice generated
        approve_res = self.client.post(f"/api/orders/{order_id}/approve", json={"customer_id": "GLS-2099"})
        self.assertEqual(approve_res.status_code, 200)
        placed = approve_res.get_json()["order"]
        self.assertEqual(placed["status"], "ORDER_PLACED")
        self.assertTrue(placed["invoice_number"].startswith("INV-"))

        # 6. Owner advances status to IN_PREPARATION and records partial payment
        st_res = self.client.post(
            f"/api/owner/orders/{order_id}/status",
            json={"status": "IN_PREPARATION", "note": "Cutting & tempering", "due_date": (date.today() - timedelta(days=1)).isoformat()},
        )
        self.assertEqual(st_res.status_code, 200)

        pay_res = self.client.post(
            f"/api/owner/orders/{order_id}/payments",
            json={"amount": 5000.0, "method": "UPI", "reference_note": "Advance UPI"},
        )
        self.assertEqual(pay_res.status_code, 201)
        pay_data = pay_res.get_json()
        self.assertEqual(pay_data["order"]["payment_status"], "PARTIALLY_PAID")
        self.assertEqual(pay_data["order"]["due_status"], "OVERDUE")
        self.assertEqual(pay_data["order"]["balance_due"], 8200.0)
        self.assertEqual(pay_data["customer"]["ledger"]["remaining_balance"], 8200.0)

        # 7. Owner sends payment reminder -> creates notification for customer
        rem_res = self.client.post(f"/api/owner/orders/{order_id}/remind", json={})
        self.assertEqual(rem_res.status_code, 200)
        self.assertIn("GLS-2099", rem_res.get_json()["reminder_message"])

        # 8. Printable invoice HTML renders cleanly for matching customer with UPI QR
        inv_html = self.client.get(f"/print/invoice/{order_id}?customer_id=GLS-2099")
        self.assertEqual(inv_html.status_code, 200)
        self.assertIn(b"GLS-2099", inv_html.data)
        self.assertIn(b"upi://pay", inv_html.data)

    def test_split_apps_gst_modes_and_upi_uri(self):
        # Isolated app entrypoints
        portal = self.client.get("/")
        self.assertEqual(portal.status_code, 200)
        self.assertIn(b"/customer-app", portal.data)
        self.assertIn(b"/owner-app", portal.data)

        cust_app = self.client.get("/customer-app")
        self.assertEqual(cust_app.status_code, 200)
        self.assertIn(b"/static/customer-app/app.js", cust_app.data)
        self.assertNotIn(b"/static/owner-app/app.js", cust_app.data)

        owner_app = self.client.get("/owner-app")
        self.assertEqual(owner_app.status_code, 200)
        self.assertIn(b"/static/owner-app/app.js", owner_app.data)
        self.assertNotIn(b"/static/customer-app/app.js", owner_app.data)

        # GST modes unit check
        no_gst = calculate_order_totals([1000.0], tax_rate=18.0, gst_mode="NONE")
        self.assertEqual(no_gst["tax_amount"], 0.0)
        self.assertEqual(no_gst["grand_total"], 1000.0)

        cgst_sgst = calculate_order_totals([1000.0], tax_rate=18.0, gst_mode="CGST_SGST")
        self.assertEqual(cgst_sgst["cgst_amount"], 90.0)
        self.assertEqual(cgst_sgst["sgst_amount"], 90.0)
        self.assertEqual(cgst_sgst["grand_total"], 1180.0)

        igst = calculate_order_totals([1000.0], tax_rate=18.0, gst_mode="IGST")
        self.assertEqual(igst["igst_amount"], 180.0)
        self.assertEqual(igst["grand_total"], 1180.0)

        # Owner updates UPI & GST settings and prices an order with IGST
        self.client.post("/api/owner/login", json={"pin": "2468"})
        set_res = self.client.put(
            "/api/owner/settings",
            json={"upi_id": "ankurglass@okaxis", "upi_name": "Ankur Glass", "default_gst_mode": "IGST"},
        )
        self.assertEqual(set_res.status_code, 200)
        self.assertEqual(set_res.get_json()["settings"]["upi_id"], "ankurglass@okaxis")

        # Create & quote order for GLS-1003
        dash = self.client.get("/api/owner/dashboard").get_json()
        pending = next(o for o in dash["orders"] if o["customer_id"] == "GLS-1003")
        q_res = self.client.post(
            f"/api/owner/orders/{pending['id']}/quote",
            json={
                "items": [{"id": pending["items"][0]["id"], "pricing_unit": "sqft", "rate_per_unit": 200.0, "processing_charge": 0}],
                "gst_mode": "IGST",
                "tax_rate": 18.0,
            },
        ).get_json()["order"]
        self.assertEqual(q_res["gst_mode"], "IGST")
        self.assertEqual(q_res["igst_amount"], q_res["tax_amount"])

        # Approve -> generates UPI URI
        approved = self.client.post(f"/api/orders/{pending['id']}/approve", json={"customer_id": "GLS-1003"}).get_json()["order"]
        self.assertIn("upi://pay?pa=ankurglass@okaxis", approved["upi_uri"])

        # Settle full balance -> UPI URI clears
        settled = self.client.post(
            f"/api/owner/orders/{pending['id']}/payments",
            json={"amount": approved["balance_due"], "method": "UPI"},
        ).get_json()["order"]
        self.assertEqual(settled["payment_status"], "PAID")
        self.assertEqual(settled["upi_uri"], "")

    def test_pwa_manifests_icons_viewports_and_service_workers(self):
        # Customer PWA HTML meta tags
        c_html = self.client.get("/customer-app")
        self.assertEqual(c_html.status_code, 200)
        self.assertIn(b'viewport-fit=cover', c_html.data)
        self.assertIn(b'name="apple-mobile-web-app-capable" content="yes"', c_html.data)
        self.assertIn(b'rel="apple-touch-icon"', c_html.data)
        self.assertIn(b'/customer-app/manifest.json', c_html.data)

        # Owner PWA HTML meta tags
        o_html = self.client.get("/owner-app")
        self.assertEqual(o_html.status_code, 200)
        self.assertIn(b'viewport-fit=cover', o_html.data)
        self.assertIn(b'name="apple-mobile-web-app-capable" content="yes"', o_html.data)
        self.assertIn(b'rel="apple-touch-icon"', o_html.data)
        self.assertIn(b'/owner-app/manifest.json', o_html.data)

        # Manifests & PNG icons
        for prefix in ("customer-app", "owner-app"):
            with self.client.get(f"/{prefix}/manifest.json") as mf:
                self.assertEqual(mf.status_code, 200)
                payload = mf.get_json()
            self.assertEqual(payload["display"], "standalone")
            self.assertEqual(payload["start_url"], f"/{prefix}")
            sizes = {ic["sizes"] for ic in payload["icons"]}
            self.assertIn("192x192", sizes)
            self.assertIn("512x512", sizes)
            for ic in payload["icons"]:
                with self.client.get(ic["src"]) as icon_res:
                    self.assertEqual(icon_res.status_code, 200)

            with self.client.get(f"/{prefix}/sw.js") as sw:
                self.assertEqual(sw.status_code, 200)
                self.assertEqual(sw.headers.get("Service-Worker-Allowed"), f"/{prefix}/")
                self.assertEqual(sw.headers.get("Cache-Control"), "no-cache")

    def test_health_zero_db_compression_cache_headers_and_lazy_pagination(self):
        # 1. /health triggers zero SQL queries
        queries = []
        with self.app.app_context():
            def _count_sql(conn, cursor, statement, parameters, context, executemany):
                queries.append(statement)

            event.listen(db.engine, "before_cursor_execute", _count_sql)
            try:
                res = self.client.get("/health")
                self.assertEqual(res.status_code, 200)
                self.assertEqual(res.get_json(), {"status": "ok"})
            finally:
                event.remove(db.engine, "before_cursor_execute", _count_sql)
        self.assertEqual(len(queries), 0)

        # 2. Gzip compression & static Cache-Control headers
        with self.client.get("/static/shared/theme.css", headers={"Accept-Encoding": "gzip"}) as css_res:
            self.assertEqual(css_res.status_code, 200)
            self.assertEqual(css_res.headers.get("Content-Encoding"), "gzip")
            self.assertIn("must-revalidate", css_res.headers.get("Cache-Control", ""))
            decompressed = gzip.decompress(css_res.data).decode("utf-8")
            self.assertIn("--teal", decompressed)

        with self.client.get("/static/shared/theme.css?v=20261207", headers={"Accept-Encoding": "gzip"}) as v_css_res:
            self.assertEqual(v_css_res.status_code, 200)
            self.assertIn("max-age=604800", v_css_res.headers.get("Cache-Control", ""))

        with self.client.get("/static/customer-app/icons/icon-192.png") as png_res:
            self.assertEqual(png_res.status_code, 200)
            self.assertIn("immutable", png_res.headers.get("Cache-Control", ""))

        # 3. Lazy-load pagination on Customer and Owner order history
        self.client.post("/api/owner/login", json={"pin": "2468"})
        dash_limited = self.client.get("/api/owner/dashboard?limit=1").get_json()
        self.assertIn("total_orders_count", dash_limited)
        self.assertIn("has_more_orders", dash_limited)
        self.assertNotIn("all_orders", dash_limited)
        # Seeded customer summaries are lightweight (no nested orders list)
        self.assertNotIn("orders", dash_limited["customers"][0])
        self.assertIn("orders_count", dash_limited["customers"][0])
        # Incoming quote requests appear inside orders with status QUOTE_REQUESTED matching KPI count
        waiting_orders = [o for o in dash_limited["orders"] if o["status"] in {"QUOTE_REQUESTED", "CHANGES_REQUESTED"}]
        self.assertEqual(len(waiting_orders), dash_limited["kpis"]["quote_requests_waiting"])

        page_res = self.client.get("/api/owner/orders?status=ALL&offset=0&limit=2").get_json()
        self.assertEqual(len(page_res["orders"]), 2)
        self.assertTrue(page_res["has_more"])

        cust_page = self.client.get("/api/customers/GLS-1001/orders?offset=0&limit=1").get_json()
        self.assertEqual(len(cust_page["orders"]), 1)
        self.assertGreaterEqual(cust_page["total_count"], 2)
        self.assertTrue(cust_page["has_more"])

    def test_database_url_resolution_postgres_and_sqlite_fallback(self):
        orig = os.environ.get("DATABASE_URL")
        try:
            os.environ.pop("DATABASE_URL", None)
            self.assertEqual(
                resolve_database_uri("sqlite:///local.db"),
                "sqlite:///local.db",
            )
            os.environ["DATABASE_URL"] = "postgres://user:pass@host:5432/glassdb"
            self.assertEqual(
                resolve_database_uri("sqlite:///local.db"),
                "postgresql://user:pass@host:5432/glassdb",
            )
            os.environ["DATABASE_URL"] = "postgresql://user:pass@host:5432/glassdb"
            self.assertEqual(
                resolve_database_uri("sqlite:///local.db"),
                "postgresql://user:pass@host:5432/glassdb",
            )
        finally:
            if orig is None:
                os.environ.pop("DATABASE_URL", None)
            else:
                os.environ["DATABASE_URL"] = orig

    def test_sse_events_non_blocking_heartbeat_and_clean_db_release(self):
        self.app.config["SSE_MAX_SECONDS"] = 0.25
        self.app.config["SSE_HEARTBEAT_SECONDS"] = 0.1
        queries = []
        with self.app.app_context():
            def _count_sql(conn, cursor, statement, parameters, context, executemany):
                queries.append(statement)

            event.listen(db.engine, "before_cursor_execute", _count_sql)
            try:
                for ep in ("/events", "/api/events"):
                    with self.client.get(ep) as res:
                        self.assertEqual(res.status_code, 200)
                        self.assertIn("text/event-stream", res.mimetype)
                        self.assertEqual(res.headers.get("Cache-Control"), "no-cache")
                        self.assertEqual(res.headers.get("X-Accel-Buffering"), "no")
                        body = res.get_data(as_text=True)
                        self.assertIn("retry: 12000", body)
                        self.assertIn("event: connected", body)
                        self.assertIn(": ping", body)
            finally:
                event.remove(db.engine, "before_cursor_execute", _count_sql)
        self.assertEqual(len(queries), 0)

    def test_customer_app_isolation_profile_and_js_integrity(self):
        # 1. /customer-app HTML serves versioned customer JS and zero owner scripts
        with self.client.get("/customer-app") as res:
            self.assertEqual(res.status_code, 200)
            self.assertIn(b"/static/customer-app/app.js?v=20261212", res.data)
            self.assertNotIn(b"owner-app", res.data)

        # 2. Seeded customer profiles load with orders, ledger, notifications, and settings
        for cid in ("GLS-1001", "GLS-1002", "GLS-1003"):
            with self.client.get(f"/api/customers/{cid}/profile") as prof_res:
                self.assertEqual(prof_res.status_code, 200)
                prof = prof_res.get_json()
                self.assertEqual(prof["customer_id"], cid)
                self.assertIn("ledger", prof)
                self.assertIsInstance(prof["orders"], list)
                self.assertIsInstance(prof["notifications"], list)
                self.assertIn("settings", prof)

        # 3. Verify all static JS files have balanced braces & parentheses
        from pathlib import Path
        static_dir = Path(__file__).resolve().parent.parent / "static"
        for js_file in static_dir.rglob("*.js"):
            src = js_file.read_text(encoding="utf-8")
            self.assertEqual(src.count("{"), src.count("}"), f"Unbalanced braces in {js_file}")
            self.assertEqual(src.count("("), src.count(")"), f"Unbalanced parens in {js_file}")


if __name__ == "__main__":
    unittest.main()
