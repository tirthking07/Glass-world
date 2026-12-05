"""Zero-dependency PNG + SVG icon generator for GlassFlow Customer & Owner PWAs."""
from __future__ import annotations

import math
import struct
import zlib
from pathlib import Path


def _png_chunk(tag: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)


def encode_rgba_png(width: int, height: int, pixels: bytearray) -> bytes:
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)  # filter type 0
        start = y * stride
        raw.extend(pixels[start : start + stride])
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", ihdr)
        + _png_chunk(b"IDAT", idat)
        + _png_chunk(b"IEND", b"")
    )


def _blend(buf: bytearray, idx: int, r: int, g: int, b: int, alpha: float) -> None:
    if alpha <= 0.0:
        return
    a = min(1.0, alpha)
    inv = 1.0 - a
    buf[idx] = int(buf[idx] * inv + r * a)
    buf[idx + 1] = int(buf[idx + 1] * inv + g * a)
    buf[idx + 2] = int(buf[idx + 2] * inv + b * a)
    buf[idx + 3] = min(255, int(buf[idx + 3] + (255 - buf[idx + 3]) * a))


def _rounded_rect_alpha(x: float, y: float, x0: float, y0: float, w: float, h: float, rad: float) -> float:
    cx = max(x0 + rad, min(x, x0 + w - rad))
    cy = max(y0 + rad, min(y, y0 + h - rad))
    dist = math.hypot(x - cx, y - cy) - rad
    return max(0.0, min(1.0, 0.5 - dist))


def render_app_icon_png(size: int, bg_top: tuple[int, int, int], bg_bot: tuple[int, int, int], accent: tuple[int, int, int], maskable: bool = False) -> bytes:
    buf = bytearray(size * size * 4)
    pad = 0.0 if maskable else size * 0.04
    rad = 0.0 if maskable else size * 0.22

    # Background rounded gradient
    for y in range(size):
        t = y / max(1, size - 1)
        br = int(bg_top[0] * (1 - t) + bg_bot[0] * t)
        bg = int(bg_top[1] * (1 - t) + bg_bot[1] * t)
        bb = int(bg_top[2] * (1 - t) + bg_bot[2] * t)
        for x in range(size):
            a = 1.0 if maskable else _rounded_rect_alpha(x + 0.5, y + 0.5, pad, pad, size - 2 * pad, size - 2 * pad, rad)
            if a > 0:
                idx = (y * size + x) * 4
                buf[idx] = br
                buf[idx + 1] = bg
                buf[idx + 2] = bb
                buf[idx + 3] = int(255 * a)

    # Safe area scale for maskable vs regular
    scale = 0.68 if maskable else 0.78
    ox = size * (1.0 - scale) * 0.5
    oy = size * (1.0 - scale) * 0.5
    u = size * scale  # normalized unit

    # Back glass pane
    p1_x, p1_y, p1_w, p1_h, p1_r = ox + u * 0.14, oy + u * 0.14, u * 0.46, u * 0.66, u * 0.08
    # Front overlapping glass pane
    p2_x, p2_y, p2_w, p2_h, p2_r = ox + u * 0.40, oy + u * 0.20, u * 0.46, u * 0.66, u * 0.08

    stroke = max(2.0, u * 0.055)

    for y in range(size):
        py = y + 0.5
        for x in range(size):
            px = x + 0.5
            idx = (y * size + x) * 4
            if buf[idx + 3] == 0:
                continue

            # Back pane fill + border
            a1_outer = _rounded_rect_alpha(px, py, p1_x, p1_y, p1_w, p1_h, p1_r)
            a1_inner = _rounded_rect_alpha(px, py, p1_x + stroke, p1_y + stroke, p1_w - 2 * stroke, p1_h - 2 * stroke, max(1.0, p1_r - stroke))
            if a1_inner > 0:
                _blend(buf, idx, 255, 255, 255, 0.14 * a1_inner)
            border1 = max(0.0, a1_outer - a1_inner)
            if border1 > 0:
                _blend(buf, idx, 226, 232, 240, 0.85 * border1)

            # Front pane fill + sheen + crisp border
            a2_outer = _rounded_rect_alpha(px, py, p2_x, p2_y, p2_w, p2_h, p2_r)
            a2_inner = _rounded_rect_alpha(px, py, p2_x + stroke, p2_y + stroke, p2_w - 2 * stroke, p2_h - 2 * stroke, max(1.0, p2_r - stroke))
            if a2_inner > 0:
                _blend(buf, idx, accent[0], accent[1], accent[2], 0.34 * a2_inner)
                # Diagonal architectural glass reflection stripe
                diag = (px - p2_x) + (py - p2_y)
                if abs(diag - u * 0.42) < u * 0.055 or abs(diag - u * 0.60) < u * 0.03:
                    _blend(buf, idx, 255, 255, 255, 0.55 * a2_inner)
            border2 = max(0.0, a2_outer - a2_inner)
            if border2 > 0:
                _blend(buf, idx, 255, 255, 255, 0.96 * border2)

    return encode_rgba_png(size, size, buf)


