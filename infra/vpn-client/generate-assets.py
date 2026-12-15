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
) -> list[tuple[int, int, int, int]]:
    pixels: list[tuple[int, int, int, int]] = [(0, 0, 0, 0)] * (width * height)
    cx, cy = (width - 1) / 2.0, (height - 1) / 2.0
    scale = min(width, height)
    aa = max(0.85, 1.0)

    if dot_only:
        radius = scale * 0.34
        color = badge_rgb or bg_top
        for y in range(height):
            for x in range(width):
                d = math.hypot(x - cx, y - cy) - radius
                alpha = max(0.0, min(1.0, 0.5 - d / aa))
                if alpha > 0.0:
                    pixels[y * width + x] = (color[0], color[1], color[2], clamp_byte(alpha * 255.0))
        return pixels

    half = scale * 0.44
    corner = scale * 0.24

    # Stylized "M" strokes in normalized [-1, 1] coordinates around center
    m_segments = [
        (-0.46, 0.40, -0.46, -0.38),
        (-0.46, -0.38, 0.00, 0.14),
        (0.00, 0.14, 0.46, -0.38),
        (0.46, -0.38, 0.46, 0.40),
    ]
    stroke_r = max(0.85, scale * 0.085)

    for y in range(height):
        grad_t = y / max(1, height - 1)
        fill_rgb = fg_rgb if monochrome else lerp_rgb(bg_top, bg_bottom, grad_t)
        for x in range(width):
            px: tuple[int, int, int, int] = (0, 0, 0, 0)
            sdf = rounded_rect_sdf(x, y, cx, cy, half, half, corner)
            bg_alpha = max(0.0, min(1.0, 0.5 - sdf / aa))

            # Compute M glyph distance
            nx = (x - cx) / half
            ny = (y - cy) / half
            min_seg_d = min(
                dist_to_segment(nx * half, ny * half, ax * half, ay * half, bx * half, by * half)
                for ax, ay, bx, by in m_segments
            )
            m_alpha = max(0.0, min(1.0, 0.5 - (min_seg_d - stroke_r) / aa))

            if monochrome:
                # Cutout M inside monochrome silhouette for crisp macOS/Linux mono tray visibility
                eff_alpha = bg_alpha * (1.0 - 0.88 * m_alpha)
                px = blend_over(px, fg_rgb, eff_alpha)
            else:
                px = blend_over(px, fill_rgb, bg_alpha)
                if bg_alpha > 0.05 and m_alpha > 0.0:
                    px = blend_over(px, fg_rgb, m_alpha * bg_alpha)

            if badge_rgb is not None:
                bx_c = cx + half * 0.68
                by_c = cy + half * 0.68
                b_rad = max(1.8, scale * 0.17)
                bd = math.hypot(x - bx_c, y - by_c)
                ring_a = max(0.0, min(1.0, 0.5 - (bd - (b_rad + max(0.9, scale * 0.05))) / aa))
                dot_a = max(0.0, min(1.0, 0.5 - (bd - b_rad) / aa))
                if not monochrome and ring_a > 0.0:
                    px = blend_over(px, CHARCOAL, ring_a)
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


LOGO_MARK_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none">
  <defs>
    <linearGradient id="mangoLeaf" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#86C341"/>
      <stop offset="100%" stop-color="#4E9F36"/>
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="28" height="28" rx="7" fill="url(#mangoLeaf)"/>
  <path d="M8.5 22V10L16 17.2L23.5 10V22" stroke="#FFFFFF" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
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
            top, bot = SLATE_IDLE, CHARCOAL
    elif "disconnected" in low:
        top, bot = SLATE_IDLE, CHARCOAL
    elif "connecting" in low:
        top, bot = LEAF_MAIN, LEAF_DEEP
        badge = AMBER
    elif "error" in low or "needs-login" in low:
        top, bot = SLATE_IDLE, CHARCOAL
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
