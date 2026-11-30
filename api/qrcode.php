<?php

/** @var array $config */

use Photobooth\Service\RemoteStorageService;
use Photobooth\Utility\PathUtility;
use Photobooth\Utility\QrCodeUtility;

require_once '../lib/boot.php';

$filename = (isset($_GET['filename']) && $_GET['filename']) != '' ? $_GET['filename'] : false;
if ($filename) {
    $filename = basename((string)$filename);
    if ($filename === '' || !preg_match('/^[A-Za-z0-9._-]+$/', $filename)) {
        http_response_code(400);
        echo 'Invalid filename.';
        exit();
    }
    // Fotobox-Server (fotobox.schoettner.dev): die Box lädt jedes Foto hoch
    // (scripts/fotobox-upload.py), der QR-Code zeigt sofort auf dessen Seite. Die ID
    // berechnen Box und Uploader gleich, die Serverseite wartet, bis das Bild da ist.
    $uploadEnv = @parse_ini_file('/etc/fotobox-upload.env', false, INI_SCANNER_RAW);
    if (is_array($uploadEnv) && !empty($uploadEnv['FOTOBOX_UPLOAD_URL']) && !empty($uploadEnv['FOTOBOX_ID_SECRET'])) {
        $photoId = substr(hash_hmac('sha256', $filename, (string)$uploadEnv['FOTOBOX_ID_SECRET']), 0, 24);
        $url = rtrim((string)$uploadEnv['FOTOBOX_UPLOAD_URL'], '/') . '/p/' . $photoId;
    } else {
        $url = $config['qr']['url'];
        if ($config['ftp']['enabled'] && $config['ftp']['useForQr']) {
            $remoteStorageService = RemoteStorageService::getInstance();
            $url = $remoteStorageService->getWebpageUri();
            if ($config['qr']['append_filename']) {
                $url .= '/images/';
            }
        }
        if ($config['qr']['append_filename']) {
            $url .= $filename;
        }
        // Der Kiosk-Browser ruft die Seite über localhost auf: ein QR-Code dorthin
        // hilft keinem Handy. Dann die Netzwerk-IP der Box einsetzen; ohne Netz gibt
        // es keinen QR-Code (Ergebnisseite und Viewer zeigen ihn nur, wenn er lädt).
        $requestHost = (string)($_SERVER['HTTP_HOST'] ?? '');
        $hostname = (string)parse_url('http://' . $requestHost, PHP_URL_HOST);
        if (in_array(trim($hostname, '[]'), ['localhost', '127.0.0.1', '::1'], true)) {
            $lanIp = null;
            if (function_exists('shell_exec')) {
                foreach (['wlan0', 'eth0'] as $interface) {
                    $output = (string)shell_exec('ip -4 -o addr show dev ' . $interface . ' 2>/dev/null');
                    if (preg_match('/inet (\d+\.\d+\.\d+\.\d+)\//', $output, $match)) {
                        $lanIp = $match[1];
                        break;
                    }
                }
            }
            if ($lanIp === null) {
                http_response_code(503);
                echo 'No network connection for QR code.';
                exit();
            }
            $port = parse_url('http://' . $requestHost, PHP_URL_PORT);
            $_SERVER['HTTP_HOST'] = $lanIp . ($port ? ':' . $port : '');
        }
        $url = PathUtility::getPublicPath($url, true);
    }
    try {
        $result = QrCodeUtility::create($url);
        header('Content-Type: ' . $result->getMimeType());
        echo $result->getString();
    } catch (\Exception $e) {
        http_response_code(500);
        echo 'Error generating QR Code.';
        if ($config['dev']['loglevel'] > 1) {
            echo $e->getMessage();
        }
    }

} else {
    http_response_code(400);
    echo 'No filename defined.';
}
exit();
