#!/usr/bin/env python3
"""Generate every FutureUp Academy mobile brand asset from vector sources.

  python3 design/mobile/generate_assets.py

Sources (read-only):
  apps/web/public/favicon.svg   -> the "F + up-arrow" mark (geometry below)
  apps/web/public/images/logo.png -> wordmark for the feature graphic (only downscaled)
  Arial Bold (macOS system font) -> the "F" glyph outline, as in favicon.svg
  Inter Bold / Regular            -> taglines and captions (site body font)

Everything is drawn from polygons with 8x supersampling; no raster is upscaled.
Writes design/mobile/assets/*, design/mobile/store/*, design/mobile/preview.png.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from fontTools.ttLib import TTFont
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE))
import make_store_screenshots as mss  # noqa: E402

ASSETS = HERE / "assets"
STORE = HERE / "store"

# ---------------------------------------------------------------- brand colors
NAVY_500 = "#1B2A4A"   # primary-500
NAVY_900 = "#0B1224"   # primary-900 = splash background
RED_500 = "#CC2030"    # secondary-500 = arrow, notification color
RED_400 = "#EE6876"    # secondary-400 = red text on dark (site dark mode)
WHITE = "#FFFFFF"
GRAY_ON_DARK = "#9BADD3"  # primary-200, "ACADEMY" on dark


def rgb(h):
    return mss.rgb(h)


# ---------------------------------------------------------------- the mark
# favicon.svg (viewBox 0 0 32 32): <text x=8 y=24 font-size=22 Arial bold>F</text>
# + arrow path M22 8 L26 14 L23.5 14 L23.5 24 L20.5 24 L20.5 14 L18 14 Z.
# At large sizes the arrowhead overlaps the F's top bar, so the arrow is moved
# right by ARROW_DX units (gap ~1 unit, i.e. about a third of the stroke width).
ARROW_DX = 1.6


def _f_glyph():
    font = TTFont("/System/Library/Fonts/Supplemental/Arial Bold.ttf")
    gname = font.getBestCmap()[ord("F")]
    glyph = font["glyf"][gname]
    coords, ends, flags = glyph.getCoordinates(font["glyf"])
    assert all(f & 1 for f in flags), "F glyph expected to be straight segments only"
    s = 22 / font["head"].unitsPerEm
    return [(8 + x * s, 24 - y * s) for x, y in coords]


F_POLY = _f_glyph()
ARROW_POLY = [(x + ARROW_DX, y) for x, y in
              [(22, 8), (26, 14), (23.5, 14), (23.5, 24), (20.5, 24), (20.5, 14), (18, 14)]]
_xs = [p[0] for p in F_POLY + ARROW_POLY]
_ys = [p[1] for p in F_POLY + ARROW_POLY]
MARK_BOX = (min(_xs), min(_ys), max(_xs), max(_ys))
MARK_W = MARK_BOX[2] - MARK_BOX[0]
MARK_H = MARK_BOX[3] - MARK_BOX[1]


def mark_polys(cx, cy, width, snap=False):
    """F and arrow polygons in pixels, mark bbox centered at (cx, cy)."""
    s = width / MARK_W
    ox = cx - (MARK_BOX[0] + MARK_W / 2) * s
    oy = cy - (MARK_BOX[1] + MARK_H / 2) * s
    f = [(x * s + ox, y * s + oy) for x, y in F_POLY]
    a = [(x * s + ox, y * s + oy) for x, y in ARROW_POLY]
    if snap:  # grid-fit straight edges for small icons
        f = [(round(x), round(y)) for x, y in f]
        sl, sr = round(a[5][0]), round(a[3][0])
        mid = (sl + sr) / 2
        half = round((a[1][0] - a[6][0]) / 2)
        wing, top, bot = round(a[1][1]), round(a[0][1]), round(a[3][1])
        a = [(mid, top), (mid + half, wing), (sr, wing), (sr, bot), (sl, bot), (sl, wing), (mid - half, wing)]
    return f, a


# ---------------------------------------------------------------- raster helpers
SS = 8


def poly_mask(size, polys, ss=SS):
    W, H = size
    im = Image.new("L", (W * ss, H * ss), 0)
    d = ImageDraw.Draw(im)
    for p in polys:
        d.polygon([(x * ss, y * ss) for x, y in p], fill=255)
    return np.asarray(im.reduce(ss), np.float32) / 255


def ellipse_mask(size, box, ss=SS):
    W, H = size
    im = Image.new("L", (W * ss, H * ss), 0)
    ImageDraw.Draw(im).ellipse([v * ss for v in box], fill=255)
    return np.asarray(im.reduce(ss), np.float32) / 255


def superellipse_mask(n_px, n=5.0, ss=4, frac=1.0):
    N = n_px * ss
    y, x = np.mgrid[0:N, 0:N].astype(np.float32)
    u = ((x + 0.5) / N * 2 - 1) / frac
    v = ((y + 0.5) / N * 2 - 1) / frac
    m = ((np.abs(u) ** n + np.abs(v) ** n) <= 1).astype(np.float32)
    return m.reshape(n_px, ss, n_px, ss).mean(axis=(1, 3))


def rrect_mask(n_px, radius_frac, frac=1.0, ss=4):
    im = Image.new("L", (n_px * ss, n_px * ss), 0)
    inset = n_px * ss * (1 - frac) / 2
    ImageDraw.Draw(im).rounded_rectangle([inset, inset, n_px * ss - inset - 1, n_px * ss - inset - 1],
                                         radius=n_px * ss * frac * radius_frac, fill=255)
    return np.asarray(im.reduce(ss), np.float32) / 255


def navy_gradient(w, h):
    """Diagonal primary-500 (top-left) -> primary-900 (bottom-right)."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    t = np.clip((x / w) * 0.35 + (y / h) * 0.65, 0, 1)[..., None]
    return rgb(NAVY_500) * (1 - t) + rgb(NAVY_900) * t


