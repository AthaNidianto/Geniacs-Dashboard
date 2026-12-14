<?php

namespace App;

/**
 * Auto Refresh: perubahan di ONU pelanggan (WiFi, WAN/PPPoE, binding, port LAN) terbaca GenieACS
 * tanpa harus menekan Refresh/Summon manual.
 *
 * Dipasang ke GenieACS sebagai satu provision + dua preset:
 *  - watch-periodic : event 1 BOOT dan 2 PERIODIC, refresh paling cepat tiap N menit per ONU
 *  - watch-change   : event 4 VALUE CHANGE, refresh langsung (ONU baru saja melapor ada perubahan)
 * Provision juga meminta ONU mengirim inform "4 VALUE CHANGE" saat parameter penting berubah
 * (notifikasi aktif).
 */
class WatchChanges
{
    public const PROVISION = 'watch-changes';
    public const PRESET_PERIODIC = 'watch-periodic';
    public const PRESET_CHANGE = 'watch-change';

    /**
     * Channel khusus: kalau provision ini gagal di sebuah ONU, faultnya terpisah dan tidak
     * menghentikan preset/provision lain (channel "default") milik GenieACS.
     */
    public const CHANNEL = 'watch';

    public const DEFAULT_MINUTES = 15;
    private const ENSURE_THROTTLE_SEC = 600;

    /** Interval refresh periodik yang boleh dipilih (menit). */
    public const ALLOWED_MINUTES = [5, 10, 15, 30, 60];

    public static function script(): string
    {
        return <<<'JS'
// Provision "watch-changes" (dipasang oleh dashboard, jangan diedit manual: akan ditimpa)
// args[0] = jeda minimum antar-refresh (ms). 0 = refresh langsung.
const now = Date.now();
const every = Number(args[0]);
const gap = isNaN(every) ? 900000 : every;
const ts = now - gap;

const IGD = "InternetGatewayDevice";
const WLAN = IGD + ".LANDevice.1.WLANConfiguration.*";
const LANETH = IGD + ".LANDevice.1.LANEthernetInterfaceConfig.*";
const PPP = IGD + ".WANDevice.1.WANConnectionDevice.*.WANPPPConnection.*";
const WIP = IGD + ".WANDevice.1.WANConnectionDevice.*.WANIPConnection.*";

// Parameter yang dipantau (notifikasi aktif). Path wildcard hanya cocok dengan node yang ada di ONU itu,
// jadi nama vendor yang tidak ada (X_HW_* di ZTE, X_CMCC_* di Huawei) dilewati. ExternalIPAddress, status,
// dan counter sengaja tidak dipantau: nilainya berubah terus dan membanjiri inform.
const notify = [
  WLAN + ".SSID",
  WLAN + ".Enable",
  WLAN + ".PreSharedKey.1.KeyPassphrase",
  WLAN + ".Channel",
  PPP + ".Enable",
  PPP + ".Username",
  PPP + ".ConnectionType",
  PPP + ".X_CMCC_ServiceList",
  PPP + ".X_CMCC_LanInterface",
  PPP + ".X_CMCC_VLANMode",
  PPP + ".X_CMCC_VLANIDMark",
  PPP + ".X_HW_VLAN",
  PPP + ".X_HW_SERVICELIST",
  WIP + ".Enable",
  WIP + ".X_HW_VLAN",
  WIP + ".X_HW_SERVICELIST",
  WIP + ".X_CMCC_ServiceList",
  WIP + ".X_CMCC_LanInterface",
  IGD + ".ManagementServer.PeriodicInformInterval"
];
for (const p of notify) {
  declare(p, { value: 1 }, { notification: 2 });
}

// Refresh subtree penting, hanya kalau datanya lebih tua dari jeda
const refresh = [
  WLAN + ".*",
  WLAN + ".PreSharedKey.*.*",
  LANETH + ".*",
  PPP + ".*",
  PPP + ".X_HW_LANBIND.*",
  WIP + ".*",
  WIP + ".X_HW_LANBIND.*"
];
for (const p of refresh) {
  declare(p, { path: ts, value: ts });
}
JS;
    }

    /**
     * Status saat ini: aktif atau tidak, cakupan (semua ONU / satu ONU), dan intervalnya.
     */
    public static function status(GenieACS $g): array
    {
        $res = $g->getPresets(['_id' => ['$regex' => '^watch-']]);
        if (empty($res['success'])) {
            return ['success' => false, 'error' => $res['error'] ?? ('HTTP ' . ($res['http_code'] ?? '?'))];
        }
        $byId = [];
        foreach ((array)($res['data'] ?? []) as $p) {
            if (isset($p['_id'])) {
                $byId[$p['_id']] = $p;
            }
        }
        $periodic = $byId[self::PRESET_PERIODIC] ?? null;
        $change = $byId[self::PRESET_CHANGE] ?? null;

        $prov = $g->getProvisions(['_id' => self::PROVISION]);
        $provisionOk = !empty($prov['success']) && !empty($prov['data']);

        $channelOk = $periodic && $change
            && ($periodic['channel'] ?? 'default') === self::CHANNEL
            && ($change['channel'] ?? 'default') === self::CHANNEL;
        $active = $periodic && $change && $provisionOk && $channelOk;
        $scope = null;
        $deviceId = null;
        $minutes = null;
        if ($periodic) {
            $pre = trim((string)($periodic['precondition'] ?? ''));
            if ($pre === '') {
                $scope = 'all';
            } elseif (preg_match('/^DeviceID\.ID\s*=\s*"(.*)"$/s', $pre, $m)) {
                $scope = 'device';
                $deviceId = stripcslashes($m[1]);
            } else {
                $scope = 'custom';
            }
            $args = $periodic['configurations'][0]['args'] ?? [];
            if (isset($args[0]) && is_numeric($args[0])) {
                $minutes = (int)round(((int)$args[0]) / 60000);
            }
        }

        return [
            'success' => true,
            'active' => (bool)$active,
            'partial' => !$active && ($periodic || $change || $provisionOk),
            'scope' => $scope,
            'device_id' => $deviceId,
            'every_minutes' => $minutes,
        ];
    }

