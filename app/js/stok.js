/* OGKasir - stok opname, nilai aset inventaris, expired alert, restock kemasan/satuan turunan */
var Stok = {
  q: '',
  _adjFac: 1,
  _adjUnitLbl: '',

  search: function (v) {
    this.q = v;
    App.rerender();
    var inp = document.getElementById('kStokQ');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  },
  clearSearch: function () {
    this.q = '';
    App.rerender();
    var inp = document.getElementById('kStokQ');
    if (inp) inp.focus();
  },
  scanFind: function () {
    Scan.open(function (code) {
      var m = KDB.menuByCode(code);
      if (m && m.track) { Stok.adj(m.id); return; }
      if (m) { UI.toast(m.name + T(' tidak melacak stok')); return; }
      UI.toast(T('Kode tidak ditemukan: ') + code);
    });
  },

  expiringList: function (days) {
    var lim = days == null ? 30 : days;
    return (KDB.data.menus || []).filter(function (m) {
      if (!m.active || !m.expDate) return false;
      var d = K.daysUntil(m.expDate);
      return d !== null && d <= lim;
    });
  },

  assetValue: function () {
    var tot = 0, ms = KDB.data.menus || [];
    for (var i = 0; i < ms.length; i++) {
      if (ms[i].track && ms[i].stock > 0 && ms[i].cost > 0) tot += Math.round(ms[i].stock * ms[i].cost);
    }
    return tot;
  },

  render: function () {
    var D = KDB.data;
    var trackedAll = D.menus.filter(function (m) { return m.track; });
    var outCnt = trackedAll.filter(function (m) { return m.active && m.stock <= 0; }).length;
    var low = trackedAll.filter(function (m) { return m.active && m.stock <= m.min; });
    var expSoon = this.expiringList(30);
    var assetVal = this.assetValue();
    var h = '<div class="k-stok-summary">' +
      '<div class="k-ss-item"><span>' + T('Dilacak') + '</span><b>' + trackedAll.length + '</b></div>' +
      '<div class="k-ss-item k-ss-warn"><span>' + T('Menipis') + '</span><b>' + Math.max(0, low.length - outCnt) + '</b></div>' +
      '<div class="k-ss-item k-ss-bad"><span>' + T('Habis') + '</span><b>' + outCnt + '</b></div></div>';
    if (assetVal > 0) {
      h += '<div class="k-card" style="margin-bottom:10px;padding:10px 14px"><div class="k-row">' +
        '<div><div class="k-small k-muted">' + T('Estimasi Nilai Aset Stok (Modal)') + '</div><div class="k-money" style="font-size:18px">' + K.rp(assetVal) + '</div></div>' +
        '<button class="k-chip" onclick="Stok.exportCsv()">' + KIcon.i('download', 14) + T('Export Stok') + '</button></div></div>';
    }
    if (low.length) {
      h += '<div class="k-alert">' + KIcon.i('alert', 16) + ' <div><b>' + low.length + T(' menu stok menipis:</b> ') +
        low.map(function (m) { return K.esc(m.name) + ' (' + K.fmtQty(m.stock, m.unit) + (K.isKg(m) ? ' kg' : ((m.unit && m.unit !== 'pcs') ? ' ' + K.esc(m.unit) : '')) + ')'; }).join(', ') + '</div></div>';
    }
    if (expSoon.length) {
      h += '<div class="k-alert" style="border-color:var(--amber)">' + KIcon.i('calendar', 16) + ' <div><b>' + expSoon.length + ' ' + T('produk mendekati/lewat kedaluwarsa:') + '</b> ' +
        expSoon.map(function (m) {
          var d = K.daysUntil(m.expDate);
          return K.esc(m.name) + ' (' + (d < 0 ? T('lewat ') + (-d) + 'h' : d + 'h') + ')';
        }).join(', ') + '</div></div>';
    }
    var MAG_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>';
    h += '<div class="k-search-bar"><div class="k-swrap"><span class="k-sicon">' + MAG_SVG + '</span>' +
      '<input class="k-search" id="kStokQ" placeholder="' + T('Cari stok produk atau scan...') + '" value="' + K.esc(this.q) + '" oninput="Stok.search(this.value)">' +
      (this.q ? '<button type="button" class="k-sclear" onclick="Stok.clearSearch()" aria-label="Hapus pencarian">✕</button>' : '') +
      '</div><button class="k-scanbtn" onclick="Stok.scanFind()" title="' + T('Scan barcode') + '" aria-label="Scan barcode">' + K.SCAN_SVG + '</button></div>';
    var ql = (this.q || '').trim().toLowerCase();
    var tracked = ql ? trackedAll.filter(function (m) {
      return (m.name || '').toLowerCase().indexOf(ql) >= 0 || (m.code || '').toLowerCase().indexOf(ql) >= 0;
    }) : trackedAll;
    h += '<div class="k-card"><h3>' + KIcon.i('package', 17) + T('Stok Menu') + '</h3>';
    if (!tracked.length) {
      h += UI.empty('package', ql ? T('Produk tidak ditemukan') : T('Belum ada stok dilacak'),
        ql ? T('Coba kata kunci lain atau hapus pencarian.') : T('Aktifkan "Lacak stok" saat tambah/ubah menu.'), '');
    } else {
      for (var i = 0; i < tracked.length; i++) {
        var m = tracked[i];
        var tag = m.stock <= 0 ? T('<span class="k-tag k-red">HABIS</span>')
          : (m.stock <= m.min ? '<span class="k-tag k-amber">MENIPIS</span>' : T('<span class="k-tag k-grn">AMAN</span>'));
        var svis = K.safeImg(m.photo) ? '<img class="k-thumb" src="' + K.safeImg(m.photo) + '">' : '<div class="k-emo">' + K.esc(m.emoji || '🍽️') + '</div>';
        var uLbl = K.isKg(m) ? ' kg' : ((m.unit && m.unit !== 'pcs') ? ' ' + K.esc(m.unit) : '');
        var uSum = '';
        if (typeof Kasir !== 'undefined' && Kasir.hasUnits(m)) {
          var uParts = [];
          for (var ui = 0; ui < m.units.length; ui++) {
            var u = m.units[ui];
            if (u && u.factor > 0) uParts.push(Kasir.fmtQtyAny(m.stock / u.factor, u.name) + ' ' + K.esc(u.name));
          }
          if (uParts.length) uSum = ' • ≈ ' + uParts.join(' • ');
        }
        var expBadge = '';
        if (m.expDate) {
          var de = K.daysUntil(m.expDate);
          if (de !== null && de < 0) expBadge = ' <span class="k-tag k-red">EXP</span>';
          else if (de !== null && de <= 30) expBadge = ' <span class="k-tag k-amber">Exp ' + de + 'h</span>';
        }
        h += '<div class="k-li">' + svis +
          '<div class="k-tx"><div class="k-t1">' + K.esc(m.name) + expBadge + '</div>' +
          '<div class="k-t2">' + tag + ' <span class="k-small k-muted">min ' + K.fmtQty(m.min, m.unit) + uLbl +
          ((m.packUnit && m.packQty > 1) ? ' • 1 ' + K.esc(m.packUnit) + ' = ' + m.packQty + ' pcs' : '') + uSum + '</span></div></div>' +
          '<div class="k-rt"><div class="k-money" style="font-size:17px">' + Kasir.fmtQtyAny(m.stock, m.unit) + (uLbl ? '<span style="font-size:12px">' + uLbl + '</span>' : '') + '</div>' +
          T('<button class="k-chip" style="margin-top:4px" onclick="Stok.adj(\'') + K.escQ(m.id) + T('\')">Ubah</button></div></div>');
      }
    }
    h += '</div>';
    // riwayat stok
    h += '<div class="k-card"><h3>' + KIcon.i('clock', 17) + T('Riwayat Stok') + '</h3>';
    var log = D.stockLog.slice(0, 30);
    if (!log.length) h += T('<div class="k-small k-muted">Belum ada perubahan stok.</div>');
    for (var j = 0; j < log.length; j++) {
      var l = log[j];
      var lbl = l.type === 'in' ? T('Masuk') : (l.type === 'out' ? T('Keluar') : T('Penyesuaian'));
      var col = l.type === 'in' ? 'var(--green)' : (l.type === 'out' ? 'var(--red)' : 'var(--amber)');
      var sign = l.type === 'in' ? '+' : (l.type === 'out' ? '−' : '→');
      var lq = Number(l.qty) || 0, la = Number(l.after) || 0;
      var aq = Math.abs(lq);
      var qtxt = (Math.round(aq * 1000) / 1000) % 1 !== 0 ? K.fmtQty(aq, 'kg') : aq;
      var atxt = (Math.round(la * 1000) / 1000) % 1 !== 0 ? K.fmtQty(la, 'kg') : la;
      h += '<div class="k-li"><div class="k-tx"><div class="k-t1" style="font-weight:600">' + K.esc(l.name) + '</div>' +
        '<div class="k-t2">' + lbl + ' • ' + K.fmtDateTime(l.at) + (l.note ? ' • ' + K.esc(l.note) : '') + '</div></div>' +
        '<div class="k-rt"><div class="k-money" style="color:' + col + '">' + sign + qtxt + '</div>' +
        '<div class="k-small k-muted">sisa ' + atxt + '</div></div></div>';
    }
    h += '</div>';
    return h;
  },

  adj: function (id) {
    var m = KDB.menuById(id);
    if (!m) return;
    this._adjFac = 1;
    var baseLbl = K.isKg(m) ? 'kg' : ((m.unit && m.unit !== 'pcs') ? m.unit : 'pcs');
    this._adjUnitLbl = baseLbl;
    var kg = K.isKg(m) || (typeof Kasir !== 'undefined' && Kasir.hasUnits(m)) ||
      (!!m.unit && m.unit !== 'pcs' && m.unit !== 'kg');
    var uLbl = K.isKg(m) ? ' kg' : ((m.unit && m.unit !== 'pcs') ? ' ' + K.esc(m.unit) : '');
    // Pilihan satuan restock: dasar + kemasan (Ritel: dus/karton) + satuan turunan (Bangunan: Sak/Karung)
    var unitOpts = [{ label: baseLbl, factor: 1 }];
    if (m.packUnit && m.packQty > 1) unitOpts.push({ label: m.packUnit + ' (' + m.packQty + ' ' + baseLbl + ')', factor: m.packQty });
    if (typeof Kasir !== 'undefined' && Kasir.hasUnits(m)) {
      for (var ui = 0; ui < m.units.length; ui++) {
        if (m.units[ui] && m.units[ui].factor > 0) {
          unitOpts.push({ label: m.units[ui].name + ' (' + Kasir.fmtQtyAny(m.units[ui].factor, m.unit) + ' ' + baseLbl + ')', factor: m.units[ui].factor });
        }
      }
    }
    var h = '<h3 class="k-sheet-t">' + KIcon.i('package', 18) + K.esc(m.name) + '</h3>' +
      T('<div class="k-small k-muted" style="margin-bottom:10px">Stok saat ini: <b>') + K.fmtQty(m.stock, m.unit) + uLbl + '</b>' +
      (Kasir.hasUnits(m) ? ' (' + T('satuan dasar') + ')' : '') + '</div>' +
      '<div class="k-seg" id="kAdjSeg">' +
      T('<button class="k-on" data-t="in" onclick="Stok.adjTab(this)">Masuk</button>') +
      T('<button data-t="out" onclick="Stok.adjTab(this)">Keluar</button>') +
      T('<button data-t="set" onclick="Stok.adjTab(this)">Atur</button></div>') +
      (unitOpts.length > 1
        ? '<div class="k-fld" style="margin-top:8px"><label>' + T('Satuan input') + '</label><select class="k-sel" id="kAdjUnit" onchange="Stok.adjUnitChg(this)">' +
          unitOpts.map(function (o) { return '<option value="' + o.factor + '">' + K.esc(o.label) + '</option>'; }).join('') + '</select></div>'
        : '') +
      (kg || unitOpts.length > 1
        ? '<div class="k-fld"><label>' + T('Jumlah') + '</label><input class="k-in" id="kAdjQty" type="text" inputmode="decimal" placeholder="0" oninput="Stok.adjPreview(\'' + K.escQ(baseLbl) + '\')"></div>'
        : T('<div class="k-fld"><label>Jumlah</label><input class="k-in" id="kAdjQty" type="number" inputmode="numeric" placeholder="0"></div>')) +
      '<div class="k-small k-muted" id="kAdjConv" style="margin:-4px 0 8px;display:none"></div>' +
      T('<div class="k-fld"><label>Catatan (opsional)</label><input class="k-in" id="kAdjNote" placeholder="cth: belanja pagi"></div>') +
      T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">Batal</button>') +
      T('<button class="k-btn k-pri" onclick="Stok.adjSave(\'') + K.escQ(m.id) + T('\')">Simpan</button></div>');
    UI.openSheet(h);
  },
  adjUnitChg: function (sel) {
    this._adjFac = Math.max(0.0001, parseFloat(sel.value) || 1);
    this.adjPreview(this._adjUnitLbl);
  },
  adjPreview: function (baseLbl) {
    var box = document.getElementById('kAdjConv');
    var qEl = document.getElementById('kAdjQty');
    if (!box || !qEl) return;
    if (this._adjFac === 1) { box.style.display = 'none'; return; }
    var raw = Math.max(0, K.numDec(qEl.value));
    var base = Math.round(raw * this._adjFac * 1000) / 1000;
    box.style.display = 'block';
    box.textContent = '= ' + Kasir.fmtQtyAny(base, 'kg') + ' ' + baseLbl;
  },
  adjTab: function (btn) {
    var bs = document.querySelectorAll('#kAdjSeg button');
    for (var i = 0; i < bs.length; i++) bs[i].classList.remove('k-on');
    btn.classList.add('k-on');
  },
  adjSave: function (id) {
    if (typeof Perm !== 'undefined' && !Perm.guard('stok')) return;
    var m = KDB.menuById(id);
    if (!m) return;
    var kg = K.isKg(m) || (typeof Kasir !== 'undefined' && Kasir.hasUnits(m)) ||
      (!!m.unit && m.unit !== 'pcs' && m.unit !== 'kg');
    var uLbl = K.isKg(m) ? ' kg' : ((m.unit && m.unit !== 'pcs') ? ' ' + K.esc(m.unit) : '');
    var on = document.querySelector('#kAdjSeg button.k-on');
    var t = on ? on.getAttribute('data-t') : 'in';
    var uSel = document.getElementById('kAdjUnit');
    var fac = uSel ? (parseFloat(uSel.value) || 1) : 1;
    var qRaw = (kg || fac !== 1) ? K.numDec(document.getElementById('kAdjQty').value) : K.num(document.getElementById('kAdjQty').value);
    var q = Math.round(Math.max(0, qRaw) * fac * 1000) / 1000;
    if (!kg && fac === 1) q = Math.round(q);
    var note = document.getElementById('kAdjNote').value.trim();
    var after = m.stock, delta = 0;
    if (t === 'in') { delta = q; after = m.stock + q; }
    else if (t === 'out') {
      if (q > m.stock) { UI.toast(T('Stok cuma ') + K.fmtQty(m.stock, m.unit) + uLbl); return; }
      delta = -q; after = m.stock - q;
    } else { delta = q - m.stock; after = q; }
    if (kg || fac !== 1) { after = Math.round(after * 1000) / 1000; delta = Math.round(delta * 1000) / 1000; }
    if (t !== 'set' && q === 0) { UI.toast(T('Isi jumlah dulu')); return; }
    m.stock = after;
    m.sample = false;
    KDB.addStockLog(m.id, m.name, t === 'set' ? 'adjust' : t, delta, after, note);
    KDB.save();
    UI.closeSheet();
    UI.toast(T('Stok ') + m.name + ' → ' + K.fmtQty(after, m.unit) + uLbl);
    App.rerender();
  },

  exportCsv: function () {
    if (typeof Perm !== 'undefined' && !Perm.guard('stok')) return;
    var ms = (KDB.data.menus || []).filter(function (m) { return m.track; });
    function q(s) {
      var str = String(s == null ? '' : s);
      if (/^[=+\-@\t\r]/.test(str)) str = "'" + str;
      return '"' + str.replace(/"/g, '""') + '"';
    }
    var rows = [['Nama', 'Kategori', 'Barcode', 'Stok', 'Satuan', 'Min', 'HPP', 'Nilai Aset', 'Expired']];
    for (var i = 0; i < ms.length; i++) {
      var m = ms[i];
      rows.push([q(m.name), q(m.cat), q(m.code || ''), m.stock, q(m.unit || 'pcs'), m.min || 0,
        m.cost || 0, Math.round((m.stock || 0) * (m.cost || 0)), q(m.expDate || '')]);
    }
    var csv = '\ufeff' + rows.map(function (r) { return r.join(';'); }).join('\n');
    UI.saveFile('ogkasir-stok.csv', csv, 'text/csv');
  }
};
