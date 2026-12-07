import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
INSTANCE_DIR = BASE_DIR / "instance"
UPLOAD_DIR = INSTANCE_DIR / "uploads"


class Config:
    SECRET_KEY = os.environ.get("GLASSFLOW_SECRET_KEY", "glassflow-dev-secret-change-in-prod")
    SQLALCHEMY_DATABASE_URI = os.environ.get(
        "GLASSFLOW_DATABASE_URL",
        f"sqlite:///{(INSTANCE_DIR / 'glassflow.db').as_posix()}",
    )
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    UPLOAD_FOLDER = str(UPLOAD_DIR)
    MAX_CONTENT_LENGTH = 8 * 1024 * 1024  # 8 MB max upload
    DEFAULT_OWNER_PIN = os.environ.get("GLASSFLOW_OWNER_PIN", "2468")
    DEFAULT_BUSINESS_NAME = "Shree Glass & Toughened Works"
    DEFAULT_BUSINESS_PHONE = "+91 98200 11223"
    DEFAULT_BUSINESS_ADDRESS = "Plot 14, Industrial Glass Estate, Sector 8"
    DEFAULT_CURRENCY = "₹"
    DEFAULT_TAX_RATE = 18.0
    DEFAULT_GST_MODE = "CGST_SGST"
    DEFAULT_UPI_ID = os.environ.get("GLASSFLOW_UPI_ID", "shreeglass@upi")
    DEFAULT_UPI_NAME = os.environ.get("GLASSFLOW_UPI_NAME", "Shree Glass & Toughened Works")
    DEFAULT_GSTIN = ""
    DEFAULT_ROUNDING_INCHES = 0  # 0 = Exact, 3 = Nearest 3", 6 = Nearest 6"
    DEFAULT_RATE_PRESETS = [
        {"label": "5mm Clear Float", "rate": 68},
        {"label": "6mm Mirror", "rate": 130},
        {"label": "8mm Toughened", "rate": 195},
        {"label": "10mm Toughened", "rate": 235},
        {"label": "12mm Toughened", "rate": 285},
        {"label": "Frosted Glass", "rate": 145},
    ]
    DEFAULT_PROCESSING_PRESETS = {
        "polish_per_rft": 18.0,
        "hole_per_unit": 85.0,
        "cutout_charge": 150.0,
    }
    DUE_SOON_DAYS = 3
    SSE_MAX_SECONDS = float(os.environ.get("GLASSFLOW_SSE_MAX_SECONDS", "20"))
    SSE_HEARTBEAT_SECONDS = float(os.environ.get("GLASSFLOW_SSE_HEARTBEAT_SECONDS", "5"))
