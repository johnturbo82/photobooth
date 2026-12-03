<?php

/**
 * WLAN-Steuerung und Neustart für den Kiosk (wifi/, verstecktes Kiosk-Menü).
 *
 * Nur vom Gerät selbst erreichbar (localhost), damit Gäste im WLAN die
 * Verbindung der Fotobox nicht ändern können.
 *
 * Mit Router (Cudy LT300, per LAN-Kabel am Pi): Netze sucht und verbindet der Router
 * per WISP, alternativ geht er über die SIM-Karte ins Internet. Das macht
 * /usr/local/bin/fotobox-router (scripts/fotobox-router.py) per sudo.
 * Ohne Router-Helfer (alte Einrichtung): das WLAN des Pi selbst über
 * /usr/local/bin/fotobox-wifi (scripts/fotobox-wifi.sh). Neustart/Herunterfahren
 * laufen immer über fotobox-wifi.
 */

require_once '../lib/boot.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

const WIFI_HELPER = '/usr/local/bin/fotobox-wifi';
const ROUTER_HELPER = '/usr/local/bin/fotobox-router';

function wifiRespond(int $status, array $payload): void
{
    http_response_code($status);
    echo json_encode($payload);
    exit();
}

function wifiIsLocalRequest(): bool
{
    $remote = $_SERVER['REMOTE_ADDR'] ?? '';

    return in_array($remote, ['127.0.0.1', '::1'], true);
}

/**
 * @return array{0: int, 1: string, 2: string}
 */
function wifiRun(string $command, string $stdin = '', int $timeout = 40, string $helper = WIFI_HELPER): array
{
    $process = proc_open(
        ['sudo', '-n', $helper, $command],
        [0 => ['pipe', 'r'], 1 => ['pipe', 'w'], 2 => ['pipe', 'w']],
        $pipes
    );
    if (!is_resource($process)) {
        return [127, '', 'could not start helper'];
    }
    fwrite($pipes[0], $stdin);
    fclose($pipes[0]);

    $stdout = '';
    $stderr = '';
    $start = time();
    stream_set_blocking($pipes[1], false);
    stream_set_blocking($pipes[2], false);
    while (true) {
        $stdout .= (string) stream_get_contents($pipes[1]);
        $stderr .= (string) stream_get_contents($pipes[2]);
        $status = proc_get_status($process);
        if (!$status['running']) {
            $stdout .= (string) stream_get_contents($pipes[1]);
            $stderr .= (string) stream_get_contents($pipes[2]);
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_close($process);

            return [$status['exitcode'], $stdout, $stderr];
        }
        if (time() - $start > $timeout) {
            proc_terminate($process);
            fclose($pipes[1]);
            fclose($pipes[2]);
            proc_close($process);

            return [124, $stdout, 'timeout'];
        }
        usleep(100000);
    }
}

/**
 * Router-Helfer aufrufen; seine Ausgabe ist immer ein JSON-Objekt.
 *
 * @return array<string, mixed>
 */
function routerRun(string $command, string $stdin = '', int $timeout = 40): array
{
    [$rc, $out] = wifiRun($command, $stdin, $timeout, ROUTER_HELPER);
    $data = json_decode(trim($out), true);
    if (!is_array($data)) {
        return ['success' => false, 'error' => $rc === 124 ? 'timeout' : 'helper_failed'];
    }

    return $data;
}

function lanAddress(): ?string
{
    $out = (string) shell_exec('ip -4 -o addr show dev eth0 2>/dev/null');

    return preg_match('/inet (\d+\.\d+\.\d+\.\d+)/', $out, $m) ? $m[1] : null;
}

/**
 * Router-Modus: Zustand von Router und Internet zusammenfassen.
 *
 * internet: online | captive (Anmeldeseite unter "portal") | offline
 */
