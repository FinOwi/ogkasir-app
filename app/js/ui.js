/* OGKasir - shared UI primitives */
var UI = {
  /* Toast TUNGGAL (fix 4 Nov 2026): ketukan beruntun di halaman Kasir dulu
     menumpuk pil .k-toast-it jadi menara di tengah layar. Sekarang elemen
     yang sedang tampil dipakai ulang — teks diganti & timer dimulai ulang,
     jadi #kToast maksimal berisi 1 elemen pada satu waktu. */
  _toastEl: null,
  _toastFadeT: null,
  _toastKillT: null,
  toast: function (msg) {
    var w = document.getElementById('kToast');
    var d = this._toastEl;
    if (d && d.parentNode) {
      if (this._toastFadeT) clearTimeout(this._toastFadeT);
      if (this._toastKillT) clearTimeout(this._toastKillT);
      d.style.opacity = '';
    } else {
      d = document.createElement('div');
      d.className = 'k-toast-it';
      w.appendChild(d);
      this._toastEl = d;
    }
    d.textContent = msg;
    var self = this;
    this._toastFadeT = setTimeout(function () { d.style.opacity = '0'; }, 2200);
    this._toastKillT = setTimeout(function () {
      if (d.parentNode) d.parentNode.removeChild(d);
      if (self._toastEl === d) self._toastEl = null;
    }, 2600);
  },

  openSheet: function (html) {
    document.getElementById('kSheet').innerHTML = '<div class="k-grab"></div>' + html;
    document.getElementById('kSheetWrap').classList.remove('k-hidden');
    document.getElementById('kSheet').scrollTop = 0;
  },
  closeSheet: function () {
    document.getElementById('kSheetWrap').classList.add('k-hidden');
    document.getElementById('kSheet').innerHTML = '';
  },
  openModal: function (html) {
    document.getElementById('kModal').innerHTML = html;
    document.getElementById('kModalWrap').classList.remove('k-hidden');
  },
  closeModal: function () {
    document.getElementById('kModalWrap').classList.add('k-hidden');
    document.getElementById('kModal').innerHTML = '';
  },
  confirm: function (msg, okLabel, cb) {
    UI.openModal(
      T('<h3 class="k-sheet-t">Konfirmasi</h3>') +
      '<p class="k-muted" style="font-size:14px;line-height:1.6">' + K.esc(msg) + '</p>' +
      T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeModal()">Batal</button>') +
      '<button class="k-btn k-danger" id="kConfirmOk">' + K.esc(okLabel || T('Ya')) + '</button></div>'
    );
    document.getElementById('kConfirmOk').onclick = function () {
      UI.closeModal();
      cb();
    };
  },

  empty: function (icon, title, sub, btnHtml) {
    var ico = (typeof KIcon !== 'undefined' && KIcon.paths[icon])
      ? '<div class="k-be k-be-svg">' + KIcon.get(icon, 30) + '</div>'
      : '<div class="k-be">' + icon + '</div>';
    return '<div class="k-empty">' + ico +
      '<div style="font-weight:700;color:var(--ink)">' + title + '</div>' +
      '<div class="k-small" style="margin:6px 0 14px">' + (sub || '') + '</div>' +
      (btnHtml || '') + '</div>';
  },

  /* native bridge dengan fallback browser */
  saveFile: function (name, text, mime) {
    try {
      if (window.KasirKuNative && KasirKuNative.saveFile) {
        UI._waitSaveResult(name, 10000, mime || 'text/plain');
        KasirKuNative.saveFile(name, mime || 'text/plain', text);
        return;
      }
    } catch (e) {}
    var blob = new Blob([text], { type: (mime || 'text/plain') + ';charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); }, 500);
    UI.toast('File diunduh: ' + name);
  },

  /* tunggu konfirmasi native: sukses -> dialog, gagal -> toast error */
  _waitSaveResult: function (name, timeoutMs, mime) {
    window.kasirkuSaveCb = function (ok, nm, err, uri) {
      window.kasirkuSaveCb = null;
      if (ok) UI.savedDialog(nm || name, uri, mime);
      else UI.toast(T('Gagal menyimpan') + (err ? ': ' + String(err).slice(0, 110) : T(' — coba lagi')));
    };
    setTimeout(function () {
      if (window.kasirkuSaveCb) {
        window.kasirkuSaveCb = null;
        UI.toast(T('Penyimpanan tidak merespon — coba lagi'));
      }
    }, timeoutMs || 10000);
  },

  _lastFile: null,

  savedDialog: function (name, uri, mime) {
    UI._lastFile = uri ? { uri: uri, mime: mime || '' } : null;
    try {
      // simpan permanen agar tombol "buka export terakhir" tetap jalan habis restart
      if (uri) { KDB.data.settings.lastExport = { uri: uri, mime: mime || '', name: name }; KDB.save(); }
    } catch (e) {}
    var btns = '<button class="k-btn k-ghost" onclick="UI.closeModal()">' + T('Tutup') + '</button>';
    if (UI._lastFile && window.KasirKuNative && KasirKuNative.openFile) {
      btns += '<button class="k-btn k-sec" onclick="UI.openFile()">' + KIcon.i('filetext', 16) + T('Buka File') + '</button>';
    }
    btns += '<button class="k-btn k-pri" onclick="UI.openDownloads()">' + KIcon.i('folder', 16) + T('Buka Folder') + '</button>';
    UI.openModal(
      '<h3 class="k-sheet-t">' + KIcon.i('check', 19) + T('File tersimpan') + '</h3>' +
      '<p class="k-small k-muted" style="line-height:1.7">Folder <b>Download</b>:<br><b style="color:var(--ink)">' + K.esc(name) + '</b></p>' +
      '<div class="k-btn-row">' + btns + '</div>'
    );
  },

  openFile: function () {
    var f = UI._lastFile;
    UI.closeModal();
    if (!f) return;
    try {
      if (window.KasirKuNative && KasirKuNative.openFile) KasirKuNative.openFile(f.uri, f.mime);
    } catch (e) {}
  },

  openLastExport: function () {
    var f = null;
    try { f = KDB.data.settings.lastExport; } catch (e) {}
    if (!f || !f.uri) { UI.toast(T('Belum ada file export — export dulu dari Laporan')); return; }
    try {
      if (window.KasirKuNative && KasirKuNative.openFile) {
        KasirKuNative.openFile(f.uri, f.mime || '');
        return;
      }
    } catch (e) {}
    UI.toast(T('Buka file hanya bisa di aplikasi Android'));
  },

  /* simpan file biner (xlsx) dari base64, dikirim bertahap per 20KB */
  saveXlsx: function (name, b64data) {
    try {
      if (window.KasirKuNative && KasirKuNative.saveXlsxChunk) {
        var mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        UI._waitSaveResult(name, 30000, mime);
        var CH = 20000, total = Math.ceil(b64data.length / CH), i, r, okk = true;
        for (i = 0; i < total; i++) {
          r = KasirKuNative.saveXlsxChunk(name, mime, b64data.substr(i * CH, CH), i, total);
          if (r !== 1) { okk = false; break; }
        }
        if (!okk) {
          window.kasirkuSaveCb = null;
          UI.toast(T('Gagal mengirim data Excel — coba lagi'));
        }
        return;
      }
    } catch (e) {
      window.kasirkuSaveCb = null;
      UI.toast(T('Gagal buat Excel: ') + String((e && e.message) || e).slice(0, 90));
      return;
    }
    try {
      if (typeof atob === 'function' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        var bin = atob(b64data), bytes = new Uint8Array(bin.length);
        for (var bi = 0; bi < bin.length; bi++) bytes[bi] = bin.charCodeAt(bi);
        var blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        var a = document.createElement('a');
        var url = URL.createObjectURL(blob);
        a.href = url; a.download = name;
        document.body.appendChild(a); a.click();
        setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {} }, 500);
        UI.toast(T('File Excel diunduh: ') + name);
        return;
      }
    } catch (e2) {}
    UI.toast(T('Export Excel hanya bisa di aplikasi Android'));
  },

  openDownloads: function () {
    UI.closeModal();
    try {
      if (window.KasirKuNative && KasirKuNative.openDownloads) KasirKuNative.openDownloads();
    } catch (e) {}
  },

  openLink: function (url) {
    try {
      if (window.KasirKuNative && KasirKuNative.openUrl) { KasirKuNative.openUrl(url); return; }
    } catch (e) {}
    try { window.open(url, '_blank'); } catch (e2) {}
  },

  shareText: function (subject, text) {
    try {
      if (window.KasirKuNative && KasirKuNative.shareText) {
        KasirKuNative.shareText(subject, text);
        return;
      }
    } catch (e) {}
    if (navigator.share) {
      navigator.share({ title: subject, text: text }).catch(function () {});
      return;
    }
    try {
      if (navigator.clipboard) navigator.clipboard.writeText(text);
      UI.toast(T('Struk disalin — tempel ke WhatsApp'));
    } catch (e2) { UI.toast(T('Bagikan tidak tersedia')); }
  }
};

