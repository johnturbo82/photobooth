<?php

/**
 * Blitz über die Tasmota-Steckdose einschalten (assets/js/core.js beim Start einer Aufnahme).
 *
 * Der Blitz geht nach 30 min ohne Auslösung in den Ruhezustand und das erste Foto
 * danach bleibt schwarz. Deshalb hängt er an einer Steckdose, die dauerhaft an ist;
 * scripts/fotobox-flash-keepalive.sh startet ihn nach 25 min ohne Foto kurz neu.
 * Hier wird bei jeder Fotoanforderung sichergestellt, dass die Steckdose an ist, und
 * die Zeit in /var/lib/fotobox/flash-last vermerkt (zählt für den Keepalive als Aktivität).
 *
 * Die Steckdose ist im WLAN des Routers unter blitz.lan erreichbar (Name per DHCP). Weil der
 * Router den Namen nach einem Neustart teils nicht auflöst, merkt sich der Keepalive die
 * gefundene IP in /var/lib/fotobox/flash-host; die wird bevorzugt.
 * Nur vom Gerät selbst aufrufbar.
 */

require_once '../lib/boot.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

const FLASH_HOST = 'blitz.lan';
const FLASH_HOST_FILE = '/var/lib/fotobox/flash-host';

if (!in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)) {
    http_response_code(403);
    echo json_encode(['success' => false, 'error' => 'local_only']);
    exit();
}

function flashRequest(string $host, string $command): ?array
{
    $context = stream_context_create(['http' => ['timeout' => 2]]);
    $response = @file_get_contents('http://' . $host . '/cm?cmnd=' . rawurlencode($command), false, $context);
    $data = $response === false ? null : json_decode($response, true);

    return is_array($data) ? $data : null;
}

function flashCommand(string $command): ?array
{
    $cached = trim((string) @file_get_contents(FLASH_HOST_FILE));
    if (filter_var($cached, FILTER_VALIDATE_IP)) {
        $data = flashRequest($cached, $command);
        if ($data !== null) {
            return $data;
        }
    }

    return flashRequest(FLASH_HOST, $command);
}

$action = $_GET['action'] ?? 'on';

if ($action === 'status') {
    $data = flashCommand('Power');
    echo json_encode(['success' => $data !== null, 'power' => $data['POWER'] ?? null]);
    exit();
}

if ($action !== 'on') {
    http_response_code(400);
    echo json_encode(['success' => false, 'error' => 'unknown_action']);
    exit();
}

@touch('/var/lib/fotobox/flash-last');
// vorher abfragen, damit der Aufrufer weiß, ob der Blitz erst hochfahren muss
$before = flashCommand('Power');
$after = flashCommand('Power On');
echo json_encode([
    'success' => $after !== null,
    'was_on' => ($before['POWER'] ?? null) === 'ON',
    'power' => $after['POWER'] ?? null,
]);
