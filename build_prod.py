"""Production build & verification script for GlassFlow Customer & Owner PWAs."""
from __future__ import annotations

import compileall
import json
import shutil
import subprocess
import sys
from pathlib import Path

from scripts.generate_icons import generate_all

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"


def verify_pwa_assets() -> None:
    manifests = [
        ROOT / "static" / "customer-app" / "manifest.json",
        ROOT / "static" / "owner-app" / "manifest.json",
    ]
    for mf_path in manifests:
        data = json.loads(mf_path.read_text(encoding="utf-8"))
        for field in ("name", "short_name", "start_url", "scope", "display", "icons"):
            assert data.get(field), f"Missing '{field}' in {mf_path}"
        for icon in data["icons"]:
            src = icon["src"].lstrip("/")
            assert (ROOT / src).is_file(), f"Missing icon referenced in {mf_path}: {src}"

    for sw in (
        ROOT / "static" / "customer-app" / "sw.js",
        ROOT / "static" / "owner-app" / "sw.js",
    ):
        assert sw.is_file(), f"Missing service worker: {sw}"


def build_dist() -> None:
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir(parents=True)

    for fname in ("app.py", "wsgi.py", "desktop.py", "requirements.txt", "run_desktop.bat"):
        src = ROOT / fname
        if src.is_file():
            shutil.copy2(src, DIST / fname)

    for folder in ("backend", "templates", "static"):
        shutil.copytree(
            ROOT / folder,
            DIST / folder,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )


def main() -> int:
    print("[1/4] Generating PWA PNG & SVG icons...")
    icons = generate_all(ROOT)
    print(f"      Verified {len(icons)} icon files.")

    print("[2/4] Validating PWA manifests & service workers...")
    verify_pwa_assets()
    print("      Customer & Owner manifests, icons, and service workers verified.")

    print("[3/4] Compiling Python bytecode & assembling dist/ bundle...")
    ok = compileall.compile_dir(str(ROOT / "backend"), quiet=1)
    if not ok:
        print("ERROR: Python compilation failed.")
        return 1
    build_dist()
    print(f"      Production bundle created at: {DIST}")

    print("[4/4] Running automated test suite...")
    res = subprocess.run(
        [sys.executable, "-m", "unittest", "discover", "-s", "tests", "-v"],
        cwd=str(ROOT),
        check=False,
    )
    if res.returncode != 0:
        print("ERROR: Test suite failed.")
        return res.returncode

    print("\nProduction build succeeded!")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
