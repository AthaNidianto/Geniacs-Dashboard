<?php
require_once __DIR__ . '/config/config.php';
requireLogin();

if (function_exists('isMonitor') && isMonitor()) {
    redirect('/dashboard.php');
}

$pageTitle = 'Auto Refresh';
$currentPage = 'watch';

$genieacsConfigured = isGenieACSConfigured();

include __DIR__ . '/views/layouts/header.php';
?>

<?php if (!$genieacsConfigured): ?>
    <div class="alert alert-warning">
        <i class="bi bi-exclamation-triangle"></i>
        GenieACS belum dikonfigurasi. Silakan konfigurasi terlebih dahulu di
        <a href="/configuration.php">halaman Configuration</a>.
    </div>
<?php else: ?>
    <div class="card">
        <div class="card-header">
            <i class="bi bi-arrow-repeat"></i> Auto Refresh perubahan ONU
        </div>
        <div class="card-body">
            <p class="text-muted mb-3">
                Aktif <strong>otomatis untuk semua ONU</strong>, tidak perlu diatur. Perubahan di ONU pelanggan
                (WiFi, WAN/PPPoE, binding, port LAN) terbaca tanpa menekan Refresh atau Summon: ONU melapor saat
                parameter penting berubah, dan datanya diambil ulang berkala sebagai jaring pengaman.
            </p>

            <div id="watch-status" class="alert alert-secondary d-flex align-items-center gap-2" role="status">
                <span class="spinner-border spinner-border-sm"></span> Membaca status...
            </div>

            <div class="row g-3 align-items-end">
                <div class="col-12 col-md-6">
                    <label class="form-label fw-semibold" for="watch-interval">Refresh berkala paling cepat tiap</label>
                    <select class="form-select" id="watch-interval">
                        <option value="5">5 menit</option>
                        <option value="10">10 menit</option>
                        <option value="15" selected>15 menit</option>
                        <option value="30">30 menit</option>
                        <option value="60">60 menit</option>
                    </select>
                    <div class="form-text">
                        Kalau ONU melapor ada perubahan, refresh langsung jalan tanpa menunggu interval ini.
                        Makin sering, makin berat untuk ONU dan GenieACS.
                    </div>
                </div>
                <div class="col-12 col-md-6">
                    <button class="btn btn-outline-danger" id="watch-btn-toggle" type="button">
                        <i class="bi bi-stop-circle"></i> Matikan
                    </button>
                </div>
            </div>

            <hr>
            <div class="small text-muted">
                <strong>Catatan:</strong> sebagian firmware ONU membatasi jumlah parameter yang dipantau atau
                mengabaikan notifikasi. Kalau perubahan baru terlihat setelah beberapa menit, yang bekerja adalah
                refresh berkala: tetap berfungsi, hanya tidak instan. Mematikan menghentikan refresh otomatis dan
                tidak dipasang ulang sampai kamu menyalakannya lagi.
            </div>
        </div>
    </div>

    <script src="/assets/js/watch.js?v=<?php echo @filemtime(__DIR__ . '/assets/js/watch.js') ?: time(); ?>"></script>

    <?php include __DIR__ . '/views/layouts/footer.php'; ?>
<?php endif; ?>