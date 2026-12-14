<?php

/**
 * Auto Refresh (pantau perubahan ONU).
 *
 *  Otomatis aktif untuk semua ONU (dipasang lib/WatchChanges::scheduleAutoEnsure dari api/get-devices.php).
 *  Endpoint ini hanya untuk melihat status, mengubah interval, dan mematikan/menyalakan lagi.
 *
 *  GET                                  -> status
 *  POST {action:"enable", every_minutes} -> nyalakan lagi / ubah interval
 *  POST {action:"disable"}               -> matikan (tidak dipasang ulang otomatis)
 */

require_once __DIR__ . '/../config/config.php';

use App\GenieACS;
use App\WatchChanges;

header('Content-Type: application/json');

requireLogin();

if (function_exists('isMonitor') && isMonitor()) {
    jsonResponse(['success' => false, 'message' => 'Akses ditolak'], 403);
}

$db = getDBConnection();
$stmt = $db->prepare("SELECT host, port, username, password FROM genieacs_credentials LIMIT 1");
$stmt->execute();
$genieConfig = $stmt->get_result()->fetch_assoc();
if (!$genieConfig) {
    jsonResponse(['success' => false, 'message' => 'GenieACS credentials not configured']);
}

$genieacs = new GenieACS(
    $genieConfig['host'],
    $genieConfig['port'],
    $genieConfig['username'],
    $genieConfig['password']
);

if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    $st = WatchChanges::status($genieacs);
    if (empty($st['success'])) {
        jsonResponse(['success' => false, 'message' => 'Gagal membaca status: ' . ($st['error'] ?? '?')]);
    }
    jsonResponse(['success' => true, 'auto' => WatchChanges::isAutoOn(), 'configured_minutes' => WatchChanges::configuredMinutes()] + $st);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jsonResponse(['success' => false, 'message' => 'Method not allowed'], 405);
}

$input = json_decode(file_get_contents('php://input'), true);
$action = is_array($input) ? ($input['action'] ?? '') : '';

if ($action === 'disable') {
    setConfig('watch_auto', '0');   // user sengaja mematikan: tidak dipasang ulang otomatis
    WatchChanges::disable($genieacs);
    jsonResponse(['success' => true, 'auto' => false, 'message' => 'Auto Refresh dimatikan'] + WatchChanges::status($genieacs));
}

if ($action === 'enable') {
    $minutes = intval($input['every_minutes'] ?? WatchChanges::configuredMinutes());
    $r = WatchChanges::enable($genieacs, null, $minutes);
    if (empty($r['success'])) {
        jsonResponse(['success' => false, 'message' => $r['error'] ?? 'Gagal mengaktifkan']);
    }
    setConfig('watch_auto', '1');
    setConfig('watch_every', (string)$minutes);
    jsonResponse(['success' => true, 'auto' => true, 'configured_minutes' => $minutes, 'message' => 'Auto Refresh aktif untuk semua ONU, interval ' . $minutes . ' menit. Berlaku saat tiap ONU inform berikutnya.'] + WatchChanges::status($genieacs));
}

jsonResponse(['success' => false, 'message' => 'Action tidak dikenal']);