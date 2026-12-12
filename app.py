from __future__ import annotations

import gzip
import os
from pathlib import Path

from flask import Flask, request
from sqlalchemy import inspect, text

from backend.config import Config
from backend.models import db
from backend.routes import api_bp
from backend.seed import seed_database_if_empty

try:
    from flask_compress import Compress
except ImportError:  # pragma: no cover - fallback when Flask-Compress is not installed locally
    Compress = None


_COMPRESSIBLE_PREFIXES = ("text/", "application/json", "application/javascript", "application/manifest+json", "image/svg+xml")


def _register_performance_hooks(app: Flask) -> None:
    app.config.setdefault("SEND_FILE_MAX_AGE_DEFAULT", 604800)
    app.config.setdefault("COMPRESS_MIN_SIZE", 500)
    app.config.setdefault(
        "COMPRESS_MIMETYPES",
        [
            "text/html",
            "text/css",
            "text/plain",
            "application/json",
            "application/javascript",
            "application/manifest+json",
            "image/svg+xml",
        ],
    )

    if Compress is not None:
        Compress(app)

    @app.after_request
    def _apply_cache_and_compression(response):
        path = request.path or ""

        # Static asset Cache-Control headers for mobile repeat visits
        if path.startswith("/static/") and not path.endswith("sw.js"):
            if "/icons/" in path or path.endswith((".png", ".svg", ".webp", ".woff2")):
                response.headers["Cache-Control"] = "public, max-age=2592000, immutable"
            elif path.endswith((".css", ".js")):
                if request.args.get("v"):
                    response.headers["Cache-Control"] = "public, max-age=604800"
                else:
                    response.headers["Cache-Control"] = "public, max-age=0, must-revalidate"
            elif path.endswith("manifest.json"):
                response.headers["Cache-Control"] = "public, max-age=3600"
        elif path.endswith("sw.js"):
            response.headers["Cache-Control"] = "no-cache"

        # Stdlib gzip fallback if Flask-Compress is unavailable in environment
        if (
            Compress is None
            and response.status_code == 200
            and "Content-Encoding" not in response.headers
            and "gzip" in request.headers.get("Accept-Encoding", "").lower()
            and response.mimetype
            and response.mimetype.startswith(_COMPRESSIBLE_PREFIXES)
            and response.mimetype != "text/event-stream"
        ):
            response.direct_passthrough = False
            raw = response.get_data()
            if len(raw) >= 500:
                gz = gzip.compress(raw, compresslevel=6)
                if len(gz) < len(raw):
                    response.set_data(gz)
                    response.headers["Content-Encoding"] = "gzip"
                    response.headers["Content-Length"] = str(len(gz))
                    response.vary.add("Accept-Encoding")

        return response


def resolve_database_uri(default_uri: str) -> str:
    """Use DATABASE_URL when set (normalizing postgres:// -> postgresql://), else fall back to SQLite."""
    database_url = (os.environ.get("DATABASE_URL") or "").strip()
    if database_url:
        if database_url.startswith("postgres://"):
            database_url = database_url.replace("postgres://", "postgresql://", 1)
        return database_url
    return default_uri


def ensure_schema_columns() -> None:
    """Safely add newly introduced columns to existing databases (SQLite & PostgreSQL)."""
    inspector = inspect(db.engine)
    changed = False
    if inspector.has_table("orders"):
        order_cols = {col["name"] for col in inspector.get_columns("orders")}
        if "gst_mode" not in order_cols:
            db.session.execute(
                text("ALTER TABLE orders ADD COLUMN gst_mode VARCHAR(16) NOT NULL DEFAULT 'CGST_SGST'")
            )
            changed = True
    if inspector.has_table("order_items"):
        item_cols = {col["name"] for col in inspector.get_columns("order_items")}
        if "location_tag" not in item_cols:
            db.session.execute(
                text("ALTER TABLE order_items ADD COLUMN location_tag VARCHAR(120) NOT NULL DEFAULT ''")
            )
            changed = True
    if changed:
        db.session.commit()


def create_app(test_config: dict | None = None, seed: bool = True) -> Flask:
    app = Flask(
        __name__,
        template_folder="templates",
        static_folder="static",
    )
    app.config.from_object(Config)
    app.config["SQLALCHEMY_DATABASE_URI"] = resolve_database_uri(app.config["SQLALCHEMY_DATABASE_URI"])
    if test_config:
        app.config.update(test_config)

    if str(app.config.get("SQLALCHEMY_DATABASE_URI", "")).startswith("postgresql://"):
        engine_opts = dict(app.config.get("SQLALCHEMY_ENGINE_OPTIONS") or {})
        engine_opts.setdefault("pool_pre_ping", True)
        engine_opts.setdefault("pool_recycle", 300)
        app.config["SQLALCHEMY_ENGINE_OPTIONS"] = engine_opts

    Path(app.instance_path).mkdir(parents=True, exist_ok=True)
    Path(app.config["UPLOAD_FOLDER"]).mkdir(parents=True, exist_ok=True)

    db.init_app(app)
    _register_performance_hooks(app)
    app.register_blueprint(api_bp)

    with app.app_context():
        db.create_all()
        ensure_schema_columns()
        if seed:
            seed_database_if_empty()

    return app


app = create_app()

if __name__ == "__main__":
    host = os.environ.get("GLASSFLOW_HOST", "0.0.0.0")
    port = int(os.environ.get("GLASSFLOW_PORT", "5050"))
    print(f"GlassFlow running on http://127.0.0.1:{port} (LAN: http://{host}:{port})")
    app.run(host=host, port=port, debug=False, threaded=True)
