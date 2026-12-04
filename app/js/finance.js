/* OGKasir - Keuangan Operasional: Kas Keluar (Expense), Shift Kasir (Shift), Direktori Pelanggan (Customer) */

var Expense = {
  CATS: ['Belanja Bahan', 'Operasional', 'Listrik & Air', 'Gaji & Komisi', 'Pengiriman', 'Lainnya'],

  list: function () {
    return (KDB.data && Array.isArray(KDB.data.expenses)) ? KDB.data.expenses : [];
  },

  inRange: function (r) {
    return this.list().filter(function (e) {
      return !e.deleted && e.at >= r.start && e.at < r.end;
    });
  },

  totalIn: function (r) {
    var s = 0, ls = this.inRange(r);
    for (var i = 0; i < ls.length; i++) s += (ls[i].amount || 0);
    return s;
  },

  cashTotalBetween: function (start, end) {
    var s = 0, ls = this.list();
    for (var i = 0; i < ls.length; i++) {
      var e = ls[i];
      if (!e.deleted && e.at >= start && e.at < end && (!e.pay || e.pay === 'Tunai')) s += (e.amount || 0);
    }
    return s;
  },

  openForm: function (id) {
    var ex = null;
    if (id) {
      var ls = this.list();
      for (var i = 0; i < ls.length; i++) if (ls[i].id === id) { ex = ls[i]; break; }
    }
    var catOpts = this.CATS.map(function (c) {
      return '<option value="' + K.esc(c) + '"' + (ex && ex.cat === c ? ' selected' : '') + '>' + K.esc(T(c)) + '</option>';
    }).join('');
    var pays = ['Tunai', 'Transfer', 'QRIS', 'E-Wallet'];
    var payOpts = pays.map(function (p) {
      return '<option value="' + p + '"' + ((ex ? ex.pay : 'Tunai') === p ? ' selected' : '') + '>' + K.esc(I18N.payName(p)) + '</option>';
    }).join('');
    var h = '<h3 class="k-sheet-t">' + KIcon.i('cashout', 18) + (ex ? T('Ubah Kas Keluar') : T('Catat Kas Keluar')) + '</h3>' +
      '<div class="k-fld"><label>' + T('Keperluan / pengeluaran') + ' *</label>' +
      '<input class="k-in" id="exTitle" value="' + K.esc(ex ? ex.title : '') + '" placeholder="' + T('cth: Beli es batu, gas, bensin') + '"></div>' +
      '<div class="k-frow"><div class="k-fld"><label>' + T('Nominal (Rp)') + ' *</label>' +
      '<input class="k-in" id="exAmt" type="number" inputmode="numeric" value="' + (ex ? ex.amount : '') + '" placeholder="0"></div>' +
      '<div class="k-fld"><label>' + T('Kategori') + '</label><select class="k-sel" id="exCat">' + catOpts + '</select></div></div>' +
      '<div class="k-frow"><div class="k-fld"><label>' + T('Sumber dana') + '</label><select class="k-sel" id="exPay">' + payOpts + '</select></div>' +
      '<div class="k-fld"><label>' + T('Catatan (opsional)') + '</label><input class="k-in" id="exNote" value="' + K.esc(ex ? (ex.note || '') : '') + '"></div></div>' +
      '<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button>' +
      (ex ? '<button class="k-btn k-danger" onclick="Expense.del(\'' + K.escQ(ex.id) + '\')">' + T('Hapus') + '</button>' : '') +
      '<button class="k-btn k-pri" onclick="Expense.save(\'' + K.escQ(ex ? ex.id : '') + '\')">' + KIcon.i('save', 16) + T('Simpan') + '</button></div>';
    UI.openSheet(h);
  },

  save: function (id) {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var title = (document.getElementById('exTitle').value || '').trim();
    var amount = Math.max(0, K.num(document.getElementById('exAmt').value));
    var cat = document.getElementById('exCat').value || 'Operasional';
    var pay = document.getElementById('exPay').value || 'Tunai';
    var note = (document.getElementById('exNote').value || '').trim();
    if (!title) { UI.toast(T('Isi nama pengeluaran dulu')); return; }
    if (!(amount > 0)) { UI.toast(T('Isi nominal pengeluaran dulu')); return; }
    if (!Array.isArray(KDB.data.expenses)) KDB.data.expenses = [];
    var cashier = KDB.activeEmployee ? KDB.activeEmployee() : null;
    if (id) {
      for (var i = 0; i < KDB.data.expenses.length; i++) {
        if (KDB.data.expenses[i].id === id) {
          var e = KDB.data.expenses[i];
          e.title = title; e.amount = amount; e.cat = cat; e.pay = pay; e.note = note;
          e.updatedAt = Date.now();
          break;
        }
      }
    } else {
      KDB.data.expenses.unshift({
        id: K.uid(), at: Date.now(), updatedAt: Date.now(),
        title: title, amount: amount, cat: cat, pay: pay, note: note,
        cashierId: cashier ? cashier.id : '',
        cashierName: cashier ? cashier.name : (KDB.data.settings.userName || '')
      });
    }
    KDB.save();
    UI.closeSheet();
    UI.toast(T('Kas keluar tersimpan'));
    App.rerender();
  },

  del: function (id) {
    if (typeof Perm !== 'undefined' && !Perm.guard('dashboard')) return;
    UI.confirm(T('Hapus catatan kas keluar ini?'), T('Hapus'), function () {
      var ls = Expense.list();
      for (var i = 0; i < ls.length; i++) {
        if (ls[i].id === id) { ls[i].deleted = true; ls[i].updatedAt = Date.now(); break; }
      }
      KDB.save();
      UI.closeSheet();
      UI.toast(T('Kas keluar dihapus'));
      App.rerender();
    });
  },

  cardHtml: function () {
    var r = (typeof Lap !== 'undefined') ? Lap.range() : { start: K.dayStart(Date.now()), end: K.dayStart(Date.now()) + 864e5, label: T('Hari ini') };
    var ls = this.inRange(r);
    var tot = this.totalIn(r);
    var h = '<div class="k-card"><div class="k-row" style="margin-bottom:10px">' +
      '<h3 style="margin:0">' + KIcon.i('cashout', 17) + T('Kas Keluar') + ' (' + r.label + ')</h3>' +
      '<button class="k-chip k-chip-pri" onclick="Expense.openForm()">' + KIcon.i('plus', 14) + T('Catat') + '</button></div>';
    if (!ls.length) {
      h += '<div class="k-small k-muted">' + T('Belum ada pengeluaran dicatat di periode ini.') + '</div></div>';
      return h;
    }
    for (var i = 0; i < Math.min(ls.length, 15); i++) {
      var e = ls[i];
      h += '<div class="k-li" style="cursor:pointer" onclick="Expense.openForm(\'' + K.escQ(e.id) + '\')">' +
        '<div class="k-tx"><div class="k-t1">' + K.esc(e.title) + ' <span class="k-tag">' + K.esc(T(e.cat || 'Operasional')) + '</span></div>' +
        '<div class="k-t2">' + K.fmtDateTime(e.at) + ' • ' + K.esc(I18N.payName(e.pay || 'Tunai')) +
        (e.note ? ' • ' + K.esc(e.note) : '') + '</div></div>' +
        '<div class="k-rt k-money" style="color:var(--red)">-' + K.rp(e.amount) + '</div></div>';
    }
    h += '<div class="k-total-row k-grand" style="margin-top:8px"><span>' + T('Total Kas Keluar') + '</span><span class="k-money" style="color:var(--red)">-' + K.rp(tot) + '</span></div></div>';
    return h;
  }
};