def over(dst_rgb, dst_a, color, m):
    """Straight-alpha 'over' of a solid color with coverage m onto (rgb, alpha)."""
    m3 = m[..., None]
    out_a = m + dst_a * (1 - m)
    num = color * m3 + dst_rgb * (dst_a * (1 - m))[..., None]
    out_rgb = np.where(out_a[..., None] > 0, num / np.maximum(out_a[..., None], 1e-6), 0)
    return out_rgb, out_a


def to_image(rgb_arr, alpha=None):
    c = np.clip(rgb_arr + 0.5, 0, 255).astype(np.uint8)
    if alpha is None:
        return Image.fromarray(c, "RGB")
    a = np.clip(alpha * 255 + 0.5, 0, 255).astype(np.uint8)
    return Image.fromarray(np.dstack([c, a]), "RGBA")


def draw_mark(size, rgb_arr, alpha, cx, cy, width, f_color, a_color, snap=False):
    f, a = mark_polys(cx, cy, width, snap)
    rgb_arr, alpha = over(rgb_arr, alpha, rgb(f_color), poly_mask(size, [f]))
    rgb_arr, alpha = over(rgb_arr, alpha, rgb(a_color), poly_mask(size, [a]))
    return rgb_arr, alpha


# ---------------------------------------------------------------- assets
ICON_MARK = 0.54        # mark width / icon width (iOS, Play icon)
ADAPTIVE_MARK = 0.37    # mark width / 108dp layer  (= 0.55 of the 72dp viewport)
SPLASH_DISC = 0.60      # disc diameter / canvas  (Android 12 circle = 0.667)
SPLASH_MARK = 0.56      # mark width / disc diameter


def make_icon(n=1024):
    c = navy_gradient(n, n)
    a = np.ones((n, n), np.float32)
    c, a = draw_mark((n, n), c, a, n / 2, n / 2, n * ICON_MARK, WHITE, RED_500)
    return c


def make_adaptive(n=1024):
    zero_c = np.zeros((n, n, 3), np.float32)
    zero_a = np.zeros((n, n), np.float32)
    fg = draw_mark((n, n), zero_c, zero_a, n / 2, n / 2, n * ADAPTIVE_MARK, WHITE, RED_500)
    mono = draw_mark((n, n), zero_c, zero_a, n / 2, n / 2, n * ADAPTIVE_MARK, WHITE, WHITE)
    bg = navy_gradient(n, n)
    return fg, bg, mono


