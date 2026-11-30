#!/usr/bin/env bash
# Löscht nach einer Veranstaltung alle Fotos auf der Fotobox und auf der Speicherkarte der Kamera.
# Installiert von deploy.sh als /usr/local/bin/fotobox-wipe (root), aufgerufen von api/wipe.php
# (verstecktes Kiosk-Menü, mit Passwort; www-data per sudo, /etc/sudoers.d/031_www-data-wipe).
# Prüft NICHT selbst, ob alles hochgeladen ist – das macht api/wipe.php.
#
# Gelöscht wird wie beim Zurücksetzen in Photobooth (api/admin.php, remove_media):
#   *.jpg/*.mp4/*.gif in data/{images,keying,print,qrcodes,test,thumbs,tmp}, data/db.txt,
#   der Metadaten-Cache der Galerie, dazu die RAWs in /var/lib/fotobox/raw und alle Dateien
#   auf der Speicherkarte (gphoto2, Vorschau-Dienst dafür kurz angehalten).
# Ausgabe: eine Zeile JSON mit den Anzahlen.
set -uo pipefail

DATA=/var/www/html/data
RAW=/var/lib/fotobox/raw
export LD_LIBRARY_PATH=/usr/local/lib

count_media() {
    find "$DATA"/{images,keying,print,qrcodes,test,thumbs,tmp} -type f \
        \( -name '*.jpg' -o -name '*.mp4' -o -name '*.gif' \) 2>/dev/null | wc -l
}

images=$(find "$DATA/images" -maxdepth 1 -type f -name '*.jpg' 2>/dev/null | wc -l)
media=$(count_media)
raws=$(find "$RAW" -maxdepth 1 -type f -name '*.CR2' 2>/dev/null | wc -l)

# Fotobox
find "$DATA"/{images,keying,print,qrcodes,test,thumbs,tmp} -type f \
    \( -name '*.jpg' -o -name '*.mp4' -o -name '*.gif' \) -delete 2>/dev/null
rm -f "$DATA/db.txt" "$DATA/image_metadata_cache.json"
find "$RAW" -maxdepth 1 -type f \( -name '*.CR2' -o -name '*.part' \) -delete 2>/dev/null
left=$(count_media)

# Speicherkarte: die Kamera hält sonst der Vorschau-Dienst
card_before=-1
card_after=-1
card_ok=false
systemctl stop ffmpeg-webcam
sleep 1
if listing=$(gphoto2 --list-files 2>/dev/null); then
    card_before=$(grep -c '^#' <<<"$listing")
    gphoto2 --delete-all-files --recurse >/dev/null 2>&1
    card_after=$(gphoto2 --list-files 2>/dev/null | grep -c '^#')
    [ "$card_after" = "0" ] && card_ok=true
fi
systemctl start ffmpeg-webcam

printf '{"images": %d, "media_files": %d, "media_left": %d, "raws": %d, "card_before": %d, "card_after": %d, "card_ok": %s}\n' \
    "$images" "$media" "$left" "$raws" "$card_before" "$card_after" "$card_ok"
