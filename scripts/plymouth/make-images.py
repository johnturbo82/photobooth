#!/usr/bin/env python3
"""Erzeugt die Bilder des Plymouth-Themes "fotobox" (Start-/Neustart-/Ausschaltbildschirm).

Läuft auf dem Pi (Pillow + Nunito Sans sind dort installiert), aufgerufen von deploy.sh:
    python3 make-images.py ZIELORDNER [SUPPORTDATEI [SUPPORT-QR]]
SUPPORTDATEI (optional, nur auf der Box, z. B. /etc/fotobox-support): ihre Zeilen erscheinen
klein unten rechts, z. B. Ansprechpartner und Telefonnummer. SUPPORT-QR (optional, z. B.
/etc/fotobox-support-qr.png) steht als weiße Karte darüber. Beides liegt bewusst nicht im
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


def screen(path, title, subtitle, support, qr):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    # links: Symbol, Titel, Untertitel, linksbündig und vertikal mittig
    x = 96
    camera(d, x + 75, 260, 150)
    d.text((x, 420), title, font=font(64, "Bold"), fill=FG, anchor="ls")
    d.text((x, 478), subtitle, font=font(32, "Regular"), fill=SUB, anchor="ls")
    # rechts unten: QR-Karte, darunter der Support-Kontakt
    bottom = H - 40
    if support:
        txt = "\n".join(support)
        d.multiline_text((W - 48, bottom), txt, font=font(26, "Regular"), fill=SUB, anchor="rd", align="right", spacing=6)
        top = d.multiline_textbbox((W - 48, bottom), txt, font=font(26, "Regular"), anchor="rd", spacing=6)[1]
        bottom = top - 20
    if qr:
        # ganzzahlige Pixel je Modul, sonst werden Module ungleich breit (schlechter scannbar)
        modules = qr_modules(qr)
        size = modules * max(1, round(220 / modules))
        code = qr.convert("RGB").resize((size, size), Image.NEAREST)
        pad = 14
        card = (W - 48 - size - 2 * pad, bottom - size - 2 * pad, W - 48, bottom)
        d.rounded_rectangle(card, radius=18, fill=(255, 255, 255))
        img.paste(code, (card[0] + pad, card[1] + pad))
    img.save(path, optimize=True)


def qr_modules(qr):
    """Anzahl Module je Seite, aus der Breite des Suchmusters oben links (7 Module)."""
    g = qr.convert("L")
    y, x = 0, 0
    while g.getpixel((x, y)) > 127:  # diagonal bis zum ersten dunklen Pixel
        x, y = x + 1, y + 1
    run = 0
    while x + run < g.width and g.getpixel((x + run, y)) <= 127:
        run += 1
    return round(g.width / (run / 7))


def dot(path, size=24):
    # 4-fach überabgetastet für weiche Kanten
    big = Image.new("RGBA", (size * 4, size * 4), (0, 0, 0, 0))
    ImageDraw.Draw(big).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=FG + (255,))
    big.resize((size, size), Image.LANCZOS).save(path, optimize=True)


out = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
support = []
if len(sys.argv) > 2 and Path(sys.argv[2]).is_file():
    support = [line.strip() for line in Path(sys.argv[2]).read_text(encoding="utf-8").splitlines() if line.strip()]
qr = None
if len(sys.argv) > 3 and Path(sys.argv[3]).is_file():
    qr = Image.open(sys.argv[3])
    # weißen Rand des QR-Bilds abschneiden, die Karte bringt ihren eigenen mit
    box = Image.eval(qr.convert("L"), lambda v: 255 - v).getbbox()
    if box:
        qr = qr.crop(box)
screen(out / "boot.png", "Fotobox startet", "bitte einen Moment warten", support, qr)
screen(out / "shutdown.png", "Fotobox wird ausgeschaltet", "Strom erst trennen, wenn das Display dunkel ist", support, qr)
screen(out / "reboot.png", "Fotobox startet neu", "bitte einen Moment warten", support, qr)
dot(out / "dot.png")