    /**
     * Pasang provision + preset. $deviceId null = semua ONU; terisi = hanya ONU itu (uji).
     */
    public static function enable(GenieACS $g, ?string $deviceId, int $everyMinutes): array
    {
        if (!in_array($everyMinutes, self::ALLOWED_MINUTES, true)) {
            return ['success' => false, 'error' => 'Interval tidak valid'];
        }

        $r = $g->putProvision(self::PROVISION, self::script());
        if (empty($r['success'])) {
            return ['success' => false, 'error' => 'Gagal menyimpan provision: ' . ($r['error'] ?? ('HTTP ' . ($r['http_code'] ?? '?')))];
        }

        $precondition = '';
        if ($deviceId !== null && $deviceId !== '') {
            $precondition = 'DeviceID.ID = ' . json_encode($deviceId, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        }

        $periodic = [
            'weight' => 0,
            'channel' => self::CHANNEL,
            'precondition' => $precondition,
            'events' => ['1 BOOT' => true, '2 PERIODIC' => true],
            'configurations' => [['type' => 'provision', 'name' => self::PROVISION, 'args' => [(string)($everyMinutes * 60000)]]],
        ];
        $change = [
            'weight' => 0,
            'channel' => self::CHANNEL,
            'precondition' => $precondition,
            'events' => ['4 VALUE CHANGE' => true],
            'configurations' => [['type' => 'provision', 'name' => self::PROVISION, 'args' => ['0']]],
        ];

        $r1 = $g->putPreset(self::PRESET_PERIODIC, $periodic);
        $r2 = $g->putPreset(self::PRESET_CHANGE, $change);
        if (empty($r1['success']) || empty($r2['success'])) {
            return ['success' => false, 'error' => 'Gagal menyimpan preset (HTTP ' . ($r1['http_code'] ?? '?') . '/' . ($r2['http_code'] ?? '?') . ')'];
        }

        return ['success' => true];
    }

    /**
     * Interval (menit) yang dipilih user, atau default.
     */
    public static function configuredMinutes(): int
    {
        $m = (int)(\getConfig('watch_every') ?: self::DEFAULT_MINUTES);
        return in_array($m, self::ALLOWED_MINUTES, true) ? $m : self::DEFAULT_MINUTES;
    }

    /**
     * Otomatis aktif kecuali user mematikannya di halaman Auto Refresh.
     */
    public static function isAutoOn(): bool
    {
        return \getConfig('watch_auto') !== '0';
    }

    /**
     * Pastikan provision + preset terpasang untuk SEMUA ONU. Idempoten dan di-throttle
     * (paling sering sekali per 10 menit), jadi aman dipanggil dari endpoint yang sering diakses.
     */
    public static function autoEnsure(GenieACS $g): void
    {
        $flag = sys_get_temp_dir() . '/gacs-watch-ensure.ts';
        if (is_file($flag) && (time() - (int)@filemtime($flag)) < self::ENSURE_THROTTLE_SEC) {
            return;
        }
        @touch($flag);

        if (!self::isAutoOn()) {
            return;
        }
        $minutes = self::configuredMinutes();
        $st = self::status($g);
        if (empty($st['success'])) {
            return;
        }
        if ($st['active'] && $st['scope'] === 'all' && (int)$st['every_minutes'] === $minutes) {
            return;
        }
        $r = self::enable($g, null, $minutes);
        error_log('[watch] auto-enable semua ONU, interval ' . $minutes . ' menit -> ' . (!empty($r['success']) ? 'ok' : ('gagal: ' . ($r['error'] ?? '?'))));
    }

    /**
     * Jalankan autoEnsure SETELAH respons dikirim ke browser, supaya request pemanggil tidak melambat.
     */
    public static function scheduleAutoEnsure(GenieACS $g): void
    {
        register_shutdown_function(function () use ($g) {
            if (function_exists('fastcgi_finish_request')) {
                @fastcgi_finish_request();
            }
            try {
                self::autoEnsure($g);
            } catch (\Throwable $e) {
                error_log('[watch] ' . $e->getMessage());
            }
        });
    }

    /**
     * Lepas preset dan provision. Pengaturan notifikasi yang sudah terpasang di ONU tidak dibatalkan
     * (tidak berbahaya), ONU hanya tidak lagi di-refresh otomatis.
     */
    public static function disable(GenieACS $g): array
    {
        $g->deletePreset(self::PRESET_PERIODIC);
        $g->deletePreset(self::PRESET_CHANGE);
        $g->deleteProvision(self::PROVISION);
        return ['success' => true];
    }
}