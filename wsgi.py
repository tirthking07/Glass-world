"""Production WSGI entrypoint for GlassFlow (Waitress / Gunicorn)."""
from app import create_app

application = create_app()
app = application