document.addEventListener('DOMContentLoaded', function () {
  document.getElementById('kSheetBackdrop').addEventListener('click', UI.closeSheet);
});

/* Ikon SVG garis (gaya Lucide) untuk navigasi & dashboard */
var KIcon = {
  paths: {
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="3" width="7" height="7" rx="1.8"/><rect x="3" y="14" width="7" height="7" rx="1.8"/><rect x="14" y="14" width="7" height="7" rx="1.8"/>',
    dash: '<rect x="3" y="3" width="7" height="9" rx="1.8"/><rect x="14" y="3" width="7" height="5" rx="1.8"/><rect x="14" y="12" width="7" height="9" rx="1.8"/><rect x="3" y="16" width="7" height="5" rx="1.8"/>',
    package: '<path d="M21 8v8a2 2 0 0 1-1 1.73l-7 4a2 2 0 0 1-2 0l-7-4A2 2 0 0 1 3 16V8"/><path d="M3.3 7 12 12l8.7-5"/><path d="M12 22V12"/>',
    register: '<path d="M5.5 10 6.6 5.6A2 2 0 0 1 8.5 4h7a2 2 0 0 1 1.9 1.4L18.5 10"/><rect x="3" y="10" width="18" height="10" rx="2"/><path d="M7 14.2h.01M11 14.2h.01M15 14.2h.01M17.2 14.2h.01" stroke-width="2.6"/><path d="M7.5 17.4h9"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
    idcard: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><circle cx="8.3" cy="10.8" r="1.9"/><path d="M5.6 16.2c.5-1.3 1.5-2 2.7-2s2.2.7 2.7 2"/><path d="M14.8 9.6H18M14.8 13.2H18"/>',
    gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
    banknote: '<rect x="2" y="6" width="20" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.01M18 12h.01" stroke-width="2.6"/>',
    camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
    store: '<path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7"/><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4"/><path d="M2 7h20"/><path d="M22 7v3a2 2 0 0 1-2 2 2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 16 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 12 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 8 12a2.7 2.7 0 0 1-1.59-.63.7.7 0 0 0-.82 0A2.7 2.7 0 0 1 4 12a2 2 0 0 1-2-2V7"/>',
    cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
    printer: '<path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8" rx="1"/>',
    palette: '<circle cx="13.5" cy="6.5" r=".5"/><circle cx="17.5" cy="10.5" r=".5"/><circle cx="8.5" cy="7.5" r=".5"/><circle cx="6.5" cy="12.5" r=".5"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    filetext: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
    info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
    receipt: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M14 8H8"/><path d="M16 12H8"/><path d="M13 16H8"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
    wifi: '<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    scissors: '<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/><circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    bluetooth: '<path d="m7 7 10 10-5 5V2l5 5L7 17"/>',
    cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
    clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
    hourglass: '<path d="M5 22h14"/><path d="M5 2h14"/><path d="M17 22v-4.172a2 2 0 0 0-.586-1.414L12 12l-4.414 4.414A2 2 0 0 0 7 17.828V22"/><path d="M7 2v4.172a2 2 0 0 0 .586 1.414L12 12l4.414-4.414A2 2 0 0 0 17 6.172V2"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    bolt: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    qr: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M15 15h2v2h-2zM19 15h2v2h-2zM15 19h2v2h-2zM19 19h2v2h-2z"/>',
    bank: '<line x1="3" y1="22" x2="21" y2="22"/><line x1="6" y1="18" x2="6" y2="11"/><line x1="10" y1="18" x2="10" y2="11"/><line x1="14" y1="18" x2="14" y2="11"/><line x1="18" y1="18" x2="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
    wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    note: '<path d="M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/>',
    edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
    scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    ruler: '<path d="M21.3 15.3a2.4 2.4 0 0 1 0 3.4l-2.6 2.6a2.4 2.4 0 0 1-3.4 0L2.7 8.7a2.41 2.41 0 0 1 0-3.4l2.6-2.6a2.41 2.41 0 0 1 3.4 0Z"/><path d="m14.5 12.5 2-2"/><path d="m11.5 9.5 2-2"/><path d="m8.5 6.5 2-2"/><path d="m17.5 15.5 2-2"/>',
    table: '<rect x="3" y="4" width="18" height="6" rx="2"/><path d="M6 10v10"/><path d="M18 10v10"/><path d="M3 14h18"/>',
    search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    trend: '<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>',
    calc: '<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="11" x2="8.01" y2="11"/><line x1="12" y1="11" x2="12.01" y2="11"/><line x1="16" y1="11" x2="16.01" y2="11"/><line x1="8" y1="15" x2="8.01" y2="15"/><line x1="12" y1="15" x2="12.01" y2="15"/><line x1="16" y1="15" x2="16.01" y2="15"/>',
    trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/>',
    spreadsheet: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M8 13h2"/><path d="M14 13h2"/><path d="M8 17h2"/><path d="M14 17h2"/>',
    key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
    sparkle: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z"/>',
    list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
    sliders: '<line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/><line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>',
    truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
    calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
    rotate: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
    layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
    tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
    split: '<path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m15 9 6-6"/>',
    merge: '<path d="m8 6 4-4 4 4"/><path d="M12 2v10.3a4 4 0 0 1-1.172 2.872L4 22"/><path d="m20 22-5-5"/>',
    cashout: '<path d="M12 2v20"/><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/>',
    shift: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 10h18"/><path d="M7 14h2"/><path d="M15 14h2"/><path d="M8 21h8"/>'
  },
  get: function (name, size) {
    var p = this.paths[name] || '';
    var s = size || 24;
    return '<svg width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + '</svg>';
  },
  i: function (name, size) {
    return '<span class="k-ic">' + this.get(name, size || 16) + '</span>';
  }
};
