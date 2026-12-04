/* OGKasir - Order (Mode Jasa): Laundry, Bengkel, Salon & Barbershop, Rental, Jasa Lainnya.
   Mendukung: DP + pelunasan split metode bayar akurat, diskon, edit/tambah item di tengah proses,
   cari order, alert lewat estimasi/kembali, notif WA 1-klik, komisi Salon & Bengkel berperiode,
   riwayat servis per plat, deposit & pengembalian stok otomatis Rental, serta nota 58mm/80mm. */
var Order = {
  filter: 'aktif', // aktif | diterima | diproses | selesai | diambil | semua
  q: '',
  commPeriod: 'month', // today | 7d | month | all
  _dpMethod: 'Tunai',
  _settleMethod: 'Tunai',
  _settleId: null,

  STATUSES: ['diterima', 'diproses', 'selesai', 'diambil'],
  statusLabel: function (st) {
    var map = { diterima: T('Diterima'), diproses: T('Diproses'), selesai: T('Selesai'),
      diambil: T('Sudah Diambil & Lunas'), batal: T('Dibatalkan') };
    return map[st] || '—';
  },
  statusColor: function (st) {
    var map = { diterima: '#B7791F', diproses: '#2563EB', selesai: '#1F9D61', diambil: '#64748B', batal: '#C0392B' };
    return map[st] || '#64748B';
  },

  list: function () {
    var o = KDB.data.orders;
    return Array.isArray(o) ? o : [];
  },
  byId: function (id) {
    var os = this.list();
    for (var i = 0; i < os.length; i++) if (os[i].id === id) return os[i];
    return null;
  },
  code: function (o) { return 'ORD-' + K.pad(o.no, 4); },
  grandTotal: function (o) {
    return Math.max(0, (o.total || 0) - (o.disc || 0) + (o.deliveryFee || 0) + (o.fee || 0));
  },
  remaining: function (o) {
    return Math.max(0, this.grandTotal(o) - (o.paidTotal != null ? o.paidTotal : (o.dp || 0)));
  },
  isActive: function (o) { return o.status === 'diterima' || o.status === 'diproses' || o.status === 'selesai'; },
  isOverdue: function (o) {
    if (!o || !this.isActive(o)) return false;
    var now = Date.now();
    if (o.sub === 'rental' && o.returnDate) {
      var dr = K.daysUntil(o.returnDate);
      if (dr !== null && dr < 0) return true;
    }
    if (o.eta && o.eta < now) return true;
    return false;
  },
  counts: function () {
    var c = { diterima: 0, diproses: 0, selesai: 0, aktif: 0, overdue: 0, unpaidRemaining: 0 };
    var os = this.list();
    for (var i = 0; i < os.length; i++) {
      if (c[os[i].status] != null) c[os[i].status]++;
      if (this.isActive(os[i])) {
        c.aktif++;
        c.unpaidRemaining += this.remaining(os[i]);
        if (this.isOverdue(os[i])) c.overdue++;
      }
    }
    return c;
  },
  queueNo: function (o) {
    var start = K.dayStart(o.at), n = 0, os = this.list();
    for (var i = 0; i < os.length; i++) {
      if (os[i].status !== 'batal' && K.dayStart(os[i].at) === start && os[i].at <= o.at) n++;
    }
    return n;
  },

  /* ---------- buat order dari keranjang kasir (mode jasa) ---------- */
  openCheckout: function () {
    var ids = Object.keys(Kasir.cart);
    if (!ids.length) { UI.toast(T('Keranjang masih kosong')); return; }
    var sub = (typeof BizMode !== 'undefined') ? BizMode.subId() : 'lainnya';
    var total = Kasir.cartTotal();
    var h = '<h3 class="k-sheet-t">' + KIcon.i('receipt', 18) + T('Buat Order') + '</h3>';
    h += '<div style="margin-bottom:10px">';
    for (var i = 0; i < ids.length; i++) {
      var m = Kasir.menuOfKey ? Kasir.menuOfKey(ids[i]) : KDB.menuById(ids[i]);
      if (!m) continue;
      var q = Kasir.cart[ids[i]];
      var kg = K.isKg(m);
      var up = Kasir.linePrice ? Kasir.linePrice(m, q, ids[i]) : Kasir.unitPrice(m, q);
      h += '<div class="k-total-row"><span>' + (kg ? K.fmtQty(q, 'kg') + ' kg x ' : q + 'x ') + K.esc(m.name) +
        '</span><span>' + K.rp(up * q) + '</span></div>';
    }
    h += '<div class="k-total-row k-grand"><span>Subtotal</span><span class="k-money">' + K.rp(total) + '</span></div></div>';
    h += (typeof Customer !== 'undefined' ? Customer.datalistHtml() : '');
    h += '<div class="k-fld"><label>' + T('Nama pelanggan') + ' *</label>' +
      '<input class="k-in" id="oCustName" list="kCustList" placeholder="' + T('cth: Budi') + '"></div>';
    h += '<div class="k-fld"><label>' + T('No. HP / WhatsApp (opsional)') + '</label>' +
      '<input class="k-in" id="oCustPhone" type="tel" placeholder="08xxxxxxxxxx"></div>';
    if (sub === 'laundry') {
      h += '<div class="k-frow"><div class="k-fld"><label>' + T('Jumlah potong / helai') + '</label>' +
        '<input class="k-in" id="oPieces" type="number" inputmode="numeric" placeholder="cth: 15"></div>' +
        '<div class="k-fld"><label>' + T('Parfum / pewangi') + '</label>' +
        '<input class="k-in" id="oPerfume" placeholder="' + T('cth: Downy Soft') + '"></div></div>' +
        '<div class="k-frow"><div class="k-fld"><label>' + T('Alamat antar-jemput (opsional)') + '</label>' +
        '<input class="k-in" id="oDelivAddr" placeholder="' + T('cth: Jl. Melati No. 5') + '"></div>' +
        '<div class="k-fld" style="max-width:130px"><label>' + T('Ongkir (Rp)') + '</label>' +
        '<input class="k-in" id="oDelivFee" type="number" inputmode="numeric" placeholder="0"></div></div>';
    }
    if (sub === 'bengkel') {
      h += '<div class="k-frow"><div class="k-fld"><label>' + T('Plat nomor') + '</label>' +
        '<input class="k-in" id="oPlate" placeholder="cth: BK 1234 AB"></div>' +
        '<div class="k-fld"><label>' + T('Jenis kendaraan') + '</label>' +
        '<input class="k-in" id="oVehicle" placeholder="' + T('cth: Vario 160') + '"></div></div>' +
        '<div class="k-frow"><div class="k-fld" style="max-width:130px"><label>' + T('Kilometer (KM)') + '</label>' +
        '<input class="k-in" id="oKm" type="number" inputmode="numeric" placeholder="cth: 24500"></div>' +
        '<div class="k-fld"><label>' + T('Keluhan awal') + '</label>' +
        '<input class="k-in" id="oComplaint" placeholder="' + T('cth: rem bunyi') + '"></div></div>';
    }
    if (sub === 'rental') {
      var todayStr = new Date().toISOString().slice(0, 10);
      h += '<div class="k-frow"><div class="k-fld"><label>' + T('Tanggal mulai') + '</label>' +
        '<input class="k-in" id="oStart" type="date" value="' + todayStr + '" onchange="Order.calcRentalDays()"></div>' +
        '<div class="k-fld"><label>' + T('Tanggal kembali') + '</label>' +
        '<input class="k-in" id="oReturn" type="date" onchange="Order.calcRentalDays()"></div></div>' +
        '<div class="k-small k-muted" id="oRentDaysInfo" style="margin:-6px 0 8px"></div>' +
        '<div class="k-fld"><label>' + T('Jaminan / deposit (Rp)') + '</label>' +
        '<input class="k-in" id="oDeposit" type="number" inputmode="numeric" placeholder="0"></div>';
    }
    if (sub === 'salon' || sub === 'bengkel') {
      var emps = (KDB.data.employees || []).filter(function (e) { return e.active; });
      if (emps.length) {
        h += '<div class="k-fld"><label>' + (sub === 'bengkel' ? T('Mekanik penanggung jawab') : T('Dikerjakan oleh')) + '</label><select class="k-sel" id="oEmp">' +
          emps.map(function (e) {
            return '<option value="' + K.esc(e.id) + '"' + (KDB.data.settings.activeEmployeeId === e.id ? ' selected' : '') + '>' + K.esc(e.name) + '</option>';
          }).join('') + '</select></div>';
      }
    }
    h += '<div class="k-frow"><div class="k-fld"><label>' + T('Diskon (Rp, opsional)') + '</label>' +
      '<input class="k-in" id="oDisc" type="number" inputmode="numeric" placeholder="0"></div>' +
      '<div class="k-fld"><label>' + T('Estimasi selesai') + '</label>' +
      '<input class="k-in" id="oEta" type="datetime-local"></div></div>';
    h += '<div class="k-fld"><label>' + T('Catatan (opsional)') + '</label>' +
      '<input class="k-in" id="oNote" placeholder="' + T('cth: minta wangi soft') + '"></div>';
    h += '<div class="k-fld"><label>' + T('DP / uang muka (opsional)') + '</label>' +
      '<div class="k-paygrid" style="margin-bottom:8px">' +
      this.dpBtn('Tunai', 'banknote') + this.dpBtn('QRIS', 'qr') +
      this.dpBtn('Transfer', 'bank') + this.dpBtn('E-Wallet', 'wallet') + '</div>' +
      '<input class="k-in" id="oDp" type="number" inputmode="numeric" placeholder="0"></div>';
    h += '<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button>' +
      '<button class="k-btn k-pri" onclick="Order.create()">' + KIcon.i('receipt', 16) + T('Buat Order') + '</button></div>';
    UI.openSheet(h);
  },
  calcRentalDays: function () {
    var s = document.getElementById('oStart'), r = document.getElementById('oReturn'), info = document.getElementById('oRentDaysInfo');
    if (!s || !r || !info || !s.value || !r.value) return;
    var p1 = s.value.split('-'), p2 = r.value.split('-');
    var d1 = new Date(+p1[0], +p1[1] - 1, +p1[2]).getTime();
    var d2 = new Date(+p2[0], +p2[1] - 1, +p2[2]).getTime();
    var days = Math.max(1, Math.round((d2 - d1) / 864e5));
    info.textContent = T('Durasi sewa: ') + days + T(' hari');
  },
  dpBtn: function (name, icon) {
    return '<button class="k-pay' + (this._dpMethod === name ? ' k-on' : '') +
      '" onclick="Order.setDpMethod(\'' + name + '\')"><span class="k-pe">' + KIcon.get(icon, 20) + '</span>' + I18N.payName(name) + '</button>';
  },
  setDpMethod: function (name) {
    var keep = {};
    ['oCustName', 'oCustPhone', 'oPlate', 'oVehicle', 'oKm', 'oComplaint', 'oPieces', 'oPerfume', 'oDelivAddr', 'oDelivFee', 'oStart', 'oDeposit', 'oReturn', 'oDisc', 'oEta', 'oNote', 'oDp', 'oEmp'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) keep[id] = el.value;
    });
    this._dpMethod = name;
    this.openCheckout();
    for (var k in keep) {
      var el2 = document.getElementById(k);
      if (el2) el2.value = keep[k];
    }
  },

  create: function () {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var ids = Object.keys(Kasir.cart);
    if (!ids.length) return;
    var g = function (id) { var el = document.getElementById(id); return el ? el.value.trim() : ''; };
    var name = g('oCustName');
    if (!name) { UI.toast(T('Nama pelanggan wajib diisi')); return; }
    var sub = (typeof BizMode !== 'undefined') ? BizMode.subId() : 'lainnya';
    var kurang = [];
    for (var i = 0; i < ids.length; i++) {
      var mm = Kasir.menuOfKey ? Kasir.menuOfKey(ids[i]) : KDB.menuById(ids[i]);
      var qChk = Kasir.cart[ids[i]];
      if (!(qChk > 0)) { UI.toast(T('Jumlah item tidak valid — order dibatalkan')); return; }
      if (mm && mm.track && qChk > mm.stock) kurang.push(mm.name + ' (sisa ' + mm.stock + ')');
    }
    if (kurang.length) { UI.toast(T('Stok kurang: ') + kurang.join(', ')); return; }
    var empId = g('oEmp');
    var emp = empId ? KDB.employeeById(empId) : (KDB.activeEmployee ? KDB.activeEmployee() : null);
    var items = [], total = 0;
    for (var j = 0; j < ids.length; j++) {
      var m = Kasir.menuOfKey ? Kasir.menuOfKey(ids[j]) : KDB.menuById(ids[j]);
      if (!m) continue;
      var q = Kasir.cart[ids[j]];
      var kg = K.isKg(m);
      if (kg) q = Math.round(q * 1000) / 1000;
      var price = Math.max(0, Kasir.linePrice ? Kasir.linePrice(m, q, ids[j]) : Kasir.unitPrice(m, q));
      items.push({ id: m.id, name: m.name, price: price, cost: m.cost || 0, qty: q, baseQty: q,
        unit: kg ? 'kg' : (m.unit && m.unit !== 'pcs' ? m.unit : 'pcs'),
        commission: m.commission || 0,
        empId: emp ? emp.id : '', empName: emp ? emp.name : '',
        note: (Kasir.cartNote[ids[j]] || '').trim() });
      total += Math.round(price * q);
      if (m.track) {
        m.stock = Math.round((m.stock - q) * 1000) / 1000;
      }
    }
    if (!items.length) return;
    var D = KDB.data;
    if (!Array.isArray(D.orders)) D.orders = [];
    if (!D.nextOrderNo) D.nextOrderNo = 1;
    var disc = Math.min(Math.max(0, K.num(g('oDisc'))), total);
    var delivFee = Math.max(0, K.num(g('oDelivFee')));
    var grandEst = Math.max(0, total - disc + delivFee);
    var dp = Math.min(Math.max(0, K.num(g('oDp'))), grandEst);
    var etaV = g('oEta');
    var startDate = g('oStart'), returnDate = g('oReturn'), rentalDays = 0;
    if (sub === 'rental' && startDate && returnDate) {
      var p1 = startDate.split('-'), p2 = returnDate.split('-');
      rentalDays = Math.max(1, Math.round((new Date(+p2[0], +p2[1] - 1, +p2[2]).getTime() - new Date(+p1[0], +p1[1] - 1, +p1[2]).getTime()) / 864e5));
    }
    var phone = g('oCustPhone');
    if (typeof Customer !== 'undefined') Customer.upsert(name, phone, g('oDelivAddr'));
    var o = {
      id: K.uid(), no: D.nextOrderNo++, sub: sub,
      customer: { name: name, phone: phone },
      items: items, total: total, disc: disc, deliveryFee: delivFee, fee: 0,
      dp: dp, dpMethod: dp > 0 ? this._dpMethod : '',
      paidTotal: dp,
      status: 'diterima', at: Date.now(), updatedAt: Date.now(),
      eta: etaV ? (new Date(etaV).getTime() || 0) : 0,
      note: g('oNote'),
      pieces: Math.max(0, K.num(g('oPieces'))), perfume: g('oPerfume'), deliveryAddr: g('oDelivAddr'),
      plate: g('oPlate'), vehicle: g('oVehicle'), km: Math.max(0, K.num(g('oKm'))), complaint: g('oComplaint'),
      deposit: Math.max(0, K.num(g('oDeposit'))), depositUsed: 0, startDate: startDate, returnDate: returnDate, rentalDays: rentalDays,
      empId: emp ? emp.id : '', empName: emp ? emp.name : '',
      commissions: [], commPaid: false, txId: '', takenAt: 0
    };
    for (var k = 0; k < items.length; k++) {
      var mi = KDB.menuById(items[k].id);
      if (mi && mi.track) KDB.addStockLog(mi.id, mi.name, 'out', items[k].qty, mi.stock, 'Order ' + this.code(o));
    }
    D.orders.unshift(o);
    KDB.save();
    Kasir.cart = {};
    Kasir.cartUnit = {};
    Kasir.cartNote = {};
    Kasir.cartPrice = {};
    Kasir._editOrphans = [];
    Kasir._editingTagId = null;
    Kasir.renderCartBar();
    Kasir.syncPanel();
    UI.closeSheet();
    UI.toast(T('Order ') + this.code(o) + T(' dibuat'));
    App.go('order');
  },

  /* ---------- halaman Order ---------- */
  setFilter: function (f) { this.filter = f; App.rerender(); },
  search: function (v) {
    this.q = v;
    App.rerender();
    var inp = document.getElementById('kOrderQ');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  },
  clearSearch: function () { this.q = ''; App.rerender(); },
  chip: function (id, label) {
    return '<button class="k-chip' + (this.filter === id ? ' k-on' : '') + '" onclick="Order.setFilter(\'' + id + '\')">' + label + '</button>';
  },

  render: function () {
    var c = this.counts();
    var h = '<div class="k-row" style="margin-bottom:10px"><h3 class="k-page-h" style="margin:0">' + KIcon.i('receipt', 18) + T('Order') +
      (typeof BizMode !== 'undefined' ? ' <span class="k-tag">' + BizMode.subLabel() + '</span>' : '') + '</h3>' +
      '<button class="k-chip k-chip-pri" onclick="App.go(\'kasir\')">' + KIcon.i('plus', 14) + T('Order Baru') + '</button></div>';
    h += '<div class="k-card" style="margin-bottom:10px"><div class="k-row">' +
      '<div><b>' + c.aktif + ' ' + T('order aktif') + '</b>' +
      '<div class="k-small k-muted">' + c.diproses + ' ' + T('diproses') + ' • ' + c.selesai + ' ' + T('selesai belum diambil') +
      (c.unpaidRemaining > 0 ? ' • ' + T('Sisa ') + '<b>' + K.rp(c.unpaidRemaining) + '</b>' : '') + '</div></div>' +
      '<span style="color:var(--brand)">' + KIcon.get('receipt', 26) + '</span></div></div>';
    if (c.overdue > 0) {
      h += '<div class="k-alert">' + KIcon.i('alert', 16) + ' <div><b>' + c.overdue + ' ' + T('order melewati estimasi / tanggal kembali!') + '</b></div></div>';
    }
    var MAG_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>';
    h += '<div class="k-swrap" style="margin-bottom:10px"><span class="k-sicon">' + MAG_SVG + '</span>' +
      '<input class="k-search" id="kOrderQ" placeholder="' + T('Cari nama, kode ORD, plat, atau HP...') + '" value="' + K.esc(this.q) + '" oninput="Order.search(this.value)">' +
      (this.q ? '<button type="button" class="k-sclear" onclick="Order.clearSearch()" aria-label="Hapus pencarian">✕</button>' : '') + '</div>';
    h += '<div class="k-chips" style="margin-bottom:12px">' +
      this.chip('aktif', T('Aktif')) + this.chip('diterima', T('Diterima')) +
      this.chip('diproses', T('Diproses')) + this.chip('selesai', T('Selesai')) +
      this.chip('diambil', T('Diambil')) + this.chip('semua', T('Semua')) + '</div>';
    var ql = (this.q || '').trim().toLowerCase();
    var os = this.list().filter(function (o) {
      if (Order.filter === 'aktif' && !Order.isActive(o)) return false;
      if (Order.filter !== 'semua' && Order.filter !== 'aktif' && o.status !== Order.filter) return false;
      if (!ql) return true;
      var match = Order.code(o).toLowerCase().indexOf(ql) >= 0 ||
        (o.customer && (o.customer.name || '').toLowerCase().indexOf(ql) >= 0) ||
        (o.customer && (o.customer.phone || '').toLowerCase().indexOf(ql) >= 0) ||
        (o.plate || '').toLowerCase().indexOf(ql) >= 0 ||
        (o.vehicle || '').toLowerCase().indexOf(ql) >= 0;
      if (!match && o.items) {
        for (var ii = 0; ii < o.items.length; ii++) if ((o.items[ii].name || '').toLowerCase().indexOf(ql) >= 0) { match = true; break; }
      }
      return match;
    });
    if (!os.length) {
      h += UI.empty('receipt', ql ? T('Order tidak ditemukan') : T('Belum ada order'),
        ql ? T('Coba kata kunci lain.') : T('Buat order pertama dari tab Kasir: pilih layanan, lalu ketuk Buat Order.'), '');
      return h;
    }
    for (var i = 0; i < os.length; i++) h += this.cardHtml(os[i]);
    return h;
  },

  cardHtml: function (o) {
    var col = this.statusColor(o.status);
    var sisa = this.remaining(o);
    var over = this.isOverdue(o);
    var first = o.items.length ? o.items[0] : null;
    var sum = first ? (K.isKg(first) || first.unit === 'kg' ? K.fmtQty(first.qty, 'kg') + ' kg ' : first.qty + ' ') + K.esc(first.name) +
      (o.items.length > 1 ? ' +' + (o.items.length - 1) : '') : '';
    var adv = o.status === 'diterima' ? T('Proses') : (o.status === 'diproses' ? T('Selesai') : (o.status === 'selesai' ? T('Ambil & Lunasi') : ''));
    var oidQ = K.escQ(o.id);
    var h = '<div class="k-card" style="margin-bottom:8px' + (over ? ';border-color:var(--red)' : '') + '"><div class="k-row" style="align-items:flex-start">' +
      '<div style="flex:1;cursor:pointer" onclick="Order.detail(\'' + oidQ + '\')">' +
      '<b>' + this.code(o) + '</b> ' +
      (o.sub === 'salon' && o.status !== 'batal' ? '<span class="k-tag">' + T('Antrean') + ' #' + this.queueNo(o) + '</span> ' : '') +
      '<span class="k-tag" style="border:1px solid ' + col + ';color:' + col + '">' + this.statusLabel(o.status) + '</span>' +
      (over ? ' <span class="k-tag k-red">' + T('Terlambat') + '</span>' : '') +
      '<div class="k-t1" style="margin-top:4px">' + K.esc(o.customer.name) + (o.plate ? ' • <span class="k-small k-muted">' + K.esc(o.plate) + '</span>' : '') + '</div>' +
      '<div class="k-small k-muted">' + sum + ' • ' + K.fmtDateTime(o.at) +
      (o.eta ? '<br>' + T('Estimasi: ') + K.fmtDateTime(o.eta) : '') +
      (o.sub === 'rental' && o.returnDate ? '<br>' + T('Kembali: ') + Kasir.fmtDue(o.returnDate) : '') + '</div></div>' +
      '<div style="text-align:right"><div class="k-money">' + K.rp(this.grandTotal(o)) + '</div>' +
      (o.status !== 'diambil' && o.status !== 'batal'
        ? '<div class="k-small k-muted">' + T('DP ') + K.rp(o.dp || 0) + ' • ' + T('sisa ') + K.rp(sisa) + '</div>' : '') +
      (adv ? '<button class="k-btn k-pri" style="margin-top:6px;padding:8px 14px;font-size:14px" onclick="event.stopPropagation();Order.advance(\'' + oidQ + '\')">' + adv + '</button>' : '') +
      '</div></div></div>';
    return h;
  },

  /* ---------- detail, edit item, riwayat plat, WA 1-klik & nota ---------- */
  detail: function (id) {
    var o = this.byId(id);
    if (!o) return;
    var col = this.statusColor(o.status);
    var oidQ = K.escQ(o.id);
    var h = '<h3 class="k-sheet-t">' + KIcon.i('receipt', 18) + this.code(o) + ' <span class="k-tag" style="border:1px solid ' + col + ';color:' + col + '">' + this.statusLabel(o.status) + '</span></h3>';
    h += '<div class="k-small k-muted" style="margin-bottom:10px">' +
      K.esc(o.customer.name) + (o.customer.phone ? ' • ' + K.esc(o.customer.phone) : '') +
      '<br>' + T('Masuk: ') + K.fmtDateTime(o.at) +
      (o.eta ? '<br>' + T('Estimasi selesai: ') + K.fmtDateTime(o.eta) : '') +
      (o.takenAt ? '<br>' + T('Diambil: ') + K.fmtDateTime(o.takenAt) : '') + '</div>';
    if (o.sub === 'laundry') {
      if (o.pieces > 0) h += '<div class="k-total-row"><span>' + T('Jumlah potong') + '</span><span>' + o.pieces + ' ' + T('helai') + '</span></div>';
      if (o.perfume) h += '<div class="k-total-row"><span>' + T('Parfum') + '</span><span>' + K.esc(o.perfume) + '</span></div>';
      if (o.deliveryAddr) h += '<div class="k-total-row"><span>' + T('Antar-jemput') + '</span><span>' + K.esc(o.deliveryAddr) + '</span></div>';
    }
    if (o.sub === 'bengkel') {
      if (o.plate || o.vehicle) {
        h += '<div class="k-total-row"><span>' + T('Kendaraan') + '</span><span>' +
          K.esc([o.vehicle, o.plate].filter(Boolean).join(' • ')) +
          (o.plate ? ' <a style="color:var(--brand);cursor:pointer" onclick="Order.plateHistory(\'' + K.escQ(o.plate) + '\')">' + T('Riwayat') + '</a>' : '') + '</span></div>';
      }
      if (o.km > 0) h += '<div class="k-total-row"><span>KM</span><span>' + o.km.toLocaleString('id-ID') + ' km</span></div>';
      if (o.complaint) h += '<div class="k-total-row"><span>' + T('Keluhan') + '</span><span>' + K.esc(o.complaint) + '</span></div>';
    }
    if (o.sub === 'rental') {
      if (o.deposit > 0) h += '<div class="k-total-row"><span>' + T('Jaminan / deposit') + '</span><span>' + K.rp(o.deposit) + (o.depositUsed > 0 ? ' (' + T('dipotong ') + K.rp(o.depositUsed) + ')' : '') + '</span></div>';
      if (o.returnDate) h += '<div class="k-total-row"><span>' + T('Tanggal kembali') + '</span><span>' + Kasir.fmtDue(o.returnDate) + (o.rentalDays > 0 ? ' (' + o.rentalDays + ' ' + T('hari') + ')' : '') + '</span></div>';
    }
    if ((o.sub === 'salon' || o.sub === 'bengkel') && o.empName) {
      h += '<div class="k-total-row"><span>' + (o.sub === 'bengkel' ? T('Mekanik') : T('Dikerjakan oleh')) + '</span><span>' + K.esc(o.empName) + '</span></div>';
    }
    h += '<div style="margin:8px 0">';
    for (var i = 0; i < o.items.length; i++) {
      var it = o.items[i];
      var ikg = it.unit === 'kg';
      h += '<div class="k-total-row"><span>' + (ikg ? K.fmtQty(it.qty, 'kg') + ' kg x ' : it.qty + 'x ') + K.esc(it.name) +
        (it.empName && it.empName !== o.empName ? ' <span class="k-tag">' + K.esc(it.empName) + '</span>' : '') +
        (it.commission > 0 ? '<br><span class="k-small k-muted">' + T('Komisi ') + it.commission + '% = ' + K.rp(Math.round(it.price * it.qty * it.commission / 100)) + '</span>' : '') +
        (it.note ? '<br><span class="k-snote">' + KIcon.i('note', 12) + K.esc(it.note) + '</span>' : '') +
        '</span><span>' + K.rp(it.price * it.qty) + '</span></div>';
    }
    h += '</div>';
    if (o.note) h += '<div class="k-small k-muted" style="margin-bottom:8px">' + KIcon.i('note', 13) + K.esc(o.note) + '</div>';
    h += '<div class="k-total-row"><span>Subtotal</span><span>' + K.rp(o.total) + '</span></div>';
    if (o.disc > 0) h += '<div class="k-total-row"><span>' + T('Diskon') + '</span><span>-' + K.rp(o.disc) + '</span></div>';
    if (o.deliveryFee > 0) h += '<div class="k-total-row"><span>' + T('Ongkir') + '</span><span>' + K.rp(o.deliveryFee) + '</span></div>';
    if (o.fee > 0) h += '<div class="k-total-row"><span>' + T('Denda keterlambatan') + '</span><span>' + K.rp(o.fee) + '</span></div>';
    h += '<div class="k-total-row"><span>DP' + (o.dpMethod ? ' (' + K.esc(I18N.payName(o.dpMethod)) + ')' : '') + '</span><span>' + K.rp(o.dp || 0) + '</span></div>';
    if (o.status !== 'diambil') {
      h += '<div class="k-total-row k-grand"><span>' + T('Sisa bayar') + '</span><span class="k-money">' + K.rp(this.remaining(o)) + '</span></div>';
    } else {
      h += '<div class="k-total-row k-grand"><span>' + T('Lunas') + '</span><span class="k-money">' + K.rp(this.grandTotal(o)) + '</span></div>';
    }
    if (o.commissions && o.commissions.length) {
      h += '<div class="k-small" style="margin-top:8px"><b>' + T('Komisi karyawan') + ':</b> ' +
        o.commissions.map(function (cm) { return K.esc(cm.name) + ' ' + K.rp(cm.amount); }).join(' • ') +
        (o.commPaid ? ' <span class="k-tag k-grn">' + T('Dibayar') + '</span>' : '') + '</div>';
    }
    h += '<div class="k-btn-row" style="margin-top:12px">' +
      '<button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Tutup') + '</button>' +
      '<button class="k-btn k-sec" onclick="Order.shareNota(\'' + oidQ + '\')">' + KIcon.i('share', 15) + T('Nota') + '</button>' +
      '<button class="k-btn k-sec" onclick="Order.printNota(\'' + oidQ + '\')">' + KIcon.i('printer', 15) + T('Cetak') + '</button></div>';
    if (o.customer && o.customer.phone && o.status !== 'batal') {
      h += '<div class="k-btn-row"><button class="k-btn k-sec" onclick="Order.notifyWA(\'' + oidQ + '\')">' + KIcon.i('chat', 15) + T('Kabari via WhatsApp') + '</button></div>';
    }
    if (o.status === 'diterima' || o.status === 'diproses') {
      h += '<div class="k-btn-row">' +
        '<button class="k-btn k-sec" onclick="Order.editItemsSheet(\'' + oidQ + '\')">' + KIcon.i('edit', 15) + T('Ubah / Tambah Item') + '</button>' +
        '<button class="k-btn k-pri" onclick="Order.advance(\'' + oidQ + '\')">' + (o.status === 'diterima' ? T('Mulai Proses') : T('Tandai Selesai')) + '</button></div>' +
        '<div class="k-btn-row"><button class="k-btn k-danger" onclick="Order.cancel(\'' + oidQ + '\')">' + T('Batalkan Order') + '</button></div>';
    } else if (o.status === 'selesai') {
      h += '<div class="k-btn-row"><button class="k-btn k-pri" onclick="Order.settleSheet(\'' + oidQ + '\')">' + T('Ambil & Lunasi') + '</button></div>';
    }
    UI.openSheet(h);
  },

  /* ---------- edit / tambah sparepart atau layanan ke order aktif ---------- */
  editItemsSheet: function (id) {
    var o = this.byId(id);
    if (!o || (o.status !== 'diterima' && o.status !== 'diproses')) return;
    var oidQ = K.escQ(o.id);
    var emps = (KDB.data.employees || []).filter(function (e) { return e.active; });
    var menus = (KDB.data.menus || []).filter(function (m) { return m.active; });
    var h = '<h3 class="k-sheet-t">' + KIcon.i('edit', 18) + T('Ubah Item') + ' ' + this.code(o) + '</h3>';
    for (var i = 0; i < o.items.length; i++) {
      var it = o.items[i];
      h += '<div class="k-li"><div class="k-tx"><div class="k-t1">' + K.esc(it.name) + '</div>' +
        '<div class="k-t2">' + K.rp(it.price) + ' × ' + it.qty + ' = <b>' + K.rp(it.price * it.qty) + '</b></div>' +
        ((o.sub === 'salon' || o.sub === 'bengkel') && emps.length > 1
          ? '<select class="k-sel" style="margin-top:4px;padding:4px 8px;font-size:12px" onchange="Order.setItemEmp(\'' + oidQ + '\',' + i + ',this.value)">' +
            emps.map(function (e) { return '<option value="' + K.esc(e.id) + '"' + ((it.empId || o.empId) === e.id ? ' selected' : '') + '>' + K.esc(e.name) + '</option>'; }).join('') + '</select>'
          : '') + '</div>' +
        '<div class="k-step">' +
        '<button onclick="Order.chItemQty(\'' + oidQ + '\',' + i + ',-1)">−</button>' +
        '<span class="k-q">' + it.qty + '</span>' +
        '<button onclick="Order.chItemQty(\'' + oidQ + '\',' + i + ',1)">+</button></div></div>';
    }
    h += '<div class="k-fld" style="margin-top:12px"><label>' + T('Tambah layanan / sparepart') + '</label>' +
      '<div class="k-frow"><select class="k-sel" id="oAddMenu">' +
      menus.map(function (m) { return '<option value="' + K.esc(m.id) + '">' + K.esc(m.name) + ' (' + K.rp(m.price) + (m.track ? ' • stok ' + m.stock : '') + ')</option>'; }).join('') +
      '</select><input class="k-in" id="oAddQty" type="text" inputmode="decimal" value="1" style="max-width:74px">' +
      '<button class="k-btn k-pri" style="width:auto;flex:0 0 auto;padding:10px 14px" onclick="Order.addItemToOrder(\'' + oidQ + '\')">' + KIcon.i('plus', 15) + '</button></div></div>';
    h += '<div class="k-fld"><label>' + T('Diskon order (Rp)') + '</label>' +
      '<input class="k-in" id="oEditDisc" type="number" inputmode="numeric" value="' + (o.disc || 0) + '" onchange="Order.setOrderDisc(\'' + oidQ + '\',this.value)"></div>';
    h += '<div class="k-btn-row"><button class="k-btn k-pri" onclick="Order.detail(\'' + oidQ + '\')">' + T('Selesai') + '</button></div>';
    UI.openSheet(h);
  },
  _recalcOrderTotal: function (o) {
    var tot = 0;
    for (var i = 0; i < o.items.length; i++) tot += Math.round((o.items[i].price || 0) * (o.items[i].qty || 0));
    o.total = tot;
    if ((o.disc || 0) > tot) o.disc = tot;
    o.updatedAt = Date.now();
  },
  addItemToOrder: function (id) {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var o = this.byId(id);
    if (!o || (o.status !== 'diterima' && o.status !== 'diproses')) return;
    var mid = document.getElementById('oAddMenu') ? document.getElementById('oAddMenu').value : '';
    var m = KDB.menuById(mid);
    if (!m) return;
    var q = Math.round(Math.max(0, K.numDec(document.getElementById('oAddQty').value)) * 1000) / 1000;
    if (!(q > 0)) { UI.toast(T('Isi jumlah dulu')); return; }
    if (m.track && q > m.stock) { UI.toast(T('Stok ') + m.name + ' tinggal ' + m.stock); return; }
    if (m.track) {
      m.stock = Math.round((m.stock - q) * 1000) / 1000;
      KDB.addStockLog(m.id, m.name, 'out', q, m.stock, 'Tambah ' + this.code(o));
    }
    var ex = null;
    for (var i = 0; i < o.items.length; i++) if (o.items[i].id === m.id) { ex = o.items[i]; break; }
    if (ex) { ex.qty = Math.round((ex.qty + q) * 1000) / 1000; ex.baseQty = ex.qty; }
    else o.items.push({ id: m.id, name: m.name, price: m.price, cost: m.cost || 0, qty: q, baseQty: q,
      unit: m.unit || 'pcs', commission: m.commission || 0, empId: o.empId || '', empName: o.empName || '', note: '' });
    this._recalcOrderTotal(o);
    KDB.save();
    this.editItemsSheet(id);
    App.rerender();
  },
  chItemQty: function (id, idx, delta) {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var o = this.byId(id);
    if (!o || !o.items[idx] || (o.status !== 'diterima' && o.status !== 'diproses')) return;
    var it = o.items[idx];
    var m = KDB.menuById(it.id);
    var nx = Math.round((it.qty + delta) * 1000) / 1000;
    if (delta > 0 && m && m.track && delta > m.stock) { UI.toast(T('Stok ') + m.name + ' tinggal ' + m.stock); return; }
    if (nx <= 0 && o.items.length <= 1) { UI.toast(T('Order minimal 1 item')); return; }
    if (m && m.track) {
      m.stock = Math.round((m.stock - delta) * 1000) / 1000;
      KDB.addStockLog(m.id, m.name, delta > 0 ? 'out' : 'in', Math.abs(delta), m.stock, 'Edit ' + this.code(o));
    }
    if (nx <= 0) o.items.splice(idx, 1);
    else { it.qty = nx; it.baseQty = nx; }
    this._recalcOrderTotal(o);
    KDB.save();
    this.editItemsSheet(id);
    App.rerender();
  },
  setItemEmp: function (id, idx, empId) {
    var o = this.byId(id);
    if (!o || !o.items[idx]) return;
    var e = KDB.employeeById(empId);
    o.items[idx].empId = e ? e.id : '';
    o.items[idx].empName = e ? e.name : '';
    o.updatedAt = Date.now();
    KDB.save();
  },
  setOrderDisc: function (id, val) {
    var o = this.byId(id);
    if (!o) return;
    o.disc = Math.min(Math.max(0, K.num(val)), o.total || 0);
    o.updatedAt = Date.now();
    KDB.save();
    App.rerender();
  },

  /* ---------- riwayat servis per plat nomor (Bengkel) ---------- */
  plateHistory: function (plate) {
    var p = String(plate || '').trim().toLowerCase();
    var hist = this.list().filter(function (o) { return (o.plate || '').trim().toLowerCase() === p && o.status !== 'batal'; });
    var h = '<h3 class="k-sheet-t">' + KIcon.i('clock', 18) + T('Riwayat Servis') + ' ' + K.esc(plate) + '</h3>';
    if (!hist.length) h += '<div class="k-small k-muted">' + T('Belum ada riwayat.') + '</div>';
    for (var i = 0; i < hist.length; i++) {
      var o = hist[i];
      h += '<div class="k-li"><div class="k-tx"><div class="k-t1"><b>' + this.code(o) + '</b> • ' + K.fmtDate(o.at) + (o.km ? ' • ' + o.km.toLocaleString('id-ID') + ' km' : '') + '</div>' +
        '<div class="k-t2">' + o.items.map(function (it) { return K.esc(it.name); }).join(', ') +
        (o.complaint ? '<br>' + T('Keluhan: ') + K.esc(o.complaint) : '') + '</div></div>' +
        '<div class="k-rt k-money">' + K.rp(this.grandTotal(o)) + '</div></div>';
    }
    h += '<div class="k-btn-row"><button class="k-btn k-pri" onclick="UI.closeModal()">' + T('Tutup') + '</button></div>';
    UI.openModal(h);
  },

  /* ---------- kirim notif WhatsApp 1-klik ke pelanggan ---------- */
  notifyWA: function (id) {
    var o = this.byId(id);
    if (!o || !o.customer || !o.customer.phone) { UI.toast(T('Nomor HP pelanggan belum diisi')); return; }
    var ph = K.waPhone(o.customer.phone);
    var shop = (KDB.data.settings && KDB.data.settings.shop) || 'OGKasir';
    var sisa = this.remaining(o);
    var statusTxt = o.status === 'selesai'
      ? T('sudah SELESAI dan siap diambil')
      : T('saat ini berstatus: ') + this.statusLabel(o.status);
    var msg = T('Halo ') + o.customer.name + ',\n' +
      T('Order ') + this.code(o) + ' ' + T('di ') + shop + ' ' + statusTxt + '.\n' +
      T('Total: ') + K.rp(this.grandTotal(o)) + (sisa > 0 ? '\n' + T('Sisa bayar: ') + K.rp(sisa) : '\n' + T('Status: Lunas')) +
      '\n' + T('Terima kasih!');
    UI.openLink('https://wa.me/' + ph + '?text=' + encodeURIComponent(msg));
  },

  notaText: function (o) {
    var s = KDB.data.settings;
    var W = K.receiptCols();
    var line = new Array(W + 1).join('-');
    var L = [];
    function mid(t) {
      t = String(t);
      var pad = Math.max(0, Math.floor((W - t.length) / 2));
      return new Array(pad + 1).join(' ') + t;
    }
    function row(l, r) {
      l = String(l); r = String(r);
      var sp = W - l.length - r.length;
      return l + (sp > 0 ? new Array(sp + 1).join(' ') : ' ') + r;
    }
    L.push(mid(s.shop.toUpperCase()));
    if (s.addr) L.push(mid(s.addr));
    L.push(line);
    L.push(mid(T('NOTA ORDER') + ' ' + this.code(o)));
    L.push(line);
    L.push(row(T('Pelanggan'), o.customer.name));
    if (o.customer.phone) L.push(row(T('HP'), o.customer.phone));
    L.push(row(T('Masuk'), K.fmtDateTime(o.at)));
    if (o.eta) L.push(row(T('Estimasi'), K.fmtDateTime(o.eta)));
    if (o.sub === 'laundry' && o.pieces > 0) L.push(row(T('Jumlah'), o.pieces + ' helai'));
    if (o.sub === 'laundry' && o.perfume) L.push(row(T('Parfum'), o.perfume));
    if (o.sub === 'bengkel' && (o.plate || o.vehicle)) L.push(row(T('Kendaraan'), [o.vehicle, o.plate].filter(Boolean).join(' ')));
    if (o.sub === 'bengkel' && o.km > 0) L.push(row('KM', String(o.km)));
    if (o.sub === 'rental' && o.returnDate) L.push(row(T('Kembali'), Kasir.fmtDue(o.returnDate)));
    L.push(line);
    for (var i = 0; i < o.items.length; i++) {
      var it = o.items[i];
      var ikg = it.unit === 'kg';
      L.push(ikg ? K.fmtQty(it.qty, 'kg') + ' kg x ' + it.name : it.qty + 'x ' + it.name);
      L.push(row('   @' + K.rp(it.price) + (ikg ? '/kg' : ''), K.rp(it.price * it.qty)));
      if (it.note) L.push(('   > ' + it.note).slice(0, W));
    }
    L.push(line);
    L.push(row('Subtotal', K.rp(o.total)));
    if (o.disc > 0) L.push(row(T('Diskon'), '-' + K.rp(o.disc)));
    if (o.deliveryFee > 0) L.push(row(T('Ongkir'), K.rp(o.deliveryFee)));
    if (o.fee > 0) L.push(row(T('Denda'), K.rp(o.fee)));
    L.push(row(T('TOTAL'), K.rp(this.grandTotal(o))));
    if (o.dp > 0) L.push(row('DP', K.rp(o.dp)));
    L.push(row(T('SISA'), K.rp(this.remaining(o))));
    L.push(row(T('Status'), this.statusLabel(o.status)));
    if (o.sub === 'rental' && o.deposit > 0) L.push(row(T('Deposit'), K.rp(o.deposit)));
    if (o.note) L.push(('Ket: ' + o.note).slice(0, W));
    L.push(line);
    L.push(mid(T('Tunjukkan kode ') + this.code(o)));
    L.push(mid(T('saat mengambil. Terima kasih!')));
    return L.join('\n');
  },
  shareNota: function (id) {
    var o = this.byId(id);
    if (!o) return;
    UI.shareText(T('Nota Order ') + this.code(o), this.notaText(o));
  },
  printNota: function (id) {
    var o = this.byId(id);
    if (!o) return;
    var text = this.notaText(o);
    try {
      if (window.OGKasirPrinter && Printer.connected) { OGKasirPrinter.printText(text); return; }
    } catch (e) {}
    UI.shareText(T('Nota Order ') + this.code(o), text);
  },

  /* ---------- alur status & komisi (Salon & Bengkel, per-item & berperiode) ---------- */
  advance: function (id) {
    var o = this.byId(id);
    if (!o) return;
    UI.closeSheet();
    if (o.status === 'diterima') {
      o.status = 'diproses';
      o.updatedAt = Date.now();
      KDB.save();
      UI.toast(this.code(o) + ' — ' + T('Diproses'));
      App.rerender();
    } else if (o.status === 'diproses') {
      o.status = 'selesai';
      o.doneAt = Date.now();
      o.updatedAt = Date.now();
      this.snapshotCommissions(o);
      KDB.save();
      UI.toast(this.code(o) + ' — ' + T('Selesai'));
      App.rerender();
    } else if (o.status === 'selesai') {
      this.settleSheet(id);
    }
  },

  snapshotCommissions: function (o) {
    o.commissions = [];
    if (o.sub !== 'salon' && o.sub !== 'bengkel') return;
    var byEmp = {};
    for (var i = 0; i < o.items.length; i++) {
      var it = o.items[i];
      if (!(it.commission > 0)) continue;
      var amt = Math.round(it.price * it.qty * it.commission / 100);
      if (amt <= 0) continue;
      var eid = it.empId || o.empId || '';
      var ename = it.empName || o.empName || T('Karyawan');
      var k = eid || ename;
      if (!byEmp[k]) byEmp[k] = { empId: eid, name: ename, amount: 0 };
      byEmp[k].amount += amt;
    }
    for (var k2 in byEmp) o.commissions.push(byEmp[k2]);
  },

  commissionSummary: function (period) {
    var p = period || this.commPeriod || 'all';
    var now = Date.now(), start = 0;
    if (p === 'today') start = K.dayStart(now);
    else if (p === '7d') start = K.dayStart(now) - 6 * 864e5;
    else if (p === 'month') { var d = new Date(now); start = new Date(d.getFullYear(), d.getMonth(), 1).getTime(); }
    var agg = {};
    var os = this.list();
    for (var i = 0; i < os.length; i++) {
      var o = os[i];
      if (o.status !== 'selesai' && o.status !== 'diambil') continue;
      var ts = o.doneAt || o.takenAt || o.at || 0;
      if (start > 0 && ts < start) continue;
      var cms = (o.commissions && o.commissions.length) ? o.commissions : null;
      if (!cms && (o.sub === 'salon' || o.sub === 'bengkel')) { this.snapshotCommissions(o); cms = o.commissions; }
      if (!cms) continue;
      for (var j = 0; j < cms.length; j++) {
        var k = cms[j].empId || cms[j].name;
        if (!agg[k]) agg[k] = { empId: cms[j].empId || '', name: cms[j].name, amount: 0, unpaid: 0, count: 0 };
        agg[k].amount += cms[j].amount;
        if (!o.commPaid) agg[k].unpaid += cms[j].amount;
        agg[k].count++;
      }
    }
    var out = [];
    for (var k2 in agg) out.push(agg[k2]);
    out.sort(function (a, b) { return b.amount - a.amount; });
    return out;
  },

  markCommissionsPaid: function () {
    if (typeof Perm !== 'undefined' && !Perm.guard('dashboard')) return;
    var os = this.list(), changed = 0;
    for (var i = 0; i < os.length; i++) {
      var o = os[i];
      if ((o.status === 'selesai' || o.status === 'diambil') && o.commissions && o.commissions.length && !o.commPaid) {
        o.commPaid = true; o.updatedAt = Date.now(); changed++;
      }
    }
    if (!changed) { UI.toast(T('Semua komisi sudah ditandai dibayar')); return; }
    KDB.save();
    UI.toast(changed + T(' order komisi ditandai dibayar'));
    App.rerender();
  },

  cancel: function (id) {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var o = this.byId(id);
    if (!o || o.status === 'diambil' || o.status === 'batal') return;
    var self = this;
    UI.confirm(T('Batalkan order ') + this.code(o) + T('? Stok item yang dilacak dikembalikan.') +
      (o.dp > 0 ? T(' DP ') + K.rp(o.dp) + T(' perlu dikembalikan ke pelanggan secara manual.') : ''),
      T('Batalkan Order'), function () {
        if (o.status === 'diambil' || o.status === 'batal') return;
        for (var i = 0; i < o.items.length; i++) {
          var m = KDB.menuById(o.items[i].id);
          if (m && m.track) {
            m.stock = Math.round((m.stock + o.items[i].qty) * 1000) / 1000;
            KDB.addStockLog(m.id, m.name, 'in', o.items[i].qty, m.stock, 'Batal ' + self.code(o));
          }
        }
        o.status = 'batal';
        o.updatedAt = Date.now();
        KDB.save();
        UI.closeSheet();
        UI.toast(T('Order dibatalkan'));
        App.rerender();
      });
  },

  /* ---------- pelunasan saat ambil → 1 transaksi paid (dengan split DP & deposit Rental) ---------- */
  settleSheet: function (id) {
    var o = this.byId(id);
    if (!o || o.status !== 'selesai') return;
    this._settleId = id;
    var sisa = this.remaining(o);
    var h = '<h3 class="k-sheet-t">' + KIcon.i('check', 18) + T('Ambil & Lunasi') + ' ' + this.code(o) + '</h3>';
    h += '<div class="k-small k-muted" style="margin-bottom:10px">' + K.esc(o.customer.name) + ' • ' +
      T('Total ') + K.rp(this.grandTotal(o)) + ' • ' + T('sudah dibayar ') + K.rp(o.paidTotal || o.dp || 0) + '</div>';
    if (o.sub === 'rental') {
      h += '<div class="k-fld"><label>' + T('Denda keterlambatan (Rp, manual — kosongkan bila tepat waktu)') + '</label>' +
        '<input class="k-in" id="oFee" type="number" inputmode="numeric" placeholder="0" value="' + (o.fee || '') + '"></div>';
      if (o.deposit > 0) {
        h += '<div class="k-card" style="padding:10px 12px;margin-bottom:10px;background:var(--card2,#f8fafc)">' +
          '<div class="k-row"><b>' + T('Deposit ditahan') + '</b><span class="k-money">' + K.rp(o.deposit) + '</span></div>' +
          '<div class="k-fld" style="margin:8px 0 0"><label>' + T('Potong dari deposit untuk sisa/denda (Rp)') + '</label>' +
          '<input class="k-in" id="oDepUsed" type="number" inputmode="numeric" placeholder="0" value="' + (o.depositUsed || 0) + '"></div>' +
          '<div class="k-small k-muted" id="oDepBackInfo" style="margin-top:4px">' + T('Deposit dikembalikan ke penyewa: ') + '<b>' + K.rp(o.deposit - (o.depositUsed || 0)) + '</b></div></div>';
      }
    }
    h += '<div class="k-fld"><label>' + T('Metode pelunasan') + '</label><div class="k-paygrid">' +
      this.settleBtn('Tunai', 'banknote') + this.settleBtn('QRIS', 'qr') +
      this.settleBtn('Transfer', 'bank') + this.settleBtn('E-Wallet', 'wallet') + '</div></div>';
    h += '<div id="oSettleCashBox" style="display:' + (this._settleMethod === 'Tunai' ? 'block' : 'none') + '">' +
      '<div class="k-fld"><label>' + T('Uang diterima') + '</label>' +
      '<input class="k-in" id="oSettleCash" type="number" inputmode="numeric" placeholder="' + sisa + '">' +
      '<div class="k-cashgrid">' +
      '<button type="button" class="k-cash k-cash-exact" onclick="Order.setSettleCashExact()">' + T('Uang pas') + '</button>' +
      '<button type="button" class="k-cash" onclick="Order.setSettleCash(20000)">20rb</button>' +
      '<button type="button" class="k-cash" onclick="Order.setSettleCash(50000)">50rb</button>' +
      '<button type="button" class="k-cash" onclick="Order.setSettleCash(100000)">100rb</button>' +
      '<button type="button" class="k-cash" onclick="Order.setSettleCash(150000)">150rb</button>' +
      '<button type="button" class="k-cash" onclick="Order.setSettleCash(200000)">200rb</button></div></div></div>';
    h += '<div class="k-sumbox"><div class="k-total-row k-grand"><span>' + T('Sisa bayar') + '</span><span class="k-money" id="oSettleSisa">' + K.rp(sisa) + '</span></div>' +
      '<div class="k-total-row" id="oSettleChangeRow" style="display:none"><span>' + T('Kembalian') + '</span><span class="k-money" id="oSettleChangeView" style="color:var(--green)">Rp0</span></div></div>';
    h += '<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button>' +
      '<button class="k-btn k-pri" onclick="Order.settle()">' + KIcon.i('check', 16) + T('Lunasi & Ambil') + '</button></div>';
    UI.openSheet(h);
    var self = this;
    var feeEl = document.getElementById('oFee');
    if (feeEl) feeEl.oninput = function () { self.settleRecalc(); };
    var depEl = document.getElementById('oDepUsed');
    if (depEl) depEl.oninput = function () { self.settleRecalc(); };
    var cashEl = document.getElementById('oSettleCash');
    if (cashEl) cashEl.oninput = function () { self.settleRecalc(); };
  },
  _settleSisaNow: function (o) {
    var fee = document.getElementById('oFee') ? Math.max(0, K.num(document.getElementById('oFee').value)) : (o.fee || 0);
    var depMax = o.deposit || 0;
    var depUsed = document.getElementById('oDepUsed') ? Math.min(depMax, Math.max(0, K.num(document.getElementById('oDepUsed').value))) : (o.depositUsed || 0);
    var grand = Math.max(0, (o.total || 0) - (o.disc || 0) + (o.deliveryFee || 0) + fee);
    var paidBefore = (o.paidTotal != null ? o.paidTotal : (o.dp || 0));
    var sisa = Math.max(0, grand - paidBefore - depUsed);
    return { fee: fee, depUsed: depUsed, depBack: Math.max(0, depMax - depUsed), grand: grand, paidBefore: paidBefore, sisa: sisa };
  },
  setSettleCash: function (v) {
    var el = document.getElementById('oSettleCash');
    if (el) { el.value = v; this.settleRecalc(); }
  },
  setSettleCashExact: function () {
    var o = this.byId(this._settleId);
    if (!o) return;
    this.setSettleCash(this._settleSisaNow(o).sisa);
  },
  settleBtn: function (name, icon) {
    return '<button class="k-pay' + (this._settleMethod === name ? ' k-on' : '') +
      '" onclick="Order.setSettleMethod(\'' + name + '\')"><span class="k-pe">' + KIcon.get(icon, 20) + '</span>' + I18N.payName(name) + '</button>';
  },
  setSettleMethod: function (name) {
    var keep = {};
    ['oSettleCash', 'oFee', 'oDepUsed'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) keep[id] = el.value;
    });
    this._settleMethod = name;
    this.settleSheet(this._settleId);
    for (var k in keep) {
      var el2 = document.getElementById(k);
      if (el2) el2.value = keep[k];
    }
    this.settleRecalc();
  },
  settleRecalc: function () {
    var o = this.byId(this._settleId);
    var el = document.getElementById('oSettleSisa');
    if (!o || !el) return;
    var st = this._settleSisaNow(o);
    el.textContent = K.rp(st.sisa);
    var db = document.getElementById('oDepBackInfo');
    if (db) db.innerHTML = T('Deposit dikembalikan ke penyewa: ') + '<b>' + K.rp(st.depBack) + '</b>';
    var cr = document.getElementById('oSettleChangeRow');
    var cv = document.getElementById('oSettleChangeView');
    if (cr && cv) {
      var cash = Math.max(0, K.num(document.getElementById('oSettleCash') ? document.getElementById('oSettleCash').value : 0));
      if (this._settleMethod === 'Tunai' && cash > 0) {
        cr.style.display = 'flex';
        cv.textContent = K.rp(Math.max(cash - st.sisa, 0));
      } else cr.style.display = 'none';
    }
  },
  settle: function () {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var o = this.byId(this._settleId);
    if (!o || o.status !== 'selesai') return;
    var st = this._settleSisaNow(o);
    o.fee = st.fee;
    o.depositUsed = st.depUsed;
    var grand = st.grand;
    var paidBefore = st.paidBefore;
    var sisa = st.sisa;
    var method = this._settleMethod || 'Tunai';
    var cashIn = K.num(document.getElementById('oSettleCash') ? document.getElementById('oSettleCash').value : 0);
    if (method === 'Tunai' && sisa > 0 && cashIn < sisa) { UI.toast(T('Uang kurang ') + K.rp(sisa - cashIn)); return; }
    var tendered = (method === 'Tunai') ? cashIn : sisa;
    var change = Math.max(tendered - sisa, 0);
    o.paidTotal = grand;
    o.status = 'diambil';
    o.takenAt = Date.now();
    o.updatedAt = Date.now();
    this.snapshotCommissions(o);
    /* Mode Rental: kembalikan stok unit yang dilacak secara otomatis saat barang dikembalikan */
    if (o.sub === 'rental') {
      for (var ri = 0; ri < o.items.length; ri++) {
        var rm = KDB.menuById(o.items[ri].id);
        if (rm && rm.track) {
          rm.stock = Math.round((rm.stock + o.items[ri].qty) * 1000) / 1000;
          KDB.addStockLog(rm.id, rm.name, 'in', o.items[ri].qty, rm.stock, 'Kembali ' + this.code(o));
        }
      }
    }
    if (!o.txId) {
      var D = KDB.data;
      var existingTx = null;
      for (var ei = 0; ei < D.txs.length; ei++) {
        if (D.txs[ei].orderId === o.id && !D.txs[ei].voided) { existingTx = D.txs[ei]; break; }
      }
      if (existingTx) {
        o.txId = existingTx.id;
        Kasir.lastTx = existingTx;
        KDB.save();
        UI.closeSheet();
        UI.toast(this.code(o) + ' — ' + T('Lunas & sudah diambil'));
        Kasir.mode = 'struk';
        App.go('kasir');
        return;
      }
      var cashier = (KDB.activeEmployee && KDB.activeEmployee()) || null;
      /* Split metode bayar DP vs Pelunasan agar Laporan Metode Pembayaran & Laci Kas 100% akurat */
      var splits = [];
      if (paidBefore > 0) splits.push({ method: o.dpMethod || 'Tunai', amount: paidBefore, isDp: true });
      if (st.depUsed > 0) splits.push({ method: 'Deposit', amount: st.depUsed });
      if (sisa > 0 || !splits.length) splits.push({ method: method, amount: sisa > 0 ? sisa : grand });
      var tx = {
        id: 'txord-' + o.id, no: D.nextNo, at: Date.now(), updatedAt: Date.now(),
        items: o.items.map(function (it) {
          return { id: it.id, name: it.name, price: it.price, cost: it.cost || 0, qty: it.qty,
            baseQty: it.baseQty || it.qty, unit: it.unit || 'pcs', ws: 0, note: it.note || '' };
        }),
        cashierId: cashier ? cashier.id : '',
        cashierName: cashier ? cashier.name : (D.settings.userName || ''),
        cashierRole: cashier ? cashier.role : '',
        sub: o.total + (o.deliveryFee || 0) + (o.fee || 0), disc: o.disc || 0,
        shipping: o.deliveryFee || 0, total: grand,
        pay: method, splits: splits,
        cash: tendered, change: change, dpPaid: paidBefore, depositUsed: st.depUsed,
        note: T('Order ') + this.code(o), customer: o.customer.name,
        orderId: o.id, status: 'paid', voided: false
      };
      if (o.deliveryFee > 0) {
        tx.items.push({ id: 'ship', name: T('Ongkir'), price: o.deliveryFee, cost: 0, qty: 1, baseQty: 1, unit: 'pcs', ws: 0, note: '' });
      }
      if (o.fee > 0) {
        tx.items.push({ id: 'fee', name: T('Denda keterlambatan'), price: o.fee, cost: 0, qty: 1, baseQty: 1, unit: 'pcs', ws: 0, note: '' });
      }
      for (var vi = D.txs.length - 1; vi >= 0; vi--) {
        if (D.txs[vi].id === tx.id && D.txs[vi].voided) D.txs.splice(vi, 1);
      }
      D.nextNo++;
      D.txs.unshift(tx);
      o.txId = tx.id;
      Kasir.lastTx = tx;
    }
    KDB.save();
    UI.closeSheet();
    UI.toast(this.code(o) + ' — ' + T('Lunas & sudah diambil'));
    Kasir.mode = 'struk';
    App.go('kasir');
  }
};