function routerStatus(): void
{
    $router = routerRun('status', '', 20);
    $internet = routerRun('internet', '', 15);
    $reachable = (bool) ($router['success'] ?? false);
    $uplink = $router['uplink'] ?? null;
    $state = $internet['state'] ?? 'offline';
    wifiRespond(200, [
        'success' => true,
        'mode' => 'router',
        'reachable' => $reachable,
        'uplink' => $uplink,
        // bei WISP: Netz, mit dem der Router verbunden ist (auch wenn eine Anmeldung fehlt)
        'ssid' => $uplink === 'wisp' && ($router['wisp_up'] ?? false) ? $router['ssid'] : null,
        'sim' => $router['sim'] ?? null,
        'internet' => $state,
        'portal' => $state === 'captive' ? ($internet['portal'] ?? null) : null,
        'connected' => $state === 'online',
        'ip' => lanAddress(),
        'hostname' => gethostname() . '.local',
    ]);
}

if (!wifiIsLocalRequest()) {
    wifiRespond(403, ['success' => false, 'error' => 'local_only']);
}

$action = $_POST['action'] ?? $_GET['action'] ?? 'status';
// Router-Modus nur, wenn auch die Zugangsdaten auf der Box liegen (nur für root lesbar, stat geht trotzdem)
$routerMode = is_executable(ROUTER_HELPER) && file_exists('/etc/fotobox-router.env');

if ($routerMode) {
    switch ($action) {
        case 'status':
            routerStatus();
            // no break

        case 'internet':
            $internet = routerRun('internet', '', 15);
            wifiRespond(200, ['success' => true, 'state' => $internet['state'] ?? 'offline']);
            // no break

        case 'list':
            $router = routerRun('status', '', 20);
            $scan = routerRun('scan', '', 45);
            if (!($scan['success'] ?? false)) {
                wifiRespond(500, ['success' => false, 'error' => $scan['error'] ?? 'scan_failed']);
            }
            $current = ($router['uplink'] ?? '') === 'wisp' ? ($router['ssid'] ?? null) : null;
            $networks = [];
            foreach ($scan['networks'] ?? [] as $net) {
                $ssid = (string) $net['ssid'];
                // pro SSID nur den stärksten Access Point
                if (isset($networks[$ssid]) && $networks[$ssid]['signal'] >= (int) $net['signal']) {
                    continue;
                }
                $networks[$ssid] = [
                    'ssid' => $ssid,
                    'bssid' => (string) $net['bssid'],
                    'signal' => (int) $net['signal'],
                    'secured' => (bool) $net['secured'],
                    'active' => $ssid === $current,
                    // der Router merkt sich nur das aktuelle Netz
                    'known' => $ssid === $current,
                ];
            }
            usort($networks, fn ($a, $b) => [$b['active'], $b['signal']] <=> [$a['active'], $a['signal']]);
            wifiRespond(200, [
                'success' => true,
                'networks' => array_values($networks),
                'mobile' => [
                    'available' => true,
                    'active' => ($router['uplink'] ?? '') === 'mobile',
                    'sim' => $router['sim'] ?? null,
                ],
            ]);
            // no break

        case 'connect':
            if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
                wifiRespond(405, ['success' => false, 'error' => 'post_required']);
            }
            checkCsrfOrFail($_POST);
            $request = [
                'ssid' => (string) ($_POST['ssid'] ?? ''),
                'bssid' => (string) ($_POST['bssid'] ?? ''),
                'password' => (string) ($_POST['password'] ?? ''),
            ];
            $result = routerRun('connect', (string) json_encode($request), 120);
            if (!($result['success'] ?? false)) {
                wifiRespond(200, ['success' => false, 'error' => $result['error'] ?? 'connect_failed']);
            }
            $internet = routerRun('internet', '', 15);
            wifiRespond(200, [
                'success' => true,
                'ssid' => $request['ssid'],
                'internet' => $internet['state'] ?? 'offline',
                'portal' => $internet['portal'] ?? null,
            ]);
            // no break

        case 'mobile':
            if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
                wifiRespond(405, ['success' => false, 'error' => 'post_required']);
            }
            checkCsrfOrFail($_POST);
            $result = routerRun('mobile', '', 90);
            if (!($result['success'] ?? false)) {
                wifiRespond(200, ['success' => false, 'error' => $result['error'] ?? 'mobile_failed']);
            }
            // die Mobilfunkverbindung braucht nach dem Umschalten etwas
            $state = 'offline';
            for ($i = 0; $i < 10 && $state !== 'online'; $i++) {
                $state = routerRun('internet', '', 15)['state'] ?? 'offline';
                if ($state !== 'online') {
                    sleep(2);
                }
            }
            wifiRespond(200, ['success' => true, 'internet' => $state]);
            // no break
    }
    // reboot/shutdown laufen unten über den WLAN-Helfer
}

