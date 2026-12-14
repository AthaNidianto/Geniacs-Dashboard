<?php

/**
 * Auto Refresh (pantau perubahan ONU).
 *
 *  GET                                   -> status
 *  POST {action:"enable", scope:"all"|"device", device_id?, every_minutes}
 *  POST {action:"disable"}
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
    jsonResponse(['success' => true] + $st);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    jsonResponse(['success' => false, 'message' => 'Method not allowed'], 405);
}

$input = json_decode(file_get_contents('php://input'), true);
$action = is_array($input) ? ($input['action'] ?? '') : '';

if ($action === 'disable') {
    WatchChanges::disable($genieacs);
    jsonResponse(['success' => true, 'message' => 'Auto Refresh dinonaktifkan'] + WatchChanges::status($genieacs));
}

if ($action === 'enable') {
    $scope = $input['scope'] ?? 'all';
    $minutes = intval($input['every_minutes'] ?? 15);
    $deviceId = null;

    if ($scope === 'device') {
        $deviceId = trim((string)($input['device_id'] ?? ''));
        if ($deviceId === '') {
            jsonResponse(['success' => false, 'message' => 'ID ONU wajib diisi untuk mode uji satu ONU']);
        }
        $chk = $genieacs->getDevices(['_id' => $deviceId], 1, 0, '_id');
        if (empty($chk['success']) || empty($chk['data'])) {
            jsonResponse(['success' => false, 'message' => 'ONU dengan ID itu tidak ditemukan di GenieACS']);
        }
    } elseif ($scope !== 'all') {
        jsonResponse(['success' => false, 'message' => 'Scope tidak valid']);
    }

    $r = WatchChanges::enable($genieacs, $deviceId, $minutes);
    if (empty($r['success'])) {
        jsonResponse(['success' => false, 'message' => $r['error'] ?? 'Gagal mengaktifkan']);
    }
    $msg = $deviceId
        ? 'Auto Refresh aktif untuk ONU ' . $deviceId . ' saja. Mulai berlaku saat ONU inform berikutnya.'
        : 'Auto Refresh aktif untuk semua ONU. Mulai berlaku saat tiap ONU inform berikutnya.';
    jsonResponse(['success' => true, 'message' => $msg] + WatchChanges::status($genieacs));
}

jsonResponse(['success' => false, 'message' => 'Action tidak dikenal']);