def make_notification(n=96, pad=8):
    c = np.zeros((n, n, 3), np.float32)
    a = np.zeros((n, n), np.float32)
    width = min(n - 2 * pad, (n - 2 * pad) * MARK_W / MARK_H)
    return draw_mark((n, n), c, a, n / 2, n / 2, width, WHITE, WHITE, snap=True)


def make_splash(n=1024):
    c = np.zeros((n, n, 3), np.float32)
    a = np.zeros((n, n), np.float32)
    d = n * SPLASH_DISC
    box = ((n - d) / 2, (n - d) / 2, (n + d) / 2, (n + d) / 2)
    disc = ellipse_mask((n, n), box)
    # disc filled with the icon gradient, thin light rim so it reads on #0B1224
    g = navy_gradient(n, n)
    rim_w = n * 0.006
    inner = ellipse_mask((n, n), (box[0] + rim_w, box[1] + rim_w, box[2] - rim_w, box[3] - rim_w))
    c = np.where(disc[..., None] > 0, rgb("#3A4D78"), c)  # rim
    c = c * (1 - inner[..., None]) + g * inner[..., None]
    a = disc
    return draw_mark((n, n), c, a, n / 2, n / 2, d * SPLASH_MARK, WHITE, RED_500)


def make_favicon(n=48):
    c = np.zeros((n, n, 3), np.float32)
    a = np.zeros((n, n), np.float32)
    disc = ellipse_mask((n, n), (0, 0, n, n))
    c = navy_gradient(n, n)
    a = disc
    return draw_mark((n, n), c, a, n / 2, n / 2, round(n * 0.56), WHITE, RED_500, snap=True)


# ---------------------------------------------------------------- feature graphic
TAGLINES = {
    # headline from the site hero (home.hero.title / titleHighlight), subline = app pitch
    "az": ("Gələcəyini *bizimlə qur*", "Kurslar, testlər və tapşırıqlar — indi telefonunda"),
    "ru": ("Построй будущее *вместе с нами*", "Курсы, тесты и задания — теперь в телефоне"),
    "en": ("Build your future *with us*", "Courses, quizzes and assignments — now on your phone"),
}


def logo_on_dark(width):
    """apps/web logo.png recolored for dark backgrounds, downscaled (never up)."""
    src = Image.open(ROOT / "apps/web/public/images/logo.png").convert("RGBA")
    arr = np.asarray(src).astype(np.float32)
    r, g, b, al = arr[..., 0], arr[..., 1], arr[..., 2], arr[..., 3]
    is_red = (r > b + 40) & (r > g + 40)
    is_gray = (np.abs(r - g) < 18) & (np.abs(g - b) < 18) & ~is_red
    out = np.zeros_like(arr)
    out[..., :3] = rgb(WHITE)                      # "Future" navy -> white
    out[is_red, :3] = rgb(RED_500)                 # "Up" -> secondary-500
    out[is_gray, :3] = rgb(GRAY_ON_DARK)           # "ACADEMY" -> primary-200
    out[..., 3] = al
    img = Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8), "RGBA")
    assert width <= src.width, "logo.png must not be upscaled"
    h = round(src.height * width / src.width)
    return img.resize((width, h), Image.LANCZOS)


