<?php

/**
 * Alle Fotos auf der Fotobox und der Speicherkarte löschen (verstecktes Kiosk-Menü, mit Passwort).
 *
 * POST action=check  password=…  → {"ok": true, "photos": n, "raws": n, "pending_files": n, "blocked": "…"}
 * POST action=wipe   password=…  → führt /usr/local/bin/fotobox-wipe (scripts/fotobox-wipe.sh) per sudo aus
 *
 * Das Passwort steht nicht im Repo, sondern als password_hash() in /etc/fotobox-wipe.hash
 * (root:www-data, 640). Gelöscht wird nur, wenn der Upload-Dienst nichts mehr ausstehen hat,
 * damit kein Foto verloren geht, das noch nicht auf dem Server liegt.
 * Nur vom Gerät selbst erreichbar (localhost), wie api/wifi.php.
 */

require_once '../lib/boot.php';

header('Content-Type: application/json');
header('Cache-Control: no-store');

const WIPE_HASH_FILE = '/etc/fotobox-wipe.hash';
const WIPE_HELPER = '/usr/local/bin/fotobox-wipe';
const WIPE_UPLOAD_ENV = '/etc/fotobox-upload.env';
const WIPE_UPLOAD_STATUS = '/var/lib/fotobox-upload/status.json';
const WIPE_IMAGES = '/var/www/html/data/images';
const WIPE_RAWS = '/var/lib/fotobox/raw';

function wipeRespond(int $status, array $payload): void
{
    http_response_code($status);
    echo json_encode($payload);
    exit();
}

if (!in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true)) {
    wipeRespond(403, ['error' => 'only available on the device']);
}
if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    wipeRespond(405, ['error' => 'POST only']);
}
checkCsrfOrFail($_POST);

$hash = trim((string) @file_get_contents(WIPE_HASH_FILE));
if ($hash === '') {
    wipeRespond(500, ['error' => 'Kein Passwort eingerichtet (' . WIPE_HASH_FILE . ').']);
}
if (!password_verify((string) ($_POST['password'] ?? ''), $hash)) {
    sleep(1); // Raten bremsen
    wipeRespond(403, ['error' => 'Falsches Passwort.']);
}

/**
 * Was liegt auf der Box, und darf gelöscht werden?
 */
function wipeState(): array
{
    $photos = count(glob(WIPE_IMAGES . '/*.jpg') ?: []);
    $raws = count(glob(WIPE_RAWS . '/*.CR2') ?: []);
    $blocked = '';
    $pending = 0;
    if (is_file(WIPE_UPLOAD_ENV)) {
        // Upload auf den Server ist eingerichtet: erst löschen, wenn alles oben ist
        $status = @json_decode((string) @file_get_contents(WIPE_UPLOAD_STATUS), true);
        if (!is_array($status)) {
            $blocked = 'Der Upload-Dienst meldet keinen Stand. Bitte warten oder Fotobox neu starten.';
        } else {
            $pending = (int) ($status['pending_files'] ?? 0);
            if ($pending > 0) {
                $blocked = $pending . ($pending === 1 ? ' Datei ist' : ' Dateien sind') .
                    ' noch nicht auf dem Server. Löschen geht erst, wenn alles hochgeladen ist.';
            } elseif (time() - (int) ($status['updated'] ?? 0) > 60) {
                $blocked = 'Der Upload-Dienst läuft nicht. Bitte Fotobox neu starten und erneut versuchen.';
            }
        }
    }

    return ['photos' => $photos, 'raws' => $raws, 'pending_files' => $pending, 'blocked' => $blocked];
}

$action = (string) ($_POST['action'] ?? '');
if ($action === 'check') {
    wipeRespond(200, ['ok' => true] + wipeState());
}
if ($action !== 'wipe') {
    wipeRespond(400, ['error' => 'unknown action']);
}

$state = wipeState();
if ($state['blocked'] !== '') {
    wipeRespond(409, ['error' => $state['blocked']] + $state);
}

$output = [];
$code = 0;
exec('sudo -n ' . escapeshellarg(WIPE_HELPER) . ' 2>/dev/null', $output, $code);
$result = json_decode((string) end($output), true);
if ($code !== 0 || !is_array($result)) {
    wipeRespond(500, ['error' => 'Löschen fehlgeschlagen.']);
}
wipeRespond(200, ['ok' => true, 'result' => $result]);
