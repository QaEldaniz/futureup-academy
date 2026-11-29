#!/usr/bin/env python3
"""Compose App Store / Google Play screenshots for the FutureUp Academy app.

Takes raw simulator/emulator screenshots plus a caption (AZ/RU/EN) and renders
final, flattened RGB images in both store sizes:

  ios-6.9   1320 x 2868  (App Store, iPhone 6.9")
  android   1080 x 1920  (Google Play, phone)

Usage
  # one screenshot, one caption
  python3 make_store_screenshots.py --shot raw/01-home.png --lang az \
      --caption "Kurslarını *hər yerdə* keç" --out out/

  # many screenshots x 3 languages from a manifest
  python3 make_store_screenshots.py --manifest captions.json --out out/

captions.json:
  [
    {"shot": "raw/01-home.png",
     "caption": {"az": "Kurslarını *hər yerdə* keç",
                 "ru": "Учись *где угодно*",
                 "en": "Learn *anywhere*"}}
  ]

Words wrapped in *asterisks* are highlighted in brand red (secondary-400).
Use "\\n" in a caption to force a line break. Output: out/<lang>/<target>/<name>.png

Requires Pillow + numpy. Font: Inter Bold (the site font). Looked up in
./fonts, ~/Library/Fonts, /Library/Fonts, /usr/share/fonts; --font overrides.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent

# Brand colors (apps/web/src/app/globals.css @theme)
NAVY_500 = "#1B2A4A"  # primary-500
NAVY_900 = "#0B1224"  # primary-900 (splash background)
RED_500 = "#CC2030"   # secondary-500
RED_400 = "#EE6876"   # secondary-400 (red text on dark, as on the site)
ORANGE_500 = "#F97316"  # accent-500
NAVY_100 = "#C5D0E6"  # primary-100

TARGETS = {
    "ios-6.9": (1320, 2868),
    "android": (1080, 1920),
}
SCREEN_ASPECT = 1320 / 2868  # width / height of the app-screen area


def rgb(h: str) -> np.ndarray:
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32)


# --------------------------------------------------------------------------- fonts
def find_font(names: list[str], override: str | None = None) -> str:
    if override:
        return override
    dirs = [HERE / "fonts", Path.home() / "Library/Fonts", Path("/Library/Fonts"),
            Path("/usr/share/fonts"), Path("/usr/local/share/fonts")]
    for name in names:
        for d in dirs:
            if not d.exists():
                continue
            hits = list(d.rglob(name))
            if hits:
                return str(hits[0])
    fallback = "/System/Library/Fonts/Supplemental/Arial Bold.ttf"
    if os.path.exists(fallback):
        print(f"warning: {names[0]} not found, falling back to Arial Bold", file=sys.stderr)
        return fallback
    raise SystemExit(f"font not found: {names}; pass --font /path/to/Inter-Bold.ttf")


def font_bold(override=None):
    return find_font(["Inter-Bold.ttf", "Inter_18pt-Bold.ttf", "Inter-Bold.otf"], override)


def font_regular(override=None):
    return find_font(["Inter-Regular.ttf", "Inter_18pt-Regular.ttf", "Inter-Regular.otf"], override)


# --------------------------------------------------------------------------- background
def brand_background(w: int, h: int, grid: bool = True, glows: bool = True) -> Image.Image:
    """Navy diagonal gradient + faint grid + soft orange/blue glows (og-image style)."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    s = float(max(w, h))
    t = np.clip((x / w) * 0.35 + (y / h) * 0.65, 0, 1)[..., None]
    img = rgb(NAVY_500) * (1 - t) + rgb(NAVY_900) * t
    if glows:
        def glow(cx, cy, r, color, strength):
            d = np.sqrt((x - cx) ** 2 + (y - cy) ** 2) / r
            a = (np.clip(1 - d, 0, 1) ** 2 * strength)[..., None]
            return a, rgb(color)
        for cx, cy, r, c, k in [(w * 0.92, h * 0.02, s * 0.55, ORANGE_500, 0.22),
                                (w * 0.02, h * 0.98, s * 0.50, "#3B6FD8", 0.20)]:
            a, col = glow(cx, cy, r, c, k)
            img = img * (1 - a) + col * a
    if grid:
        step = max(24, int(round(s / 40)))
        g = np.zeros((h, w), np.float32)
        g[::step, :] = 1
        g[:, ::step] = 1
        img = img * (1 - 0.035 * g[..., None]) + 255 * 0.035 * g[..., None]
    return Image.fromarray(np.clip(img + 0.5, 0, 255).astype(np.uint8), "RGB")


