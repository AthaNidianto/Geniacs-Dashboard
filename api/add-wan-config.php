<?php

/**
 * Add New WAN Connection Configuration (vendor-aware: Huawei HG8145V5 & ZTE F663NV3A)
 *
 * Huawei : setiap WAN punya slot WANConnectionDevice sendiri (slot baru = max+1, instance 1)
 *          VLAN  -> X_HW_VLAN, Service -> X_HW_SERVICELIST, Bind -> X_HW_LANBIND.*
 * ZTE    : semua WAN ada di slot 1, WAN baru = instance berikutnya di slot itu
 *          VLAN  -> X_CT-COM_VLANID, Service -> X_CT-COM_ServiceList, Bind -> X_CT-COM_LanInterface
 *          Firmware CMCC (mis. F663NV3A): X_CMCC_VLANIDMark/X_CMCC_VLANMode, X_CMCC_ServiceList, X_CMCC_LanInterface
 *
 * VLAN dan ServiceList opsional: kalau kosong tidak dikirim ke ONU.
 * Smart Queuing: semua task diantrekan tanpa connection_request, hanya task terakhir yang membangunkan ONU.
 */

require_once __DIR__ . '/../config/config.php';

use App\GenieACS;

header('Content-Type: application/json');

// Require login
requireLogin();

// Pembungkus: jsonResponse() di helpers.php menerima array, bukan (sukses, pesan, data)
function wanResponse($success, $message, $extra = []) {
    jsonResponse(array_merge(['success' => $success, 'message' => $message], $extra));
}

// Kunci numerik dari array hasil json_decode. Kunci "1","2" berubah jadi int di PHP, dan
// ctype_digit() mengembalikan false untuk int, jadi harus dicast ke string dulu.
function numericKeys($arr) {
    $out = [];
    foreach ((array)$arr as $k => $_) {
        if (ctype_digit((string)$k)) {
            $out[] = intval($k);
        }
    }
    sort($out);
    return $out;
}

// Get POST data
$input = json_decode(file_get_contents('php://input'), true);

// Validate required fields
if (!isset($input['device_id']) || !isset($input['connection_type']) || !isset($input['parameters'])) {
    wanResponse(false, 'Missing required fields: device_id, connection_type, parameters');
}

$deviceId = $input['device_id'];
$requestedSlot = intval($input['connection_index'] ?? 0);
$connectionType = strtolower($input['connection_type']); // "ppp" or "ip"
$connectionName = $input['name'] ?? '';
$parameters = $input['parameters'];
$autoBindLan = ($connectionType === 'ppp') && !empty($input['auto_bind_lan']);   // PPPoE: bind otomatis ke semua port LAN + SSID WiFi
$noVlan = !empty($input['no_vlan']);   // "Paksa tanpa VLAN": tulis 0 ke parameter VLAN (hanya kalau VLAN tidak diisi)

// Validate connection type
if (!in_array($connectionType, ['ppp', 'ip'])) {
    wanResponse(false, 'Invalid connection type. Must be "ppp" or "ip".');
}

// Allowed parameters (nama logis dari frontend)
$allowedKeys = [
    'Name', 'Enable', 'ConnectionType', 'Username', 'Password', 'NATEnabled',
    'X_CT-COM_ServiceList', 'X_CT-COM_LanInterface', 'X_CT-COM_VLANID',
];
foreach ($parameters as $key => $value) {
    if (!in_array($key, $allowedKeys, true)) {
        wanResponse(false, "Invalid parameter: {$key}");
    }
}

// For PPPoE connections, username and password are required
if ($connectionType === 'ppp') {
    if (empty($parameters['Username']) || empty($parameters['Password'])) {
        wanResponse(false, 'Username and Password are required for PPPoE connections');
    }
}

// Get GenieACS credentials
$db = getDBConnection();
$stmt = $db->prepare("SELECT host, port, username, password FROM genieacs_credentials LIMIT 1");
$stmt->execute();
$result = $stmt->get_result();
$genieConfig = $result->fetch_assoc();

