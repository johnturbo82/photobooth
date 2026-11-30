<?php

/**
 * Upload-Fortschritt für das versteckte Kiosk-Menü.
 *
 * Liest /var/lib/fotobox-upload/status.json, das scripts/fotobox-upload.py nach jedem
 * Schritt schreibt. Nur vom Gerät selbst erreichbar (localhost), wie api/wifi.php.
 */

require_once '../lib/boot.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

const UPLOAD_STATUS_FILE = '/var/lib/fotobox-upload/status.json';

if (!in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)) {
    http_response_code(403);
    echo json_encode(['error' => 'only available on the device']);
    exit();
}

$status = @json_decode((string) @file_get_contents(UPLOAD_STATUS_FILE), true);
if (!is_array($status)) {
    echo json_encode(['available' => false]);
    exit();
}
$status['available'] = true;
// Uploader läuft nicht mehr, wenn die Datei lange nicht aktualisiert wurde
// (während einer großen Datei schreibt er nicht, daher dann mehr Geduld)
$age = time() - (int) ($status['updated'] ?? 0);
$status['stale'] = $age > (empty($status['current']) ? 60 : 900);
echo json_encode($status);