# --------------------------------------------------------------------------- caption
def _tokens(text: str):
    """Split '*x*' highlighted runs -> list of (word, highlighted) incl. '\n' markers."""
    out, hl = [], False
    for line_i, line in enumerate(text.replace("\\n", "\n").split("\n")):
        if line_i:
            out.append(("\n", False))
        buf = ""
        for ch in line:
            if ch == "*":
                if buf:
                    out += [(wd, hl) for wd in buf.split(" ") if wd]
                buf, hl = "", not hl
            elif ch == " ":
                if buf:
                    out.append((buf, hl))
                buf = ""
            else:
                buf += ch
        if buf:
            out.append((buf, hl))
    return out


def _layout(tokens, font, max_w):
    lines, cur, cur_w = [], [], 0.0
    space = font.getlength(" ")
    for word, hl in tokens:
        if word == "\n":
            lines.append(cur)
            cur, cur_w = [], 0.0
            continue
        ww = font.getlength(word)
        add = ww + (space if cur else 0)
        if cur and cur_w + add > max_w:
            lines.append(cur)
            cur, cur_w = [(word, hl)], ww
        else:
            cur.append((word, hl))
            cur_w += add
    if cur:
        lines.append(cur)
    widest = max((sum(font.getlength(w) for w, _ in ln) + space * (len(ln) - 1)) for ln in lines) if lines else 0
    return lines, widest


def draw_caption(img: Image.Image, text: str, box, font_path: str, max_size: int,
                 color=(255, 255, 255), hl_color=RED_400, max_lines: int = 3):
    """Fit the caption into box=(x0,y0,x1,y1): largest size <= max_size, centered."""
    x0, y0, x1, y1 = box
    tokens = _tokens(text)
    size = max_size
    while size > 12:
        font = ImageFont.truetype(font_path, size)
        lines, widest = _layout(tokens, font, x1 - x0)
        lh = size * 1.18
        if len(lines) <= max_lines and widest <= x1 - x0 and lh * len(lines) <= y1 - y0:
            break
        size -= 2
    d = ImageDraw.Draw(img)
    space = font.getlength(" ")
    total_h = lh * len(lines)
    y = y0 + (y1 - y0 - total_h) / 2
    hl = tuple(int(v) for v in rgb(hl_color)) if isinstance(hl_color, str) else hl_color
    for ln in lines:
        lw = sum(font.getlength(w) for w, _ in ln) + space * (len(ln) - 1)
        x = x0 + (x1 - x0 - lw) / 2
        for w, is_hl in ln:
            d.text((x, y + lh / 2), w, font=font, fill=hl if is_hl else color, anchor="lm")
            x += font.getlength(w) + space
        y += lh


# --------------------------------------------------------------------------- device
def layout_for(w: int, h: int) -> dict:
    """Geometry of caption box and phone screen for a canvas size."""
    portrait_tall = h / w > 2.0
    cap_top, cap_bot = (0.055, 0.205) if portrait_tall else (0.05, 0.215)
    screen_h = h * (0.705 if portrait_tall else 0.70)
    screen_w = screen_h * SCREEN_ASPECT
    sx0 = (w - screen_w) / 2
    sy0 = h * (0.245 if portrait_tall else 0.255)
    bezel = screen_w * 0.032
    return {
        "caption": (w * 0.08, h * cap_top, w * 0.92, h * cap_bot),
        "screen": (sx0, sy0, sx0 + screen_w, sy0 + screen_h),
        "screen_radius": screen_w * 0.115,
        "bezel": bezel,
        "caption_size": int(w * 0.085),
    }


def _rrect_mask(size, box, radius, ss=4):
    W, H = size
    m = Image.new("L", (W * ss, H * ss), 0)
    ImageDraw.Draw(m).rounded_rectangle([v * ss for v in box], radius=radius * ss, fill=255)
    return m.resize((W, H), Image.LANCZOS)


