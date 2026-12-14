// Halaman Auto Refresh: status, ubah interval, matikan / nyalakan lagi
(function () {
    const API = '/api/watch-changes.php';
    let busy = false;
    let isOn = true;

    const $ = (id) => document.getElementById(id);

    function render(st) {
        const box = $('watch-status');
        if (!st || !st.success) {
            box.className = 'alert alert-danger';
            box.textContent = (st && st.message) || 'Gagal membaca status';
            return;
        }
        isOn = st.auto !== false;
        const btn = $('watch-btn-toggle');
        if (st.configured_minutes && $('watch-interval')) {
            $('watch-interval').value = String(st.configured_minutes);
        }
        if (!isOn) {
            box.className = 'alert alert-secondary';
            box.innerHTML = '<i class="bi bi-dash-circle"></i> <strong>Dimatikan</strong>. Tidak dipasang ulang otomatis.';
            btn.className = 'btn btn-success';
            btn.innerHTML = '<i class="bi bi-play-circle"></i> Nyalakan lagi';
        } else if (st.active) {
            box.className = 'alert alert-success';
            box.innerHTML = '<i class="bi bi-check-circle-fill"></i> <strong>Aktif</strong> untuk semua ONU' +
                (st.every_minutes ? ', refresh berkala paling cepat tiap ' + st.every_minutes + ' menit' : '') + '.';
            btn.className = 'btn btn-outline-danger';
            btn.innerHTML = '<i class="bi bi-stop-circle"></i> Matikan';
        } else {
            box.className = 'alert alert-info';
            box.innerHTML = '<i class="bi bi-hourglass-split"></i> Sedang dipasang otomatis ke GenieACS. Muat ulang halaman ini dalam beberapa saat.';
            btn.className = 'btn btn-outline-danger';
            btn.innerHTML = '<i class="bi bi-stop-circle"></i> Matikan';
        }
    }

    function setBusy(v) {
        busy = v;
        $('watch-btn-toggle').disabled = v;
        $('watch-interval').disabled = v;
    }

    async function post(body, okMsg) {
        if (busy) return;
        setBusy(true);
        try {
            const res = await fetchAPI(API, { method: 'POST', body: JSON.stringify(body) });
            if (res && res.success) {
                showToast(res.message || okMsg, 'success', 4000);
                render(res);
            } else {
                showToast((res && res.message) || 'Gagal', 'danger', 5000);
            }
        } finally {
            setBusy(false);
        }
    }

    document.addEventListener('DOMContentLoaded', async function () {
        $('watch-btn-toggle').addEventListener('click', function () {
            if (isOn) {
                if (!confirm('Matikan Auto Refresh? Perubahan di ONU tidak lagi terbaca otomatis.')) return;
                post({ action: 'disable' }, 'Dimatikan');
            } else {
                post({ action: 'enable', every_minutes: Number($('watch-interval').value) }, 'Dinyalakan');
            }
        });
        $('watch-interval').addEventListener('change', function () {
            if (!isOn) return;   // saat dimatikan, interval baru dipakai begitu dinyalakan lagi
            post({ action: 'enable', every_minutes: Number($('watch-interval').value) }, 'Interval diubah');
        });
        render(await fetchAPI(API));
    });
})();