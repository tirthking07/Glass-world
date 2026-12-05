"""Launch GlassFlow as a standalone Windows/macOS desktop app window or app-mode browser."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

from app import create_app


def _find_app_browser() -> str | None:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        shutil.which("msedge"),
        shutil.which("google-chrome"),
        shutil.which("chromium"),
    ]
    for path in candidates:
        if path and os.path.exists(path):
            return path
    return None


def main() -> None:
    port = int(os.environ.get("GLASSFLOW_PORT", "5050"))
    target = (sys.argv[1] if len(sys.argv) > 1 else "").strip().lower()
    route = "/customer-app" if target == "customer" else "/owner-app" if target == "owner" else "/"
    url = f"http://127.0.0.1:{port}{route}"
    flask_app = create_app()

    server_thread = threading.Thread(
        target=lambda: flask_app.run(host="127.0.0.1", port=port, debug=False, use_reloader=False, threaded=True),
        daemon=True,
    )
    server_thread.start()

    for _ in range(40):
        try:
            with urllib.request.urlopen(f"{url}/api/health", timeout=0.5) as resp:
                if resp.status == 200:
                    break
        except Exception:
            time.sleep(0.15)

    browser = _find_app_browser()
    if browser:
        print(f"Opening GlassFlow Desktop App at {url}")
        subprocess.Popen([browser, f"--app={url}", "--window-size=1360,860"])
    else:
        print(f"Opening GlassFlow in default browser at {url}")
        webbrowser.open(url)

    print("Press Ctrl+C to stop the GlassFlow local server.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        sys.exit(0)


if __name__ == "__main__":
    main()
