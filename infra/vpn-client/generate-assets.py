#!/usr/bin/env python3
"""
Deterministic MANGO VPN Windows Client brand asset generator (pure Python stdlib).

Generates:
  1. Vector SVG logos in client/ui/frontend/src/assets/logos/
     (netbird.svg, netbird-full.svg, netbird-full-light.svg)
  2. Multi-resolution Windows ICO (32-bit BGRA DIB frames: 16, 32, 48, 64, 256)
     for client/ui/build/windows/icon.ico and client/ui/assets/netbird.ico
  3. 24-bit uncompressed Windows BMP banner (164x314) for client/ui/build/banner.bmp
  4. Anti-aliased RGBA PNG app icon (client/ui/build/appicon.png) and all
     system-tray / menu PNG icons in client/ui/assets/*.png matching upstream's
     exact pixel dimensions read from each file's PNG IHDR chunk.
"""
from __future__ import annotations

import math
import struct
import sys
import zlib
from pathlib import Path

# Mango Consultant official palette
LEAF_LIGHT = (0x86, 0xC3, 0x41)   # #86C341
LEAF_MAIN = (0x68, 0xBB, 0x45)    # #68BB45
LEAF_DEEP = (0x4E, 0x9F, 0x36)    # #4E9F36
CHARCOAL = (0x23, 0x1F, 0x20)     # #231F20
SLATE_IDLE = (0x64, 0x74, 0x8B)   # #64748B
AMBER = (0xF5, 0x9E, 0x0B)        # #F59E0B
RED_ERR = (0xEF, 0x44, 0x44)      # #EF4444
TEAL_UPD = (0x14, 0xB8, 0xA6)     # #14B8A6
WHITE = (0xFF, 0xFF, 0xFF)
TILE_DARK = (0x1E, 0x29, 0x3B)      # #1E293B dark slate rounded tile (theme/vpn-client/logo-mark.svg)
SLATE_DEEP = (0x47, 0x55, 0x69)     # #475569 muted leaf bottom (disconnected / error)
STATUS_RING = (0x0F, 0x17, 0x2A)    # #0F172A crisp dark ring around status dots


def clamp_byte(v: float) -> int:
    return max(0, min(255, int(round(v))))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * max(0.0, min(1.0, t))


