#!/usr/bin/env python3
"""Erzeugt die Bilder des Plymouth-Themes "fotobox" (Start-/Neustart-/Ausschaltbildschirm).

Läuft auf dem Pi (Pillow + Nunito Sans sind dort installiert), aufgerufen von deploy.sh:
    python3 make-images.py ZIELORDNER [SUPPORTDATEI]
SUPPORTDATEI (optional, nur auf der Box, z. B. /etc/fotobox-support): ihre Zeilen erscheinen
klein unten rechts, z. B. Ansprechpartner und Telefonnummer. Sie liegt bewusst nicht im
(öffentlichen) Repo, daher auch keine fertigen PNGs im Repo.
Das Kiosk-Menü (assets/js/kioskmenu.js) zeigt shutdown.png/reboot.png direkt nach dem
Bestätigen als Vollbild, bis Plymouth übernimmt.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 800
BG = (20, 20, 20)
FG = (255, 255, 255)
SUB = (170, 170, 170)
FONT = "/usr/share/fonts/truetype/nunito-sans/NunitoSans-VariableFont_YTLC,opsz,wdth,wght.ttf"


def font(size, weight):
    f = ImageFont.truetype(FONT, size)
    f.set_variation_by_name(weight)
    return f


def camera(d, cx, cy, s):
    """Kamera-Symbol als Umriss, Mittelpunkt (cx, cy), Breite s."""
    w, h, lw = s, s * 0.68, max(4, s // 22)
    top = cy - h / 2 + s * 0.08
    d.rounded_rectangle((cx - w / 2, top, cx + w / 2, cy + h / 2), radius=s * 0.12, outline=FG, width=lw)
    # Sucherbuckel oben
    d.rounded_rectangle((cx - w * 0.2, top - s * 0.12, cx + w * 0.2, top + lw), radius=s * 0.05, outline=FG, width=lw)
    d.rectangle((cx - w * 0.2 + lw, top - lw, cx + w * 0.2 - lw, top + lw * 2), fill=BG)
    r = s * 0.2
    mid = (top + cy + h / 2) / 2
    d.ellipse((cx - r, mid - r, cx + r, mid + r), outline=FG, width=lw)
    d.ellipse((cx + w * 0.3, top + s * 0.08, cx + w * 0.3 + lw * 1.6, top + s * 0.08 + lw * 1.6), fill=FG)


def screen(path, title, subtitle, support):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    camera(d, W / 2, 250, 170)
    d.text((W / 2, 440), title, font=font(84, "Bold"), fill=FG, anchor="mm")
    d.text((W / 2, 520), subtitle, font=font(40, "Regular"), fill=SUB, anchor="mm")
    if support:
        d.multiline_text(
            (W - 36, H - 30), "\n".join(support), font=font(26, "Regular"), fill=SUB, anchor="rd", align="right", spacing=6
        )
    img.save(path, optimize=True)


def dot(path, size=24):
    # 4-fach überabgetastet für weiche Kanten
    big = Image.new("RGBA", (size * 4, size * 4), (0, 0, 0, 0))
    ImageDraw.Draw(big).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=FG + (255,))
    big.resize((size, size), Image.LANCZOS).save(path, optimize=True)


out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
support = []
if len(sys.argv) > 2 and Path(sys.argv[2]).is_file():
    support = [line.strip() for line in Path(sys.argv[2]).read_text(encoding="utf-8").splitlines() if line.strip()]
screen(out / "boot.png", "Fotobox startet", "bitte einen Moment warten", support)
screen(out / "shutdown.png", "Fotobox wird ausgeschaltet", "Strom erst trennen, wenn das Display dunkel ist", support)
screen(out / "reboot.png", "Fotobox startet neu", "bitte einen Moment warten", support)
dot(out / "dot.png")
