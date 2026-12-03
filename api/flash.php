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
 * Die Steckdose ist im WLAN des Routers unter blitz.lan erreichbar (Name per DHCP).
 * Nur vom Gerät selbst aufrufbar.
 */

require_once '../lib/boot.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

const FLASH_HOST = 'blitz.lan';

if (!in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)) {
    http_response_code(403);
    echo json_encode(['success' => false, 'error' => 'local_only']);
    exit();
}

function flashCommand(string $command): ?array
{
    $context = stream_context_create(['http' => ['timeout' => 2]]);
    $response = @file_get_contents('http://' . FLASH_HOST . '/cm?cmnd=' . rawurlencode($command), false, $context);
    $data = $response === false ? null : json_decode($response, true);

    return is_array($data) ? $data : null;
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