if (!$genieConfig) {
    wanResponse(false, 'GenieACS credentials not configured');
}

// Initialize GenieACS client
$genieacs = new GenieACS(
    $genieConfig['host'],
    $genieConfig['port'],
    $genieConfig['username'],
    $genieConfig['password']
);

$tStart = microtime(true);
error_log(sprintf('[add-wan] input type=%s auto_bind_lan=%s bind_interfaces=%s no_vlan=%s',
    $connectionType,
    var_export($input['auto_bind_lan'] ?? null, true),
    json_encode($input['bind_interfaces'] ?? null),
    var_export($input['no_vlan'] ?? null, true)
));

// Baca WAN yang sudah ada di ONU (dari data yang tersimpan di GenieACS)
$wcdRoot = 'InternetGatewayDevice.WANDevice.1.WANConnectionDevice';
$subKey = ($connectionType === 'ppp') ? 'WANPPPConnection' : 'WANIPConnection';
$devRes = $genieacs->getDevices(['_id' => $deviceId], 1, 0, $wcdRoot);
$wcd = $devRes['data'][0]['InternetGatewayDevice']['WANDevice']['1']['WANConnectionDevice'] ?? [];

// Deteksi vendor: Huawei punya parameter X_HW_*, atau ID perangkat HG8*/EG8*/HUAWEI/OUI 00259E
$isHuawei = (strpos(json_encode($wcd), 'X_HW_') !== false)
    || (bool)preg_match('/[EH]G8|HUAWEI|^00259E-/i', rawurldecode($deviceId));

// ZTE: sebagian firmware (mis. F663NV3A) memakai prefix X_CMCC_ untuk service list, VLAN, dan binding,
// bukan X_CT-COM_. Nama X_CT-COM_* di firmware itu tidak ada dan diam-diam tidak berefek.
$isCmcc = !$isHuawei && (strpos(json_encode($wcd), 'X_CMCC_') !== false);
$zteSvcLeaf  = $isCmcc ? 'X_CMCC_ServiceList'   : 'X_CT-COM_ServiceList';
$zteLanLeaf  = $isCmcc ? 'X_CMCC_LanInterface'  : 'X_CT-COM_LanInterface';
$zteVlanLeaf = $isCmcc ? 'X_CMCC_VLANIDMark'    : 'X_CT-COM_VLANID';

// ZTE PPPoE: nilai yang valid PPPoE_Routed/PPPoE_Bridged (PossibleConnectionTypes), bukan IP_Routed
if (!$isHuawei && $connectionType === 'ppp' && (($parameters['ConnectionType'] ?? '') === 'IP_Routed')) {
    $parameters['ConnectionType'] = 'PPPoE_Routed';
}

// Slot (WANConnectionDevice) yang ada
$slots = array_values(array_filter(array_keys($wcd), function ($k) {
    return ctype_digit((string)$k);
}));
$slots = array_map('intval', $slots);
sort($slots);

$needNewSlot = false;
if ($isHuawei) {
    // Huawei: satu WAN per slot. Pakai slot yang diminta kalau belum punya koneksi tipe ini,
    // selain itu buat slot baru (max + 1).
    $hasConnInRequested = $requestedSlot > 0
        && isset($wcd[(string)$requestedSlot][$subKey])
        && is_array($wcd[(string)$requestedSlot][$subKey])
        && count(numericKeys($wcd[(string)$requestedSlot][$subKey])) > 0;

    if ($requestedSlot > 0 && in_array($requestedSlot, $slots, true) && !$hasConnInRequested) {
        $slot = $requestedSlot;
    } else {
        $slot = ($slots ? max($slots) : 0) + 1;
        $needNewSlot = true;
    }
    $instance = 1;
} else {
    // ZTE / lainnya: WAN baru = instance berikutnya di slot yang sudah ada
    $slot = $slots ? min($slots) : 1;
    if (!$slots) {
        $needNewSlot = true;
    }
    $existingInst = [];
    if (isset($wcd[(string)$slot][$subKey]) && is_array($wcd[(string)$slot][$subKey])) {
        $existingInst = numericKeys($wcd[(string)$slot][$subKey]);
    }
    $instance = $existingInst ? max($existingInst) + 1 : 1;
}

