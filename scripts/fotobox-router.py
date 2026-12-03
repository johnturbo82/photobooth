#!/usr/bin/env python3
"""Steuert den WISP-/4G-Router der Fotobox (Cudy LT300 v3, Original-Firmware).

Wird von api/wifi.php per "sudo /usr/local/bin/fotobox-router <befehl>" aufgerufen
und läuft als root, weil die Zugangsdaten in /etc/fotobox-router.env nur für root
lesbar sind. Die Cudy-Firmware hat kein SSH; gesteuert wird über ihre LuCI-Weboberfläche.

  fotobox-router status    → JSON: erreichbar?, Uplink (wisp/mobile/none), WISP-Netz, SIM-Status
  fotobox-router scan      → JSON: Netze, die der Router sieht
  fotobox-router connect   → JSON von stdin {"ssid", "bssid", "password"}: per WISP verbinden
  fotobox-router mobile    → WISP aus, der Router geht über die SIM-Karte ins Internet
  fotobox-router internet  → JSON: online / captive (+ Adresse der Anmeldeseite) / offline,
                             geprüft über die LAN-Schnittstelle zum Router

Installation (deploy.sh): root-eigene Kopie nach /usr/local/bin/fotobox-router,
sudoers /etc/sudoers.d/032_www-data-router.
"""

import hashlib
import html
import http.cookiejar
import json
import re
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ENV_FILE = "/etc/fotobox-router.env"
LAN_IFACE = "eth0"
# dieselbe Adresse prüfen iPhones auf eine Anmeldeseite; Antwort ist exakt diese Seite
CAPTIVE_CHECK_URL = "http://captive.apple.com/hotspot-detect.html"
CAPTIVE_SUCCESS = "<TITLE>Success</TITLE>"

WISP_PAGE = "/cgi-bin/luci/admin/network/wireless/wds/config?nomodal=&mode=wisp"


def fail(error, status=1, **extra):
    print(json.dumps({"success": False, "error": error, **extra}))
    sys.exit(status)


