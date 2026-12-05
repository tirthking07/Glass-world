from __future__ import annotations

import os
from pathlib import Path

from flask import Flask
from sqlalchemy import text

from backend.config import Config
from backend.models import db
from backend.routes import api_bp
from backend.seed import seed_database_if_empty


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