$basePath = "{$wcdRoot}.{$slot}.{$subKey}.{$instance}";

// Binding manual: daftar {type: lan|ssid, index: 1-8} yang dipilih user. Menang atas bind otomatis.
$manualBound = [];
if (!empty($input['bind_interfaces']) && is_array($input['bind_interfaces']) && empty($parameters['X_CT-COM_LanInterface'])) {
    $paths = [];
    foreach ($input['bind_interfaces'] as $bi) {
        $type = is_array($bi) ? ($bi['type'] ?? '') : '';
        $idx = is_array($bi) ? intval($bi['index'] ?? 0) : 0;
        if (!in_array($type, ['lan', 'ssid'], true) || $idx < 1 || $idx > 8) {
            wanResponse(false, 'bind_interfaces tidak valid (type lan/ssid, index 1-8)');
        }
        $key = $type . $idx;
        if (isset($manualBound[$key])) {
            continue;
        }
        $manualBound[$key] = ($type === 'lan' ? 'LAN ' : 'SSID ') . $idx;
        $paths[] = ($type === 'lan')
            ? "InternetGatewayDevice.LANDevice.1.LANEthernetInterfaceConfig.{$idx}"
            : "InternetGatewayDevice.LANDevice.1.WLANConfiguration.{$idx}";
    }
    if ($paths) {
        $parameters['X_CT-COM_LanInterface'] = implode(',', $paths);
    }
}