def load_env():
    env = {}
    try:
        with open(ENV_FILE, encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    key, value = line.split("=", 1)
                    env[key.strip()] = value.strip()
    except OSError:
        fail("config_missing")
    return env


class Router:
    def __init__(self, url, user, password):
        self.base = url.rstrip("/")
        self.user = user
        self.password = password
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def _open(self, path, data=None, timeout=20):
        body = urllib.parse.urlencode(data).encode() if data is not None else None
        try:
            with self.opener.open(self.base + path, body, timeout=timeout) as resp:
                return resp.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as err:
            # LuCI liefert die Login-Seite mit 403 aus
            return err.read().decode("utf-8", "replace")

    def get(self, path, timeout=20):
        return self._open(path, timeout=timeout)

    def post(self, path, data, timeout=30):
        return self._open(path, data, timeout=timeout)

    def login(self):
        page = self.get("/cgi-bin/luci/", timeout=8)
        fields = dict(re.findall(r'name="(_csrf|token|salt)"[^>]*value="([^"]*)"', page))
        if "salt" not in fields:
            fail("router_unexpected_login_page")
        # wie sysauth.js der Firmware: sha256(sha256(passwort + salt) + token)
        hashed = hashlib.sha256((self.password + fields["salt"]).encode()).hexdigest()
        if fields.get("token"):
            hashed = hashlib.sha256((hashed + fields["token"]).encode()).hexdigest()
        self.post("/cgi-bin/luci/", {
            "_csrf": fields.get("_csrf", ""),
            "token": fields.get("token", ""),
            "salt": fields["salt"],
            "zonename": "Europe/Berlin",
            "timeclock": str(int(time.time())),
            "luci_language": "auto",
            "luci_username": self.user,
            "luci_password": hashed,
        })
        if not any(c.name == "sysauth" for c in self.jar):
            fail("router_login_failed")

    @staticmethod
    def token_of(page):
        match = re.search(r'name="token" value="([^"]+)"', page) or re.search(r"token: '([0-9a-f]+)'", page)
        if not match:
            fail("router_no_token")
        return match.group(1)

    def submit(self, path, fields, timeout=30):
        """Formular wie im Browser abschicken: frisches Token von derselben Seite holen."""
        token = self.token_of(self.get(path))
        data = {"token": token, "timeclock": str(int(time.time())), "cbi.submit": "1"}
        data.update(fields)
        return self.post(path, data, timeout=timeout)

    def restart_network(self):
        """Nach "Save & Apply" startet erst dieser Aufruf WLAN und Netzwerk mit den neuen Werten."""
        token = self.token_of(self.get(WISP_PAGE))
        self.post("/cgi-bin/luci/admin/servicectl/restart/wireless,network", {"token": token}, timeout=60)
        # währenddessen ist der Router kurz weg; warten, bis er "finish" meldet
        for _ in range(30):
            time.sleep(2)
            try:
                if "finish" in self.get("/cgi-bin/luci/admin/servicectl/status", timeout=5):
                    return True
            except OSError:
                pass
        return False


def text_of(fragment):
    return html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", fragment))).strip()


def wisp_enabled(page):
    match = re.search(r'id="cbid\.wds-config\.1\.enabled"[^>]*value="(\d)"', page)
    return bool(match and match.group(1) == "1")


def set_wisp(router, enabled):
    page = router.get(WISP_PAGE)
    if wisp_enabled(page) == enabled:
        return False
    # wie der Schalter in der Oberfläche (cbi_switch_toggle)
    router.submit(WISP_PAGE, {
        "cbi.toggle": "1",
        "cbi.cbe.wds-config.1.enabled": "1",
        "cbid.wds-config.1.enabled": "1" if enabled else "0",
    })
    return True


def parse_scan(page):
    networks = []
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", page, re.S):
        join = re.search(r'wds/join", "([^"]+)"', row)
        if not join:
            continue
        params = urllib.parse.parse_qs(html.unescape(join.group(1)), keep_blank_values=True)
        ssid = params.get("ssid", [""])[0]
        if not ssid:
            continue  # Eintrag "verstecktes Netz"
        cells = [text_of(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
        dbm = next((int(m.group(1)) for c in cells for m in [re.search(r"(-\d+)\s*dBm", c)] if m), -90)
        channel = next((c for c in cells if c.isdigit() and 1 <= int(c) <= 196), "")
        # offene Netze haben im Join-Link keinen "encryption"-Parameter
        secured = "encryption" in params or bool(re.search(r"fa-lock|lock", row))
        networks.append({
            "ssid": ssid,
            "bssid": params.get("bssid", [""])[0],
            "dbm": dbm,
            # dBm grob in Prozent wie bei nmcli: -50 dBm und besser = 100 %, -100 dBm = 0 %
            "signal": max(0, min(100, 2 * (dbm + 100))),
            "channel": channel,
            "secured": secured,
        })
    return networks


def cmd_scan(router):
    set_wisp(router, True)
    token = router.token_of(router.get(WISP_PAGE))
    router.post("/cgi-bin/luci/admin/network/wireless/wds/doscan", {"token": token}, timeout=30)
    # die Oberfläche wartet 6 s, bevor sie die Liste holt
    time.sleep(7)
    page = router.get("/cgi-bin/luci/admin/network/wireless/wds/scan?embedded=&nomodal=&mode=wisp", timeout=30)
    return {"success": True, "networks": parse_scan(page)}


def wisp_data(router):
    """Zustand der WISP-Verbindung, wie ihn die Oberfläche alle 5 s abfragt.

    {"wds": "start|init|scan|connect|fail|success|stop|roam", "ssid": ..., "up": bool, ...};
    ohne eingerichtetes Netz liefert der Router eine leere Liste.
    """
    try:
        data = json.loads(router.get("/cgi-bin/luci/admin/network/wireless/wds/data?iface="))
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def cmd_status(router):
    enabled = wisp_enabled(router.get(WISP_PAGE))
    wisp = wisp_data(router) if enabled else {}
    cell = text_of(router.get("/cgi-bin/luci/admin/network/gcom/status"))
    sim = re.search(r"SIM Status (?:SIM Status )?(.+?) APN", cell)
    cellular = re.search(r"Cellular Status (.+?) SIM", cell)
    return {
        "success": True,
        "reachable": True,
        "uplink": "wisp" if enabled else "mobile",
        "wisp_state": wisp.get("wds"),
        "wisp_up": bool(wisp.get("up")) and wisp.get("wds") == "success",
        "ssid": wisp.get("ssid") or None,
        "sim": sim.group(1).split(" SIM")[0].strip() if sim else None,
        "cellular": cellular.group(1).strip() if cellular else None,
    }


def cmd_connect(router, request):
    ssid = str(request.get("ssid", ""))
    bssid = str(request.get("bssid", ""))
    password = str(request.get("password", ""))
    if not ssid or len(ssid) > 32 or re.search(r"[\r\n\0]", ssid + password):
        fail("invalid_ssid")
    if bssid and not re.fullmatch(r"[0-9A-Fa-f:]{17}", bssid):
        fail("invalid_bssid")
    if password and not 8 <= len(password) <= 63:
        fail("invalid_password")
    set_wisp(router, True)
    query = urllib.parse.urlencode({"ssid": ssid, "bssid": bssid, "iface": "wlan00", "mode": "wisp"})
    router.submit("/cgi-bin/luci/admin/network/wireless/wds/join?" + query, {
        "cbid.wireless.wdstmp.ssid": ssid,
        "cbid.wireless.wdstmp.key": password,
        "cbid.network.wisp.proto": "dhcp",
        "cbid.network.wisp.hostname": "Fotobox",
        "cbi.apply": "1",
    })
    router.restart_network()
    # warten, bis der Router verbunden ist (falsches Passwort → "fail"), höchstens ~40 s
    state = None
    for _ in range(20):
        state = wisp_data(router).get("wds")
        if state in ("success", "fail"):
            break
        time.sleep(2)
    if state != "success":
        fail("connect_failed", state=state)
    # danach braucht er noch eine Adresse per DHCP, bevor die Internetprüfung Sinn ergibt
    for _ in range(10):
        if check_internet()["state"] != "offline":
            break
        time.sleep(2)
    return {"success": True, "ssid": ssid}


def cmd_mobile(router):
    changed = set_wisp(router, False)
    if changed:
        router.restart_network()
    return {"success": True}


def check_internet():
    try:
        out = subprocess.run(
            ["curl", "-s", "-m", "6", "--interface", LAN_IFACE, "-o", "-", "-w", "\n%{http_code} %{redirect_url}",
             CAPTIVE_CHECK_URL],
            capture_output=True, text=True, timeout=10,
        ).stdout
    except (OSError, subprocess.TimeoutExpired):
        return {"state": "offline"}
    body, _, meta = out.rpartition("\n")
    code, _, redirect = meta.partition(" ")
    if code == "200" and CAPTIVE_SUCCESS in body:
        return {"state": "online"}
    if code in ("000", ""):
        return {"state": "offline"}
    portal = redirect.strip()
    if not portal:
        # manche Portale antworten mit einer eigenen Seite statt einer Umleitung
        match = re.search(r'(?:URL=|location(?:\.href)?\s*=\s*)["\']?(https?://[^"\'> ]+)', body, re.I)
        portal = match.group(1) if match else CAPTIVE_CHECK_URL
    return {"state": "captive", "portal": portal}


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "internet":
        print(json.dumps({"success": True, **check_internet()}))
        return
    if command not in ("status", "scan", "connect", "mobile"):
        print("usage: fotobox-router status|scan|connect|mobile|internet", file=sys.stderr)
        sys.exit(2)
    env = load_env()
    router = Router(env.get("ROUTER_URL", "http://192.168.10.1"), env.get("ROUTER_USER", "admin"),
                    env.get("ROUTER_PASSWORD", ""))
    try:
        router.login()
    except OSError:
        fail("router_unreachable", reachable=False)
    if command == "status":
        result = cmd_status(router)
    elif command == "scan":
        result = cmd_scan(router)
    elif command == "connect":
        try:
            request = json.loads(sys.stdin.read() or "{}")
        except ValueError:
            fail("invalid_request")
        result = cmd_connect(router, request)
    else:
        result = cmd_mobile(router)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
