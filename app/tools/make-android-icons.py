"""Draws the Android app's launcher icons and splash screens from the web
client's own icons (web/dist-m1: icon-512.png, icon-maskable-512.png), into
app/mobile/android/app/src/main/res/. Needs Pillow.

    python app/tools/make-android-icons.py [WEB_DIR]

WEB_DIR defaults to app/build/web (app/tools/stage-web.mjs). Run it again when
the web icons change; its outputs are committed.

- Adaptive icon (Android 8+): the maskable icon, full bleed, as the foreground
  (108 dp; launchers show the middle 72 dp, inside the maskable safe zone).
- Legacy icons: icon-512.png (square, rounded corners), and a circle cut from
  the maskable icon for ic_launcher_round.
- Splash: icon-512.png in the middle of the page's background colour.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
WEB = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent / "build" / "web"
RES = HERE.parent / "mobile" / "android" / "app" / "src" / "main" / "res"
BG = (0x11, 0x11, 0x11)  # the page's background_color (web/dist-m1/manifest.json)

DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}

icon = Image.open(WEB / "icon-512.png").convert("RGBA")
mask = Image.open(WEB / "icon-maskable-512.png").convert("RGBA")


def resized(im, px):
    return im.resize((px, px), Image.LANCZOS)


def circle(im, px):
    big = resized(im, px * 4)
    m = Image.new("L", big.size, 0)
    ImageDraw.Draw(m).ellipse((0, 0, big.size[0] - 1, big.size[1] - 1), fill=255)
    out = Image.new("RGBA", big.size, (0, 0, 0, 0))
    out.paste(big, (0, 0), m)
    return out.resize((px, px), Image.LANCZOS)


for name, k in DENSITIES.items():
    d = RES / f"mipmap-{name}"
    d.mkdir(parents=True, exist_ok=True)
    resized(icon, round(48 * k)).save(d / "ic_launcher.png")
    circle(mask, round(48 * k)).save(d / "ic_launcher_round.png")
    resized(mask, round(108 * k)).save(d / "ic_launcher_foreground.png")

# Splash screens: the template's sizes, kept.
for f in sorted(RES.glob("drawable*/splash.png")):
    w, h = Image.open(f).size
    page = Image.new("RGB", (w, h), BG)
    side = round(min(w, h) * 0.35)
    logo = resized(icon, side)
    page.paste(logo, ((w - side) // 2, (h - side) // 2), logo)
    page.save(f)

print(f"make-android-icons: {WEB} -> {RES}")