// Bind otomatis: semua port LAN (maks 4) + semua SSID WiFi yang ada di ONU (2.4G dan 5G).
// Tanpa SSID, WiFi tidak punya jalur ke WAN ini dan klien WiFi tidak dapat internet.
// Port/SSID diambil dari data ONU; LAN kosong -> LAN 1-4. SSID kosong -> tidak ada yang dibind (tidak ditebak).
// Nilai manual (X_CT-COM_LanInterface / bind_interfaces) didahulukan.
$autoBoundLan = [];
$autoBoundSsid = [];
$autoSkipped = [];
if ($autoBindLan && empty($parameters['X_CT-COM_LanInterface'])) {
    $bindRes = $genieacs->getDevices(
        ['_id' => $deviceId], 1, 0,
        'InternetGatewayDevice.LANDevice.1.LANEthernetInterfaceConfig,InternetGatewayDevice.LANDevice.1.WLANConfiguration'
    );
    $lanRoot = $bindRes['data'][0]['InternetGatewayDevice']['LANDevice']['1'] ?? [];

    $lanIdx = numericKeys($lanRoot['LANEthernetInterfaceConfig'] ?? []);
    $lanIdx = array_slice($lanIdx, 0, 4);
    if (!$lanIdx) {
        $lanIdx = [1, 2, 3, 4];
    }

    $ssidIdx = numericKeys($lanRoot['WLANConfiguration'] ?? []);
    if ($isHuawei) {
        // Huawei menolak bind ke SSID yang nonaktif (kotaknya abu-abu di web ONU). Hanya SSID aktif yang dibind.
        $ssidIdx = array_values(array_filter($ssidIdx, function ($i) use ($lanRoot) {
            $en = $lanRoot['WLANConfiguration'][$i]['Enable']['_value'] ?? $lanRoot['WLANConfiguration'][(string)$i]['Enable']['_value'] ?? null;
            return $en === true || $en === 1 || $en === '1' || $en === 'true';
        }));
    }
    $ssidIdx = array_values(array_filter($ssidIdx, function ($i) { return $i >= 1 && $i <= 8; }));

    // ZTE: port/SSID yang sudah di-bind ke WAN lain dilewati, karena ONU menolak mengaktifkan WAN
    // yang berebut port dengan WAN lain.
    if (!$isHuawei) {
        $usedLan = [];
        $usedSsid = [];
        $scan = function ($node) use (&$scan, &$usedLan, &$usedSsid) {
            foreach ((array)$node as $k => $v) {
                if (!is_array($v)) {
                    continue;
                }
                if (($k === 'X_CMCC_LanInterface' || $k === 'X_CT-COM_LanInterface') && isset($v['_value']) && is_string($v['_value'])) {
                    foreach (preg_split('/[,;\s]+/', $v['_value']) as $ref) {
                        if (preg_match('/LANEthernetInterfaceConfig\.(\d+)/', $ref, $m)) {
                            $usedLan[intval($m[1])] = true;
                        } elseif (preg_match('/WLANConfiguration\.(\d+)/', $ref, $m)) {
                            $usedSsid[intval($m[1])] = true;
                        }
                    }
                    continue;
                }
                $scan($v);
            }
        };
        $scan($wcd);
        foreach ($lanIdx as $i) {
            if (isset($usedLan[$i])) {
                $autoSkipped[] = "LAN {$i}";
            }
        }
        foreach ($ssidIdx as $i) {
            if (isset($usedSsid[$i])) {
                $autoSkipped[] = "SSID {$i}";
            }
        }
        $lanIdx = array_values(array_filter($lanIdx, function ($i) use ($usedLan) { return !isset($usedLan[$i]); }));
        $ssidIdx = array_values(array_filter($ssidIdx, function ($i) use ($usedSsid) { return !isset($usedSsid[$i]); }));
    }
    $autoBoundLan = $lanIdx;
    $autoBoundSsid = $ssidIdx;
    $paths = array_map(function ($i) {
        return "InternetGatewayDevice.LANDevice.1.LANEthernetInterfaceConfig.{$i}";
    }, $lanIdx);
    foreach ($ssidIdx as $i) {
        $paths[] = "InternetGatewayDevice.LANDevice.1.WLANConfiguration.{$i}";
    }
    if ($paths) {
        $parameters['X_CT-COM_LanInterface'] = implode(',', $paths);
    }
}

// Susun parameter dengan nama sesuai vendor
$genieParams = [];

if (!empty($connectionName)) {
    $genieParams[$basePath . '.Name'] = $connectionName;
}

foreach ($parameters as $key => $value) {
    switch ($key) {
        case 'X_CT-COM_VLANID':
            // opsional
            if ($value === '' || $value === null || !is_numeric($value) || intval($value) < 1) {
                break;
            }
            $genieParams[$basePath . ($isHuawei ? '.X_HW_VLAN' : '.' . $zteVlanLeaf)] = intval($value);
            break;

        case 'X_CT-COM_ServiceList':
            // opsional
            if ($value === '' || $value === null) {
                break;
            }
            $genieParams[$basePath . ($isHuawei ? '.X_HW_SERVICELIST' : '.' . $zteSvcLeaf)] = (string)$value;
            break;

        case 'X_CT-COM_LanInterface':
            if ($value === '' || $value === null) {
                break;
            }
            if ($isHuawei) {
                foreach (preg_split('/[,;\s]+/', (string)$value) as $iface) {
                    if (preg_match('/LANEthernetInterfaceConfig\.(\d+)/', $iface, $m)) {
                        $genieParams[$basePath . ".X_HW_LANBIND.Lan{$m[1]}Enable"] = true;
                    } elseif (preg_match('/WLANConfiguration\.(\d+)/', $iface, $m)) {
                        $genieParams[$basePath . ".X_HW_LANBIND.SSID{$m[1]}Enable"] = true;
                    }
                }
            } else {
                $genieParams[$basePath . '.' . $zteLanLeaf] = (string)$value;
            }
            break;

        case 'Name':
            // nama diatur lewat field "name" di atas
            if (empty($connectionName) && $value !== '') {
                $genieParams[$basePath . '.Name'] = (string)$value;
            }
            break;

        default:
            $genieParams[$basePath . '.' . $key] = $value;
    }
}