/* ---------- Shift Kasir (Buka / Tutup Laci Kas) ---------- */
var Shift = {
  list: function () {
    return (KDB.data && Array.isArray(KDB.data.shifts)) ? KDB.data.shifts : [];
  },

  current: function () {
    var ls = this.list();
    for (var i = 0; i < ls.length; i++) if (ls[i].status === 'open') return ls[i];
    return null;
  },

  /* Hitung arus kas tunai selama rentang shift [start, end) */
  calcCash: function (start, end) {
    var cashSales = 0, nonCashSales = 0, txCount = 0, cashRefunds = 0;
    var txs = (KDB.data && KDB.data.txs) || [];
    for (var i = 0; i < txs.length; i++) {
      var t = txs[i];
      if (t.voided) continue;
      // 1) Cicilan parsial yang dibayar pada rentang shift (untuk tagihan yg belum/sudah lunas)
      if (Array.isArray(t.payments) && t.payments.length) {
        for (var pi = 0; pi < t.payments.length; pi++) {
          var pm = t.payments[pi];
          if (pm.at >= start && pm.at < end) {
            if (pm.method === 'Tunai') cashSales += (pm.amount || 0);
            else nonCashSales += (pm.amount || 0);
          }
        }
        if (t.status === 'paid') {
          var tsP = t.paidAt || t.at;
          if (tsP >= start && tsP < end) txCount++;
        }
        continue;
      }
      if (t.status === 'unpaid') continue;
      var ets = t.paidAt || t.at;
      if (ets < start || ets >= end) continue;
      txCount++;
      if (Array.isArray(t.splits) && t.splits.length) {
        for (var si = 0; si < t.splits.length; si++) {
          var sp = t.splits[si];
          // Untuk order ber-DP, DP dihitung pada waktu order dibuat (bawah), bukan saat pelunasan
          if (sp.isDp) continue;
          if (sp.method === 'Tunai') cashSales += (sp.amount || 0);
          else nonCashSales += (sp.amount || 0);
        }
      } else {
        var netAmt = t.orderId && t.dpPaid > 0 ? Math.max(0, (t.total || 0) - (t.dpPaid || 0)) : (t.total || 0);
        if (t.pay === 'Tunai') cashSales += netAmt;
        else nonCashSales += netAmt;
      }
      if (Array.isArray(t.returns)) {
        for (var ri = 0; ri < t.returns.length; ri++) {
          if (t.returns[ri].at >= start && t.returns[ri].at < end && (!t.returns[ri].method || t.returns[ri].method === 'Tunai')) {
            cashRefunds += (t.returns[ri].amount || 0);
          }
        }
      }
    }
    // 2) DP Order Jasa yang masuk pada rentang shift ini
    var orders = (KDB.data && KDB.data.orders) || [];
    for (var oi = 0; oi < orders.length; oi++) {
      var o = orders[oi];
      if (o.status === 'batal' || !(o.dp > 0)) continue;
      if (o.at >= start && o.at < end) {
        if (!o.dpMethod || o.dpMethod === 'Tunai') cashSales += o.dp;
        else nonCashSales += o.dp;
      }
    }
    var cashOut = Expense.cashTotalBetween(start, end);
    return { cashSales: cashSales, nonCashSales: nonCashSales, cashOut: cashOut, cashRefunds: cashRefunds, txCount: txCount };
  },

  openSheet: function () {
    var cur = this.current();
    if (cur) { this.closeSheet(); return; }
    var emp = KDB.activeEmployee ? KDB.activeEmployee() : null;
    var h = '<h3 class="k-sheet-t">' + KIcon.i('shift', 18) + T('Buka Shift Kasir') + '</h3>' +
      '<div class="k-small k-muted" style="margin-bottom:10px">' + T('Kasir') + ': <b>' + K.esc(emp ? emp.name : (KDB.data.settings.userName || 'Pemilik')) + '</b></div>' +
      '<div class="k-fld"><label>' + T('Modal awal di laci (Rp)') + '</label>' +
      '<input class="k-in" id="shOpenCash" type="number" inputmode="numeric" placeholder="cth: 200000" value="0"></div>' +
      '<div class="k-fld"><label>' + T('Catatan shift (opsional)') + '</label>' +
      '<input class="k-in" id="shNote" placeholder="' + T('cth: Shift Pagi') + '"></div>' +
      '<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button>' +
      '<button class="k-btn k-pri" onclick="Shift.start()">' + KIcon.i('check', 16) + T('Mulai Shift') + '</button></div>';
    UI.openSheet(h);
  },

  start: function () {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    if (this.current()) { UI.toast(T('Shift masih aktif')); return; }
    var openCash = Math.max(0, K.num(document.getElementById('shOpenCash').value));
    var note = (document.getElementById('shNote').value || '').trim();
    var emp = KDB.activeEmployee ? KDB.activeEmployee() : null;
    if (!Array.isArray(KDB.data.shifts)) KDB.data.shifts = [];
    KDB.data.shifts.unshift({
      id: K.uid(), status: 'open', openedAt: Date.now(), closedAt: 0, updatedAt: Date.now(),
      cashierId: emp ? emp.id : '', cashierName: emp ? emp.name : (KDB.data.settings.userName || 'Pemilik'),
      openingCash: openCash, expectedCash: openCash, actualCash: 0, diff: 0, note: note
    });
    KDB.save();
    UI.closeSheet();
    UI.toast(T('Shift dibuka — modal ') + K.rp(openCash));
    App.rerender();
  },

  closeSheet: function () {
    var cur = this.current();
    if (!cur) { this.openSheet(); return; }
    var sum = this.calcCash(cur.openedAt, Date.now());
    var expected = cur.openingCash + sum.cashSales - sum.cashOut - sum.cashRefunds;
    var h = '<h3 class="k-sheet-t">' + KIcon.i('shift', 18) + T('Tutup Shift & Rekap Laci') + '</h3>' +
      '<div class="k-small k-muted" style="margin-bottom:10px">' + K.esc(cur.cashierName) + ' • ' + T('Dibuka ') + K.fmtDateTime(cur.openedAt) + '</div>' +
      '<div class="k-sumbox">' +
      '<div class="k-total-row"><span>' + T('Modal awal laci') + '</span><span class="k-money">' + K.rp(cur.openingCash) + '</span></div>' +
      '<div class="k-total-row"><span>' + T('Pemasukan tunai') + '</span><span class="k-money" style="color:var(--green)">+' + K.rp(sum.cashSales) + '</span></div>' +
      '<div class="k-total-row"><span>' + T('Kas keluar tunai') + '</span><span class="k-money" style="color:var(--red)">-' + K.rp(sum.cashOut) + '</span></div>' +
      (sum.cashRefunds > 0 ? '<div class="k-total-row"><span>' + T('Retur tunai') + '</span><span class="k-money" style="color:var(--red)">-' + K.rp(sum.cashRefunds) + '</span></div>' : '') +
      '<div class="k-total-row k-grand"><span>' + T('Kas seharusnya di laci') + '</span><span class="k-money">' + K.rp(expected) + '</span></div>' +
      '<div class="k-total-row"><span>' + T('Non-tunai (QRIS/Transfer/dll)') + '</span><span class="k-money">' + K.rp(sum.nonCashSales) + '</span></div></div>' +
      '<div class="k-fld"><label>' + T('Uang fisik dihitung di laci (Rp)') + '</label>' +
      '<input class="k-in" id="shActual" type="number" inputmode="numeric" placeholder="' + expected + '" oninput="Shift.recalcDiff(' + expected + ')"></div>' +
      '<div class="k-total-row" id="shDiffRow" style="display:none;margin-bottom:10px"><span>' + T('Selisih laci') + '</span><span class="k-money" id="shDiffVal">Rp0</span></div>' +
      '<div class="k-fld"><label>' + T('Catatan tutup shift (opsional)') + '</label>' +
      '<input class="k-in" id="shCloseNote" value="' + K.esc(cur.note || '') + '"></div>' +
      '<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button>' +
      '<button class="k-btn k-pri" onclick="Shift.finish()">' + KIcon.i('check', 16) + T('Tutup Shift') + '</button></div>';
    UI.openSheet(h);
  },

  recalcDiff: function (expected) {
    var el = document.getElementById('shActual');
    var row = document.getElementById('shDiffRow');
    var val = document.getElementById('shDiffVal');
    if (!el || !row || !val) return;
    if (el.value === '') { row.style.display = 'none'; return; }
    var act = Math.max(0, K.num(el.value));
    var d = act - expected;
    row.style.display = 'flex';
    val.style.color = d === 0 ? 'var(--green)' : (d > 0 ? 'var(--brand)' : 'var(--red)');
    val.textContent = (d > 0 ? '+' : '') + K.rp(d);
  },

  finish: function () {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var cur = this.current();
    if (!cur) return;
    var now = Date.now();
    var sum = this.calcCash(cur.openedAt, now);
    var expected = cur.openingCash + sum.cashSales - sum.cashOut - sum.cashRefunds;
    var actualEl = document.getElementById('shActual');
    var actual = (actualEl && actualEl.value !== '') ? Math.max(0, K.num(actualEl.value)) : expected;
    cur.status = 'closed';
    cur.closedAt = now;
    cur.updatedAt = now;
    cur.cashSales = sum.cashSales;
    cur.nonCashSales = sum.nonCashSales;
    cur.cashOut = sum.cashOut;
    cur.cashRefunds = sum.cashRefunds;
    cur.txCount = sum.txCount;
    cur.expectedCash = expected;
    cur.actualCash = actual;
    cur.diff = actual - expected;
    var cn = document.getElementById('shCloseNote');
    if (cn) cur.note = cn.value.trim();
    KDB.save();
    UI.closeSheet();
    UI.toast(T('Shift ditutup — selisih ') + (cur.diff > 0 ? '+' : '') + K.rp(cur.diff));
    App.rerender();
  },

  receiptText: function (sh) {
    var s = KDB.data.settings;
    var W = K.receiptCols();
    var line = new Array(W + 1).join('-');
    function mid(t) { t = String(t); var p = Math.max(0, Math.floor((W - t.length) / 2)); return new Array(p + 1).join(' ') + t; }
    function row(l, r) { l = String(l); r = String(r); var sp = W - l.length - r.length; return l + (sp > 0 ? new Array(sp + 1).join(' ') : ' ') + r; }
    var L = [mid(s.shop.toUpperCase()), mid('REKAP TUTUP SHIFT'), line,
      row('Kasir', String(sh.cashierName || '').replace(/[^\x20-\x7E]/g, '')),
      row('Buka', K.fmtDateTime(sh.openedAt)),
      row('Tutup', sh.closedAt ? K.fmtDateTime(sh.closedAt) : '-'),
      line,
      row('Modal Awal', K.rp(sh.openingCash)),
      row('Tunai Masuk', K.rp(sh.cashSales || 0)),
      row('Kas Keluar', '-' + K.rp(sh.cashOut || 0)),
      row('Kas Seharusnya', K.rp(sh.expectedCash)),
      row('Uang Fisik', K.rp(sh.actualCash)),
      row('Selisih', (sh.diff > 0 ? '+' : '') + K.rp(sh.diff)),
      line,
      row('Non-Tunai', K.rp(sh.nonCashSales || 0)),
      row('Transaksi', String(sh.txCount || 0)),
      line];
    return L.join('\n');
  },

  print: function (id) {
    var ls = this.list(), sh = null;
    for (var i = 0; i < ls.length; i++) if (ls[i].id === id) { sh = ls[i]; break; }
    if (!sh) return;
    var txt = this.receiptText(sh);
    try {
      if (window.OGKasirPrinter && Printer.connected) { OGKasirPrinter.printText(txt); UI.toast(T('Rekap shift dikirim ke printer')); return; }
    } catch (e) {}
    UI.shareText(T('Rekap Shift Kasir'), txt);
  },

  cardHtml: function () {
    var cur = this.current();
    var ls = this.list().filter(function (s) { return s.status === 'closed'; }).slice(0, 10);
    var h = '<div class="k-card"><div class="k-row" style="margin-bottom:10px">' +
      '<h3 style="margin:0">' + KIcon.i('shift', 17) + T('Shift & Laci Kas') + '</h3>' +
      (cur
        ? '<button class="k-chip k-chip-pri" onclick="Shift.closeSheet()">' + T('Tutup Shift') + '</button>'
        : '<button class="k-chip k-chip-pri" onclick="Shift.openSheet()">' + KIcon.i('plus', 14) + T('Buka Shift') + '</button>') + '</div>';
    if (cur) {
      var sum = this.calcCash(cur.openedAt, Date.now());
      var exp = cur.openingCash + sum.cashSales - sum.cashOut - sum.cashRefunds;
      h += '<div class="k-okbox" style="margin-bottom:10px"><b>' + T('Shift Aktif') + ': ' + K.esc(cur.cashierName) + '</b><br>' +
        '<span class="k-small">' + T('Sejak ') + K.fmtDateTime(cur.openedAt) + ' • ' + T('Modal ') + K.rp(cur.openingCash) + ' • ' + T('Estimasi laci ') + '<b>' + K.rp(exp) + '</b></span></div>';
    } else {
      h += '<div class="k-small k-muted" style="margin-bottom:10px">' + T('Belum ada shift aktif. Buka shift untuk melacak modal awal & selisih laci kas.') + '</div>';
    }
    if (ls.length) {
      h += '<div class="k-small k-muted" style="font-weight:700;margin-bottom:6px">' + T('Riwayat Shift Terakhir') + '</div>';
      for (var i = 0; i < ls.length; i++) {
        var s = ls[i];
        var dCol = s.diff === 0 ? 'var(--green)' : (s.diff > 0 ? 'var(--brand)' : 'var(--red)');
        h += '<div class="k-li"><div class="k-tx"><div class="k-t1">' + K.esc(s.cashierName) + ' • ' + K.fmtDate(s.closedAt || s.openedAt) + '</div>' +
          '<div class="k-t2">' + T('Fisik ') + K.rp(s.actualCash) + ' (' + T('seharusnya ') + K.rp(s.expectedCash) + ') • <b style="color:' + dCol + '">' + T('Selisih ') + (s.diff > 0 ? '+' : '') + K.rp(s.diff) + '</b></div></div>' +
          '<button class="k-ico-btn" onclick="Shift.print(\'' + K.escQ(s.id) + '\')" aria-label="Cetak">' + KIcon.get('printer', 16) + '</button></div>';
      }
    }
    return h + '</div>';
  }
};

