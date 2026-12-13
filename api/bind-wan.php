<?php

/**
 * Bind LAN / SSID ke WAN yang sudah ada (Huawei X_HW_LANBIND).
 *
 * Dipanggil frontend setelah add-wan-config.php, di sesi TR-069 terpisah. Binding yang dikirim
 * bersamaan dengan pembuatan WAN ditimpa ONU Huawei (nilai kembali 0 tanpa fault).
 * Nilai X_HW_LANBIND.* bertipe xsd:unsignedInt (0/1); xsd:boolean ditolak ONU (9007).
 *
 * Input : {device_id, connection_path, lan:[1-4...], ssid:[1-8...]}
 * Output: success, ready (WAN sudah terbaca di GenieACS), queued
 */

require_once __DIR__ . '/../config/config.php';

use App\GenieACS;

header('Content-Type: application/json');

requireLogin();

function bindResponse($success, $message, $extra = []) {
    jsonResponse(array_merge(['success' => $success, 'message' => $message], $extra));
}

$input = json_decode(file_get_contents('php://input'), true);

if (!is_array($input) || empty($input['device_id']) || empty($input['connection_path'])) {
    bindResponse(false, 'Missing required fields: device_id, connection_path');
}

$deviceId = (string)$input['device_id'];
$path = (string)$input['connection_path'];

if (!preg_match('/^InternetGatewayDevice\.WANDevice\.1\.WANConnectionDevice\.(\d+)\.(WANPPPConnection|WANIPConnection)\.(\d+)$/', $path)) {
    bindResponse(false, 'connection_path tidak valid');
}

$lan = [];
foreach ((array)($input['lan'] ?? []) as $i) {
    $i = intval($i);
    if ($i < 1 || $i > 8) {
        bindResponse(false, 'Index LAN tidak valid (1-8)');
    }
    $lan[$i] = $i;
}
$ssid = [];
foreach ((array)($input['ssid'] ?? []) as $i) {
    $i = intval($i);
    if ($i < 1 || $i > 8) {
        bindResponse(false, 'Index SSID tidak valid (1-8)');
    }
    $ssid[$i] = $i;
}
if (!$lan && !$ssid) {
    bindResponse(false, 'Tidak ada LAN/SSID yang dipilih');
}

$db = getDBConnection();
$stmt = $db->prepare("SELECT host, port, username, password FROM genieacs_credentials LIMIT 1");
$stmt->execute();
$genieConfig = $stmt->get_result()->fetch_assoc();
if (!$genieConfig) {
    bindResponse(false, 'GenieACS credentials not configured');
}

$genieacs = new GenieACS(
    $genieConfig['host'],
    $genieConfig['port'],
    $genieConfig['username'],
    $genieConfig['password']
);

// WAN harus sudah terbaca di GenieACS (dibuat sesi sebelumnya dan sudah di-refresh) dan punya X_HW_LANBIND.
// Kalau belum, frontend mencoba lagi nanti; task tidak diantrikan.
$devRes = $genieacs->getDevices(['_id' => $deviceId], 1, 0, $path . '.X_HW_LANBIND');
$node = $devRes['data'][0] ?? [];
foreach (explode('.', $path) as $seg) {
    $node = (is_array($node) && isset($node[$seg])) ? $node[$seg] : null;   // "1" dan 1 sama kuncinya di PHP
    if ($node === null) {
        break;
    }
}
$bindNode = is_array($node) ? ($node['X_HW_LANBIND'] ?? null) : null;
if (!is_array($bindNode) || !$bindNode) {
    bindResponse(false, 'WAN belum terbentuk di ONU / belum terbaca, coba lagi sebentar', ['ready' => false]);
}

// LAN dalam satu paket, tiap SSID satu paket: kalau ONU menolak satu SSID (misalnya nonaktif),
// yang lain tetap diterapkan.
$base = $path . '.X_HW_LANBIND.';
$tasks = [];
if ($lan) {
    $vals = [];
    foreach ($lan as $i) {
        $vals[] = [$base . "Lan{$i}Enable", 1, 'xsd:unsignedInt'];
    }
    $tasks[] = ['name' => 'setParameterValues', 'parameterValues' => $vals];
}
foreach ($ssid as $i) {
    $tasks[] = ['name' => 'setParameterValues', 'parameterValues' => [[$base . "SSID{$i}Enable", 1, 'xsd:unsignedInt']]];
}
$tasks[] = ['name' => 'refreshObject', 'objectName' => $path . '.X_HW_LANBIND'];

// Smart Queuing: hanya task terakhir yang membangunkan ONU
$lastIndex = count($tasks) - 1;
foreach ($tasks as $i => $task) {
    $res = $genieacs->queueTask($deviceId, $task, $i === $lastIndex);
    error_log(sprintf('[bind-wan] %s task %d (%s) -> http=%s', $path, $i, $task['name'], $res['http_code'] ?? '?'));
    if (empty($res['success'])) {
        $msg = $res['error'] ?? ('HTTP ' . ($res['http_code'] ?? '?'));
        bindResponse(false, 'Gagal mengantrikan task bind: ' . $msg, ['ready' => true]);
    }
}

bindResponse(true, 'Binding dikirim ke ONU: ' . ($lan ? 'LAN ' . implode(',', $lan) : '') . ($lan && $ssid ? ' + ' : '') . ($ssid ? 'SSID ' . implode(',', $ssid) : ''), [
    'ready' => true,
    'queued' => count($tasks),
    'lan' => array_values($lan),
    'ssid' => array_values($ssid),
]);