// Susun daftar task
$tasks = [];

if ($needNewSlot) {
    $tasks[] = ['name' => 'addObject', 'objectName' => $wcdRoot];
    // Slot baru dibuat ONU = nomor berikutnya
    if ($isHuawei || !$slots) {
        $newSlot = ($slots ? max($slots) : 0) + 1;
        if ($newSlot !== $slot) {
            wanResponse(false, 'Slot tidak konsisten, coba muat ulang halaman lalu ulangi.');
        }
    }
}
$tasks[] = ['name' => 'addObject', 'objectName' => "{$wcdRoot}.{$slot}.{$subKey}"];

// Format yang benar: [[path, value, type], ...]
$boolLeaf = ['Enable', 'NATEnabled'];
$uintLeaf = ['X_HW_VLAN', 'X_CT-COM_VLANID', 'X_CMCC_VLANIDMark', 'X_CMCC_VLANMode'];
$values = [];
foreach ($genieParams as $fullPath => $val) {
    $leaf = substr($fullPath, strrpos($fullPath, '.') + 1);
    if (preg_match('/^(Lan|SSID)\d+Enable$/', $leaf)) {
        // X_HW_LANBIND di Huawei bertipe angka (0/1), bukan boolean: xsd:boolean ditolak ONU (9007).
        $type = 'xsd:unsignedInt';
        $val = filter_var($val, FILTER_VALIDATE_BOOLEAN) ? 1 : 0;
    } elseif (in_array($leaf, $boolLeaf, true)) {
        $type = 'xsd:boolean';
        $val = filter_var($val, FILTER_VALIDATE_BOOLEAN);
    } elseif (in_array($leaf, $uintLeaf, true)) {
        $type = 'xsd:unsignedInt';
        $val = intval($val);
    } else {
        $type = 'xsd:string';
        $val = (string)$val;
    }
    $values[] = [$fullPath, $val, $type];
}
if ($isHuawei) {
    // Binding LAN/SSID TIDAK dikirim di sesi pembuatan WAN: ONU Huawei menimpa binding itu saat
    // menyelesaikan WAN (nilai kembali 0 tanpa fault). Binding dikirim belakangan lewat
    // api/bind-wan.php, di sesi terpisah, yang dipicu frontend setelah WAN terbentuk.
    $hwCore = [];
    foreach ($values as $v) {
        $leaf = substr($v[0], strrpos($v[0], '.') + 1);
        if (preg_match('/^(Lan|SSID)\d+Enable$/', $leaf)) {
            continue;
        }
        $hwCore[] = $v;
    }
    $tasks[] = ['name' => 'setParameterValues', 'parameterValues' => $hwCore];
} else {
    // ZTE menolak SELURUH perintah (cwmp.9003) kalau satu parameter saja ditolak.
    // Parameter inti dikirim satu paket, parameter tambahan (service/VLAN/bind) dikirim
    // satu per satu, jadi satu yang ditolak tidak membatalkan yang lain.
    // Enable dikirim PALING AKHIR (setelah service list, VLAN, binding): WAN baru bawaan ONU masih
    // setengah jadi (VLAN 1, service kosong), dan ONU menolak Enable=true (9003) pada konfigurasi itu.
    $coreLeaves = ['Name', 'ConnectionType', 'NATEnabled', 'Username', 'Password'];
    $core = [];
    $extras = [];
    $zteEnable = null;
    foreach ($values as $v) {
        $leaf = substr($v[0], strrpos($v[0], '.') + 1);
        if ($leaf === 'Enable') {
            $zteEnable = $v;
        } elseif (in_array($leaf, $coreLeaves, true)) {
            $core[] = $v;
        } else {
            $extras[] = $v;
        }
    }
    if ($core) {
        $tasks[] = ['name' => 'setParameterValues', 'parameterValues' => $core];
    }
    foreach ($extras as $v) {
        $tasks[] = ['name' => 'setParameterValues', 'parameterValues' => [$v]];
    }
}

