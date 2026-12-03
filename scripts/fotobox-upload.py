#!/usr/bin/env python3
"""Lädt neue Fotos der Fotobox auf den Server (fotobox.schoettner.dev).

Läuft als systemd-Dienst fotobox-upload (installiert von deploy.sh). Schaut alle paar Sekunden
in data/images/ (JPEGs) und /var/lib/fotobox/raw/ (CR2 bei "RAW + JPEG", von cameracontrol.py
abgelegt als <jpeg-name>.CR2), lädt alles noch nicht Hochgeladene hoch (JPEGs zuerst, die Gäste
warten darauf) und merkt sich Erledigtes in $STATE_DIRECTORY/uploaded.txt (RAWs als "raw:<name>").
Ohne Internet wird es einfach später erneut versucht.

Den Fortschritt schreibt er nach $STATE_DIRECTORY/status.json; das Kiosk-Menü zeigt ihn an
(api/upload-status.php).

Theme: Der Server zeigt ein Album im Stil der Fotobox beim ersten Foto. Deshalb hält ein eigener
Thread zu jedem neuen JPEG sofort (nicht erst beim Upload, der bei Netzausfall Stunden später
kommen kann) das gerade eingestellte Theme fest: ui.style und die Texte der Startseite
($STATE_DIRECTORY/themes.json). Es geht mit der Aufnahmezeit (mtime) beim Upload mit.

Die Foto-ID ist HMAC-SHA256(FOTOBOX_ID_SECRET, JPEG-Dateiname), die ersten 24 Hex-Zeichen. Dieselbe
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
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path

IMAGES = Path(os.environ.get("FOTOBOX_IMAGES", "/var/www/html/data/images"))
RAWS = Path(os.environ.get("FOTOBOX_RAWS", "/var/lib/fotobox/raw"))
STATE_DIR = Path(os.environ.get("STATE_DIRECTORY", "/var/lib/fotobox-upload"))
STATE = STATE_DIR / "uploaded.txt"
STATUS = STATE_DIR / "status.json"
THEMES = STATE_DIR / "themes.json"
WEBROOT = Path(os.environ.get("FOTOBOX_WEBROOT", "/var/www/html"))
URL = os.environ["FOTOBOX_UPLOAD_URL"].rstrip("/")
TOKEN = os.environ["FOTOBOX_UPLOAD_TOKEN"]
SECRET = os.environ["FOTOBOX_ID_SECRET"].encode()
INTERVAL = 2
RETRY_AFTER = 30


def photo_id(jpeg_name: str) -> str:
    return hmac.new(SECRET, jpeg_name.encode(), hashlib.sha256).hexdigest()[:24]


def log(msg: str) -> None:
    print(msg, flush=True)


class Item:
    """Eine hochzuladende Datei: JPEG (key = Dateiname) oder RAW (key = "raw:<Dateiname>")."""

    def __init__(self, path: Path, raw: bool):
        self.path = path
        self.raw = raw
        self.key = ("raw:" if raw else "") + path.name
        self.jpeg_name = path.stem + ".jpg" if raw else path.name


def upload(item: Item, themes: "Themes") -> bool | None:
    """True = hochgeladen, False = später erneut versuchen, None = vom Server dauerhaft abgelehnt."""
    pid = photo_id(item.jpeg_name)
    extra = []
    if item.raw:
        endpoint, mime = "upload-raw", "image/x-canon-cr2"
    else:
        endpoint, mime = "upload", "image/jpeg"
        themes.remember([item.path])  # falls der Theme-Thread das Foto noch nicht gesehen hat
        snapshot = themes.get(item.path.name)
        if snapshot:
            extra = ["--form-string", f"theme={json.dumps(snapshot['theme'])}",
                     "--form-string", f"taken={snapshot['taken']}"]
    # curl statt urllib: streamt große Dateien und bringt Timeouts mit
    result = subprocess.run(
        [
            "curl", "-sS", "--max-time", "600", "--connect-timeout", "10", "-w", "\n%{http_code}",
            "-H", f"Authorization: Bearer {TOKEN}",
            "--form-string", f"id={pid}",
            "--form-string", f"filename={item.path.name}",
            *extra,
            "-F", f"file=@{item.path};type={mime}",
            f"{URL}/api/{endpoint}",
        ],
        capture_output=True,
        text=True,
    )
    body, _, status = result.stdout.rpartition("\n")
    if result.returncode == 0 and status.startswith("2"):
        log(f"hochgeladen: {item.path.name} -> {URL}/p/{pid}")
        return True
    if result.returncode == 0 and status in ("400", "413"):
        # kaputtes oder zu großes Bild: erneut versuchen bringt nichts
        log(f"vom Server abgelehnt ({status}), wird übersprungen: {item.path.name}: {body.strip()[:200]}")
        return None
    # 404 bei RAW: das JPEG ist noch nicht auf dem Server → später erneut
    log(f"Upload fehlgeschlagen ({item.path.name}): HTTP {status or '-'} {(result.stderr or body).strip()[:200]}")
    return False


# Theme der Fotobox aus der Photobooth-Konfiguration; die Texte stehen dort als HTML
THEME_PHP = r"""
require "lib/boot.php";
$t = fn ($v) => trim(html_entity_decode(strip_tags((string) $v), ENT_QUOTES | ENT_HTML5, "UTF-8"));
$e = $config["event"];
$s = $config["start_screen"];
echo json_encode([
    "style" => (string) ($config["ui"]["style"] ?? ""),
    "title" => !empty($s["title_visible"]) ? $t($s["title"]) : "",
    "subtitle" => !empty($s["subtitle_visible"]) ? $t($s["subtitle"]) : "",
    "headline" => !empty($e["enabled"]) ? $t($e["textLeft"]) : "",
    "symbol" => !empty($e["enabled"]) ? (string) $e["symbol"] : "",
    "headline_right" => !empty($e["enabled"]) ? $t($e["textRight"]) : "",
]);
"""


def current_theme() -> dict | None:
    try:
        result = subprocess.run(["php", "-r", THEME_PHP], cwd=WEBROOT, capture_output=True, text=True, timeout=20)
        theme = json.loads(result.stdout)
        return theme if isinstance(theme, dict) and theme.get("style") else None
    except (OSError, ValueError, subprocess.TimeoutExpired) as e:
        log(f"Theme nicht lesbar: {e}")
        return None


class Themes:
    """Theme + Aufnahmezeit je JPEG-Name, bis das JPEG hochgeladen ist."""

    def __init__(self):
        self.lock = threading.Lock()
        try:
            self.data = json.loads(THEMES.read_text())
        except (OSError, ValueError):
            self.data = {}

    def _save(self) -> None:
        tmp = THEMES.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data))
        tmp.replace(THEMES)

    def get(self, name: str) -> dict | None:
        with self.lock:
            return self.data.get(name)

    def remember(self, paths: list[Path]) -> None:
        """Für noch nicht erfasste JPEGs das aktuelle Theme festhalten."""
        with self.lock:
            paths = [p for p in paths if p.name not in self.data]
        if not paths:
            return
        theme = current_theme()
        if theme is None:
            return
        with self.lock:
            for p in paths:
                try:
                    self.data.setdefault(p.name, {"theme": theme, "taken": p.stat().st_mtime})
                except OSError:
                    pass
            self._save()

    def forget(self, names) -> None:
        with self.lock:
            changed = False
            for name in names:
                changed |= self.data.pop(name, None) is not None
            if changed:
                self._save()


def watch_themes(themes: Themes, done: set[str]) -> None:
    """Läuft neben den Uploads, damit auch Fotos während eines langen (RAW-)Uploads sofort ihr
    Theme bekommen."""
    while True:
        try:
            themes.remember([p for p in IMAGES.glob("*.jpg") if p.name not in done])
        except Exception as e:  # der Upload soll davon nie abhängen
            log(f"Theme-Erfassung: {e}")
        time.sleep(INTERVAL)


def pending_items(done: set[str]) -> list[Item]:
    def newest_first(paths):
        return sorted(paths, key=lambda p: p.stat().st_mtime, reverse=True)

    items = [Item(p, False) for p in newest_first(IMAGES.glob("*.jpg")) if p.name not in done]
    if RAWS.is_dir():
        items += [
            Item(p, True) for p in newest_first(RAWS.glob("*.CR2")) if "raw:" + p.name not in done
        ]
    return items


class Status:
    """Fortschritt für das Kiosk-Menü: Bytes dieser Upload-Runde erledigt vs. noch offen."""

    def __init__(self):
        self.batch_done = 0
        self.last_error = ""
        self.online = True

    def write(self, items: list[Item], current: Item | None) -> None:
        sizes = []
        for item in items:
            try:
                sizes.append(item.path.stat().st_size)
            except OSError:
                pass
        pending = sum(sizes)
        if not items:
            self.batch_done = 0
        total = self.batch_done + pending
        data = {
            "updated": int(time.time()),
            "pending_files": len(items),
            "pending_raw": sum(1 for i in items if i.raw),
            "pending_bytes": pending,
            "done_bytes": self.batch_done,
            "progress": round(self.batch_done / total, 3) if total else 1.0,
            "current": current.path.name if current else None,
            "online": self.online,
            "last_error": self.last_error,
        }
        tmp = STATUS.with_suffix(".tmp")
        tmp.write_text(json.dumps(data))
        tmp.replace(STATUS)


def main() -> int:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    if not STATE.exists():
        existing = sorted(p.name for p in IMAGES.glob("*.jpg"))
        STATE.write_text("".join(f"{name}\n" for name in existing))
        log(f"Erster Start: {len(existing)} vorhandene Bilder als erledigt markiert")
    done = set(STATE.read_text().split("\n"))
    failed_at: dict[str, float] = {}
    status = Status()
    themes = Themes()
    themes.forget([name for name in list(themes.data) if name in done])
    threading.Thread(target=watch_themes, args=(themes, done), name="themes", daemon=True).start()

    log(f"Beobachte {IMAGES} und {RAWS}, Ziel {URL}")
    while True:
        try:
            items = pending_items(done)
        except OSError as e:
            log(f"Kann Bilder nicht lesen: {e}")
            items = []
        status.write(items, None)
        for item in list(items):
            if time.time() - failed_at.get(item.key, 0) < RETRY_AFTER:
                continue
            try:
                stat = item.path.stat()
            except OSError:
                continue
            # Datei muss fertig geschrieben sein; leere Dateien (fehlgeschlagene Aufnahmen) nie
            if time.time() - stat.st_mtime < 1 or (stat.st_size == 0 and time.time() - stat.st_mtime < 60):
                continue
            status.write(items, item)
            if stat.st_size == 0:
                log(f"leere Datei, wird übersprungen: {item.path.name}")
                ok = None
            else:
                ok = upload(item, themes)
            if ok is not False:
                done.add(item.key)
                if not item.raw:
                    themes.forget([item.path.name])
                failed_at.pop(item.key, None)
                with STATE.open("a") as f:
                    f.write(item.key + "\n")
                status.batch_done += stat.st_size
                status.online = True
                status.last_error = ""
                items.remove(item)
                status.write(items, None)
            else:
                failed_at[item.key] = time.time()
                status.online = False
                status.last_error = f"Upload von {item.path.name} fehlgeschlagen, neuer Versuch in {RETRY_AFTER} s"
                status.write(items, None)
                if not item.raw:
                    break  # vermutlich kein Netz: nicht alle anderen auch gleich probieren
        time.sleep(INTERVAL)


if __name__ == "__main__":
    sys.exit(main())
