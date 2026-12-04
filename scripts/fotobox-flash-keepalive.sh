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
# Adresse der Steckdose: eigentlich blitz.lan (Name per DHCP im Router), aber der Router
# löst den Namen nach einem Neustart teils lange nicht auf. Deshalb wird sie notfalls per
# MAC im Router-Netz gesucht und die IP in /var/lib/fotobox/flash-host gemerkt
# (api/flash.php nimmt dieselbe).
set -u
DIR=/var/lib/fotobox
PLUG_NAME=blitz
PLUG_MAC=c4:9e:7e:46:b0:d4
HOST_FILE="$DIR/flash-host"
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
is_plug() {
    curl -sf -m 2 "http://$1/cm?cmnd=Hostname" | grep -q "\"Hostname\":\"$PLUG_NAME\""
}
find_plug() {
    cached=$(cat "$HOST_FILE" 2>/dev/null)
    if [ -n "$cached" ] && is_plug "$cached"; then
        echo "$cached"
        return
    fi
    ip=$(getent ahostsv4 "$PLUG_NAME.lan" | awk 'NR==1 {print $1}')
    if [ -z "$ip" ]; then
        ip=$(ip -4 neigh | awk -v m="$PLUG_MAC" 'tolower($0) ~ m {print $1; exit}')
    fi
    if [ -z "$ip" ]; then
        # Router-Netz (eth0) einmal anpingen, damit die Steckdose in der ARP-Tabelle landet
        net=$(ip -4 -o addr show dev eth0 | awk '{print $4}' | cut -d. -f1-3)
        if [ -n "$net" ]; then
            for i in $(seq 2 254); do ping -c1 -W1 "$net.$i" >/dev/null 2>&1 & done
            wait
            ip=$(ip -4 neigh | awk -v m="$PLUG_MAC" 'tolower($0) ~ m {print $1; exit}')
        fi
    fi
    if [ -n "$ip" ] && is_plug "$ip"; then
        [ "$ip" != "$cached" ] && echo "$ip" > "$HOST_FILE" && echo "Steckdose unter $ip" >&2
        echo "$ip"
    fi
}
# setzt PLUG und power (leer, wenn die Steckdose nicht erreichbar ist)
PLUG=
get_power() {
    power=
    host=$(find_plug)
    [ -n "$host" ] || return 0
    PLUG="http://$host/cm?cmnd="
    power=$(curl -sf -m 3 "${PLUG}Power" | sed -n 's/.*"POWER":"\([A-Z]*\)".*/\1/p')
}
get_power
if [ ! -e "$BOOT_MARK" ]; then
    # nach dem Booten: alle 5 s versuchen, bis Router + Steckdose da sind (max. ~50 s,
    # danach übernimmt der nächste Timer-Lauf)
    tries=0
    while [ -z "$power" ] && [ "$tries" -lt 10 ]; do
        sleep 5
        tries=$((tries + 1))
        get_power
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