def lerp_rgb(c1: tuple[int, int, int], c2: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return (
        clamp_byte(lerp(c1[0], c2[0], t)),
        clamp_byte(lerp(c1[1], c2[1], t)),
        clamp_byte(lerp(c1[2], c2[2], t)),
    )


def blend_over(
    dst: tuple[int, int, int, int],
    src_rgb: tuple[int, int, int],
    src_alpha: float,
) -> tuple[int, int, int, int]:
    sa = max(0.0, min(1.0, src_alpha))
    if sa <= 0.0:
        return dst
    da = dst[3] / 255.0
    out_a = sa + da * (1.0 - sa)
    if out_a <= 1e-6:
        return (0, 0, 0, 0)
    r = (src_rgb[0] * sa + dst[0] * da * (1.0 - sa)) / out_a
    g = (src_rgb[1] * sa + dst[1] * da * (1.0 - sa)) / out_a
    b = (src_rgb[2] * sa + dst[2] * da * (1.0 - sa)) / out_a
    return (clamp_byte(r), clamp_byte(g), clamp_byte(b), clamp_byte(out_a * 255.0))


def dist_to_segment(px: float, py: float, ax: float, ay: float, bx: float, by: float) -> float:
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    seg_len2 = vx * vx + vy * vy
    if seg_len2 <= 1e-9:
        return math.hypot(px - ax, py - ay)
    t = max(0.0, min(1.0, (wx * vx + wy * vy) / seg_len2))
    proj_x = ax + t * vx
    proj_y = ay + t * vy
    return math.hypot(px - proj_x, py - proj_y)


def rounded_rect_sdf(px: float, py: float, cx: float, cy: float, hw: float, hh: float, r: float) -> float:
    qx = abs(px - cx) - (hw - r)
    qy = abs(py - cy) - (hh - r)
    out_d = math.hypot(max(qx, 0.0), max(qy, 0.0))
    in_d = min(max(qx, qy), 0.0)
    return out_d + in_d - r


VIEWBOX = 32.0
LEAF_SAMPLES = 28  # samples per cubic Bezier segment (24-32 range)

# Exact Mango 2-leaf emblem geometry from theme/vpn-client/logo-mark.svg (32x32 viewBox).
# Each leaf is two cubic Beziers: (start, ctrl1, ctrl2, end).
LEAF_TOP_SEGMENTS = (
    ((8.5, 19.5), (6.5, 11.5), (13.5, 5.5), (22.5, 4.2)),
    ((22.5, 4.2), (23.8, 11.5), (19.2, 19.5), (10.0, 20.2)),
)
LEAF_BOTTOM_SEGMENTS = (
    ((12.5, 21.5), (18.5, 18.8), (26.2, 21.8), (28.5, 27.5)),
    ((28.5, 27.5), (22.0, 28.8), (14.5, 27.0), (12.5, 21.5)),
)


def sample_cubic(
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    p3: tuple[float, float],
    n: int,
) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    for i in range(n):
        t = i / n
        mt = 1.0 - t
        a = mt * mt * mt
        b = 3.0 * mt * mt * t
        c = 3.0 * mt * t * t
        d = t * t * t
        pts.append((
            a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
            a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
        ))
    return pts


def leaf_polygon(segments: tuple) -> list[tuple[float, float]]:
    poly: list[tuple[float, float]] = []
    for p0, p1, p2, p3 in segments:
        poly.extend(sample_cubic(p0, p1, p2, p3, LEAF_SAMPLES))
    return poly


def polygon_edges(poly: list[tuple[float, float]]) -> list[tuple[float, float, float, float]]:
    n = len(poly)
    return [(poly[i][0], poly[i][1], poly[(i + 1) % n][0], poly[(i + 1) % n][1]) for i in range(n)]


def polygon_bbox(poly: list[tuple[float, float]]) -> tuple[float, float, float, float]:
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return (min(xs), min(ys), max(xs), max(ys))


# Computed ONCE at module import (viewBox units).
LEAF_TOP_POLY = leaf_polygon(LEAF_TOP_SEGMENTS)
LEAF_BOTTOM_POLY = leaf_polygon(LEAF_BOTTOM_SEGMENTS)
LEAF_TOP_EDGES = polygon_edges(LEAF_TOP_POLY)
LEAF_BOTTOM_EDGES = polygon_edges(LEAF_BOTTOM_POLY)
LEAF_TOP_BBOX = polygon_bbox(LEAF_TOP_POLY)
LEAF_BOTTOM_BBOX = polygon_bbox(LEAF_BOTTOM_POLY)


def polygon_signed_distance(
    px: float,
    py: float,
    edges: list[tuple[float, float, float, float]],
) -> float:
    """Exact signed distance to a closed polygon (negative inside). Even-odd ray cast + min edge distance."""
    inside = False
    best = float("inf")
    for ax, ay, bx, by in edges:
        if (ay > py) != (by > py):
            x_int = ax + (py - ay) * (bx - ax) / (by - ay)
            if px < x_int:
                inside = not inside
        d = dist_to_segment(px, py, ax, ay, bx, by)
        if d < best:
            best = d
    return -best if inside else best


def render_mango_badge_rgba(
    width: int,
    height: int,
    *,
    bg_top: tuple[int, int, int] = LEAF_LIGHT,
    bg_bottom: tuple[int, int, int] = LEAF_DEEP,
    fg_rgb: tuple[int, int, int] = WHITE,
    badge_rgb: tuple[int, int, int] | None = None,
    monochrome: bool = False,
    dot_only: bool = False,
    tile_rgb: tuple[int, int, int] | None = TILE_DARK,
    border_rgb: tuple[int, int, int] | None = LEAF_MAIN,
) -> list[tuple[int, int, int, int]]:
    pixels: list[tuple[int, int, int, int]] = [(0, 0, 0, 0)] * (width * height)
    cx, cy = (width - 1) / 2.0, (height - 1) / 2.0
    scale = min(width, height)

    if dot_only:
        aa = max(0.85, 1.0)
        radius = scale * 0.34
        color = badge_rgb or bg_top
        for y in range(height):
            for x in range(width):
                d = math.hypot(x - cx, y - cy) - radius
                alpha = max(0.0, min(1.0, 0.5 - d / aa))
                if alpha > 0.0:
                    pixels[y * width + x] = (color[0], color[1], color[2], clamp_byte(alpha * 255.0))
        return pixels

    # Map the square emblem (centered on non-square canvases) into the 32x32 viewBox.
    side = float(scale)
    ox = (width - side) / 2.0
    oy = (height - side) / 2.0
    k = VIEWBOX / side                 # pixel -> viewBox units
    aa_vb = 0.85 * k                   # ~0.85px anti-alias band, in viewBox units
    aa_px = 0.85                       # anti-alias band in pixels (badge)

    # Status badge: bottom-right, inside the tile corner.
    badge_cx = ox + side * 0.74
    badge_cy = oy + side * 0.74
    b_rad = max(2.2, side * 0.15)
    ring_w = max(1.0, side * 0.05)

    # Leaf bounding boxes (in viewBox units) + AA margin for fast culling.
    cull = 2.0 * aa_vb
    top_x0, top_y0, top_x1, top_y1 = LEAF_TOP_BBOX
    bot_x0, bot_y0, bot_x1, bot_y1 = LEAF_BOTTOM_BBOX

    for y in range(height):
        vy = (y + 0.5 - oy) * k
        for x in range(width):
            vx = (x + 0.5 - ox) * k
            px: tuple[int, int, int, int] = (0, 0, 0, 0)

            # Rounded tile + thin border (matches theme/vpn-client/logo-mark.svg rect, stroke 1.2)
            if not monochrome and tile_rgb is not None:
                t_sd = rounded_rect_sdf(vx, vy, 16.0, 16.0, 14.5, 14.5, 7.5)
                tile_a = max(0.0, min(1.0, 0.5 - t_sd / aa_vb))
                if tile_a > 0.0:
                    px = blend_over(px, tile_rgb, tile_a)
                if border_rgb is not None:
                    band_a = max(0.0, min(1.0, 0.5 - (abs(t_sd) - 0.6) / aa_vb))
                    if band_a > 0.0:
                        px = blend_over(px, border_rgb, band_a)

            # Two leaves, exact signed distance to each closed polygon.
            leaves = (
                (LEAF_TOP_EDGES, (top_x0, top_y0, top_x1, top_y1)),
                (LEAF_BOTTOM_EDGES, (bot_x0, bot_y0, bot_x1, bot_y1)),
            )
            for edges, (x0, y0, x1, y1) in leaves:
                if vx < x0 - cull or vx > x1 + cull or vy < y0 - cull or vy > y1 + cull:
                    continue
                leaf_sd = polygon_signed_distance(vx, vy, edges)
                leaf_a = max(0.0, min(1.0, 0.5 - leaf_sd / aa_vb))
                if leaf_a <= 0.0:
                    continue
                if monochrome:
                    leaf_rgb = fg_rgb
                else:
                    # Diagonal gradient: bottom-left light -> top-right deep (same direction as the SVG).
                    grad_t = ((vx / VIEWBOX) + (1.0 - vy / VIEWBOX)) / 2.0
                    leaf_rgb = lerp_rgb(bg_top, bg_bottom, grad_t)
                px = blend_over(px, leaf_rgb, leaf_a)

            if badge_rgb is not None:
                bd = math.hypot(x + 0.5 - badge_cx, y + 0.5 - badge_cy)
                ring_a = max(0.0, min(1.0, 0.5 - (bd - (b_rad + ring_w)) / aa_px))
                dot_a = max(0.0, min(1.0, 0.5 - (bd - b_rad) / aa_px))
                if monochrome:
                    # Carve a transparent gap around the dot so it stays visible on the solid silhouette.
                    if ring_a > 0.0 and px[3] > 0:
                        px = (px[0], px[1], px[2], clamp_byte(px[3] * (1.0 - ring_a)))
                elif ring_a > 0.0:
                    px = blend_over(px, STATUS_RING, ring_a)
                if dot_a > 0.0:
                    px = blend_over(px, badge_rgb, dot_a)

            pixels[y * width + x] = px
    return pixels


def encode_png_rgba(width: int, height: int, pixels: list[tuple[int, int, int, int]]) -> bytes:
    raw = bytearray()
    for y in range(height):
        raw.append(0)  # Filter type 0 (None)
        row_offset = y * width
        for x in range(width):
            r, g, b, a = pixels[row_offset + x]
            raw.extend((r, g, b, a))

    def chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), level=9)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")