/* ---------- Direktori Pelanggan / Mandor Ringan ---------- */
var Customer = {
  list: function () {
    return (KDB.data && Array.isArray(KDB.data.customers)) ? KDB.data.customers : [];
  },

  findByName: function (name) {
    var q = String(name || '').trim().toLowerCase();
    if (!q) return null;
    var ls = this.list();
    for (var i = 0; i < ls.length; i++) if ((ls[i].name || '').toLowerCase() === q) return ls[i];
    return null;
  },

  upsert: function (name, phone, note) {
    name = String(name || '').trim();
    if (!name) return null;
    if (!Array.isArray(KDB.data.customers)) KDB.data.customers = [];
    var ex = this.findByName(name);
    if (ex) {
      if (phone && !ex.phone) ex.phone = String(phone).trim();
      if (note && !ex.note) ex.note = String(note).trim();
      ex.updatedAt = Date.now();
      return ex;
    }
    var c = { id: K.uid(), name: name, phone: String(phone || '').trim(), note: String(note || '').trim(),
      creditLimit: 0, createdAt: Date.now(), updatedAt: Date.now() };
    KDB.data.customers.unshift(c);
    return c;
  },

  datalistHtml: function () {
    var ls = this.list();
    if (!ls.length) return '';
    return '<datalist id="kCustList">' + ls.map(function (c) {
      return '<option value="' + K.esc(c.name) + '">';
    }).join('') + '</datalist>';
  },

  statsOf: function (c) {
    var nm = (c.name || '').toLowerCase(), spent = 0, unpaid = 0, cnt = 0;
    var txs = (KDB.data && KDB.data.txs) || [];
    for (var i = 0; i < txs.length; i++) {
      var t = txs[i];
      if (t.voided) continue;
      if ((t.customer || '').toLowerCase() === nm) {
        if (t.status === 'unpaid') unpaid += Math.max(0, (t.total || 0) - (t.paidSoFar || 0));
        else { spent += (t.total || 0); cnt++; }
      }
    }
    return { spent: spent, unpaid: unpaid, count: cnt };
  },

  openForm: function (id) {
    var c = null, ls = this.list();
    if (id) for (var i = 0; i < ls.length; i++) if (ls[i].id === id) { c = ls[i]; break; }
    var h = '<h3 class="k-sheet-t">' + KIcon.i('user', 18) + (c ? T('Ubah Pelanggan') : T('Tambah Pelanggan')) + '</h3>' +
      '<div class="k-fld"><label>' + T('Nama pelanggan / mandor') + ' *</label><input class="k-in" id="cuName" value="' + K.esc(c ? c.name : '') + '" placeholder="cth: Pak Haji"></div>' +
      '<div class="k-fld"><label>' + T('No. WhatsApp (opsional)') + '</label><input class="k-in" id="cuPhone" type="tel" value="' + K.esc(c ? (c.phone || '') : '') + '" placeholder="08xxxxxxxxxx"></div>' +
      '<div class="k-fld"><label>' + T('Batas piutang / limit bon (Rp, 0 = bebas)') + '</label><input class="k-in" id="cuLimit" type="number" inputmode="numeric" value="' + (c ? (c.creditLimit || 0) : 0) + '"></div>' +
      '<div class="k-fld"><label>' + T('Alamat / catatan (opsional)') + '</label><input class="k-in" id="cuNote" value="' + K.esc(c ? (c.note || '') : '') + '"></div>' +
      '<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button>' +
      (c ? '<button class="k-btn k-danger" onclick="Customer.del(\'' + K.escQ(c.id) + '\')">' + T('Hapus') + '</button>' : '') +
      '<button class="k-btn k-pri" onclick="Customer.save(\'' + K.escQ(c ? c.id : '') + '\')">' + KIcon.i('save', 16) + T('Simpan') + '</button></div>';
    UI.openSheet(h);
  },

  save: function (id) {
    var name = (document.getElementById('cuName').value || '').trim();
    if (!name) { UI.toast(T('Nama pelanggan wajib diisi')); return; }
    var phone = (document.getElementById('cuPhone').value || '').trim();
    var limit = Math.max(0, K.num(document.getElementById('cuLimit').value));
    var note = (document.getElementById('cuNote').value || '').trim();
    if (!Array.isArray(KDB.data.customers)) KDB.data.customers = [];
    if (id) {
      for (var i = 0; i < KDB.data.customers.length; i++) {
        if (KDB.data.customers[i].id === id) {
          var c = KDB.data.customers[i];
          c.name = name; c.phone = phone; c.creditLimit = limit; c.note = note; c.updatedAt = Date.now();
          break;
        }
      }
    } else {
      KDB.data.customers.unshift({ id: K.uid(), name: name, phone: phone, creditLimit: limit, note: note, createdAt: Date.now(), updatedAt: Date.now() });
    }
    KDB.save();
    UI.closeSheet();
    UI.toast(T('Pelanggan tersimpan'));
    App.rerender();
  },

  del: function (id) {
    UI.confirm(T('Hapus data pelanggan ini? Riwayat transaksi tetap aman.'), T('Hapus'), function () {
      KDB.data.customers = Customer.list().filter(function (x) { return x.id !== id; });
      KDB.save();
      UI.closeSheet();
      UI.toast(T('Pelanggan dihapus'));
      App.rerender();
    });
  },

  cardHtml: function () {
    var ls = this.list();
    var h = '<div class="k-card"><div class="k-row" style="margin-bottom:10px">' +
      '<h3 style="margin:0">' + KIcon.i('users', 17) + T('Daftar Pelanggan') + ' (' + ls.length + ')</h3>' +
      '<button class="k-chip k-chip-pri" onclick="Customer.openForm()">' + KIcon.i('plus', 14) + T('Tambah') + '</button></div>';
    if (!ls.length) {
      h += '<div class="k-small k-muted">' + T('Pelanggan yang tercatat di bon/order otomatis muncul di sini, atau tambahkan manual.') + '</div></div>';
      return h;
    }
    for (var i = 0; i < ls.length; i++) {
      var c = ls[i], st = this.statsOf(c);
      var over = c.creditLimit > 0 && st.unpaid > c.creditLimit;
      h += '<div class="k-li" style="cursor:pointer" onclick="Customer.openForm(\'' + K.escQ(c.id) + '\')">' +
        '<div class="k-tx"><div class="k-t1">' + K.esc(c.name) + (over ? ' <span class="k-tag k-red">' + T('Lewat Limit') + '</span>' : '') + '</div>' +
        '<div class="k-t2">' + (c.phone ? K.esc(c.phone) + ' • ' : '') + st.count + ' ' + T('trx') + ' (' + K.rp(st.spent) + ')' +
        (st.unpaid > 0 ? ' • <b style="color:var(--amber)">' + T('Bon ') + K.rp(st.unpaid) + '</b>' : '') + '</div></div>' +
        (c.phone ? '<button class="k-ico-btn" onclick="event.stopPropagation();UI.openLink(\'https://wa.me/' + K.waPhone(c.phone) + '\')" aria-label="WhatsApp">' + KIcon.get('chat', 16) + '</button>' : '') + '</div>';
    }
    return h + '</div>';
  }
};