def write_svg_icon(path: Path, bg_hex: str, accent_hex: str, label: str) -> None:
    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="{label}">
  <rect x="20" y="20" width="472" height="472" rx="108" fill="{bg_hex}"/>
  <rect x="116" y="108" width="184" height="264" rx="28" fill="#ffffff" fill-opacity="0.14" stroke="#e2e8f0" stroke-width="20"/>
  <rect x="212" y="136" width="184" height="264" rx="28" fill="{accent_hex}" fill-opacity="0.35" stroke="#ffffff" stroke-width="22"/>
  <path d="M248 186 L354 292 M248 242 L316 310" stroke="#ffffff" stroke-width="18" stroke-linecap="round" stroke-opacity="0.85"/>
</svg>
"""
    path.write_text(svg, encoding="utf-8")


def generate_all(base_dir: Path | None = None) -> list[Path]:
    root = base_dir or Path(__file__).resolve().parent.parent
    configs = [
        {
            "dir": root / "static" / "customer-app" / "icons",
            "bg_top": (15, 118, 110),   # #0f766e Deep Teal
            "bg_bot": (13, 148, 136),   # #0d9488 Architectural Teal
            "accent": (153, 246, 228),  # #99f6e4 Frosted Aqua
            "bg_hex": "#0f766e",
            "accent_hex": "#99f6e4",
            "label": "GlassFlow Customer",
        },
        {
            "dir": root / "static" / "owner-app" / "icons",
            "bg_top": (15, 23, 42),     # #0f172a Slate Navy
            "bg_bot": (30, 41, 59),     # #1e293b Crisp Slate
            "accent": (20, 184, 166),   # #14b8a6 Teal Highlight
            "bg_hex": "#1e293b",
            "accent_hex": "#14b8a6",
            "label": "GlassFlow Owner",
        },
    ]

    generated: list[Path] = []
    for cfg in configs:
        out_dir: Path = cfg["dir"]
        out_dir.mkdir(parents=True, exist_ok=True)
        files = {
            "apple-touch-icon.png": render_app_icon_png(180, cfg["bg_top"], cfg["bg_bot"], cfg["accent"], maskable=False),
            "icon-192.png": render_app_icon_png(192, cfg["bg_top"], cfg["bg_bot"], cfg["accent"], maskable=False),
            "icon-512.png": render_app_icon_png(512, cfg["bg_top"], cfg["bg_bot"], cfg["accent"], maskable=False),
            "icon-maskable-512.png": render_app_icon_png(512, cfg["bg_top"], cfg["bg_bot"], cfg["accent"], maskable=True),
        }
        for name, data in files.items():
            p = out_dir / name
            p.write_bytes(data)
            generated.append(p)
        svg_path = out_dir / "icon.svg"
        write_svg_icon(svg_path, cfg["bg_hex"], cfg["accent_hex"], cfg["label"])
        generated.append(svg_path)
    return generated


if __name__ == "__main__":
    paths = generate_all()
    print(f"Generated {len(paths)} PWA icons:")
    for p in paths:
        print(f" - {p}")
