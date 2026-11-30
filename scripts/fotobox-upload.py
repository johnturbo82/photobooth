#!/usr/bin/env python3
"""Lädt neue Fotos der Fotobox auf den Server (fotobox.schoettner.dev).

Läuft als systemd-Dienst fotobox-upload (installiert von deploy.sh). Schaut alle paar Sekunden
in data/images/, lädt jedes noch nicht hochgeladene JPG per POST /api/upload hoch und merkt
sich erfolgreiche Uploads in $STATE_DIRECTORY/uploaded.txt. Ohne Internet wird es einfach
später erneut versucht.

Die Foto-ID ist HMAC-SHA256(FOTOBOX_ID_SECRET, Dateiname), die ersten 24 Hex-Zeichen. Dieselbe
ID berechnet api/qrcode.php für den QR-Code, deshalb kann der QR-Code schon vor dem Upload
angezeigt werden (die Seite auf dem Server wartet, bis das Bild da ist).

Konfiguration: /etc/fotobox-upload.env
  FOTOBOX_UPLOAD_URL=https://fotobox.schoettner.dev
  FOTOBOX_UPLOAD_TOKEN=...
  FOTOBOX_ID_SECRET=...
Beim allerersten Start werden vorhandene Bilder als erledigt markiert (alte Testfotos).
"""

import hashlib
import hmac
import os
import subprocess
import sys
import time
from pathlib import Path

IMAGES = Path(os.environ.get("FOTOBOX_IMAGES", "/var/www/html/data/images"))
STATE = Path(os.environ.get("STATE_DIRECTORY", "/var/lib/fotobox-upload")) / "uploaded.txt"
URL = os.environ["FOTOBOX_UPLOAD_URL"].rstrip("/")
TOKEN = os.environ["FOTOBOX_UPLOAD_TOKEN"]
SECRET = os.environ["FOTOBOX_ID_SECRET"].encode()
INTERVAL = 2
RETRY_AFTER = 30


def photo_id(filename: str) -> str:
    return hmac.new(SECRET, filename.encode(), hashlib.sha256).hexdigest()[:24]


def log(msg: str) -> None:
    print(msg, flush=True)


def upload(path: Path) -> bool | None:
    """True = hochgeladen, False = später erneut versuchen, None = vom Server dauerhaft abgelehnt."""
    # curl statt urllib: streamt große Dateien und bringt Timeouts mit
    result = subprocess.run(
        [
            "curl", "-sS", "--max-time", "120", "--connect-timeout", "10", "-w", "\n%{http_code}",
            "-H", f"Authorization: Bearer {TOKEN}",
            "--form-string", f"id={photo_id(path.name)}",
            "--form-string", f"filename={path.name}",
            "-F", f"file=@{path};type=image/jpeg",
            f"{URL}/api/upload",
        ],
        capture_output=True,
        text=True,
    )
    body, _, status = result.stdout.rpartition("\n")
    if result.returncode == 0 and status.startswith("2"):
        log(f"hochgeladen: {path.name} -> {URL}/p/{photo_id(path.name)}")
        return True
    if result.returncode == 0 and status in ("400", "413"):
        # kaputtes oder zu großes Bild: erneut versuchen bringt nichts
        log(f"vom Server abgelehnt ({status}), wird übersprungen: {path.name}: {body.strip()[:200]}")
        return None
    log(f"Upload fehlgeschlagen ({path.name}): HTTP {status or '-'} {(result.stderr or body).strip()[:200]}")
    return False


def main() -> int:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    if not STATE.exists():
        existing = sorted(p.name for p in IMAGES.glob("*.jpg"))
        STATE.write_text("".join(f"{name}\n" for name in existing))
        log(f"Erster Start: {len(existing)} vorhandene Bilder als erledigt markiert")
    done = set(STATE.read_text().split())
    failed_at: dict[str, float] = {}

    log(f"Beobachte {IMAGES}, Ziel {URL}")
    while True:
        try:
            pending = sorted(
                (p for p in IMAGES.glob("*.jpg") if p.name not in done),
                key=lambda p: p.stat().st_mtime,
                reverse=True,  # neueste zuerst: die Gäste warten auf ihr gerade gemachtes Foto
            )
        except OSError as e:
            log(f"Kann {IMAGES} nicht lesen: {e}")
            pending = []
        for path in pending:
            if time.time() - failed_at.get(path.name, 0) < RETRY_AFTER:
                continue
            # Datei muss fertig geschrieben sein; leere Dateien (fehlgeschlagene Aufnahmen) nie
            stat = path.stat()
            if time.time() - stat.st_mtime < 1 or (stat.st_size == 0 and time.time() - stat.st_mtime < 60):
                continue
            if stat.st_size == 0:
                log(f"leere Datei, wird übersprungen: {path.name}")
                ok = None
            else:
                ok = upload(path)
            if ok is not False:
                done.add(path.name)
                failed_at.pop(path.name, None)
                with STATE.open("a") as f:
                    f.write(path.name + "\n")
            else:
                failed_at[path.name] = time.time()
                break  # vermutlich kein Netz: nicht alle anderen auch gleich probieren
        time.sleep(INTERVAL)


if __name__ == "__main__":
    sys.exit(main())
