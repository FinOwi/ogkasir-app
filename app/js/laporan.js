/* OGKasir - laporan penjualan */
var Lap = {
  period: 'today', // today | yesterday | 7d | 30d | month

  range: function () {
    var now = new Date();
    var start, end, label;
    function sod(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); }
    if (this.period === 'today') {
      start = sod(now); end = start + 864e5; label = T('Hari ini');
    } else if (this.period === 'yesterday') {
      start = sod(now) - 864e5; end = start + 864e5; label = T('Kemarin');
    } else if (this.period === '7d') {
      start = sod(now) - 6 * 864e5; end = sod(now) + 864e5; label = T('7 hari terakhir');
    } else if (this.period === '30d') {
      start = sod(now) - 29 * 864e5; end = sod(now) + 864e5; label = T('30 hari terakhir');
    } else {
      start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      end = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime(); label = T('Bulan ini');
    }
    return { start: start, end: end, label: label };
  },

  /* Kaidah waktu efektif (perbaikan A-04, audit 30 Okt 2026): transaksi
     yang pernah berstatus unpaid diakui pada paidAt (tanggal lunas);
     transaksi langsung lunas pada at (tanggal dibuat). Dipakai konsisten
     oleh filter periode, grafik, dashboard & statistik karyawan —
     transaksi yang MASIH unpaid tidak pernah masuk (status disaring). */
  effTs: function (t) { return t.paidAt || t.at; },

  txsIn: function (r) {
    var self = this;
    return KDB.data.txs.filter(function (t) {
      var ts = self.effTs(t);
      return !t.voided && t.status !== 'unpaid' && ts >= r.start && ts < r.end;
    });
  },

  /* Laba per item (perbaikan A-01 + A-02, audit 30 Okt 2026) — SATU
     fungsi bersama untuk laporan & ekspor Excel:
       margin item = harga×qty tampil − modal×qty DASAR (baseQty).
     Dulu modal per satuan dasar dikali qty tampil -> laba produk
     konversi (Sak/kg dsb) membengkak. Tx lama tanpa baseQty: fallback
     baseQty = qty. Diskon transaksi dialokasikan proporsional ke item
     menurut subtotalnya (item terakhir menyerap sisa pembulatan),
     sehingga total laba = total margin − diskon. */
  profitItems: function (tx) {
    var items = tx.items || [], gross = 0, margins = [], i, it;
    for (i = 0; i < items.length; i++) {
      it = items[i];
      var rev = (it.price || 0) * (it.qty || 0);
      var bq = (it.baseQty != null && it.baseQty > 0) ? it.baseQty : (it.qty || 0);
      margins.push(rev - (it.cost || 0) * bq);
      gross += rev;
    }
    var disc = tx.disc || 0, out = margins.slice();
    if (disc > 0 && items.length) {
      if (gross > 0) {
        var allocated = 0;
        for (i = 0; i < items.length; i++) {
          var share = (i === items.length - 1)
            ? (disc - allocated)
            : Math.round(disc * (((items[i].price || 0) * (items[i].qty || 0)) / gross));
          allocated += share;
          out[i] -= share;
        }
      } else {
        out[0] -= disc;
      }
    }
    return out;
  },

  profitOf: function (tx) {
    var p = this.profitItems(tx), s = 0;
    for (var i = 0; i < p.length; i++) s += p[i];
    return s;
  },

  piutang: function () {
    var s = 0, n = 0, txs = KDB.data.txs;
    for (var i = 0; i < txs.length; i++) {
      if (!txs[i].voided && txs[i].status === 'unpaid') { s += txs[i].total; n++; }
    }
    return { total: s, count: n };
  },

  render: function () {
    var r = this.range();
    var txs = this.txsIn(r);
    var omzet = 0, laba = 0;
    for (var i = 0; i < txs.length; i++) {
      omzet += txs[i].total;
      laba += this.profitOf(txs[i]);
    }
    var h = '<div class="k-chips" style="margin-bottom:12px">' + this.chip('today', T('Hari ini')) +
      this.chip('yesterday', T('Kemarin')) + this.chip('7d', T('7 Hari')) +
      this.chip('30d', T('30 Hari')) + this.chip('month', T('Bulan ini')) + '</div>';
    var pt = this.piutang();
    h += '<div class="k-stats">' +
      '<div class="k-stat k-hi"><div class="k-l">' + KIcon.i('banknote', 14) + T('Omzet') + ' (' + r.label + ')</div><div class="k-v">' + K.rp(omzet) + '</div></div>' +
      '<div class="k-stat k-grn"><div class="k-l">' + KIcon.i('trend', 14) + T('Laba kotor') + '</div><div class="k-v">' + K.rp(laba) + '</div></div>' +
      '<div class="k-stat"><div class="k-l">' + KIcon.i('receipt', 14) + T('Transaksi') + '</div><div class="k-v">' + txs.length + '</div></div>' +
      '<div class="k-stat"><div class="k-l">' + KIcon.i('hourglass', 14) + T('Belum Bayar') + '</div><div class="k-v">' + K.rp(pt.total) + '</div></div>' +
      '<div class="k-stat"><div class="k-l">' + KIcon.i('calc', 14) + T('Rata-rata / trx') + '</div><div class="k-v">' + K.rp(txs.length ? Math.round(omzet / txs.length) : 0) + '</div></div></div>';
    h += '<div class="k-small k-muted k-info-hint" style="margin:-6px 0 14px">' + KIcon.i('info', 14) + '<span>' + T('Omzet & laba hanya menghitung transaksi ') + '<b>' + T('lunas') + '</b>. ' + T('Tagihan belum dibayar (') + pt.count + T(') tercatat sebagai Belum Bayar di atas.') + '</span></div>';
    var chartLabel = r.label.replace(T('Hari ini'), T('Hari Ini')).replace(T('Bulan ini'), T('Bulan Ini'));
    h += '<div class="k-card"><h3>' + KIcon.i('chart', 17) + T('Omzet') + ' ' + chartLabel + '</h3><canvas class="k-chart" id="kChart"></canvas></div>';
    var agg = {};
    for (var a = 0; a < txs.length; a++) {
      /* A-03 (audit 30 Okt 2026): omzet Terlaris diskalakan faktor
         total/sub per transaksi (alokasi diskon) — jumlah Terlaris
         kini sama dengan Omzet di kartu atas, bukan sebelum diskon. */
      var fDisc = txs[a].sub > 0 ? (txs[a].total || 0) / txs[a].sub : 1;
      for (var b = 0; b < txs[a].items.length; b++) {
        var it2 = txs[a].items[b];
        /* D-08 (audit putaran 2): item semu denda keterlambatan order
           (id 'fee') TIDAK ikut Menu Terlaris — tetap terhitung di
           omzet & laba kartu atas, hanya dilewati agregasi ini. */
        if (it2.id === 'fee') continue;
        var uKey = it2.unit || 'pcs';
        var aggKey = it2.id + '|' + uKey;
        if (!agg[aggKey]) agg[aggKey] = { name: it2.name, qty: 0, omzet: 0, unit: uKey };
        agg[aggKey].qty += it2.qty;
        agg[aggKey].omzet += it2.price * it2.qty * fDisc;
      }
    }
    var arr = [];
    for (var k in agg) arr.push(agg[k]);
    arr.sort(function (x, y) { return y.omzet - x.omzet || y.qty - x.qty; });
    h += '<div class="k-card"><h3>' + KIcon.i('trophy', 17) + T('Menu Terlaris') + '</h3>';
    if (!arr.length) h += T('<div class="k-small k-muted">Belum ada penjualan di periode ini.</div>');
    var topMax = arr.length ? Math.max(1, arr[0].omzet) : 1;
    for (var tI = 0; tI < Math.min(arr.length, 5); tI++) {
      var rankCls = tI < 3 ? ' k-rank-' + (tI + 1) : '';
      var pctTop = Math.max(6, Math.round((arr[tI].omzet / topMax) * 100));
      var uDisp = arr[tI].unit === 'kg' ? ' kg' : (arr[tI].unit && arr[tI].unit !== 'pcs' ? ' ' + K.esc(arr[tI].unit) : '');
      h += '<div class="k-li k-rank-row"><span class="k-rank' + rankCls + '">' + (tI + 1) + '</span><div class="k-tx"><div class="k-t1" style="font-weight:700">' + K.esc(arr[tI].name) + '</div>' +
        '<div class="k-t2">' + K.fmtQty(arr[tI].qty, arr[tI].unit) + uDisp + T(' terjual') + '</div>' +
        '<div class="k-bar-track"><div class="k-bar-fill" style="width:' + pctTop + '%"></div></div></div>' +
        '<div class="k-rt k-money">' + K.rp(arr[tI].omzet) + '</div></div>';
    }
    if (arr.length) h += '<div class="k-small k-muted" style="margin-top:8px">' + T('Nilai sudah termasuk potongan diskon.') + '</div>';
    h += '</div>';
    var pays = {};
    for (var p = 0; p < txs.length; p++) {
      pays[txs[p].pay] = (pays[txs[p].pay] || 0) + txs[p].total;
    }
    h += '<div class="k-card"><h3>' + KIcon.i('card', 17) + T('Metode Pembayaran') + '</h3>';
    var pk = Object.keys(pays).sort(function (a, b) { return pays[b] - pays[a]; });
    if (!pk.length) h += T('<div class="k-small k-muted">Belum ada data.</div>');
    for (var q = 0; q < pk.length; q++) {
      var pPct = omzet > 0 ? Math.round((pays[pk[q]] / omzet) * 100) : 0;
      h += '<div class="k-pay-stat"><div class="k-total-row"><span><b>' + K.esc(I18N.payName(pk[q])) + '</b> <span class="k-small k-muted">(' + pPct + '%)</span></span><span class="k-money">' + K.rp(pays[pk[q]]) + '</span></div>' +
        '<div class="k-bar-track"><div class="k-bar-fill k-bar-grn" style="width:' + Math.max(4, pPct) + '%"></div></div></div>';
    }
    h += '</div>';
    h += '<div class="k-btn-row" style="margin-top:0"><button class="k-btn k-sec" onclick="Lap.exportCsv()">' + KIcon.i('download', 16) + T('CSV Mentah') + '</button>' +
      '<button class="k-btn k-pri" onclick="kasirkuExportExcel()">' + KIcon.i('spreadsheet', 16) + T('Excel Rapi') + '</button></div>' +
      T('<div class="k-small k-muted" style="margin-top:8px"><b>Excel Rapi</b>: berwarna & berformat — kop laporan, ringkasan, header coklat, angka Rp, baris TOTAL (') + r.label + T(').<br><b>CSV Mentah</b>: data polos tanpa format.</div>');
    var self = this;
    setTimeout(function () { self.drawChart(r); }, 30);
    return h;
  },

  chip: function (id, label) {
    return '<button class="k-chip' + (this.period === id ? ' k-on' : '') + '" onclick="Lap.setP(\'' + id + '\')">' + label + '</button>';
  },
  setP: function (id) { this.period = id; App.rerender(); },

  drawChart: function (r) {
    var cv = document.getElementById('kChart');
    if (!cv) return;
    var dpr = window.devicePixelRatio || 1;
    var W = cv.clientWidth, H = cv.clientHeight;
    if (!(W > 0 && H > 0)) return;
    cv.width = W * dpr; cv.height = H * dpr;
    var c = cv.getContext('2d');
    c.scale(dpr, dpr);
    var days = Math.max(1, Math.round((r.end - r.start) / 864e5));
    if (days > 31) days = 31;
    var hourly = (days === 1); // 1 hari -> pecah per jam (24 batang), bukan 1 batang raksasa
    var n = hourly ? 24 : days;
    var vals = [], labels = [];
    for (var i = 0; i < n; i++) {
      var ds, de, lab;
      if (hourly) {
        ds = r.start + i * 36e5; de = ds + 36e5; lab = i + '';
      } else {
        ds = r.start + i * 864e5; de = ds + 864e5;
        var d = new Date(ds);
        lab = d.getDate() + '/' + (d.getMonth() + 1);
      }
      var sum = 0;
      var txs = KDB.data.txs;
      for (var j = 0; j < txs.length; j++) {
        var ets = this.effTs(txs[j]);
        if (!txs[j].voided && txs[j].status !== 'unpaid' && ets >= ds && ets < de) sum += txs[j].total;
      }
      vals.push(sum);
      labels.push(lab);
    }
    var max = 0, maxI = -1;
    for (var k = 0; k < vals.length; k++) if (vals[k] > max) { max = vals[k]; maxI = k; }
    if (max === 0) max = 1;
    var padL = 10, padB = 22, padT = 18;
    var plotH = H - padB - padT;
    var cw = (W - padL * 2) / vals.length;
    // warna ikut tema aktif (baca CSS variable)
    var cs = getComputedStyle(document.documentElement);
    var brand = cs.getPropertyValue('--brand').trim() || '#c07f26';
    var brandD = cs.getPropertyValue('--brand-d').trim() || '#96600f';
    var brandRgb = cs.getPropertyValue('--brand-rgb').trim() || '192,127,38';
    var muted = cs.getPropertyValue('--muted').trim() || '#9c8771';
    var lineC = cs.getPropertyValue('--line').trim() || '#e8ddc9';
    function shortRp(v) {
      if (v >= 1e9) return (v / 1e9).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' M';
      if (v >= 1e6) return (v / 1e6).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' jt';
      if (v >= 1e3) return Math.round(v / 1e3) + ' rb';
      return '' + v;
    }
    // garis bantu horizontal
    c.strokeStyle = lineC; c.globalAlpha = 0.6; c.lineWidth = 1;
    c.beginPath();
    for (var g = 0; g <= 3; g++) { var gy = Math.round(padT + plotH * g / 3) + 0.5; c.moveTo(padL, gy); c.lineTo(W - padL, gy); }
    c.stroke(); c.globalAlpha = 1;
    c.textAlign = 'center';
    for (var b = 0; b < vals.length; b++) {
      var bh = plotH * vals[b] / max;
      var x = padL + b * cw + cw * 0.2;
      var w = Math.max(cw * 0.6, 2);
      var y = padT + plotH - bh;
      if (vals[b] > 0) {
        var grd = c.createLinearGradient(0, y, 0, y + Math.max(bh, 3));
        grd.addColorStop(0, brand); grd.addColorStop(1, brandD);
        c.fillStyle = grd;
        if (b === maxI) { c.shadowColor = 'rgba(' + brandRgb + ',.55)'; c.shadowBlur = 14; }
        var rr = Math.min(w / 2, 6);
        if (c.roundRect) { c.beginPath(); c.roundRect(x, y, w, Math.max(bh, 3), [rr, rr, 3, 3]); c.fill(); }
        else c.fillRect(x, y, w, Math.max(bh, 3));
        c.shadowBlur = 0;
        // label nilai: semua batang bila sedikit, bila 24 jam hanya puncak
        if (vals.length <= 14 || b === maxI) {
          c.fillStyle = muted; c.font = '600 10px system-ui,sans-serif';
          c.fillText(shortRp(vals[b]), x + w / 2, y - 5);
        }
      }
      if (vals.length <= 14 || b % Math.ceil(vals.length / 10) === 0) {
        c.fillStyle = muted; c.font = '10px system-ui,sans-serif';
        c.fillText(labels[b], padL + b * cw + cw / 2, H - 7);
      }
    }
  },

  exportCsv: function () {
    /* S4: ekspor mengikuti hak 'laporan' (label form: "Laporan & export") */
    if (typeof Perm !== 'undefined' && !Perm.guard('laporan')) return;
    var r = this.range();
    var txs = this.txsIn(r);
    var rows = [['No', T('Tanggal'), T('Jam'), T('Menu'), 'Qty', T('Harga'), 'Subtotal', T('Diskon'), T('Total'), T('Bayar'), T('Kembalian')]];
    function q(s) {
      var str = String(s == null ? '' : s);
      if (/^[=+\-@\t\r]/.test(str)) str = "'" + str; // cegah CSV Formula Injection di Excel
      return '"' + str.replace(/"/g, '""') + '"';
    }
    for (var i = 0; i < txs.length; i++) {
      var t = txs[i];
      /* D-09 (audit putaran 2): kolom Tanggal/Jam memakai waktu EFEKTIF
         (effTs = paidAt || at) — konsisten dengan saringan periode
         txsIn; bon lintas bulan tidak lagi bertanggal bulan lama di
         berkas periode barunya. */
      var ets = this.effTs(t);
      for (var j = 0; j < t.items.length; j++) {
        var it = t.items[j];
        rows.push(['#' + K.pad(t.no, 4), K.fmtDate(ets), K.fmtTime(ets), q(it.name), it.qty,
          it.price, it.price * it.qty, j === 0 ? t.disc : 0, j === 0 ? t.total : '',
          j === 0 ? q(t.pay) : '', j === 0 ? t.change : '']);
      }
    }
    var csv = '\ufeff' + rows.map(function (x) { return x.join(';'); }).join('\n');
    var d = new Date(r.start);
    function p2(x) { return (x < 10 ? '0' : '') + x; }
    var fname = 'ogkasir-laporan-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '.csv';
    UI.saveFile(fname, csv, 'text/csv');
  }
};