// Huawei: daftar bind yang ditunda (dikirim frontend ke api/bind-wan.php setelah WAN terbentuk)
$bindDeferred = null;
if ($isHuawei) {
    $dLan = [];
    $dSsid = [];
    foreach ($genieParams as $fullPath => $val) {
        if (preg_match('/X_HW_LANBIND\.Lan(\d+)Enable$/', $fullPath, $m)) {
            $dLan[] = intval($m[1]);
        } elseif (preg_match('/X_HW_LANBIND\.SSID(\d+)Enable$/', $fullPath, $m)) {
            $dSsid[] = intval($m[1]);
        }
    }
    if ($dLan || $dSsid) {
        $bindDeferred = ['path' => $basePath, 'lan' => $dLan, 'ssid' => $dSsid];
    }
}

// "Paksa tanpa VLAN": ONU mengisi VLAN bawaan sendiri (sering 1) saat objek WAN dibuat. Tulis 0 sebagai
// task TERPISAH, jadi kalau firmware menolak nilai 0 pembuatan WAN-nya tidak ikut batal.
// Dilewati kalau user mengisi VLAN (VLAN yang diisi yang menang).
$vlanLeaf = $isHuawei ? 'X_HW_VLAN' : $zteVlanLeaf;
$noVlanApplied = false;
if ($noVlan && !isset($genieParams[$basePath . '.' . $vlanLeaf])) {
    if ($isCmcc) {
        // CMCC: VLANMode 0 = tanpa VLAN (sama seperti WAN internet yang sehat), VLANIDMark ikut 0
        $tasks[] = ['name' => 'setParameterValues', 'parameterValues' => [[$basePath . '.X_CMCC_VLANMode', 0, 'xsd:unsignedInt']]];
    }
    $tasks[] = ['name' => 'setParameterValues', 'parameterValues' => [[$basePath . '.' . $vlanLeaf, 0, 'xsd:unsignedInt']]];
    $noVlanApplied = true;
}

// ZTE: Enable terakhir, setelah semua konfigurasi WAN lengkap
if (!$isHuawei && !empty($zteEnable)) {
    $tasks[] = ['name' => 'setParameterValues', 'parameterValues' => [$zteEnable]];
}

// Refresh supaya dashboard langsung dapat data terbaru
$tasks[] = ['name' => 'refreshObject', 'objectName' => $wcdRoot];

// Smart Queuing: hanya task terakhir yang membangunkan ONU
$lastIndex = count($tasks) - 1;
foreach ($tasks as $i => $task) {
    $res = $genieacs->queueTask($deviceId, $task, $i === $lastIndex);

    error_log(sprintf(
        '[add-wan] %s slot=%d inst=%d task %d (%s) -> http=%s %.2fs',
        $isHuawei ? 'huawei' : 'zte/other',
        $slot,
        $instance,
        $i,
        $task['name'],
        $res['http_code'] ?? '-',
        microtime(true) - $tStart
    ));

    if (!$res['success']) {
        $msg = $res['error'] ?? ('HTTP ' . ($res['http_code'] ?? '?'));
        wanResponse(false, 'Gagal mengantrikan task WAN: ' . $msg);
    }
}

