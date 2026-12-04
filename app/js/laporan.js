/* OGKasir - laporan penjualan, laba bersih (kas keluar), split metode bayar, per kategori & per kasir */
var Lap = {
  period: 'today', // today | yesterday | 7d | 30d | month | custom
  customFrom: '',
  customTo: '',

  range: function () {
    var now = new Date();
    var start, end, label;
    function sod(d) { var x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); }
    if (this.period === 'custom' && this.customFrom && this.customTo) {
      var p1 = this.customFrom.split('-'), p2 = this.customTo.split('-');
      start = new Date(+p1[0], +p1[1] - 1, +p1[2]).getTime();
      end = new Date(+p2[0], +p2[1] - 1, +p2[2]).getTime() + 864e5;
      if (end <= start) end = start + 864e5;
      label = K.fmtDate(start) + ' – ' + K.fmtDate(end - 864e5);
    } else if (this.period === 'today') {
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

  effTs: function (t) { return t.paidAt || t.at; },

  txsIn: function (r) {
    var self = this;
    return KDB.data.txs.filter(function (t) {
      var ts = self.effTs(t);
      return !t.voided && t.status !== 'unpaid' && ts >= r.start && ts < r.end;
    });
  },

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

  /* Total piutang / belum dibayar: bon belum lunas (dikurangi cicilan) + sisa order Jasa aktif */
  piutang: function () {
    var s = 0, n = 0, txs = KDB.data.txs || [];
    for (var i = 0; i < txs.length; i++) {
      if (!txs[i].voided && txs[i].status === 'unpaid') {
        s += Math.max(0, (txs[i].total || 0) - (txs[i].paidSoFar || 0));
        n++;
      }
    }
    if (typeof Order !== 'undefined' && Order.list) {
      var os = Order.list();
      for (var j = 0; j < os.length; j++) {
        if (Order.isActive(os[j])) {
          var rem = Order.remaining(os[j]);
          if (rem > 0) { s += rem; n++; }
        }
      }
    }
    return { total: s, count: n };
  },

  /* Breakdown metode bayar akurat: mendukung Split Payment & DP vs Pelunasan Order Jasa */
  paymentBreakdown: function (txs) {
    var pays = {};
    for (var p = 0; p < txs.length; p++) {
      var t = txs[p];
      if (Array.isArray(t.splits) && t.splits.length) {
        for (var si = 0; si < t.splits.length; si++) {
          var sp = t.splits[si];
          var m = sp.method || 'Tunai';
          pays[m] = (pays[m] || 0) + (sp.amount || 0);
        }
      } else {
        pays[t.pay] = (pays[t.pay] || 0) + (t.total || 0);
      }
    }
    return pays;
  },

  render: function () {
    var r = this.range();
    var txs = this.txsIn(r);
    var omzet = 0, laba = 0;
    for (var i = 0; i < txs.length; i++) {
      omzet += txs[i].total;
      laba += this.profitOf(txs[i]);
    }
    var expTotal = (typeof Expense !== 'undefined') ? Expense.totalIn(r) : 0;
    var labaBersih = laba - expTotal;
    var curShift = (typeof Shift !== 'undefined') ? Shift.current() : null;
    var h = '<div class="k-row" style="margin-bottom:10px;gap:6px;flex-wrap:wrap">' +
      '<div class="k-chips" style="margin:0;flex:1">' + this.chip('today', T('Hari ini')) +
      this.chip('yesterday', T('Kemarin')) + this.chip('7d', T('7 Hari')) +
      this.chip('30d', T('30 Hari')) + this.chip('month', T('Bulan ini')) +
      this.chip('custom', T('Custom')) + '</div></div>';
    if (this.period === 'custom') {
      var todayIso = new Date().toISOString().slice(0, 10);
      h += '<div class="k-card k-custom-range" style="padding:10px 12px;margin-bottom:10px"><div class="k-frow">' +
        '<div class="k-fld" style="margin:0"><label>' + T('Dari tanggal') + '</label><input class="k-in" id="lapFrom" type="date" value="' + K.esc(this.customFrom || todayIso) + '" onchange="Lap.setCustom()"></div>' +
        '<div class="k-fld" style="margin:0"><label>' + T('Sampai tanggal') + '</label><input class="k-in" id="lapTo" type="date" value="' + K.esc(this.customTo || todayIso) + '" onchange="Lap.setCustom()"></div></div></div>';
    }
    /* Tombol cepat Keuangan Operasional: Shift Laci Kas & Catat Kas Keluar */
    if (typeof Shift !== 'undefined' && typeof Expense !== 'undefined') {
      h += '<div class="k-btn-row" style="margin-top:0;margin-bottom:12px">' +
        '<button class="k-btn k-sec" style="padding:9px 12px;font-size:13.5px" onclick="Expense.openForm()">' + KIcon.i('cashout', 15) + T('Catat Kas Keluar') + '</button>' +
        '<button class="k-btn ' + (curShift ? 'k-pri' : 'k-sec') + '" style="padding:9px 12px;font-size:13.5px" onclick="Shift.openSheet()">' + KIcon.i('shift', 15) + (curShift ? T('Tutup Shift') : T('Buka Shift')) + '</button></div>';
    }
    var pt = this.piutang();
    h += '<div class="k-stats">' +
      '<div class="k-stat k-hi"><div class="k-l">' + KIcon.i('banknote', 14) + T('Omzet') + ' (' + r.label + ')</div><div class="k-v">' + K.rp(omzet) + '</div></div>' +
      '<div class="k-stat k-grn"><div class="k-l">' + KIcon.i('trend', 14) + T('Laba kotor') + '</div><div class="k-v">' + K.rp(laba) + '</div></div>' +
      '<div class="k-stat"><div class="k-l">' + KIcon.i('cashout', 14) + T('Kas keluar') + '</div><div class="k-v" style="color:var(--red)">' + K.rp(expTotal) + '</div></div>' +
      '<div class="k-stat ' + (labaBersih >= 0 ? 'k-grn' : '') + '"><div class="k-l">' + KIcon.i('wallet', 14) + T('Laba bersih') + '</div><div class="k-v" style="' + (labaBersih < 0 ? 'color:var(--red)' : '') + '">' + K.rp(labaBersih) + '</div></div>' +
      '<div class="k-stat"><div class="k-l">' + KIcon.i('receipt', 14) + T('Transaksi') + '</div><div class="k-v">' + txs.length + '</div></div>' +
      '<div class="k-stat"><div class="k-l">' + KIcon.i('hourglass', 14) + T('Belum Bayar') + '</div><div class="k-v">' + K.rp(pt.total) + '</div></div>' +
      '<div class="k-stat"><div class="k-l">' + KIcon.i('calc', 14) + T('Rata-rata / trx') + '</div><div class="k-v">' + K.rp(txs.length ? Math.round(omzet / txs.length) : 0) + '</div></div></div>';
    h += '<div class="k-small k-muted k-info-hint" style="margin:-6px 0 14px">' + KIcon.i('info', 14) + '<span>' + T('Omzet & laba hanya menghitung transaksi ') + '<b>' + T('lunas') + '</b>. ' + T('Tagihan belum dibayar (') + pt.count + T(') tercatat sebagai Belum Bayar di atas.') + '</span></div>';
    var chartLabel = r.label.replace(T('Hari ini'), T('Hari Ini')).replace(T('Bulan ini'), T('Bulan Ini'));
    h += '<div class="k-card"><h3>' + KIcon.i('chart', 17) + T('Omzet') + ' ' + chartLabel + '</h3><canvas class="k-chart" id="kChart"></canvas></div>';

    /* Agregasi Top Produk, Kategori & Kasir */
    var agg = {}, byCat = {}, byCashier = {};
    for (var a = 0; a < txs.length; a++) {
      var tx = txs[a];
      var fDisc = tx.sub > 0 ? (tx.total || 0) / tx.sub : 1;
      var cn = tx.cashierName || T('Pemilik');
      if (!byCashier[cn]) byCashier[cn] = { name: cn, omzet: 0, count: 0 };
      byCashier[cn].omzet += (tx.total || 0);
      byCashier[cn].count++;
      for (var b = 0; b < tx.items.length; b++) {
        var it2 = tx.items[b];
        /* D-08 (audit putaran 2): item semu denda keterlambatan order
           (id 'fee') TIDAK ikut Menu Terlaris — tetap terhitung di
           omzet & laba kartu atas, hanya dilewati agregasi ini.
           (rev _2: diperluas ke item semu ongkir order, id 'ship'.) */
        if (it2.id === 'fee' || it2.id === 'ship') continue;
        var uKey = it2.unit || 'pcs';
        var aggKey = it2.id + '|' + uKey;
        var itemRev = it2.price * it2.qty * fDisc;
        if (!agg[aggKey]) agg[aggKey] = { name: it2.name, qty: 0, omzet: 0, unit: uKey };
        agg[aggKey].qty += it2.qty;
        agg[aggKey].omzet += itemRev;
        var mRef = KDB.menuById(it2.id);
        var catName = it2.cat || (mRef && mRef.cat) || T('Lainnya');
        byCat[catName] = (byCat[catName] || 0) + itemRev;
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

    /* Metode Pembayaran (Split-aware) */
    var pays = this.paymentBreakdown(txs);
    h += '<div class="k-card"><h3>' + KIcon.i('card', 17) + T('Metode Pembayaran') + '</h3>';
    var pk = Object.keys(pays).sort(function (a, b) { return pays[b] - pays[a]; });
    if (!pk.length) h += T('<div class="k-small k-muted">Belum ada data.</div>');
    for (var q = 0; q < pk.length; q++) {
      var pPct = omzet > 0 ? Math.round((pays[pk[q]] / omzet) * 100) : 0;
      h += '<div class="k-pay-stat"><div class="k-total-row"><span><b>' + K.esc(I18N.payName(pk[q])) + '</b> <span class="k-small k-muted">(' + pPct + '%)</span></span><span class="k-money">' + K.rp(pays[pk[q]]) + '</span></div>' +
        '<div class="k-bar-track"><div class="k-bar-fill k-bar-grn" style="width:' + Math.max(4, pPct) + '%"></div></div></div>';
    }
    h += '</div>';

    /* Rekap per Kategori (penting untuk Campuran, Ritel & F&B) */
    var catKeys = Object.keys(byCat).sort(function (a, b) { return byCat[b] - byCat[a]; });
    if (catKeys.length) {
      h += '<div class="k-card"><h3>' + KIcon.i('layers', 17) + T('Penjualan per Kategori') + '</h3>';
      for (var ci = 0; ci < catKeys.length; ci++) {
        var cPct = omzet > 0 ? Math.round((byCat[catKeys[ci]] / omzet) * 100) : 0;
        h += '<div class="k-pay-stat"><div class="k-total-row"><span><b>' + K.esc(catKeys[ci]) + '</b> <span class="k-small k-muted">(' + cPct + '%)</span></span><span class="k-money">' + K.rp(byCat[catKeys[ci]]) + '</span></div>' +
          '<div class="k-bar-track"><div class="k-bar-fill" style="width:' + Math.max(4, cPct) + '%"></div></div></div>';
      }
      h += '</div>';
    }

    /* Rekap per Kasir */
    var cashKeys = Object.keys(byCashier).sort(function (a, b) { return byCashier[b].omzet - byCashier[a].omzet; });
    if (cashKeys.length) {
      h += '<div class="k-card"><h3>' + KIcon.i('users', 17) + T('Rekap per Kasir') + '</h3>';
      for (var ki = 0; ki < cashKeys.length; ki++) {
        var ck = byCashier[cashKeys[ki]];
        h += '<div class="k-total-row"><span><b>' + K.esc(ck.name) + '</b> <span class="k-small k-muted">(' + ck.count + ' ' + T('trx') + ')</span></span><span class="k-money">' + K.rp(ck.omzet) + '</span></div>';
      }
      h += '</div>';
    }

    /* Kartu Kas Keluar periode aktif */
    if (typeof Expense !== 'undefined') h += Expense.cardHtml();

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
  setP: function (id) {
    this.period = id;
    if (id === 'custom' && (!this.customFrom || !this.customTo)) {
      var todayIso = new Date().toISOString().slice(0, 10);
      this.customFrom = todayIso;
      this.customTo = todayIso;
    }
    App.rerender();
  },
  setCustom: function () {
    var f = document.getElementById('lapFrom'), t = document.getElementById('lapTo');
    if (f) this.customFrom = f.value;
    if (t) this.customTo = t.value;
    App.rerender();
  },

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
    var hourly = (days === 1);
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
    if (typeof Perm !== 'undefined' && !Perm.guard('laporan')) return;
    var r = this.range();
    var txs = this.txsIn(r);
    var rows = [['No', T('Tanggal'), T('Jam'), T('Kasir'), T('Menu'), 'Qty', T('Harga'), 'Subtotal', T('Diskon'), T('Total'), T('Bayar'), T('Kembalian')]];
    function q(s) {
      var str = String(s == null ? '' : s);
      if (/^[=+\-@\t\r]/.test(str)) str = "'" + str;
      return '"' + str.replace(/"/g, '""') + '"';
    }
    for (var i = 0; i < txs.length; i++) {
      var t = txs[i];
      var ets = this.effTs(t);
      for (var j = 0; j < t.items.length; j++) {
        var it = t.items[j];
        rows.push(['#' + K.pad(t.no, 4), K.fmtDate(ets), K.fmtTime(ets), j === 0 ? q(t.cashierName || '') : '', q(it.name), it.qty,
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
