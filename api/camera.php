<?php

/**
 * Bildformat der Kamera für das versteckte Kiosk-Menü.
 *
 * GET  → {"format": "L", "formats": {...}}
 * POST format=<Schlüssel> → speichert die Wahl in /var/lib/fotobox/capture.conf
 *
 * cameracontrol.py (--capture-config-file) liest die Datei vor jedem Foto, die Wahl gilt
 * also ab dem nächsten Foto. Nur vom Gerät selbst erreichbar (localhost), wie api/wifi.php.
 */

require_once '../lib/boot.php';

header('Content-Type: application/json');

const CAPTURE_CONFIG_FILE = '/var/lib/fotobox/capture.conf';
// Schlüssel = gphoto2-Wert von "imageformat" (Canon EOS 500D)
const CAMERA_FORMATS = [
    'L' => 'JPEG fein',
    'cL' => 'JPEG normal',
    'RAW + L' => 'RAW + JPEG fein',
];
const CAMERA_DEFAULT_FORMAT = 'L';

function cameraRespond(int $status, array $payload): void
{
    http_response_code($status);
    echo json_encode($payload);
    exit();
}

if (!in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)) {
    cameraRespond(403, ['error' => 'only available on the device']);
}

function cameraCurrentFormat(): string
{
    $lines = @file(CAPTURE_CONFIG_FILE, FILE_IGNORE_NEW_LINES) ?: [];
    foreach ($lines as $line) {
        if (str_starts_with(trim($line), 'imageformat=')) {
            $value = substr(trim($line), strlen('imageformat='));
            if (isset(CAMERA_FORMATS[$value])) {
                return $value;
            }
        }
    }

    return CAMERA_DEFAULT_FORMAT;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    checkCsrfOrFail($_POST);
    $format = (string) ($_POST['format'] ?? '');
    if (!isset(CAMERA_FORMATS[$format])) {
        cameraRespond(400, ['error' => 'unknown format']);
    }
    $content = "# Bildformat der Kamera, gewählt im Kiosk-Menü (api/camera.php)\nimageformat=" . $format . "\n";
    $tmp = CAPTURE_CONFIG_FILE . '.tmp';
    if (@file_put_contents($tmp, $content) === false || !@rename($tmp, CAPTURE_CONFIG_FILE)) {
        cameraRespond(500, ['error' => 'could not save']);
    }
}

cameraRespond(200, ['format' => cameraCurrentFormat(), 'formats' => CAMERA_FORMATS]);