if (!is_executable(WIFI_HELPER)) {
    wifiRespond(503, ['success' => false, 'error' => 'helper_missing']);
}

switch ($action) {
    case 'status':
        [$rc, $out] = wifiRun('status', '', 15);
        if ($rc !== 0) {
            wifiRespond(500, ['success' => false, 'error' => 'status_failed']);
        }
        $parts = explode("\t", trim($out), 4);
        wifiRespond(200, [
            'success' => true,
            'connected' => $parts[0] === 'connected',
            'ssid' => $parts[1] ?? null,
            'ip' => ($parts[2] ?? '') !== '' ? $parts[2] : null,
            'hostname' => ($parts[3] ?? '') !== '' ? $parts[3] : null,
        ]);
        // no break

    case 'list':
        [$rc, $out] = wifiRun('list', '', 30);
        if ($rc !== 0) {
            wifiRespond(500, ['success' => false, 'error' => 'scan_failed']);
        }
        $networks = [];
        foreach (explode("\n", trim($out)) as $line) {
            $fields = explode("\t", $line);
            if (count($fields) !== 5 || $fields[0] === '') {
                continue;
            }
            [$ssid, $signal, $security, $active, $known] = $fields;
            // pro SSID nur den stärksten Eintrag behalten (mehrere Access Points)
            if (isset($networks[$ssid]) && $networks[$ssid]['signal'] >= (int) $signal) {
                continue;
            }
            $networks[$ssid] = [
                'ssid' => $ssid,
                'signal' => (int) $signal,
                'secured' => $security !== '' && $security !== '--',
                'active' => $active === '1',
                'known' => $known === '1',
            ];
        }
        usort($networks, fn ($a, $b) => [$b['active'], $b['known'], $b['signal']] <=> [$a['active'], $a['known'], $a['signal']]);
        wifiRespond(200, ['success' => true, 'networks' => array_values($networks)]);
        // no break

    case 'connect':
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
            wifiRespond(405, ['success' => false, 'error' => 'post_required']);
        }
        checkCsrfOrFail($_POST);
        $ssid = (string) ($_POST['ssid'] ?? '');
        $password = (string) ($_POST['password'] ?? '');
        if ($ssid === '' || strlen($ssid) > 32 || preg_match('/[\r\n\0]/', $ssid . $password)) {
            wifiRespond(400, ['success' => false, 'error' => 'invalid_ssid']);
        }
        if ($password !== '' && (strlen($password) < 8 || strlen($password) > 63)) {
            wifiRespond(400, ['success' => false, 'error' => 'invalid_password']);
        }
        [$rc] = wifiRun('connect', $ssid . "\n" . $password . "\n", 45);
        if ($rc !== 0) {
            wifiRespond(200, ['success' => false, 'error' => 'connect_failed']);
        }
        wifiRespond(200, ['success' => true, 'ssid' => $ssid]);
        // no break

    case 'reboot':
    case 'shutdown':
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
            wifiRespond(405, ['success' => false, 'error' => 'post_required']);
        }
        checkCsrfOrFail($_POST);
        // der Helfer startet Neustart/Herunterfahren verzögert, damit diese Antwort noch rausgeht
        [$rc] = wifiRun($action, '', 10);
        wifiRespond(200, ['success' => $rc === 0]);
        // no break

    default:
        wifiRespond(400, ['success' => false, 'error' => 'unknown_action']);
}
