<?php

/**
 * Stand der im Adminpanel gespeicherten Konfiguration (Änderungszeit von config/my.config.inc.php).
 *
 * Der Kiosk (assets/js/core.js, api.watchConfig) fragt das regelmäßig ab und lädt die
 * Startseite neu, sobald sich der Wert ändert. Bewusst ohne lib/boot.php: schnell und
 * ohne Sitzung, und es wird nichts von der Konfiguration selbst preisgegeben.
 */

header('Content-Type: application/json');
header('Cache-Control: no-store');

$file = __DIR__ . '/../config/my.config.inc.php';
clearstatcache(true, $file);
echo json_encode(['version' => file_exists($file) ? filemtime($file) : 0]);
