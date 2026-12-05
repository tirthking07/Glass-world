# GlassFlow — Cross-Platform Glass Business Management & Customer Ordering App

GlassFlow is a full-stack, cross-platform **Progressive Web App (PWA) + Desktop Launcher** built with Python (Flask + SQLAlchemy + SQLite) and a modular responsive frontend (ES6 Modules + Service Worker + Server-Sent Events real-time sync).

## Key Features Implemented

### 1. Mandatory Customer ID System & Persistent Ledger
- **First-Launch Onboarding:** New customers create a unique Customer ID (auto-suggested in `GLS-XXXX` format or customized with live availability validation), linked to Name, Phone, and optional Business/Site Address.
- **Persistent Ledger per Customer ID:** Automatically tracks all historical orders, active quotes, completed orders, Total Billed, Total Paid, and Remaining Balance Owed.
- **PIN-Protected Owner Portal:** Secured with `bcrypt`-hashed PIN (`2468` by default, configurable in Settings). Customers cannot access Owner endpoints or other customers' data.

### 2. End-to-End Quotation, Tracking & Billing Workflow
1. **Custom Glass Order Request:** Multi-item builder supporting Glass Type (Toughened/Tempered, Clear Float, Tinted, Frosted/Acid-Etched, Laminated, Mirror, Acoustic), Thickness (`4mm`–`19mm`), Width & Height with unit conversion (`in`, `ft`, `cm`, `mm`) and live sq.ft / sq.m area calculation, Edge Work, Cutouts/Holes, Quantity, Delivery/Pickup preference, Notes, and Reference Photo upload.
2. **Owner Quotation Builder:** Itemized per sq.ft / sq.m pricing, processing charges, delivery/install, discount, tax/GST %, turnaround, and live total preview. Customers can **Approve & Place Order**, **Request Changes**, or **Decline**.
3. **Live 5-Step Status Tracking:** `Quote Requested` → `Quotation Sent` → `Order Placed` → `In Preparation` → `Completed / Ready`, synced in real time via Server-Sent Events (`/api/events`).
4. **Automatic Invoice Generation & 1-Tap Sharing:** Clean printable/PDF invoice & quotation view (`/print/invoice/<id>` & `/print/quote/<id>`), plus one-tap **Copy Summary**, **WhatsApp**, **Email**, and **System Share Sheet**.

### 3. Owner Dashboard, Partial Payments & Automated Due Reminders
- **Orders & Customer Ledger:** Filter orders (`Pending Quotes`, `Active Orders`, `In Preparation`, `Completed`, `Partially Paid`, `Overdue`), search by Customer ID/name/order #, and inspect current pending payments vs. past payment history.
- **Partial Payment & Overdue Alerts:** Automatically flags partial payments (`PARTIALLY PAID`), due-soon (`DUE SOON`), and overdue (`OVERDUE`) balances on both Customer Home and Owner Dashboard.
- **One-Tap Payment Reminder:** Sends an in-app notification directly to the customer and prepares a pre-filled WhatsApp / SMS / Email reminder containing Customer ID, Order/Invoice #, Total, Paid, Balance Due, and Due Date.

---

## Project Structure

```
aap.v1/
├── app.py                     # Flask app factory & web/LAN server entrypoint
├── desktop.py                 # Windows/macOS standalone app-window launcher
├── run_desktop.bat            # Double-click Windows desktop launcher
├── capacitor.config.json      # Optional native iOS/Android Capacitor wrapper config
├── requirements.txt
├── backend/
│   ├── config.py              # App & database configuration
│   ├── models.py              # SQLAlchemy ORM models
│   ├── calculations.py        # Unit conversions, pricing, payment & ledger math
│   ├── workflow.py            # Order state machine, invoice & reminder builders
│   ├── realtime.py            # Thread-safe SSE real-time sync broker
│   ├── seed.py                # Demo seed data (GLS-1001, GLS-1002, GLS-1003)
│   └── routes.py              # REST API, SSE stream, uploads, printable views
├── static/
│   ├── manifest.json          # PWA install manifest
│   ├── sw.js                  # Service worker for offline shell caching
│   ├── css/app.css            # Responsive mobile bottom-nav & desktop master-detail UI
│   └── js/                    # Modular ES6 UI, API, calc, and share modules
├── templates/
│   ├── index.html             # Responsive app shell
│   └── print_document.html    # Printable / PDF Quotation & Invoice layout
└── tests/
    └── test_glass_app.py      # Unit & API integration test suite
```

---

## Setup & Running

### 1. Install Dependencies
```bash
pip install -r requirements.txt
```

### 2. Run on Windows / macOS Desktop
- **Standalone Desktop Window:**
  ```bash
  python desktop.py
  ```
  (Or double-click `run_desktop.bat` on Windows to launch GlassFlow in app mode.)
- **Web / LAN Server (for multi-device testing):**
  ```bash
  python app.py
  ```
  Open `http://127.0.0.1:5050` on desktop. You can also click **"Install GlassFlow"** in Chrome/Edge to install it as a native Windows/macOS desktop app.

### 3. Run on Mobile (iOS & Android)
1. Start the server on your LAN (`python app.py`, which binds to `0.0.0.0:5050`).
2. Find your PC's local IP (e.g., `192.168.1.25`) and open `http://192.168.1.25:5050` on your phone:
   - **Android (Chrome):** Tap **⋮ → Add to Home screen / Install App** for full-screen standalone mobile UI with bottom tab navigation.
   - **iOS (Safari):** Tap **Share → Add to Home Screen** for full-screen standalone mobile UI.
3. **Optional Native App Store Packaging:** `capacitor.config.json` is pre-configured to wrap the app with Capacitor for Android Studio / Xcode builds (`npx cap sync`).

### 4. Demo Credentials
- **Owner Portal PIN:** `2468` (changeable in *Payments & Dues → Business & Security Settings*)
- **Seeded Customer IDs:** `GLS-1001` (Overdue & Active orders), `GLS-1002` (Quotation awaiting approval), `GLS-1003` (Pending quote request)

### 5. Run Tests
```bash
python -m unittest discover -s tests -v
```