def make_feature_graphic(lang):
    W, H = 1024, 500
    img = mss.brand_background(W, H).convert("RGBA")
    logo = logo_on_dark(400)
    y = 78
    img.alpha_composite(logo, ((W - logo.width) // 2, y))
    head, sub = TAGLINES[lang]
    mss.draw_caption(img, head, (110, 268, W - 110, 330), mss.font_bold(), 46, max_lines=1)
    mss.draw_caption(img, sub, (110, 340, W - 110, 380), mss.font_regular(), 26,
                     color=tuple(int(v) for v in rgb("#C5D0E6")), max_lines=1)
    return img.convert("RGB")


# ---------------------------------------------------------------- preview
def checker(w, h, s=12):
    y, x = np.mgrid[0:h, 0:w]
    v = np.where(((x // s) + (y // s)) % 2 == 0, 225, 245).astype(np.uint8)
    return Image.fromarray(np.dstack([v, v, v]), "RGB")


def mock_screen(w=1320, h=2868):
    """Fake app screen used only in preview.png."""
    im = Image.new("RGB", (w, h), (250, 248, 242))
    d = ImageDraw.Draw(im)
    fb = ImageFont.truetype(mss.font_bold(), int(w * 0.06))
    fr = ImageFont.truetype(mss.font_regular(), int(w * 0.035))
    d.rectangle([0, 0, w, int(h * 0.2)], fill=(27, 42, 74))
    d.text((w * 0.07, h * 0.08), "Salam, Aysel 👋".replace(" 👋", ""), font=fb, fill="white")
    d.text((w * 0.07, h * 0.13), "Bugünkü hədəf: 1 dərs", font=fr, fill=(197, 208, 230))
    y = h * 0.24
    for i, (t, p) in enumerate([("Python əsasları", 0.72), ("Veb dizayn", 0.35), ("Data analitika", 0.1)]):
        d.rounded_rectangle([w * 0.06, y, w * 0.94, y + h * 0.15], radius=w * 0.04, fill="white",
                            outline=(229, 231, 235), width=3)
        d.text((w * 0.11, y + h * 0.035), t, font=fr, fill=(27, 42, 74))
        d.rounded_rectangle([w * 0.11, y + h * 0.095, w * 0.89, y + h * 0.105], radius=12, fill=(232, 237, 245))
        d.rounded_rectangle([w * 0.11, y + h * 0.095, w * (0.11 + 0.78 * p), y + h * 0.105], radius=12,
                            fill=(204, 32, 48))
        y += h * 0.18
    d.rectangle([0, h * 0.91, w, h], fill="white")
    return im


def label(d, xy, text, size=22, fill=(30, 30, 40)):
    d.text(xy, text, font=ImageFont.truetype(mss.font_regular(), size), fill=fill)


def preview(files):
    W = 2400
    sheet = Image.new("RGB", (W, 3000), (238, 239, 243))
    d = ImageDraw.Draw(sheet)
    fb = ImageFont.truetype(mss.font_bold(), 34)
    d.text((40, 30), "FutureUp Academy — mobile assets preview", font=fb, fill=(27, 42, 74))

    icon = Image.open(files["icon"]).convert("RGB")
    fg = Image.open(files["fg"]).convert("RGBA")
    bg = Image.open(files["bg"]).convert("RGB")
    mono = Image.open(files["mono"]).convert("RGBA")

    def masked(img, m, size):
        im = img.resize((size, size), Image.LANCZOS)
        mm = Image.fromarray((m * 255).astype(np.uint8), "L")
        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(im, (0, 0), mm)
        return out

    # Row 1: iOS icon raw + masked at sizes
    y = 100
    label(d, (40, y), "icon.png 1024 (raw, opaque)")
    sheet.paste(icon.resize((300, 300), Image.LANCZOS), (40, y + 36))
    x = 380
    label(d, (x, y), "iOS mask: 180 / 120 / 60 px on light & dark wallpaper")
    for wall in [(236, 236, 240), (28, 28, 32)]:
        d.rectangle([x, y + 36, x + 430, y + 336], fill=wall)
        xx = x + 20
        for s in (180, 120, 60):
            sheet.paste(masked(icon, superellipse_mask(s, 5.0), s), (xx, y + 36 + (300 - s) // 2),
                        masked(icon, superellipse_mask(s, 5.0), s))
            xx += s + 20
        x += 450

    # Row 1b: adaptive composites
    comp = bg.copy().convert("RGBA")
    comp.alpha_composite(fg)
    label(d, (1300, y), "Android adaptive: full 108dp layer + safe zone / circle / squircle / rounded")
    full = comp.convert("RGB").resize((240, 240), Image.LANCZOS)
    fd = ImageDraw.Draw(full)
    fd.rectangle([40, 40, 200, 200], outline=(255, 255, 0), width=2)   # 72dp viewport
    r66 = 240 * 66 / 108 / 2
    fd.ellipse([120 - r66, 120 - r66, 120 + r66, 120 + r66], outline=(0, 255, 120), width=2)
    sheet.paste(full, (1300, y + 36))
    # visible viewport = central 72/108
    vp = comp.crop((171, 171, 853, 853))
    xx = 1560
    for m in [superellipse_mask(180, 2.0), superellipse_mask(180, 3.2), rrect_mask(180, 0.22)]:
        mi = masked(vp, m, 180)
        sheet.paste(mi, (xx, y + 36 + 60), mi)
        xx += 200
    label(d, (1300, y + 290), "yellow = 72dp viewport, green = 66dp safe circle", 18, (90, 90, 90))

    # Row 2: layers, monochrome themed, notification, favicon
    y = 470
    items = [("adaptive-foreground", fg), ("adaptive-background", bg.convert("RGBA")),
             ("adaptive-monochrome", mono)]
    x = 40
    for name, im in items:
        label(d, (x, y), name.replace("adaptive-", "adaptive ") , 18)
        ch = checker(240, 240)
        ch.paste(im.resize((240, 240), Image.LANCZOS), (0, 0), im.resize((240, 240), Image.LANCZOS))
        sheet.paste(ch, (x, y + 36))
        x += 270
    # themed icon simulation (Android 13): tint light on dark-tinted bg
    label(d, (x, y), "Themed (Android 13+)")
    for j, (bgc, fgc) in enumerate([((32, 48, 40), (196, 236, 206)), ((228, 232, 246), (40, 56, 110))]):
        circ = Image.new("RGBA", (180, 180), bgc + (255,))
        mono_vp = mono.crop((171, 171, 853, 853)).resize((180, 180), Image.LANCZOS)
        tint = Image.new("RGBA", (180, 180), fgc + (255,))
        circ.paste(tint, (0, 0), mono_vp.split()[3])
        mm = Image.fromarray((superellipse_mask(180, 2.0) * 255).astype(np.uint8), "L")
        sheet.paste(circ, (x + j * 200, y + 66), mm)
    x += 420
    label(d, (x, y), "notification-icon 96 / 24 (status bar)")
    notif = Image.open(files["notif"]).convert("RGBA")
    for j, (bgc, fgc) in enumerate([((20, 20, 24), (255, 255, 255)), ((245, 245, 248), (60, 60, 67))]):
        box = Image.new("RGB", (190, 240), bgc)
        tint = Image.new("RGBA", (96, 96), fgc + (255,))
        tmp = Image.new("RGBA", (96, 96), (0, 0, 0, 0))
        tmp.paste(tint, (0, 0), notif.split()[3])
        box.paste(tmp, (47, 20), tmp)
        sm = tmp.resize((24, 24), Image.LANCZOS)
        box.paste(sm, (83, 150), sm)
        sheet.paste(box, (x + j * 205, y + 36))
    x += 430
    label(d, (x, y), "favicon 48 + 16 in a tab")
    fav = Image.open(files["fav"]).convert("RGBA")
    tab = Image.new("RGB", (250, 240), (222, 225, 230))
    tab.paste(fav, (20, 20), fav)
    tab.paste(fav.resize((96, 96), Image.NEAREST), (90, 20), fav.resize((96, 96), Image.NEAREST))
    f16 = fav.resize((16, 16), Image.LANCZOS)
    ImageDraw.Draw(tab).rounded_rectangle([14, 150, 236, 190], radius=8, fill="white")
    tab.paste(f16, (24, 162), f16)
    label(ImageDraw.Draw(tab), (48, 158), "FutureUp Academy", 16)
    sheet.paste(tab, (x, y + 36))

    # Row 3: splash on dark and light, at 160px width (and 1:1 crop)
    y = 820
    splash = Image.open(files["splash"]).convert("RGBA")
    label(d, (40, y), "splash-icon.png @ imageWidth 160, dark & light bg (phone, 1/2 scale)")
    x = 40
    for bgc in [NAVY_900, "#FFFFFF", "#FAF8F2", "#F2F2F7"]:
        ph = Image.new("RGB", (195, 422), tuple(int(v) for v in rgb(bgc)))
        s = splash.resize((80, 80), Image.LANCZOS)
        ph.paste(s, ((195 - 80) // 2, (422 - 80) // 2), s)
        sheet.paste(ph, (x, y + 36))
        label(d, (x, y + 466), bgc, 18)
        x += 215
    label(d, (x + 20, y), "splash-icon raw (checker = transparent)", 18)
    ch = checker(400, 400)
    s4 = splash.resize((400, 400), Image.LANCZOS)
    ch.paste(s4, (0, 0), s4)
    cd = ImageDraw.Draw(ch)
    r = 400 / 3
    cd.ellipse([200 - r, 200 - r, 200 + r, 200 + r], outline=(0, 170, 90), width=2)
    sheet.paste(ch, (x + 20, y + 36))
    label(d, (x + 20, y + 446), "green = Android 12 splash circle (2/3)", 18, (90, 90, 90))
    x += 480
    label(d, (x, y + 20), "play-store-icon 512 (Play masks it)", 18)
    pi = Image.open(files["play"]).convert("RGBA")
    m = rrect_mask(220, 0.2)
    sheet.paste(masked(pi, m, 220), (x, y + 56), masked(pi, m, 220))

    # Row 4: feature graphics
    y = 1340
    label(d, (40, y), "Google Play feature graphic 1024x500 — az / ru / en (shown 50%)")
    x = 40
    for lang in ("az", "ru", "en"):
        fgimg = Image.open(files["feature_" + lang]).convert("RGB")
        sheet.paste(fgimg.resize((740, 361), Image.LANCZOS), (x, y + 36))
        x += 780

    # Row 5: screenshot frames (templates on checker + composed with mock screen)
    y = 1790
    label(d, (40, y), "Screenshot frames: templates (checker = transparent) and composed examples")
    shot = mock_screen()
    x = 40
    for key, (w, h) in [("frame_ios", (1320, 2868)), ("frame_android", (1080, 1920))]:
        tpl = Image.open(files[key]).convert("RGBA")
        th = 1100
        tw = round(w * th / h)
        ch = checker(tw, th, 16)
        t = tpl.resize((tw, th), Image.LANCZOS)
        ch.paste(t, (0, 0), t)
        sheet.paste(ch, (x, y + 36))
        x += tw + 30
    for (w, h), cap in [((1320, 2868), "Kurslarını *hər yerdə* keç"),
                        ((1080, 1920), "Учись *где угодно*")]:
        im = mss.compose(w, h, shot, cap)
        th = 1100
        tw = round(w * th / h)
        sheet.paste(im.resize((tw, th), Image.LANCZOS), (x, y + 36))
        x += tw + 30
    return sheet


# ---------------------------------------------------------------- main
def main():
    ASSETS.mkdir(parents=True, exist_ok=True)
    STORE.mkdir(parents=True, exist_ok=True)
    files = {}

    def save(img, path, key):
        img.save(path, optimize=True)
        files[key] = path
        print(f"{path.relative_to(HERE)}  {img.size[0]}x{img.size[1]} {img.mode}")

    save(to_image(make_icon(1024)), ASSETS / "icon.png", "icon")
    fg, bg, mono = make_adaptive(1024)
    save(to_image(*fg), ASSETS / "adaptive-foreground.png", "fg")
    save(to_image(bg), ASSETS / "adaptive-background.png", "bg")
    save(to_image(*mono), ASSETS / "adaptive-monochrome.png", "mono")
    save(to_image(*make_notification(96)), ASSETS / "notification-icon.png", "notif")
    save(to_image(*make_splash(1024)), ASSETS / "splash-icon.png", "splash")
    save(to_image(*make_favicon(48)), ASSETS / "favicon.png", "fav")

    play = to_image(make_icon(512)).convert("RGBA")  # Play Console wants 32-bit PNG
    save(play, STORE / "play-store-icon.png", "play")
    for lang in ("az", "ru", "en"):
        save(make_feature_graphic(lang), STORE / f"feature-graphic-{lang}.png", "feature_" + lang)
    save(mss.compose(1320, 2868, None, None, template=True), STORE / "screenshot-frame-iphone-6.9.png", "frame_ios")
    save(mss.compose(1080, 1920, None, None, template=True), STORE / "screenshot-frame-android.png", "frame_android")

    sheet = preview(files)
    sheet.save(HERE / "preview.png", optimize=True)
    print("preview.png", sheet.size)


if __name__ == "__main__":
    main()