def compose(w: int, h: int, shot: Image.Image | None, caption: str | None,
            font_path: str | None = None, template: bool = False) -> Image.Image:
    """Render one store image. template=True -> RGBA with a transparent screen hole."""
    L = layout_for(w, h)
    canvas = brand_background(w, h).convert("RGBA")
    sx0, sy0, sx1, sy1 = L["screen"]
    b, r = L["bezel"], L["screen_radius"]
    body = (sx0 - b, sy0 - b, sx1 + b, sy1 + b)

    # soft shadow
    sh = _rrect_mask((w, h), (body[0], body[1] + b * 1.5, body[2], body[3] + b * 1.5), r + b)
    sh = sh.filter(ImageFilter.GaussianBlur(w * 0.03))
    shadow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    shadow.putalpha(sh.point(lambda v: int(v * 0.55)))
    canvas = Image.alpha_composite(canvas, shadow)

    # bezel: dark body + thin light rim
    rim = Image.new("RGBA", (w, h), (120, 135, 170, 255))
    canvas.paste(rim, (0, 0), _rrect_mask((w, h), body, r + b))
    inner = (body[0] + 3, body[1] + 3, body[2] - 3, body[3] - 3)
    canvas.paste(Image.new("RGBA", (w, h), (8, 11, 20, 255)), (0, 0), _rrect_mask((w, h), inner, r + b - 3))

    screen_mask = _rrect_mask((w, h), L["screen"], r)
    if shot is not None:
        sw, shh = int(round(sx1 - sx0)), int(round(sy1 - sy0))
        src = shot.convert("RGB")
        scale = max(sw / src.width, shh / src.height)  # cover
        rs = src.resize((max(sw, round(src.width * scale)), max(shh, round(src.height * scale))), Image.LANCZOS)
        cx, cy = (rs.width - sw) // 2, (rs.height - shh) // 2
        rs = rs.crop((cx, cy, cx + sw, cy + shh))
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        layer.paste(rs, (int(round(sx0)), int(round(sy0))))
        canvas.paste(layer, (0, 0), screen_mask)
    elif template:
        a = np.asarray(canvas).copy()
        a[..., 3] = (a[..., 3].astype(np.float32) * (1 - np.asarray(screen_mask, np.float32) / 255)).astype(np.uint8)
        canvas = Image.fromarray(a, "RGBA")

    if caption:
        draw_caption(canvas, caption, L["caption"], font_path or font_bold(), L["caption_size"])
    elif template:  # dashed guide showing the caption area
        d = ImageDraw.Draw(canvas)
        x0, y0, x1, y1 = L["caption"]
        dash = max(10, int(w * 0.012))
        for xx in np.arange(x0, x1, dash * 2):
            d.line([(xx, y0), (min(xx + dash, x1), y0)], fill=(255, 255, 255, 90), width=3)
            d.line([(xx, y1), (min(xx + dash, x1), y1)], fill=(255, 255, 255, 90), width=3)
        for yy in np.arange(y0, y1, dash * 2):
            d.line([(x0, yy), (x0, min(yy + dash, y1))], fill=(255, 255, 255, 90), width=3)
            d.line([(x1, yy), (x1, min(yy + dash, y1))], fill=(255, 255, 255, 90), width=3)
        f = ImageFont.truetype(font_regular(), int(w * 0.03))
        d.text(((x0 + x1) / 2, (y0 + y1) / 2), "CAPTION AREA", font=f, fill=(255, 255, 255, 120), anchor="mm")
    return canvas if template else canvas.convert("RGB")


# --------------------------------------------------------------------------- CLI
def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--shot", help="raw screenshot (PNG/JPG)")
    p.add_argument("--caption", help="caption text; *word* = highlight, \\n = line break")
    p.add_argument("--lang", default="az", choices=["az", "ru", "en"])
    p.add_argument("--manifest", help="JSON list of {shot, caption:{az,ru,en}}")
    p.add_argument("--out", default="store-screenshots")
    p.add_argument("--targets", default="ios-6.9,android", help="comma list of: " + ",".join(TARGETS))
    p.add_argument("--font", help="path to a bold TTF with Latin-ext + Cyrillic (default Inter Bold)")
    a = p.parse_args(argv)

    font = font_bold(a.font)
    jobs = []
    if a.manifest:
        base = Path(a.manifest).resolve().parent
        for item in json.loads(Path(a.manifest).read_text(encoding="utf-8")):
            shot = Path(item["shot"])
            shot = shot if shot.is_absolute() else base / shot
            for lang, cap in item["caption"].items():
                jobs.append((shot, lang, cap))
    elif a.shot and a.caption:
        jobs.append((Path(a.shot), a.lang, a.caption))
    else:
        p.error("give --shot and --caption, or --manifest")

    targets = [t.strip() for t in a.targets.split(",") if t.strip()]
    for t in targets:
        if t not in TARGETS:
            p.error(f"unknown target {t}")
    for shot, lang, cap in jobs:
        img = Image.open(shot)
        for t in targets:
            w, h = TARGETS[t]
            out = Path(a.out) / lang / t / (shot.stem + ".png")
            out.parent.mkdir(parents=True, exist_ok=True)
            compose(w, h, img, cap, font).save(out, optimize=True)
            print(out)


if __name__ == "__main__":
    main()
