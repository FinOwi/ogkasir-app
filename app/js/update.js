/* OGKasir - pembaruan aplikasi via GitHub Releases (butuh bridge OGKasirUpdater) */
var Upd = {
  hasBridge: function () {
    try { return !!(window.OGKasirUpdater && OGKasirUpdater.checkUpdate); }
    catch (e) { return false; }
  },

  card: function () {
    var ver = '?';
    try { if (window.KasirKuNative && KasirKuNative.appVersion) ver = KasirKuNative.appVersion(); } catch (e) {}
    var h = T('<div class="k-card"><h3>Pembaruan Aplikasi</h3>') +
      T('<div class="k-row"><div><b>Versi terinstal</b><div class="k-small k-muted">v') + K.esc(ver) + '</div></div>' +
      '<div class="k-dash2-chip" style="background:var(--brand-soft);color:var(--brand)">' + KIcon.get('package', 24) + '</div></div>' +
      '<div id="updBox" style="margin-top:10px">';
    if (this.hasBridge()) {
      h += '<button class="k-btn k-sec" onclick="Upd.check()">' + KIcon.i('search', 16) + T('Periksa Pembaruan') + '</button>';
    } else {
      h += T('<div class="k-small k-muted">Pembaruan otomatis butuh OGKasir v1.15+.<br>Unduh versi terbaru dari link download seperti biasa.</div>');
    }
    h += '</div></div>';
    return h;
  },

  box: function () { return document.getElementById('updBox'); },
  setBox: function (h) { var b = this.box(); if (b) b.innerHTML = h; },

  check: function () {
    this.setBox('<div class="k-small k-muted k-page-h">' + KIcon.i('search', 14) + T('Memeriksa pembaruan...') + '</div>');
    try { OGKasirUpdater.checkUpdate(); }
    catch (e) { this.setBox('<div class="k-small k-muted k-page-h">' + KIcon.i('alert', 14) + T('Gagal memeriksa.') + '</div>'); }
  },

  onResult: function (jsonStr) {
    var r;
    try { r = JSON.parse(jsonStr); } catch (e) { r = { error: '?' }; }
    var self = this;
    if (r.error) {
      this.setBox('<div class="k-small k-muted k-page-h">' + KIcon.i('alert', 14) + T('Gagal memeriksa: ') + K.esc(r.error) + '</div>' +
        '<button class="k-btn k-sec" style="margin-top:8px" onclick="Upd.check()">' + KIcon.i('refresh', 15) + T('Coba Lagi') + '</button>');
      return;
    }
    if (!r.hasUpdate) {
      this.setBox('<div class="k-upd-ico k-upd-ok">' + KIcon.get('check', 24) + '</div><b>' + T('Sudah versi terbaru!') + '</b>' +
        T('<div class="k-small k-muted">Tidak ada pembaruan yang tersedia.</div>') +
        '<button class="k-btn k-ghost" style="margin-top:8px" onclick="Upd.check()">' + KIcon.i('refresh', 15) + T('Periksa Lagi') + '</button>');
      return;
    }
    var notes = K.esc(r.notes || T('Perbaikan & fitur baru.')).slice(0, 600).replace(/\n/g, '<br>');
    this._latest = {
      url: String(r.url || ''),
      vname: r.versionName || r.versionCode || 'update',
      digest: String(r.digest || '')
    };
    /* A2-01 (audit putaran 2): digest SHA-256 aset rilis (bila
       disediakan GitHub) diteruskan ke native untuk diverifikasi
       SEBELUM installer dibuka. */
    this.setBox('<div class="k-upd-ico">' + KIcon.get('sparkle', 24) + '</div><b>' + T('Versi baru tersedia!') + '</b>' +
      '<div style="font-size:20px;font-weight:800;margin:4px 0">' + K.esc(r.versionName || '') + '</div>' +
      '<div class="k-small k-muted" style="text-align:left;background:var(--bg);border-radius:10px;padding:10px;max-height:150px;overflow:auto">' + notes + '</div>' +
      '<button class="k-btn k-pri" style="margin-top:10px" id="updGo" onclick="Upd.downloadLatest()">' + KIcon.i('download', 16) + T('Update Sekarang') + '</button>' +
      '<div id="updProg" style="margin-top:10px"></div>');
  },

  _latest: null,
  downloadLatest: function () {
    if (!this._latest) return;
    this.download(this._latest.url, this._latest.vname, this._latest.digest);
  },

  download: function (url, vname, sha256hex) {
    var go = document.getElementById('updGo');
    if (go) { go.disabled = true; go.innerHTML = KIcon.i('hourglass', 15) + T('Mengunduh...'); }
    // sanitasi nama file: cegah path traversal dari nama rilis
    vname = String(vname == null ? '' : vname).replace(/[^0-9A-Za-z.\-]/g, '_').slice(0, 40) || 'update';
    window._updFile = 'OGKasir-' + vname + '.apk';
    // A2-01: terima hanya hex 64 char; selain itu '' = perilaku lama
    var digest = /^[0-9a-fA-F]{64}$/.test(String(sha256hex || '')) ? String(sha256hex).toLowerCase() : '';
    try { OGKasirUpdater.downloadUpdate(url, window._updFile, digest); }
    catch (e) {
      UI.toast(T('Gagal mengunduh'));
      if (go) { go.disabled = false; go.innerHTML = KIcon.i('download', 15) + T('Coba Lagi'); }
    }
  },

  /* A2-01: native menolak APK yang hash-nya tidak cocok — berkas sudah
     dihapus di sisi native; di sini tampilkan pesan yang jujur. */
  onHashMismatch: function () {
    UI.toast(T('Unduhan pembaruan tidak cocok dengan data rilis resmi — unduhan dibatalkan demi keamanan.'));
    this.setBox('<div class="k-upd-ico k-upd-warn">' + KIcon.get('shield', 24) + '</div><b>' + T('Unduhan dibatalkan') + '</b>' +
      T('<div class="k-small k-muted">File yang terunduh tidak cocok dengan data rilis resmi, jadi tidak dipasang. Coba lagi nanti — bila terus berulang, unduh dari link resmi FinOwi.</div>') +
      '<button class="k-btn k-sec" style="margin-top:8px" onclick="Upd.check()">' + KIcon.i('refresh', 15) + T('Periksa Lagi') + '</button>');
  },

  onProgress: function (pct) {
    var p = document.getElementById('updProg');
    if (!p) return;
    p.innerHTML = '<div class="prog"><div style="transform:scaleX(' + (pct / 100) + ')"></div></div>' +
      '<div class="k-small k-muted">' + pct + '%</div>';
    if (pct >= 100) {
      var go = document.getElementById('updGo');
      if (go) go.innerHTML = KIcon.i('package', 15) + T('Membuka installer...');
      UI.toast(T('Unduhan selesai — ikuti layar installer'));
    }
  },

  onError: function (msg) {
    UI.toast(msg);
    var go = document.getElementById('updGo');
    if (go) { go.disabled = false; go.innerHTML = KIcon.i('download', 15) + T('Coba Lagi'); }
  },

  onNeedPermission: function () {
    this.setBox('<div class="k-upd-ico">' + KIcon.get('lock', 24) + '</div><b>' + T('Izin instalasi dibutuhkan') + '</b>' +
      T('<div class="k-small k-muted">Android meminta izin sekali saja:<br>Di layar Pengaturan yang terbuka, aktifkan<br><b>"Izinkan dari sumber ini"</b> untuk OGKasir,<br>lalu kembali dan ketuk Periksa Pembaruan lagi.</div>') +
      '<button class="k-btn k-pri" style="margin-top:8px" onclick="Upd.check()">' + KIcon.i('refresh', 15) + T('Saya Sudah Mengizinkan') + '</button>');
  }
};

/* callback dari native */
window.ogkasirUpdateResult = function (j) { Upd.onResult(j); };
window.ogkasirUpdateProgress = function (p) { Upd.onProgress(p); };
window.ogkasirUpdateError = function (m) { Upd.onError(m); };
window.ogkasirNeedPermission = function () { Upd.onNeedPermission(); };
window.ogkasirUpdateHashMismatch = function () { Upd.onHashMismatch(); };
