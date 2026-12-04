#!/bin/sh
# Hält den Aufsteckblitz an der Tasmota-Steckdose (blitz.lan) wach.
#
# Der Blitz schläft nach 30 min ohne Auslösung ein, und nach längerer Zeit ohne Strom
# braucht er lange zum Laden. Deshalb bleibt die Steckdose dauerhaft an, und dieser
# Dienst (fotobox-flash-keepalive.timer, jede Minute, auch kurz nach dem Booten) schaltet
# sie wieder ein, falls sie aus ist, und startet den Blitz kurz neu,
# wenn seit dem letzten Foto bzw. dem letzten Neustart 25 min vergangen sind.
# Nach ein paar Sekunden ohne Strom ist er sofort wieder bereit.
#
# Nach dem Einschalten der Stromleiste meldet der Blitz am Batterieadapter oft
# "Batterie schwach" (Anlaufstrom reicht nicht). Deshalb wird er beim ersten Kontakt
# nach jedem Booten einmal 5 s stromlos geschaltet; danach startet er sauber.
# Merker dafür: /run/fotobox-flash/boot-cycled (RuntimeDirectory, weg nach Neustart).
#
# Zeitstempel (mtime) in /var/lib/fotobox:
#   flash-last   letzte Fotoanforderung (api/flash.php)
#   flash-cycle  letzter Neustart durch diesen Dienst
set -u
PLUG="http://blitz.lan/cm?cmnd="
DIR=/var/lib/fotobox
IDLE_LIMIT=$((25 * 60))
BOOT_MARK=/run/fotobox-flash/boot-cycled

now=$(date +%s)
newest=0
for f in "$DIR/flash-last" "$DIR/flash-cycle"; do
    if [ -e "$f" ]; then
        t=$(stat -c %Y "$f")
        [ "$t" -gt "$newest" ] && newest=$t
    fi
done
get_power() {
    curl -sf -m 3 "${PLUG}Power" | sed -n 's/.*"POWER":"\([A-Z]*\)".*/\1/p'
}
power=$(get_power)
if [ ! -e "$BOOT_MARK" ]; then
    # nach dem Booten: alle 5 s versuchen, bis Router + Steckdose da sind (max. ~50 s,
    # danach übernimmt der nächste Timer-Lauf)
    tries=0
    while [ -z "$power" ] && [ "$tries" -lt 10 ]; do
        sleep 5
        tries=$((tries + 1))
        power=$(get_power)
    done
    if [ -n "$power" ]; then
        echo "Erster Kontakt nach dem Booten: Blitz 5 s stromlos"
        curl -sf -m 3 "${PLUG}Power%20Off" >/dev/null
        sleep 5
        curl -sf -m 3 "${PLUG}Power%20On" >/dev/null || curl -sf -m 3 "${PLUG}Power%20On" >/dev/null
        touch "$BOOT_MARK" "$DIR/flash-cycle"
        exit 0
    fi
fi
if [ -z "$power" ]; then
    # Steckdose nicht erreichbar (Router startet noch o. Ä.): nächste Minute wieder
    exit 0
fi
if [ "$power" != "ON" ]; then
    curl -sf -m 3 "${PLUG}Power%20On" >/dev/null
    touch "$DIR/flash-cycle"
    exit 0
fi

if [ "$newest" -eq 0 ]; then
    # erster Lauf: ab jetzt zählen
    touch "$DIR/flash-cycle"
    exit 0
fi
if [ $((now - newest)) -lt "$IDLE_LIMIT" ]; then
    exit 0
fi
# während eines Fotos nie: api/flash.php hat dann gerade flash-last erneuert (oben schon geprüft)
echo "Blitz $(( (now - newest) / 60 )) min ohne Foto: kurz aus und wieder an"
curl -sf -m 3 "${PLUG}Power%20Off" >/dev/null
sleep 3
curl -sf -m 3 "${PLUG}Power%20On" >/dev/null || curl -sf -m 3 "${PLUG}Power%20On" >/dev/null
touch "$DIR/flash-cycle"