def read_png_dimensions(path: Path) -> tuple[int, int]:
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        return (64, 64)
    w, h = struct.unpack(">II", data[16:24])
    return (max(1, w), max(1, h))


def encode_ico_dib_frame(size: int, pixels: list[tuple[int, int, int, int]]) -> bytes:
    """32-bit BGRA BITMAPINFOHEADER + XOR mask + 1-bit AND mask (universal Win32/NSIS/goversioninfo compatibility)."""
    header = struct.pack(
        "<IIIHHIIIIII",
        40,             # biSize
        size,           # biWidth
        size * 2,       # biHeight (XOR + AND)
        1,              # biPlanes
        32,             # biBitCount
        0,              # biCompression (BI_RGB)
        size * size * 4,
        0,
        0,
        0,
        0,
    )
    xor_buf = bytearray()
    and_row_bytes = ((size + 31) // 32) * 4
    and_buf = bytearray()
    # Bottom-up rows
    for y in range(size - 1, -1, -1):
        row_offset = y * size
        and_row = bytearray(and_row_bytes)
        for x in range(size):
            r, g, b, a = pixels[row_offset + x]
            xor_buf.extend((b, g, r, a))
            if a == 0:
                and_row[x // 8] |= 1 << (7 - (x % 8))
        and_buf.extend(and_row)
    return header + bytes(xor_buf) + bytes(and_buf)


def build_ico(sizes: list[int]) -> bytes:
    frames: list[tuple[int, bytes]] = []
    for sz in sizes:
        px = render_mango_badge_rgba(sz, sz)
        if sz >= 256:
            frames.append((sz, encode_png_rgba(sz, sz, px)))
        else:
            frames.append((sz, encode_ico_dib_frame(sz, px)))

    out = bytearray(struct.pack("<HHH", 0, 1, len(frames)))
    offset = 6 + 16 * len(frames)
    for sz, blob in frames:
        dim = 0 if sz >= 256 else sz
        out.extend(struct.pack("<BBBBHHII", dim, dim, 0, 0, 1, 32, len(blob), offset))
        offset += len(blob)
    for _, blob in frames:
        out.extend(blob)
    return bytes(out)


def build_nsis_banner_bmp(width: int = 164, height: int = 314) -> bytes:
    """24-bit uncompressed Windows BMP for NSIS MUI_WELCOMEFINISHPAGE_BITMAP."""
    row_stride = ((width * 3 + 3) // 4) * 4
    img_size = row_stride * height
    badge_size = 76
    badge = render_mango_badge_rgba(badge_size, badge_size)
    bx0 = (width - badge_size) // 2
    by0 = 48

    pixel_data = bytearray()
    for y in range(height - 1, -1, -1):
        t = y / max(1, height - 1)
        bg = lerp_rgb(CHARCOAL, (0x1B, 0x2E, 0x16), t)
        row = bytearray(row_stride)
        for x in range(width):
            r, g, b = bg
            # Subtle vertical Leaf Green accent stripe on right edge
            if x >= width - 4:
                r, g, b = lerp_rgb(LEAF_LIGHT, LEAF_DEEP, t)
            elif bx0 <= x < bx0 + badge_size and by0 <= y < by0 + badge_size:
                br, bg_c, bb, ba = badge[(y - by0) * badge_size + (x - bx0)]
                if ba > 0:
                    r, g, b, _ = blend_over((r, g, b, 255), (br, bg_c, bb), ba / 255.0)
            row[x * 3 : x * 3 + 3] = bytes((b, g, r))
        pixel_data.extend(row)

    file_header = struct.pack("<2sIHHI", b"BM", 14 + 40 + img_size, 0, 0, 14 + 40)
    dib_header = struct.pack(
        "<IIIHHIIIIII",
        40,
        width,
        height,
        1,
        24,
        0,
        img_size,
        2835,
        2835,
        0,
        0,
    )
    return file_header + dib_header + bytes(pixel_data)


LOGO_MARK_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" role="img" aria-label="MANGO VPN">
  <defs>
    <linearGradient id="mangoMarkTop" x1="0%" y1="100%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#86C341"/>
      <stop offset="55%" stop-color="#68BB45"/>
      <stop offset="100%" stop-color="#4E9F36"/>
    </linearGradient>
    <linearGradient id="mangoMarkSide" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#86C341"/>
      <stop offset="100%" stop-color="#4E9F36"/>
    </linearGradient>
  </defs>
  <rect x="1.5" y="1.5" width="29" height="29" rx="7.5" fill="#1E293B" stroke="#68BB45" stroke-width="1.2"/>
  <path d="M8.5 19.5 C6.5 11.5, 13.5 5.5, 22.5 4.2 C23.8 11.5, 19.2 19.5, 10 20.2 Z" fill="url(#mangoMarkTop)"/>
  <path d="M12.5 21.5 C18.5 18.8, 26.2 21.8, 28.5 27.5 C22 28.8, 14.5 27, 12.5 21.5 Z" fill="url(#mangoMarkSide)"/>
</svg>
"""

LOGO_FULL_DARK_BG_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 184 32" fill="none">
  <defs>
    <linearGradient id="mangoLeafDark" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#86C341"/>
      <stop offset="100%" stop-color="#4E9F36"/>
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="28" height="28" rx="7" fill="url(#mangoLeafDark)"/>
  <path d="M8.5 22V10L16 17.2L23.5 10V22" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="38" y="22" fill="#FFFFFF" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="17" font-weight="700" letter-spacing="0.4">MANGO</text>
  <text x="110" y="22" fill="#86C341" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="17" font-weight="700" letter-spacing="0.4">VPN</text>
</svg>
"""

LOGO_FULL_LIGHT_BG_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 184 32" fill="none">
  <defs>
    <linearGradient id="mangoLeafLight" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#86C341"/>
      <stop offset="100%" stop-color="#4E9F36"/>
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="28" height="28" rx="7" fill="url(#mangoLeafLight)"/>
  <path d="M8.5 22V10L16 17.2L23.5 10V22" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="38" y="22" fill="#231F20" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="17" font-weight="700" letter-spacing="0.4">MANGO</text>
  <text x="110" y="22" fill="#4E9F36" font-family="Inter, system-ui, -apple-system, sans-serif" font-size="17" font-weight="700" letter-spacing="0.4">VPN</text>
</svg>
"""


def render_tray_variant(name: str, w: int, h: int) -> list[tuple[int, int, int, int]]:
    low = name.lower()
    if "menu-dot-" in low:
        if "connected" in low:
            c = LEAF_MAIN
        elif "connecting" in low:
            c = AMBER
        elif "error" in low:
            c = RED_ERR
        else:
            c = SLATE_IDLE
        return render_mango_badge_rgba(w, h, badge_rgb=c, dot_only=True)

    mono = "-mono" in low or "-macos" in low
    fg = WHITE if ("-dark" in low or not mono) else CHARCOAL
    if mono and "-dark" not in low:
        fg = CHARCOAL
    elif mono and "-dark" in low:
        fg = WHITE

    badge: tuple[int, int, int] | None = None
    top, bot = LEAF_LIGHT, LEAF_DEEP

    if "update-" in low:
        badge = TEAL_UPD
        if "disconnected" in low:
            top, bot = SLATE_IDLE, SLATE_DEEP
    elif "disconnected" in low:
        top, bot = SLATE_IDLE, SLATE_DEEP
    elif "connecting" in low:
        top, bot = LEAF_MAIN, LEAF_DEEP
        badge = AMBER
    elif "error" in low or "needs-login" in low:
        top, bot = SLATE_IDLE, SLATE_DEEP
        badge = RED_ERR if "error" in low else AMBER

    return render_mango_badge_rgba(
        w,
        h,
        bg_top=top,
        bg_bottom=bot,
        fg_rgb=fg,
        badge_rgb=badge,
        monochrome=mono,
    )


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: generate-assets.py <netbird-source-root>", file=sys.stderr)
        return 2

    src_root = Path(sys.argv[1]).resolve()
    logos_dir = src_root / "client/ui/frontend/src/assets/logos"
    ui_assets_dir = src_root / "client/ui/assets"
    build_dir = src_root / "client/ui/build"
    win_build_dir = build_dir / "windows"

    logos_dir.mkdir(parents=True, exist_ok=True)
    ui_assets_dir.mkdir(parents=True, exist_ok=True)
    win_build_dir.mkdir(parents=True, exist_ok=True)

    # 1. Frontend vector logos (upstream naming: netbird-full.svg = dark mode, netbird-full-light.svg = light mode)
    (logos_dir / "netbird.svg").write_text(LOGO_MARK_SVG, encoding="utf-8")
    (logos_dir / "netbird-full.svg").write_text(LOGO_FULL_DARK_BG_SVG, encoding="utf-8")
    (logos_dir / "netbird-full-light.svg").write_text(LOGO_FULL_LIGHT_BG_SVG, encoding="utf-8")

    # 2. App PNG icon + Windows multi-size ICO + NSIS BMP banner
    app_png = encode_png_rgba(256, 256, render_mango_badge_rgba(256, 256))
    (build_dir / "appicon.png").write_bytes(app_png)

    ico_bytes = build_ico([16, 32, 48, 64, 256])
    (win_build_dir / "icon.ico").write_bytes(ico_bytes)
    (ui_assets_dir / "netbird.ico").write_bytes(ico_bytes)

    (build_dir / "banner.bmp").write_bytes(build_nsis_banner_bmp(164, 314))

    # 3. Replace every existing PNG in client/ui/assets/ preserving exact IHDR dimensions
    replaced = 0
    for png_path in sorted(ui_assets_dir.glob("*.png")):
        w, h = read_png_dimensions(png_path)
        px = render_tray_variant(png_path.name, w, h)
        png_path.write_bytes(encode_png_rgba(w, h, px))
        replaced += 1

    print(f"[mango-assets] Generated SVGs, ICO, BMP banner, and {replaced} tray/menu PNGs in {src_root}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
