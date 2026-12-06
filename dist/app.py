from __future__ import annotations

import gzip
import os
from pathlib import Path

from flask import Flask, request
from sqlalchemy import text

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
                response.headers["Cache-Control"] = "public, max-age=604800"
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


def ensure_schema_columns() -> None:
    """Safely add newly introduced columns to existing SQLite databases."""
    order_cols = {row[1] for row in db.session.execute(text("PRAGMA table_info(orders)")).fetchall()}
    changed = False
    if order_cols and "gst_mode" not in order_cols:
        db.session.execute(
            text("ALTER TABLE orders ADD COLUMN gst_mode VARCHAR(16) NOT NULL DEFAULT 'CGST_SGST'")
        )
        changed = True
    item_cols = {row[1] for row in db.session.execute(text("PRAGMA table_info(order_items)")).fetchall()}
    if item_cols and "location_tag" not in item_cols:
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
    if test_config:
        app.config.update(test_config)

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