// Huawei: kirim binding LAN/SSID di sesi TR-069 TERPISAH, sesudah WAN selesai dibuat.
// Task terakhir dengan connection request dibalas 200 kalau ONU sudah selesai memprosesnya (202 = belum),
// jadi 200 berarti WAN sudah ada. Binding yang digabung dengan pembuatan WAN ditimpa ONU (kembali 0 tanpa fault).
// Kalau ONU belum merespons (bukan 200), bind_deferred dikembalikan dan frontend mencoba lewat api/bind-wan.php.
$bindSentNow = false;
if ($bindDeferred && intval($res['http_code'] ?? 0) === 200) {
    $bBase = $bindDeferred['path'] . '.X_HW_LANBIND.';
    $bTasks = [];
    if ($bindDeferred['lan']) {
        $bv = [];
        foreach ($bindDeferred['lan'] as $i) {
            $bv[] = [$bBase . "Lan{$i}Enable", 1, 'xsd:unsignedInt'];
        }
        $bTasks[] = ['name' => 'setParameterValues', 'parameterValues' => $bv];
    }
    foreach ($bindDeferred['ssid'] as $i) {
        $bTasks[] = ['name' => 'setParameterValues', 'parameterValues' => [[$bBase . "SSID{$i}Enable", 1, 'xsd:unsignedInt']]];
    }
    $bTasks[] = ['name' => 'refreshObject', 'objectName' => $bindDeferred['path'] . '.X_HW_LANBIND'];
    $bLast = count($bTasks) - 1;
    $bindSentNow = true;
    foreach ($bTasks as $i => $bt) {
        $bres = $genieacs->queueTask($deviceId, $bt, $i === $bLast);
        error_log(sprintf('[add-wan] bind task %d (%s) -> http=%s %.2fs', $i, $bt['name'], $bres['http_code'] ?? '-', microtime(true) - $tStart));
        if (empty($bres['success'])) {
            $bindSentNow = false;
            break;
        }
    }
    if ($bindSentNow) {
        $bindSent = $bindDeferred;
        $bindDeferred = null;
    }
}

wanResponse(true, 'Perintah WAN dikirim ke ONU. Data akan muncul setelah ONU memproses (sekitar 1 menit).'
    . (($manualBound && !$isHuawei) ? ' Binding ' . implode(', ', $manualBound) . ' ikut dikirim; cek kolom binding di kartu WAN setelah ONU memproses.' : '')
    . (!empty($bindSent) ? ' Binding LAN ' . implode(',', $bindSent['lan']) . ($bindSent['ssid'] ? ' + SSID ' . implode(',', $bindSent['ssid']) : '') . ' dikirim di sesi terpisah; cek kolom binding di kartu WAN setelah ONU memproses.' : '')
    . ($bindDeferred ? ' Binding LAN/SSID akan dikirim otomatis setelah WAN terbentuk (sekitar 30 detik); biarkan halaman ini terbuka.' : '')
    . (($autoBoundLan && !$isHuawei) ? ' Binding LAN ' . implode(',', $autoBoundLan) . ($autoBoundSsid ? ' + SSID ' . implode(',', $autoBoundSsid) : ' (SSID WiFi tidak terbaca di data ONU, WiFi belum di-bind)') . ' ikut dikirim; cek kolom binding di kartu WAN setelah ONU memproses.' : '')
    . (!empty($autoSkipped) ? ' Dilewati karena sudah dipakai WAN lain: ' . implode(', ', $autoSkipped) . '.' : '')
    . ($noVlanApplied ? ' VLAN dikosongkan (0); cek kartu WAN setelah ONU memproses, kalau VLAN masih terisi berarti firmware menolak nilai 0.' : ''), [
    'no_vlan_requested' => $noVlanApplied,
    'auto_bound_lan' => $autoBoundLan,
    'auto_bound_ssid' => $autoBoundSsid,
    'bind_deferred' => $bindDeferred,
    'bind_sent' => $bindSent ?? null,
    'manual_bound' => array_values($manualBound),
    'task_status' => 'queued',
    'vendor' => $isHuawei ? 'huawei' : ($isCmcc ? 'zte-cmcc' : 'zte'),
    'auto_bind_skipped' => $autoSkipped,
    'connection_index' => $slot,
    'connection_instance' => $instance,
    'connection_type' => $connectionType,
    'tasks_queued' => count($tasks),
    'connection_path' => $basePath
]);