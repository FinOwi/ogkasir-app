/* OGKasir - kasir, keranjang, pembayaran, struk, riwayat */
var Kasir = {
  cart: {},        // cartKey (menuId atau menuId__v_N) -> qty (untuk produk konversi: qty dalam SATUAN DASAR)
  cartUnit: {},    // cartKey -> nama satuan turunan yang dipilih (Mode Bangunan)
  cartVar: {},     // cartKey -> { name, priceDelta } untuk produk bervarian (Pedagang/Campuran)
  cartNote: {},    // cartKey -> catatan khusus per item (cth: "setengah matang")
  _noteOpen: {},   // cartKey -> true bila panel catatan item sedang dibuka
  cartPrice: {},   // cartKey -> snapshot {price,cost,name,ws} dari item tx (mode edit tagihan, M1)
  _editOrphans: [], // item tx yang menunya sudah dihapus saat edit tagihan (M2) — diteruskan apa adanya
  cat: 'Semua', // kanonis: JANGAN dibungkus T() — nilai filter
  q: '',
  mode: 'kasir',  // kasir | riwayat | tagihan | struk
  orderType: 'dinein', // dinein | takeaway | online (Mode Pedagang/Campuran)
  lastTx: null,
  payMethod: 'Tunai',
  _splitM1: 'Tunai',
  _splitM2: 'QRIS',
  _payTagId: null,      // id transaksi yg sedang dilunasi
  _payTagMethod: 'Tunai',
  _editingTagId: null,  // id tagihan yg sedang ditambah pesanannya
  _billType: null,      // tipe bon baru yg dipilih di sheet bayar: 'kunjungan' | 'tempo'
  _billQ: '',           // kata kunci pencarian daftar Bon Meja
  _panelLive: false,    // true bila render terakhir memasang panel bayar tablet
  _panelInputs: null,   // nilai input panel yang dipertahankan lintas rerender

  /* ---------- helper key keranjang (varian & non-varian) ---------- */
  baseIdOfKey: function (key) {
    var s = String(key || '');
    var ix = s.indexOf('__v_');
    return ix >= 0 ? s.slice(0, ix) : s;
  },
  menuOfKey: function (key) {
    return KDB.menuById(this.baseIdOfKey(key));
  },
  cartQtyOfMenu: function (menuId) {
    var s = 0;
    for (var k in this.cart) if (this.baseIdOfKey(k) === menuId) s += (this.cart[k] || 0);
    return s;
  },
  remainingOf: function (tx) {
    if (!tx) return 0;
    return Math.max(0, (tx.total || 0) - (tx.paidSoFar || 0));
  },

  /* ---------- catatan per item ---------- */
  notePresets: function () {
    try {
      var p = KDB.data.settings.notePresets;
      if (Array.isArray(p) && p.length) return p;
    } catch (e) {}
    return ['Setengah matang', 'Pedas', 'Es sedikit', 'Tanpa gula'];
  },
  setNote: function (id, v) {
    this.cartNote[id] = v;
  },
  tapPreset: function (id, preset) {
    var cur = (this.cartNote[id] || '').trim();
    var parts = cur ? cur.split(/\s*,\s*/) : [];
    if (parts.indexOf(preset) < 0) parts.push(preset);
    this.cartNote[id] = parts.join(', ');
    var el = document.getElementById('kNote_' + id);
    if (el) el.value = this.cartNote[id];
  },
  clearNote: function (id) {
    this.cartNote[id] = '';
    var el = document.getElementById('kNote_' + id);
    if (el) el.value = '';
  },
  toggleNote: function (id) {
    this._noteOpen[id] = !this._noteOpen[id];
    var box = document.getElementById('kNoteBox_' + id);
    if (box) box.style.display = this._noteOpen[id] ? 'block' : 'none';
    if (this._noteOpen[id]) {
      var inp = document.getElementById('kNote_' + id);
      if (inp) inp.focus();
    }
  },
  noteChipsHtml: function (id) {
    var presets = this.notePresets();
    var h = '<div class="k-chips" style="margin:6px 0 4px">';
    for (var i = 0; i < presets.length; i++) {
      h += '<button class="k-chip" onclick="Kasir.tapPreset(\'' + K.escQ(id) + '\',\'' +
        K.escQ(presets[i]) + '\')">' + K.esc(presets[i]) + '</button>';
    }
    return h + '</div>';
  },

  /* ---------- helper tagihan (belum dibayar) ---------- */
  isUnpaid: function (t) { return t.status === 'unpaid' && !t.voided; },
  unpaidList: function () {
    var self = this;
    return KDB.data.txs.filter(function (t) { return self.isUnpaid(t); });
  },
  unpaidTotal: function () {
    var s = 0, l = this.unpaidList();
    for (var i = 0; i < l.length; i++) s += this.remainingOf(l[i]);
    return s;
  },

  /* ---------- dua versi bon: Bon Meja (kunjungan) & Piutang Bertempo ----------
     tx lama tanpa field billType dianggap 'tempo' (backward compatible, tanpa migrasi). */
  billTypeOf: function (t) { return (t && t.billType === 'kunjungan') ? 'kunjungan' : 'tempo'; },
  billList: function (type) {
    var self = this;
    return this.unpaidList().filter(function (t) { return self.billTypeOf(t) === type; });
  },
  /* Tab segmented halaman Tagihan — pilihan tersimpan per perangkat (localStorage,
     TIDAK ikut sync); bawaan mengikuti mode: Pedagang → Bon Meja, lainnya → Bertempo. */
  billTab: function () {
    var saved = null;
    try { saved = localStorage.getItem('kasirku_billtab_v1'); } catch (e) {}
    if (saved === 'meja' || saved === 'tempo') return saved;
    return (typeof BizMode !== 'undefined' && BizMode.id() === 'pedagang') ? 'meja' : 'tempo';
  },
  setBillTab: function (tab) {
    try { localStorage.setItem('kasirku_billtab_v1', tab); } catch (e) {}
    App.rerender();
  },
  /* Tipe bawaan bon baru di sheet bayar = segmented yang terakhir dibuka
     (billTab sendiri berawal dari mode) — satu sumber kebenaran, konsisten. */
  billDefaultType: function () { return this.billTab() === 'meja' ? 'kunjungan' : 'tempo'; },
  setBillType: function (t) {
    this._billType = (t === 'kunjungan') ? 'kunjungan' : 'tempo';
    this.openCartKeep();
  },
  txById: function (id) {
    var txs = KDB.data.txs;
    for (var i = 0; i < txs.length; i++) if (txs[i].id === id) return txs[i];
    return null;
  },

  /* ---------- halaman kasir ---------- */
  /* Chip kasir aktif = pintu Ganti Kasir yang selalu terjangkau dari
     halaman Kasir, TANPA hak dashboard — jalan pulang pemilik saat
     kasir terbatas sedang bertugas. */
  activeCashierChipHtml: function () {
    var e = (typeof KDB !== 'undefined' && KDB.activeEmployee) ? KDB.activeEmployee() : null;
    if (!e) return '';
    var ava = (e.emoji && e.emoji !== '👤') ? K.esc(e.emoji) : KIcon.get('user', 18);
    return '<button class="k-cashier-chip" onclick="App.switchCashierSheet()" aria-label="' + T('Ganti Kasir') + '">' +
      '<span class="k-cashier-ava">' + ava + '</span>' +
      '<span class="k-cashier-main"><b>' + K.esc(e.name) + '</b><small>' +
      K.esc(e.role || '') + (e.role ? ' • ' : '') + T('Sedang bertugas') + '</small></span>' +
      '<span class="k-cashier-act">' + T('Ganti Kasir') + '</span></button>';
  },

  /* ---------- tampilan tablet (viewport >= 1024px) ----------
     Pola layout meniru referensi KasirMan Flutter (rel kiri + panel bayar
     permanen), warna tetap dari tema aktif. Di bawah 1024px isTablet()
     selalu false dan SEMUA jalur tablet di bawah tidak pernah berjalan —
     tampilan & alur HP persis seperti sebelumnya. */
  isTablet: function () {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
      window.matchMedia('(min-width: 1024px)').matches;
  },
  /* Panel bayar hanya untuk halaman Kasir mode kasir (bukan Riwayat/
     Tagihan/Struk) — di situlah state keranjang yang sama ditampilkan. */
  panelActive: function () {
    return this.isTablet() && typeof App !== 'undefined' && App.page === 'kasir' && this.mode === 'kasir';
  },
  /* Bungkus konten mode kasir menjadi dua panel pada tablet; chip kasir
     aktif + segmented tetap di atas selebar halaman. */
  _kasirWrap: function (h, splitAt) {
    if (!this.panelActive()) { this._panelLive = false; return h; }
    this._capturePanelInputs();
    this._panelLive = true;
    return h.slice(0, splitAt) + '<div class="k-tab-wrap"><div class="k-tab-main">' + h.slice(splitAt) +
      '</div><aside class="k-paypanel" id="kPayPanel">' + this.panelHtml() + '</aside></div>';
  },
  /* Isi panel = HTML keranjang yang SAMA dengan sheet (cartHtml), atau
     keadaan kosong yang rapi bila keranjang kosong. */
  panelHtml: function () {
    var h = this.cartHtml('panel');
    if (h !== null) return h;
    return '<h3 class="k-sheet-t">' + KIcon.i('cart', 18) + T('Keranjang') + '</h3>' + UI.empty('cart', T('Keranjang masih kosong'), '', '');
  },
  renderPanel: function () {
    /* D-02 (audit putaran 2, 7 Nov 2026): tangkap input panel SEBELUM
       innerHTML diganti — elemen lama musnah bersama isinya (diskon,
       uang diterima, nama/meja/proyek/tempo yang sudah diketik kasir).
       Jalur sheet HP sudah aman lewat openCartKeep; panel dulu tidak. */
    this._capturePanelInputs();
    var el = document.getElementById('kPayPanel');
    if (!el) return;
    el.innerHTML = this.panelHtml();
    this.bindPanel();
  },
  /* Dipanggil App.rerender sesudah #kPage terpasang: ikat handler input
     panel + pulihkan nilai yang dipertahankan lintas rerender. */
  bindPanel: function () {
    if (!this._panelLive) return;
    var el = document.getElementById('kPayPanel');
    if (!el || !Object.keys(this.cart).length) { this._panelInputs = null; return; }
    this.bindCartInputs();
    var sv = this._panelInputs;
    this._panelInputs = null;
    if (sv) {
      var map = { kDisc: 'disc', kDiscType: 'discType', kShip: 'ship', kCash: 'cash', kNote: 'note', kCust: 'cust', kTable: 'table', kProj: 'proj', kDue: 'due', kSplitA1: 'splitA1' };
      for (var id in map) {
        var inp = document.getElementById(id);
        if (inp && sv[map[id]] != null) inp.value = sv[map[id]];
      }
      this.recalc();
    }
  },
  _capturePanelInputs: function () {
    var disc = document.getElementById('kDisc');
    if (!disc) { this._panelInputs = null; return; }
    function v(id) { var e = document.getElementById(id); return e ? e.value : null; }
    this._panelInputs = { disc: disc.value, discType: v('kDiscType'), ship: v('kShip'), cash: v('kCash'),
      note: v('kNote'), cust: v('kCust'), table: v('kTable'), proj: v('kProj'), due: v('kDue'), splitA1: v('kSplitA1') };
  },
  /* Segarkan panel sesudah state keranjang berubah dari luar panel
     (ketuk grid, scan, satuan, berat, pak) — no-op di HP. */
  syncPanel: function () {
    if (this.panelActive()) this.renderPanel();
  },
  /* "Tutup keranjang" yang sadar host: di HP menutup sheet seperti
     biasa; di tablet panel permanen digambar ulang (keranjang kosong
     -> keadaan kosong, mode edit selesai -> tampilan normal). */
  closeCartUi: function () {
    if (this.panelActive()) this.renderPanel();
    else UI.closeSheet();
  },

  render: function () {
    var D = KDB.data;
    var cats = ['Semua'].concat(D.cats); // kanonis
    var nTag = this.unpaidList().length;
    var h = this.activeCashierChipHtml() + '<div class="k-seg" style="margin-bottom:10px">' +
      '<button class="' + (this.mode === 'kasir' ? 'k-on' : '') + '" onclick="Kasir.setMode(\'kasir\')">' + KIcon.i('register', 15) + T('Kasir') + '</button>' +
      '<button class="' + (this.mode === 'riwayat' ? 'k-on' : '') + '" onclick="Kasir.setMode(\'riwayat\')">' + KIcon.i('clock', 15) + T('Riwayat') + '</button>' +
      '<button class="' + (this.mode === 'tagihan' ? 'k-on' : '') + '" onclick="Kasir.setMode(\'tagihan\')">' + KIcon.i('hourglass', 15) + T('Tagihan') + (nTag ? ' (' + nTag + ')' : '') + '</button></div>';
    if (this.mode === 'riwayat') { h += this.riwayatHtml(); return h; }
    if (this.mode === 'tagihan') { h += this.tagihanHtml(); return h; }
    var splitAt = h.length; // titik pisah chip+seg dari isi mode kasir (untuk panel tablet)
    if (typeof BizMode !== 'undefined' && BizMode.id() === 'jasa') {
      h += '<div class="k-small k-muted" style="margin-bottom:10px">' +
        T('Pilih layanan di bawah, lalu ketuk Buat Order — DP & pelunasan diatur di halaman Order.') + '</div>';
    }
    var MAG_SVG = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>';
    var SCAN_SVG = K.SCAN_SVG;
    var canToggleLayout = typeof BizMode === 'undefined' || BizMode.get().kasirLayout !== 'list';
    h += '<div class="k-search-bar"><div class="k-swrap"><span class="k-sicon">' + MAG_SVG + '</span>' +
      T('<input class="k-search" id="kKasirQ" placeholder="Cari nama produk atau scan" value="') + K.esc(this.q) + T('" oninput="Kasir.search(this.value)">') +
      (this.q ? '<button type="button" class="k-sclear" onclick="Kasir.clearSearch()" aria-label="Hapus pencarian">✕</button>' : '') +
      '</div>' +
      (canToggleLayout ? '<button class="k-scanbtn" onclick="Kasir.toggleLayout()" title="' + T('Ubah tampilan Grid/Baris') + '" aria-label="Ubah tampilan">' + KIcon.get(this.layout() === 'list' ? 'grid' : 'list', 20) + '</button>' : '') +
      T('<button class="k-scanbtn" onclick="Kasir.scanAdd()" title="Scan barcode" aria-label="Scan barcode">') + SCAN_SVG + '</button></div>';
    h += '<div class="k-chips">';
    for (var i = 0; i < cats.length; i++) {
      var cl = cats[i] === 'Semua' ? T('Semua') : cats[i]; // label tampil boleh terjemahan
      h += '<button class="k-chip' + (this.cat === cats[i] ? ' k-on' : '') + T('" onclick="Kasir.setCat(\'') + K.escQ(cats[i]) + '\')">' + K.esc(cl) + '</button>';
    }
    var list = this.filteredMenus();
    if (!list.length) {
      h += '</div>' + UI.empty('utensils', this.q ? T('Produk tidak ditemukan') : T('Belum ada menu'),
        this.q ? T('Coba kata kunci lain atau hapus pencarian.') : T('Tambah menu dulu di tab Menu, bro.'), '');
      return this._kasirWrap(h, splitAt);
    }
    if (this.layout() === 'list') {
      h += '</div>' + this.scanBarHtml() + this.listHtml(list);
      return this._kasirWrap(h, splitAt);
    }
    h += '</div><div class="k-grid">';
    for (var j = 0; j < list.length; j++) {
      var m = list[j];
      var out = m.track && m.stock <= 0;
      var low = m.track && !out && m.stock <= m.min;
      var visual = K.safeImg(m.photo) ? '<img class="k-photo" loading="lazy" decoding="async" src="' + K.safeImg(m.photo) + '">' : '<div class="k-emo">' + K.esc(m.emoji || '🍽️') + '</div>';
      var inCart = this.cartQtyOfMenu(m.id);
      var inDisp = inCart ? this.dispQty(m, inCart) : 0;
      var qtyTxt = inDisp > 0 ? (inDisp % 1 === 0 ? String(inDisp) : K.fmtQty(inDisp, 'kg')) : '';
      var hasVars = Array.isArray(m.variants) && m.variants.length > 0;
      var canQuickSub = inCart > 0 && !K.isKg(m) && !this.hasUnits(m) && !hasVars;
      var prU = K.isKg(m) ? '/kg' : ((m.unit && m.unit !== 'pcs') ? '/' + K.esc(m.unit) : '');
      h += '<div class="k-mi' + (out ? ' k-empty' : '') + (inCart ? ' k-in-cart' : '') + '" role="button" tabindex="0" data-mid="' + K.esc(m.id) + '" onclick="Kasir.add(\'' + K.escQ(m.id) + '\')">' +
        '<div class="k-mi-media">' +
        visual +
        (out ? T('<span class="k-badge k-out">HABIS</span>') : (low ? '<span class="k-badge k-low">SISA ' + K.fmtQty(m.stock, m.unit) + (K.isKg(m) ? ' kg' : '') + '</span>' : '')) +
        (inCart ? '<span class="k-qty">' + (inDisp > 1 || inDisp % 1 !== 0 ? qtyTxt : '✓') + '</span>' : '') +
        (canQuickSub ? '<button type="button" class="k-qsub" onclick="event.stopPropagation();Kasir.quickSub(\'' + K.escQ(m.id) + '\')" aria-label="Kurangi">−</button>' : '') +
        '</div>' +
        '<div class="k-mi-info">' +
        '<span class="k-nm">' + K.esc(m.name) + '</span>' +
        '<span class="k-pr">' + K.rp(m.price) + (prU ? '<span class="k-pr-u">' + prU + '</span>' : '') + '</span>' +
        '</div></div>';
    }
    h += '</div>';
    return this._kasirWrap(h, splitAt);
  },

  /* layout kasir efektif (preset Mode Usaha menang atas pilihan tampilan) */
  layout: function () {
    if (typeof BizMode !== 'undefined') return BizMode.kasirLayout();
    return (KDB.data.settings.menuView === 'list') ? 'list' : 'grid';
  },
  toggleLayout: function () {
    KDB.data.settings.menuView = (this.layout() === 'list') ? 'grid' : 'list';
    KDB.save();
    App.rerender();
  },

  /* Tombol scan besar — ciri layout daftar Ritel & Bangunan (memakai ulang Scan yg sudah ada) */
  scanBarHtml: function () {
    if (typeof BizMode === 'undefined') return '';
    var mid = BizMode.id();
    if (mid !== 'ritel' && mid !== 'bangunan') return '';
    return '<button class="k-scanbar" onclick="Kasir.scanAdd()">' + K.SCAN_SVG +
      '<span>' + T('Scan Barcode') + '</span></button>';
  },

  /* ---- harga grosir / proyek (2 tingkat & multi-tingkat wTiers) ---- */
  unitPrice: function (m, qty) {
    if (!m) return 0;
    var q = qty || 0;
    var best = m.price, bestMin = 0;
    if (m.wPrice > 0 && m.wMin > 1 && q >= m.wMin) { best = m.wPrice; bestMin = m.wMin; }
    if (Array.isArray(m.wTiers)) {
      for (var i = 0; i < m.wTiers.length; i++) {
        var t = m.wTiers[i];
        if (t && t.price > 0 && t.min > 1 && q >= t.min && t.min >= bestMin) { best = t.price; bestMin = t.min; }
      }
    }
    return best;
  },
  isWholesale: function (m, qty, key) {
    if (!m) return false;
    var k = key || m.id;
    var un = this.cartUnit[k];
    if (un) {
      var d = this.unitDef(m, un);
      if (d && m.wPrice > 0 && m.wMin > 1) {
        var dq = this.dispQty(m, qty, k);
        return dq >= m.wMin;
      }
      return false;
    }
    return this.unitPrice(m, qty) !== m.price;
  },

  /* ---- konversi satuan (Mode Bangunan, Fase 2) ---- */
  hasUnits: function (m) {
    return !!m && Array.isArray(m.units) && m.units.length > 0;
  },
  unitDef: function (m, name) {
    if (!this.hasUnits(m) || !name) return null;
    for (var i = 0; i < m.units.length; i++) if (m.units[i].name === name) return m.units[i];
    return null;
  },
  baseUnitName: function (m) {
    return (m && m.unit && m.unit !== 'pcs') ? m.unit : 'pcs';
  },
  /* harga efektif per satuan tampil:
     - M1: snapshot edit tagihan menang
     - Varian: harga dasar + priceDelta varian
     - Konversi satuan: harga satuan turunan; bila qty mencapai batas harga proyek (wMin)
       pada mode Bangunan/Grosir, terapkan diskon proporsional harga proyek! */
  linePrice: function (m, qtyBase, key) {
    var k = key || m.id;
    var sn = this.cartPrice[k];
    if (sn) return sn.price;
    var vr = this.cartVar[k];
    if (vr) return Math.max(0, this.unitPrice(m, qtyBase) + (vr.priceDelta || 0));
    var un = this.cartUnit[k];
    if (un) {
      var d = this.unitDef(m, un);
      if (d) {
        var regU = d.price > 0 ? d.price : Math.round(m.price * d.factor);
        if (m.wPrice > 0 && m.wMin > 1) {
          var dq = this.dispQty(m, qtyBase, k);
          if (dq >= m.wMin) {
            return m.price > 0 ? Math.round(regU * (m.wPrice / m.price)) : Math.round(m.wPrice * d.factor);
          }
        }
        return regU;
      }
    }
    return this.unitPrice(m, qtyBase);
  },
  /* qty dalam satuan pilihan pembeli (keranjang = satuan dasar) */
  dispQty: function (m, qtyBase, key) {
    var k = key || (m ? m.id : '');
    var un = this.cartUnit[k];
    if (un) {
      var d = this.unitDef(m, un);
      if (d && d.factor > 0) return Math.round(qtyBase / d.factor * 1000) / 1000;
    }
    return qtyBase;
  },
  /* format qty umum: bulat tampil bulat, desimal tampil koma (maks 3 desimal) */
  fmtQtyAny: function (q, unit) {
    q = Math.round((Number(q) || 0) * 1000) / 1000;
    if (unit === 'kg') return K.fmtQty(q, 'kg');
    return q % 1 === 0 ? String(q) : K.fmtQty(q, 'kg');
  },
  wsWord: function (tx) {
    var mode = tx ? (tx.mode || '') : ((typeof BizMode !== 'undefined') ? BizMode.id() : '');
    return mode === 'bangunan' ? T('proyek') : T('grosir');
  },
  fmtDue: function (dstr) {
    var p = String(dstr || '').split('-');
    if (p.length !== 3) return dstr || '';
    return K.fmtDate(new Date(+p[0], +p[1] - 1, +p[2]).getTime());
  },
  /* status tempo tagihan: late | today | soon (≤3 hari) | ok | null (tanpa tempo) */
  dueInfo: function (t) {
    if (!t || !t.dueDate) return null;
    var p = String(t.dueDate).split('-');
    if (p.length !== 3) return null;
    var due = new Date(+p[0], +p[1] - 1, +p[2]).getTime();
    var diff = Math.round((due - K.dayStart(Date.now())) / 864e5);
    if (diff < 0) return { k: 'late', label: T('Terlambat ') + (-diff) + T(' hari') };
    if (diff === 0) return { k: 'today', label: T('Jatuh tempo hari ini') };
    if (diff <= 3) return { k: 'soon', label: T('Jatuh tempo ') + diff + T(' hari lagi') };
    return { k: 'ok', label: T('Jatuh tempo ') + K.fmtDate(due) };
  },

  /* ---------- pemilih satuan saat menjual produk konversi ---------- */
  _uId: null, _uFrom: 'grid', _uSel: '',
  unitSheet: function (id, fromCart) {
    var m = KDB.menuById(id);
    if (!m || !this.hasUnits(m)) return;
    this._uId = id;
    this._uFrom = fromCart ? 'cart' : 'grid';
    this._uSel = this.cartUnit[id] || '';
    var base = this.baseUnitName(m);
    var opts = [{ name: '', factor: 1, price: m.price, label: base }];
    for (var i = 0; i < m.units.length; i++) {
      var u = m.units[i];
      opts.push({ name: u.name, factor: u.factor, price: u.price > 0 ? u.price : Math.round(m.price * u.factor), label: u.name });
    }
    var h = '<h3 class="k-sheet-t">' + KIcon.i('ruler', 18) + K.esc(m.name) + '</h3>';
    h += '<div class="k-small k-muted" style="margin-bottom:10px">' + T('Stok tercatat dalam satuan dasar') +
      ': <b>' + this.fmtQtyAny(m.stock, m.unit) + ' ' + K.esc(base) + '</b> — ' + T('pilih satuan jualnya') + '</div>';
    h += '<div class="k-unitlist">';
    for (var j = 0; j < opts.length; j++) {
      var o = opts[j];
      var avail = m.track ? this.fmtQtyAny(m.stock / o.factor, o.name || m.unit) : '∞';
      h += '<button type="button" class="k-unitopt' + (this._uSel === o.name ? ' k-on' : '') + '" data-u="' + K.esc(o.name) + '" onclick="Kasir.unitSel(\'' + K.escQ(o.name) + '\')">' +
        '<span class="k-unitname">' + K.esc(o.label) + '</span>' +
        '<span class="k-unitprice">' + K.rp(o.price) + '/' + K.esc(o.label) + (m.track ? ' • ' + T('stok ') + avail : '') + '</span></button>';
    }
    h += '</div>';
    var curQ = this.cart[id] ? this.dispQty(m, this.cart[id]) : 1;
    h += T('<div class="k-fld" style="margin-top:12px"><label>Jumlah</label>') +
      '<input class="k-in" id="kUnitQty" type="text" inputmode="decimal" value="' + this.fmtQtyAny(curQ, 'kg') + '"></div>';
    h += T('<div class="k-total-row k-grand"><span>Total</span><span class="k-money" id="kUnitTotal">') + K.rp(0) + '</span></div>';
    h += T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="Kasir.unitCancel()">Batal</button>') +
      '<button class="k-btn k-pri" onclick="Kasir.unitOk()">' + KIcon.i('check', 16) + T('Masuk Keranjang') + '</button></div>';
    UI.openSheet(h);
    var self = this;
    document.getElementById('kUnitQty').oninput = function () { self.unitRecalc(); };
    this.unitRecalc();
  },
  unitSel: function (name) {
    this._uSel = name || '';
    var btns = document.querySelectorAll('#kSheet .k-unitopt');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('k-on', (btns[i].getAttribute('data-u') || '') === this._uSel);
    }
    this.unitRecalc();
  },
  unitPriceSel: function (m) {
    if (!this._uSel) return m.price;
    var d = this.unitDef(m, this._uSel);
    if (!d) return m.price;
    return d.price > 0 ? d.price : Math.round(m.price * d.factor);
  },
  unitRecalc: function () {
    var m = KDB.menuById(this._uId);
    var el = document.getElementById('kUnitTotal');
    if (!el || !m) return;
    var q = Math.max(0, K.numDec(document.getElementById('kUnitQty').value));
    el.textContent = K.rp(q * this.unitPriceSel(m));
  },
  unitOk: function () {
    var m = KDB.menuById(this._uId);
    if (!m) return;
    var q = Math.round(Math.max(0, K.numDec(document.getElementById('kUnitQty').value)) * 1000) / 1000;
    if (q <= 0) { UI.toast(T('Isi jumlah dulu')); return; }
    var d = this._uSel ? this.unitDef(m, this._uSel) : null;
    var base = Math.round(q * (d ? d.factor : 1) * 1000) / 1000;
    if (m.track && base > this.availStock(m.id)) {
      UI.toast(T('Stok ') + m.name + ' tinggal ' + this.fmtQtyAny(this.availStock(m.id), m.unit) + ' ' + this.baseUnitName(m));
      return;
    }
    this.cart[m.id] = base;
    if (this._uSel) this.cartUnit[m.id] = this._uSel; else delete this.cartUnit[m.id];
    this.syncQtyBadge(m.id);
    if (this._uFrom === 'cart') this.openCart();
    else { UI.closeSheet(); UI.toast(m.name + ' ' + this.fmtQtyAny(q, this._uSel || m.unit) + (this._uSel ? ' ' + this._uSel : '')); }
    this.renderCartBar();
    this.syncPanel();
  },
  unitCancel: function () {
    if (this._uFrom === 'cart') this.openCart(); else UI.closeSheet();
  },

  /* ---- konversi kemasan sederhana: 1 kemasan (dus/renteng/dll) = N pcs ---- */
  packQtyOf: function (m) {
    return (m && m.packUnit && m.packQty > 1 && !K.isKg(m)) ? m.packQty : 0;
  },
  addPack: function (id) {
    var m = KDB.menuById(id);
    var pq = this.packQtyOf(m);
    if (!m || !pq || !m.active) return;
    var cur = this.cart[id] || 0;
    var av = this.availStock(id);
    if (m.track && cur + pq > av) { UI.toast(T('Stok ') + m.name + ' tinggal ' + av); return; }
    this.cart[id] = cur + pq;
    this.renderCartBar();
    this.syncQtyBadge(id);
    this.syncPanel();
    UI.toast(m.name + ' +1 ' + m.packUnit + ' (' + pq + ' pcs)');
  },

  /* Tampilan Baris: daftar menu horizontal, cocok untuk banyak produk */
  listHtml: function (list) {
    var h = '<div class="k-list">';
    for (var j = 0; j < list.length; j++) {
      var m = list[j];
      var out = m.track && m.stock <= 0;
      var low = m.track && !out && m.stock <= m.min;
      var inCart = this.cartQtyOfMenu(m.id);
      var inDisp = inCart ? this.dispQty(m, inCart) : 0;
      var visual = K.safeImg(m.photo) ? '<img class="k-lphoto" loading="lazy" decoding="async" src="' + K.safeImg(m.photo) + '">' :
        '<div class="k-lemo">' + K.esc(m.emoji || '🍽️') + '</div>';
      var pq = this.packQtyOf(m);
      var prU = K.isKg(m) ? '/kg' : ((m.unit && m.unit !== 'pcs') ? '/' + K.esc(m.unit) : '');
      h += '<button class="k-li' + (out ? ' k-empty' : '') + (inCart ? ' k-in-cart' : '') + '" data-mid="' + K.esc(m.id) + T('" onclick="Kasir.add(\'') + K.escQ(m.id) + '\')">' +
        visual +
        '<div class="k-linfo"><div class="k-nm">' + K.esc(m.name) + '</div>' +
        (m.track ? T('<div class="k-stk">Stok: ') + K.fmtQty(m.stock, m.unit) + (K.isKg(m) ? ' kg' : ((m.unit && m.unit !== 'pcs') ? ' ' + K.esc(m.unit) : '')) + '</div>' : T('<div class="k-stk">Tanpa stok</div>')) +
        (m.wPrice > 0 && m.wMin > 1 ? '<div class="k-stk" style="color:var(--green)">' + (typeof BizMode !== 'undefined' ? BizMode.term('wholesaleLabel') : T('Harga grosir')) + ' ≥' + m.wMin + ': ' + K.rp(m.wPrice) + '</div>' : '') +
        (this.hasUnits(m) ? '<div class="k-stk" style="color:var(--brand)">' + T('Bisa satuan lain: ') + m.units.map(function (u) { return K.esc(u.name); }).join(', ') + '</div>' : '') +
        (pq ? '<span class="k-packchip" onclick="event.stopPropagation();Kasir.addPack(\'' + K.escQ(m.id) + '\')">+1 ' + K.esc(m.packUnit) + ' = ' + pq + ' pcs</span>' : '') +
        (out ? T('<span class="k-badge k-out">HABIS</span>') : (low ? '<span class="k-badge k-low">SISA ' + K.fmtQty(m.stock, m.unit) + (K.isKg(m) ? ' kg' : '') + '</span>' : '')) +
        '</div>' +
        '<div class="k-lside"><div class="k-pr">' + K.rp(m.price) + (prU ? '<span style="font-size:11px">' + prU + '</span>' : '') + '</div>' +
        '<div class="k-ladd">' + (inCart ? (inDisp > 1 || inDisp % 1 !== 0 ? (inDisp % 1 === 0 ? inDisp : K.fmtQty(inDisp, 'kg')) : '✓') : '＋') + '</div></div></button>';
    }
    return h + '</div>';
  },

  filteredMenus: function () {
    var D = KDB.data, out = [], q = (this.q || '').trim().toLowerCase();
    for (var i = 0; i < D.menus.length; i++) {
      var m = D.menus[i];
      if (!m.active) continue;
      if (this.cat !== 'Semua' && m.cat !== this.cat) continue; // 'Semua' kanonis: jangan dibungkus T()
      if (q && m.name.toLowerCase().indexOf(q) < 0 && (!m.code || m.code.toLowerCase().indexOf(q) < 0)) continue;
      out.push(m);
    }
    return out;
  },

  setMode: function (m) { this.mode = m; App.rerender(); },
  setCat: function (c) { this.cat = c; App.rerender(); },
  clearSearch: function () { this.q = ''; App.rerender(); var inp = document.getElementById('kKasirQ'); if (inp) inp.focus(); },
  search: function (v) {
    this.q = v;
    // render ulang daftar menu saja tanpa kehilangan fokus input
    var cls = (this.layout() === 'list') ? '.k-list' : '.k-grid';
    var grid = document.querySelector('#kPage ' + cls);
    var tmp = document.createElement('div');
    tmp.innerHTML = this.render();
    var ng = tmp.querySelector(cls);
    if (grid && ng) grid.outerHTML = ng.outerHTML;
    else App.rerender();
    var inp = document.getElementById('kKasirQ');
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  },

  scanAdd: function () {
    Scan.open(function (code) {
      var m = KDB.menuByCode(code);
      if (m) { Kasir.add(m.id); return; }
      UI.confirm(T('Kode "') + K.esc(code) + T('" belum terdaftar. Daftarkan sebagai menu baru?'), 'Daftarkan', function () {
        Menu.form(null, code);
      });
    });
  },

  add: function (id) {
    var m = KDB.menuById(id);
    if (!m || !m.active) return;
    if (Array.isArray(m.variants) && m.variants.length) { this.variantSheet(id); return; }
    if (this.hasUnits(m)) { this.unitSheet(id, 0); return; }
    if (K.isKg(m)) { this.weightModal(id, 0); return; }
    var cur = this.cart[id] || 0;
    var av = this.availStock(id);
    if (m.track && this.cartQtyOfMenu(id) + 1 > av) { UI.toast(T('Stok ') + m.name + ' tinggal ' + av); return; }
    this.cart[id] = cur + 1;
    this.renderCartBar();
    this.syncQtyBadge(id);
    this.syncPanel();
    UI.toast(m.name + ' ×' + this.cart[id]);
  },

  /* ---------- pemilih varian / add-on (Mode Pedagang & Campuran) ---------- */
  variantSheet: function (id) {
    var m = KDB.menuById(id);
    if (!m || !Array.isArray(m.variants) || !m.variants.length) return;
    var h = '<h3 class="k-sheet-t">' + KIcon.i('tag', 18) + K.esc(m.name) + '</h3>' +
      '<div class="k-small k-muted" style="margin-bottom:10px">' + T('Pilih varian / ukuran:') + '</div><div class="k-unitlist">';
    for (var i = 0; i < m.variants.length; i++) {
      var v = m.variants[i];
      var pr = Math.max(0, (m.price || 0) + (v.priceDelta || 0));
      h += '<button type="button" class="k-unitopt" onclick="Kasir.addVariant(\'' + K.escQ(m.id) + '\',' + i + ')">' +
        '<span class="k-unitname">' + K.esc(v.name) + '</span>' +
        '<span class="k-unitprice">' + K.rp(pr) + (v.priceDelta > 0 ? ' (+' + K.rp(v.priceDelta) + ')' : '') + '</span></button>';
    }
    h += '</div><div class="k-btn-row" style="margin-top:10px"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button></div>';
    UI.openSheet(h);
  },
  addVariant: function (id, idx) {
    var m = KDB.menuById(id);
    if (!m || !m.variants || !m.variants[idx]) return;
    var av = this.availStock(id);
    if (m.track && this.cartQtyOfMenu(id) + 1 > av) { UI.toast(T('Stok ') + m.name + ' tinggal ' + av); return; }
    var v = m.variants[idx];
    var key = id + '__v_' + idx;
    this.cart[key] = (this.cart[key] || 0) + 1;
    this.cartVar[key] = { name: v.name, priceDelta: v.priceDelta || 0 };
    UI.closeSheet();
    this.renderCartBar();
    this.syncQtyBadge(id);
    this.syncPanel();
    UI.toast(m.name + ' (' + v.name + ') ×' + this.cart[key]);
  },

  quickSub: function (id) {
    var cur = this.cart[id] || 0;
    if (cur <= 0) return;
    if (cur <= 1) {
      delete this.cart[id]; delete this.cartNote[id]; delete this.cartUnit[id]; delete this.cartVar[id]; delete this.cartPrice[id]; delete this._noteOpen[id];
    } else {
      this.cart[id] = cur - 1;
    }
    this.renderCartBar();
    this.syncQtyBadge(id);
    this.syncPanel();
  },

  clearCart: function () {
    if (!Object.keys(this.cart).length) return;
    var self = this;
    UI.confirm(T('Kosongkan seluruh keranjang?'), T('Kosongkan'), function () {
      var ids = Object.keys(self.cart);
      self.cart = {}; self.cartUnit = {}; self.cartVar = {}; self.cartNote = {}; self.cartPrice = {}; self._noteOpen = {};
      self._editOrphans = []; self._editingTagId = null;
      for (var i = 0; i < ids.length; i++) self.syncQtyBadge(self.baseIdOfKey(ids[i]));
      self.closeCartUi();
      self.renderCartBar();
      UI.toast(T('Keranjang dikosongkan'));
    });
  },

  /* badge ✓/angka di kartu grid & baris saat isi keranjang berubah (tanpa CSS selector injection) */
  syncQtyBadge: function (id) {
    var mid = this.baseIdOfKey(id);
    var m = KDB.menuById(mid);
    var q = this.cartQtyOfMenu(mid);
    var d = m ? this.dispQty(m, q, mid) : q;
    var hasVars = m && Array.isArray(m.variants) && m.variants.length > 0;
    var txt = d > 1 || d % 1 !== 0 ? (d % 1 === 0 ? String(d) : K.fmtQty(d, 'kg')) : '\u2713';
    var nodes = document.querySelectorAll('#kPage [data-mid]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.getAttribute('data-mid') !== mid) continue;
      el.classList.toggle('k-in-cart', q > 0);
      var media = el.querySelector('.k-mi-media');
      if (media) {
        var b = media.querySelector('.k-qty');
        var sub = media.querySelector('.k-qsub');
        if (q > 0) {
          if (b) b.textContent = txt;
          else { b = document.createElement('span'); b.className = 'k-qty'; b.textContent = txt; media.appendChild(b); }
          if (!sub && m && !K.isKg(m) && !this.hasUnits(m) && !hasVars) {
            sub = document.createElement('button');
            sub.type = 'button'; sub.className = 'k-qsub'; sub.textContent = '−';
            sub.setAttribute('aria-label', 'Kurangi');
            (function (mid2) { sub.onclick = function (ev) { ev.stopPropagation(); Kasir.quickSub(mid2); }; })(mid);
            media.appendChild(sub);
          }
        } else {
          if (b) b.remove();
          if (sub) sub.remove();
        }
      } else {
        var ladd = el.querySelector('.k-ladd');
        if (ladd) ladd.textContent = q > 0 ? txt : '＋';
      }
    }
  },

  /* ---------- input berat untuk produk per-kg ---------- */
  _wId: null,
  _wFrom: 'grid', // 'grid' | 'cart'
  weightModal: function (id, fromCart) {
    var m = KDB.menuById(id);
    if (!m || !K.isKg(m)) return;
    this._wId = id;
    this._wFrom = fromCart ? 'cart' : 'grid';
    var cur = this.cart[id] || 0;
    var h = '<h3 class="k-sheet-t">' + KIcon.i('scale', 18) + K.esc(m.name) + '</h3>';
    h += '<div class="k-small k-muted" style="margin-bottom:10px">' + K.rp(m.price) + '/kg' +
      (m.track ? ' • ' + T('Stok: ') + K.fmtQty(m.stock, 'kg') + ' kg' : '') + '</div>';
    h += T('<div class="k-fld"><label>Berat (kg)</label>') +
      '<input class="k-in" id="kWeight" type="text" inputmode="decimal" placeholder="cth: 1,5" value="' + (cur ? K.fmtQty(cur, 'kg') : '') + '"></div>';
    h += '<div class="k-cashgrid">' +
      [0.25, 0.5, 1, 2, 5].map(function (w) {
        return '<button class="k-cash" onclick="Kasir.setWeight(' + w + ')">' + K.fmtQty(w, 'kg') + ' kg</button>';
      }).join('') + '</div>';
    h += T('<div class="k-total-row k-grand"><span>Total</span><span class="k-money" id="kWeightTotal">') + K.rp(0) + '</span></div>';
    h += T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="Kasir.weightCancel()">Batal</button>') +
      '<button class="k-btn k-pri" onclick="Kasir.weightOk(\'' + K.escQ(id) + '\')">' + KIcon.i('check', 16) + T('Masuk Keranjang') + '</button></div>';
    UI.openSheet(h);
    var self = this;
    document.getElementById('kWeight').oninput = function () { self.weightRecalc(); };
    this.weightRecalc();
  },
  setWeight: function (w) {
    var el = document.getElementById('kWeight');
    if (el) { el.value = K.fmtQty(w, 'kg'); this.weightRecalc(); }
  },
  weightRecalc: function () {
    var m = KDB.menuById(this._wId);
    var el = document.getElementById('kWeightTotal');
    if (!el || !m) return;
    var w = Math.max(0, K.numDec(document.getElementById('kWeight').value));
    el.textContent = K.rp(w * Kasir.unitPrice(m, w));
  },
  weightOk: function (id) {
    var m = KDB.menuById(id || this._wId);
    if (!m) return;
    var w = Math.round(Math.max(0, K.numDec(document.getElementById('kWeight').value)) * 1000) / 1000;
    if (w <= 0) { UI.toast(T('Isi berat dulu')); return; }
    if (m.track && w > this.availStock(m.id)) { UI.toast(T('Stok ') + m.name + ' tinggal ' + K.fmtQty(this.availStock(m.id), 'kg') + ' kg'); return; }
    this.cart[m.id] = w;
    this.syncQtyBadge(m.id);
    if (this._wFrom === 'cart') { this.openCart(); }
    else { UI.closeSheet(); UI.toast(m.name + ' ' + K.fmtQty(w, 'kg') + ' kg'); }
    this.renderCartBar();
    this.syncPanel();
  },
  weightCancel: function () {
    if (this._wFrom === 'cart') this.openCart(); else UI.closeSheet();
  },

  cartCount: function () {
    var n = 0;
    for (var k in this.cart) {
      var m = this.menuOfKey(k);
      n += m ? this.dispQty(m, this.cart[k], k) : this.cart[k];
    }
    return n;
  },
  cartTotal: function () {
    var t = 0;
    for (var k in this.cart) {
      var m = this.menuOfKey(k);
      if (m) t += this.linePrice(m, this.cart[k], k) * this.dispQty(m, this.cart[k], k);
    }
    /* M2: selama edit tagihan, item yatim (menu terhapus) tetap terhitung */
    if (this._editingTagId) {
      for (var i = 0; i < this._editOrphans.length; i++) {
        t += (this._editOrphans[i].price || 0) * (this._editOrphans[i].qty || 0);
      }
    }
    return t;
  },

  renderCartBar: function () {
    var w = document.getElementById('kCartBar');
    var n = this.cartCount();
    if (!n || App.page !== 'kasir' || this.mode !== 'kasir') { w.innerHTML = ''; return; }
    /* Tablet: panel bayar permanen menggantikan cart bar — kecuali mode
       Jasa, yang keranjangnya menjadi Order lewat tombol bar ini juga. */
    var jasaOrder = !this._editingTagId && typeof BizMode !== 'undefined' && BizMode.id() === 'jasa' && typeof Order !== 'undefined';
    if (this.panelActive() && !jasaOrder) { w.innerHTML = ''; return; }
    var nTxt = String(Math.round(n * 100) / 100).replace('.', ',');
    /* Mode Jasa: keranjang kasir BUKAN transaksi tunai — jadi Order (DP & pelunasan di Order) */
    if (!this._editingTagId && typeof BizMode !== 'undefined' && BizMode.id() === 'jasa' && typeof Order !== 'undefined') {
      w.innerHTML = '<button class="k-cartbar" onclick="Order.openCheckout()"><span>' + KIcon.i('receipt', 18) + T('Buat Order') +
        '</span><span>' + K.rp(this.cartTotal()) + ' →</span></button>';
      return;
    }
    w.innerHTML = '<button class="k-cartbar" onclick="Kasir.cartBarTap()"><span>' +
      (this._editingTagId ? KIcon.i('edit', 18) : KIcon.i('cart', 18)) + nTxt + ' item</span><span>' + K.rp(this.cartTotal()) + ' →</span></button>';
  },

  chQty: function (id, d) {
    var m = this.menuOfKey(id);
    var mid = this.baseIdOfKey(id);
    var cur = this.cart[id] || 0;
    /* produk konversi: tombol −/+ melangkah 1 satuan PILIHAN (keranjang = satuan dasar) */
    var un = this.cartUnit[id];
    if (un && m) {
      var ud = this.unitDef(m, un);
      if (ud) {
        var nxB = Math.round((cur + d * ud.factor) * 1000) / 1000;
        if (nxB <= 0) { delete this.cart[id]; delete this.cartNote[id]; delete this.cartUnit[id]; delete this.cartVar[id]; delete this.cartPrice[id]; delete this._noteOpen[id]; }
        else {
          var avB = this.availStock(mid);
          if (m.track && (this.cartQtyOfMenu(mid) - cur + nxB) > avB) {
            UI.toast(T('Stok ') + m.name + ' tinggal ' + this.fmtQtyAny(avB, m.unit) + ' ' + this.baseUnitName(m));
            return;
          }
          this.cart[id] = nxB;
        }
        this.syncQtyBadge(mid);
        this.openCartKeep();
        this.renderCartBar();
        return;
      }
    }
    var nx = cur + d;
    if (nx <= 0) { delete this.cart[id]; delete this.cartNote[id]; delete this.cartUnit[id]; delete this.cartVar[id]; delete this.cartPrice[id]; delete this._noteOpen[id]; }
    else {
      var av = this.availStock(mid);
      if (m && m.track && (this.cartQtyOfMenu(mid) - cur + nx) > av) { UI.toast(T('Stok ') + m.name + ' tinggal ' + av); return; }
      this.cart[id] = nx;
      this.syncQtyBadge(mid);
    }
    this.openCartKeep();
    this.renderCartBar();
  },

  /* ---------- sheet keranjang & bayar ---------- */
  /* Bangun HTML keranjang & bayar — SATU-SATUNYA pembangun tampilan
     keranjang, dipakai dua host: sheet bawah di HP (host 'sheet') dan
     panel permanen di tablet (host 'panel'). Semua input & tombol
     memakai id & handler yang sama persis; calc()/pay()/saveEdit()
     membaca DOM yang sama, jadi TIDAK ada logika pembayaran kedua.
     Mengembalikan null bila keranjang kosong (perilaku lama sheet:
     ditutup; panel: diganti keadaan kosong oleh panelHtml()). */
  cartHtml: function (host) {
    var D = KDB.data;
    var editing = !!this._editingTagId;
    var etx = editing ? this.txById(this._editingTagId) : null;
    if (editing && !etx) { this._editingTagId = null; editing = false; }
    /* D-03 (audit putaran 2): panel tablet mode Jasa TIDAK boleh membuka
       jalur tunai langsung — sama seperti cart bar HP, keranjang jasa
       menjadi Order (Buat Order), tanpa grid metode bayar / Kasir.pay(). */
    var jasaPanel = host === 'panel' && !editing && typeof BizMode !== 'undefined' &&
      BizMode.id() === 'jasa' && typeof Order !== 'undefined';
    var ids = Object.keys(this.cart);
    if (!ids.length) return null;
    var cntN = this.cartCount();
    var cntTxt = String(Math.round(cntN * 100) / 100).replace('.', ',');
    var h = '<div class="k-cart-head">' +
      (editing ? '<h3 class="k-sheet-t">' + KIcon.i('edit', 18) + T('Tambah Pesanan #') + K.pad(etx.no, 4) + '</h3>'
               : '<h3 class="k-sheet-t">' + KIcon.i('cart', 18) + T('Keranjang') + ' <span class="k-cart-cnt">' + cntTxt + '</span></h3>') +
      (!editing ? '<button type="button" class="k-cart-clr" onclick="Kasir.clearCart()">' + T('Kosongkan') + '</button>' : '') +
      '</div><div class="k-cart-items">';
    for (var i = 0; i < ids.length; i++) {
      var ck = ids[i];
      var m = this.menuOfKey(ck);
      if (!m) continue;
      var q = this.cart[ck];
      var kg = K.isKg(m);
      var un = this.cartUnit[ck];
      var vr = this.cartVar[ck];
      var udef = un ? this.unitDef(m, un) : null;
      var qDisp = udef ? this.dispQty(m, q, ck) : q;
      var qTxt = udef ? this.fmtQtyAny(qDisp, un) + ' ' + K.esc(un)
        : (kg ? K.fmtQty(q, 'kg') + ' kg' : q + ((m.unit && m.unit !== 'pcs') ? ' ' + K.esc(m.unit) : ''));
      var up = this.linePrice(m, q, ck); // M1: snapshot edit menang lewat linePrice
      var sn = this.cartPrice[ck];
      var ws = sn ? !!sn.ws : this.isWholesale(m, q, ck);
      var bang = (typeof BizMode !== 'undefined' && BizMode.id() === 'bangunan');
      var pq2 = this.packQtyOf(m);
      var packAnno = (!kg && !udef && pq2 && q % pq2 === 0 && q >= pq2) ? ' (' + (q / pq2) + ' ' + K.esc(m.packUnit) + ')' : '';
      var cvis = K.safeImg(m.photo) ? '<img class="k-thumb" loading="lazy" decoding="async" src="' + K.safeImg(m.photo) + '">' : '<div class="k-emo">' + K.esc(m.emoji || '🍽️') + '</div>';
      var noteVal = this.cartNote[ck] || '';
      var noteShown = !!(this._noteOpen[ck] || noteVal);
      h += '<div class="k-ci"><div class="k-ci-row">' + cvis +
        '<div class="k-tx"><div class="k-t1">' + K.esc(m.name) + (vr ? ' <span class="k-tag">' + K.esc(vr.name) + '</span>' : '') + (ws ? ' <span class="k-tag k-grn">' + (bang ? T('PROYEK') : T('GROSIR')) + '</span>' : '') + '</div>' +
        '<div class="k-t2">' + K.rp(up) + (udef ? '/' + K.esc(un) + ' × ' : (kg ? '/kg × ' : ' × ')) + qTxt + packAnno + ' = <b class="k-money">' + K.rp(up * qDisp) + '</b>' +
        (ws ? ' <span style="color:var(--green)">' + (bang ? T('Harga proyek aktif') : T('Harga grosir aktif')) + '</span>' : '') +
        (udef ? ' <a style="color:var(--brand);cursor:pointer" onclick="Kasir.unitSheet(\'' + K.escQ(m.id) + '\',1)">' + T('ganti satuan') + '</a>' : '') + '</div>' +
        '<button type="button" class="k-note-tog" onclick="Kasir.toggleNote(\'' + K.escQ(ck) + '\')">' + KIcon.i('note', 13) +
        (noteVal ? K.esc(noteVal.slice(0, 28)) + (noteVal.length > 28 ? '…' : '') : T('Catatan')) + '</button></div>' +
        (udef
          ? T('<div class="k-step"><button onclick="Kasir.chQty(\'') + K.escQ(ck) + T('\',-1)">−</button>') +
            '<span class="k-q">' + this.fmtQtyAny(qDisp, un) + '</span>' +
            T('<button onclick="Kasir.chQty(\'') + K.escQ(ck) + '\',1)">+</button></div>'
          : (kg
            ? '<div class="k-step"><button style="min-width:74px" onclick="Kasir.weightModal(\'' + K.escQ(m.id) + '\',1)">' + KIcon.i('scale', 14) + T('Ubah') + '</button></div>'
            : T('<div class="k-step"><button onclick="Kasir.chQty(\'') + K.escQ(ck) + T('\',-1)">−</button>') +
              '<span class="k-q">' + q + '</span>' +
              T('<button onclick="Kasir.chQty(\'') + K.escQ(ck) + '\',1)">+</button></div>')) +
        '</div>' +
        '<div class="k-note-box" id="kNoteBox_' + K.esc(ck) + '" style="display:' + (noteShown ? 'block' : 'none') + '">' +
        this.noteChipsHtml(ck) +
        T('<input class="k-in k-note-in" id="kNote_') + K.esc(ck) + T('" placeholder="Catatan (opsional, cth: setengah matang)" value="') + K.esc(noteVal) +
        '" oninput="Kasir.setNote(\'' + K.escQ(ck) + '\', this.value)"></div></div>';
    }
    h += '</div>';
    /* M2: item yatim (menu terhapus) tetap tampil & terhitung selama edit */
    var orphSub = 0;
    if (editing && this._editOrphans.length) {
      for (var oi = 0; oi < this._editOrphans.length; oi++) {
        var oit = this._editOrphans[oi];
        orphSub += (oit.price || 0) * (oit.qty || 0);
        h += '<div class="k-li"><div class="k-emo">' + KIcon.get('alert', 20) + '</div>' +
          '<div class="k-tx"><div class="k-t1">' + K.esc(oit.name) + '</div>' +
          '<div class="k-t2">' + K.rp(oit.price) + ' × ' + oit.qty + ' = <b>' + K.rp((oit.price || 0) * (oit.qty || 0)) + '</b></div>' +
          '<div class="k-t2" style="color:var(--gold)">' + T('Menu sudah dihapus — item tetap dihitung di tagihan ini') + '</div></div></div>';
      }
    }
    var sub = this.cartTotal(); // sudah termasuk item yatim (M2)
    var curBiz = (typeof BizMode !== 'undefined') ? BizMode.id() : 'campuran';
    var taxPct = Math.max(0, Number(D.settings && D.settings.taxPct) || 0);
    var svcPct = Math.max(0, Number(D.settings && D.settings.servicePct) || 0);
    var estTax = taxPct > 0 ? Math.round(sub * taxPct / 100) : 0;
    var estSvc = svcPct > 0 ? Math.round(sub * svcPct / 100) : 0;
    var estGrand = sub + estTax + estSvc;
    h += '<div style="margin-top:10px">';
    h += (typeof Customer !== 'undefined' ? Customer.datalistHtml() : '');
    if (!jasaPanel) {
      if (curBiz === 'pedagang' || curBiz === 'campuran') {
        var ot = editing ? (etx.orderType || 'dinein') : (this.orderType || 'dinein');
        h += '<div class="k-fld"><label>' + T('Tipe pesanan') + '</label><div class="k-seg">' +
          '<button type="button" class="' + (ot === 'dinein' ? 'k-on' : '') + '" onclick="Kasir.setOrderType(\'dinein\')">' + T('Makan Sini') + '</button>' +
          '<button type="button" class="' + (ot === 'takeaway' ? 'k-on' : '') + '" onclick="Kasir.setOrderType(\'takeaway\')">' + T('Bungkus') + '</button>' +
          '<button type="button" class="' + (ot === 'online' ? 'k-on' : '') + '" onclick="Kasir.setOrderType(\'online\')">' + T('Online') + '</button></div></div>';
      }
      h += T('<div class="k-fld"><label>Diskon</label><div class="k-frow">') +
        '<input class="k-in" id="kDisc" type="number" inputmode="numeric" placeholder="0" value="' + (editing ? etx.disc : 0) + '">' +
        '<select class="k-sel" id="kDiscType" style="max-width:110px"><option value="rp">Rp</option><option value="pct">%</option></select></div></div>';
      if (curBiz === 'bangunan' || curBiz === 'pedagang' || curBiz === 'campuran') {
        h += '<div class="k-fld"><label>' + (curBiz === 'bangunan' ? T('Ongkir / jasa angkut (opsional)') : T('Ongkir / biaya tambahan (opsional)')) + '</label>' +
          '<input class="k-in" id="kShip" type="number" inputmode="numeric" placeholder="0" value="' + (editing ? (etx.shipping || 0) : 0) + '"></div>';
      }
      h += T('<div class="k-fld"><label>Meja / Nama pelanggan (opsional)</label>') +
        T('<input class="k-in" id="kNote" placeholder="cth: Meja 3" value="') + K.esc(editing ? (etx.note || '') : '') + '"></div>';
    }
    if (editing) {
      h += T('<p class="k-small k-muted" style="margin:2px 0 10px">Mode tambah pesanan — tagihan tetap <b>belum dibayar</b>. Stok dihitung ulang otomatis saat disimpan. <a style="color:var(--brand);cursor:pointer" onclick="Kasir.cancelEdit()">batalkan edit</a></p>');
      h += '<div id="kCustBox">' + T('<div class="k-fld"><label>Nama / meja (opsional)</label>') +
        '<input class="k-in" id="kCust" list="kCustList" placeholder="' + T('cth: Meja 3, Bang Joko') + '" value="' + K.esc(etx.customer || '') + '"></div></div>';
      if (curBiz === 'bangunan') {
        h += '<div id="kProjBox"><div class="k-fld"><label>' + T('Nama proyek (opsional)') + '</label>' +
          '<input class="k-in" id="kProj" value="' + K.esc(etx.project || '') + '" placeholder="' + T('cth: Renovasi Pak Haji') + '"></div>' +
          '<div class="k-fld"><label>' + T('Jatuh tempo / tempo (opsional)') + '</label>' +
          '<input class="k-in" id="kDue" type="date" value="' + K.esc(etx.dueDate || '') + '"></div></div>';
      }
    } else if (!jasaPanel) {
      h += T('<div class="k-fld"><label>Metode pembayaran</label><div class="k-paygrid k-paygrid-6">') +
        this.payBtn('Tunai', 'banknote') + this.payBtn('QRIS', 'qr') +
        this.payBtn('Transfer', 'bank') + this.payBtn('E-Wallet', 'wallet') +
        this.payBtn('Campuran', 'split') + this.payBtn('Belum Dibayar', 'note') + '</div></div>';
      if (this.payMethod === 'Campuran') {
        var spOpts = ['Tunai', 'QRIS', 'Transfer', 'E-Wallet'];
        var optHtml = function (sel) {
          return spOpts.map(function (m) { return '<option value="' + m + '"' + (sel === m ? ' selected' : '') + '>' + K.esc(I18N.payName(m)) + '</option>'; }).join('');
        };
        h += '<div class="k-card" style="padding:10px 12px;margin-bottom:10px;background:var(--card2,#f8fafc)">' +
          '<div class="k-small" style="font-weight:700;margin-bottom:6px">' + T('Pembayaran Campuran (2 Metode)') + '</div>' +
          '<div class="k-frow"><select class="k-sel" id="kSplitM1" onchange="Kasir._splitM1=this.value">' + optHtml(this._splitM1) + '</select>' +
          '<input class="k-in" id="kSplitA1" type="number" inputmode="numeric" placeholder="Rp" value=""></div>' +
          '<div class="k-frow" style="margin-top:6px"><select class="k-sel" id="kSplitM2" onchange="Kasir._splitM2=this.value">' + optHtml(this._splitM2) + '</select>' +
          '<div class="k-in" id="kSplitA2View" style="display:flex;align-items:center;font-weight:700;color:var(--brand)">' + K.rp(estGrand) + '</div></div></div>';
      }
      var isTag = this.payMethod === 'Belum Dibayar';
      if (!this._billType) this._billType = this.billDefaultType();
      var bt = this._billType;
      if (isTag) {
        h += '<div class="k-fld"><label>' + T('Jenis bon') + '</label><div class="k-seg">' +
          '<button class="' + (bt === 'kunjungan' ? 'k-on' : '') + '" onclick="Kasir.setBillType(\'kunjungan\')">' + KIcon.i('table', 15) + T('Bon Meja') + '</button>' +
          '<button class="' + (bt === 'tempo' ? 'k-on' : '') + '" onclick="Kasir.setBillType(\'tempo\')">' + KIcon.i('hourglass', 15) + T('Piutang Bertempo') + '</button></div></div>';
      }
      if (isTag && bt === 'kunjungan') {
        h += '<div id="kCustBox"><div class="k-fld"><label>' + T('Nama pelanggan') + '</label>' +
          '<input class="k-in" id="kCust" list="kCustList" placeholder="' + T('cth: Bang Joko') + '"></div>' +
          '<div class="k-fld"><label>' + T('Nomor meja') + '</label>' +
          '<input class="k-in" id="kTable" inputmode="numeric" placeholder="' + T('cth: 3') + '"></div>' +
          '<p class="k-small k-muted" style="margin:2px 0 0">' + T('Isi nomor meja atau nama pelanggan — salah satu cukup.') + '</p></div>';
      } else {
        h += '<div id="kCustBox" style="display:' + (isTag ? 'block' : 'none') + T('"><div class="k-fld"><label>Nama / meja (opsional)</label>') +
          '<input class="k-in" id="kCust" list="kCustList" placeholder="' + T('cth: Meja 3, Bang Joko') + '"></div></div>';
      }
      if (curBiz === 'bangunan') {
        h += '<div id="kProjBox" style="display:' + (isTag && bt === 'tempo' ? 'block' : 'none') + '">' +
          '<div class="k-fld"><label>' + T('Nama proyek (bon proyek, opsional)') + '</label>' +
          '<input class="k-in" id="kProj" placeholder="' + T('cth: Renovasi Pak Haji') + '"></div>' +
          '<div class="k-fld"><label>' + T('Jatuh tempo / tempo (opsional)') + '</label>' +
          '<input class="k-in" id="kDue" type="date"></div></div>';
      }
    }
    h += '<div id="kCashBox" style="display:' + (!editing && !jasaPanel && this.payMethod === 'Tunai' ? 'block' : 'none') + T('"><div class="k-fld"><label>Uang diterima</label>') +
      '<input class="k-in" id="kCash" type="number" inputmode="numeric" placeholder="' + estGrand + '">' +
      '<div class="k-cashgrid">' +
      T('<button type="button" class="k-cash k-cash-exact" onclick="Kasir.setCashExact()">Uang pas</button>') +
      T('<button type="button" class="k-cash" onclick="Kasir.setCash(10000)">10rb</button>') +
      T('<button type="button" class="k-cash" onclick="Kasir.setCash(20000)">20rb</button>') +
      T('<button type="button" class="k-cash" onclick="Kasir.setCash(50000)">50rb</button>') +
      T('<button type="button" class="k-cash" onclick="Kasir.setCash(100000)">100rb</button>') +
      T('<button type="button" class="k-cash" onclick="Kasir.setCash(150000)">150rb</button></div></div></div>');
    h += '<div class="k-sumbox">' + T('<div class="k-total-row"><span>Subtotal</span><span>') + K.rp(sub) + '</span></div>';
    if (!jasaPanel) h += T('<div class="k-total-row"><span>Diskon</span><span id="kDiscView">Rp0</span></div>');
    if (!jasaPanel && svcPct > 0) h += '<div class="k-total-row"><span>' + T('Service') + ' (' + svcPct + '%)</span><span id="kSvcView">' + K.rp(estSvc) + '</span></div>';
    if (!jasaPanel && taxPct > 0) h += '<div class="k-total-row"><span>' + T('Pajak') + ' (' + taxPct + '%)</span><span id="kTaxView">' + K.rp(estTax) + '</span></div>';
    if (!jasaPanel) h += '<div class="k-total-row" id="kShipRow" style="display:none"><span>' + T('Ongkir') + '</span><span id="kShipView">Rp0</span></div>';
    h += T('<div class="k-total-row k-grand"><span>Total</span><span class="k-money" id="kGrandView">') + K.rp(estGrand) + '</span></div>';
    h += T('<div class="k-total-row k-change-row" id="kChangeRow" style="display:none"><span id="kChangeLbl">Kembalian</span><span class="k-money" id="kChangeView" style="color:var(--green)">Rp0</span></div></div>');
    if (host === 'panel') {
      h += '<div class="k-btn-row">' + (editing
        ? '<button class="k-btn k-pri" onclick="Kasir.saveEdit()">' + KIcon.i('save', 16) + T('Simpan Perubahan') + '</button></div></div>'
        : (jasaPanel
          ? '<button class="k-btn k-pri" onclick="Order.openCheckout()">' + KIcon.i('receipt', 16) + T('Buat Order') + '</button></div></div>'
          : '<button class="k-btn k-pri" id="kPayBtn" onclick="Kasir.pay()">' + (this.payMethod === 'Belum Dibayar' ? KIcon.i('note', 16) + T('Simpan Tagihan') : KIcon.i('banknote', 16) + T('Bayar') + ' ' + K.rp(estGrand)) + '</button></div></div>'));
      return h;
    }
    h += editing
      ? T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">Tutup</button>') +
        '<button class="k-btn k-pri" onclick="Kasir.saveEdit()">' + KIcon.i('save', 16) + T('Simpan Perubahan') + '</button></div></div>'
      : T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">Tutup</button>') +
        '<button class="k-btn k-pri" id="kPayBtn" onclick="Kasir.pay()">' + (this.payMethod === 'Belum Dibayar' ? KIcon.i('note', 16) + T('Simpan Tagihan') : KIcon.i('banknote', 16) + T('Bayar') + ' ' + K.rp(estGrand)) + '</button></div></div>';
    return h;
  },

  setOrderType: function (ot) {
    this.orderType = ot;
    this.openCartKeep();
  },

  openCart: function () {
    if (this.panelActive()) {
      /* Tablet: keranjang tinggal di panel — sheet satuan/modal di atas
         panel tetap ditutup seperti biasa sesudah memilih. */
      this.renderPanel();
      UI.closeSheet();
      return;
    }
    var h = this.cartHtml('sheet');
    if (h === null) { UI.closeSheet(); return; }
    UI.openSheet(h);
    this.bindCartInputs();
  },

  bindCartInputs: function () {
    var self = this;
    ['kDisc', 'kShip', 'kCash', 'kSplitA1'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.oninput = function () { self.recalc(); };
    });
    var dt = document.getElementById('kDiscType');
    if (dt) dt.onchange = function () { self.recalc(); };
  },

  cartBarTap: function () {
    if (this._editingTagId) this.openCart(); // lanjutkan mode tambah pesanan
    else this.openCartFresh();
  },

  openCartFresh: function () {
    this._editingTagId = null;
    this.payMethod = 'Tunai';
    this._billType = this.billDefaultType();
    this.openCart();
  },

  payBtn: function (name, icon) {
    return '<button class="k-pay' + (this.payMethod === name ? ' k-on' : '') +
      '" onclick="Kasir.setPay(\'' + name + '\')"><span class="k-pe">' + KIcon.get(icon, 20) + '</span>' + I18N.payName(name) + '</button>';
  },
  setPay: function (name) {
    this.payMethod = name;
    var btns = document.querySelectorAll('#kSheet .k-pay, #kPayPanel .k-pay');
    for (var i = 0; i < btns.length; i++) btns[i].classList.remove('k-on');
    // tandai ulang via render ulang grid pay
    this.openCartKeep();
  },
  openCartKeep: function () {
    var idsK = ['kDisc', 'kDiscType', 'kShip', 'kCash', 'kNote', 'kCust', 'kTable', 'kProj', 'kDue', 'kSplitA1'];
    var sv = {};
    for (var i = 0; i < idsK.length; i++) {
      var el = document.getElementById(idsK[i]);
      if (el) sv[idsK[i]] = el.value;
    }
    this.openCart();
    for (var k in sv) {
      var el2 = document.getElementById(k);
      if (el2) el2.value = sv[k];
    }
    this.recalc();
  },
  setCash: function (v) {
    var el = document.getElementById('kCash');
    if (el) el.value = v;
    this.recalc();
  },
  setCashExact: function () {
    this.setCash(this.calc().total);
  },

  calc: function () {
    var sub = this.cartTotal();
    var discRaw = Math.max(0, K.num(document.getElementById('kDisc') ? document.getElementById('kDisc').value : 0));
    var dt = document.getElementById('kDiscType') ? document.getElementById('kDiscType').value : 'rp';
    var disc = dt === 'pct' ? Math.round(sub * Math.min(discRaw, 100) / 100) : Math.min(discRaw, sub);
    var ship = Math.max(0, K.num(document.getElementById('kShip') ? document.getElementById('kShip').value : 0));
    var s = (KDB.data && KDB.data.settings) || {};
    var afterDisc = Math.max(0, sub - disc);
    var svc = (Number(s.servicePct) > 0) ? Math.round(afterDisc * Number(s.servicePct) / 100) : 0;
    var tax = (Number(s.taxPct) > 0) ? Math.round((afterDisc + svc) * Number(s.taxPct) / 100) : 0;
    var total = afterDisc + svc + tax + ship;
    var cash = Math.max(0, K.num(document.getElementById('kCash') ? document.getElementById('kCash').value : 0));
    return { sub: sub, disc: disc, discRaw: discRaw, discType: dt, svc: svc, tax: tax, ship: ship, total: total, cash: cash, change: cash - total };
  },
  recalc: function () {
    var c = this.calc();
    var dv = document.getElementById('kDiscView');
    if (dv) dv.textContent = K.rp(c.disc);
    var sv = document.getElementById('kSvcView');
    if (sv) sv.textContent = K.rp(c.svc);
    var tv = document.getElementById('kTaxView');
    if (tv) tv.textContent = K.rp(c.tax);
    var sr = document.getElementById('kShipRow'), shv = document.getElementById('kShipView');
    if (sr && shv) { sr.style.display = c.ship > 0 ? 'flex' : 'none'; shv.textContent = K.rp(c.ship); }
    var gv = document.getElementById('kGrandView');
    if (gv) gv.textContent = K.rp(c.total);
    var sp1 = document.getElementById('kSplitA1'), sp2v = document.getElementById('kSplitA2View');
    if (sp1 && sp2v) {
      var a1 = Math.min(c.total, Math.max(0, K.num(sp1.value)));
      sp2v.textContent = K.rp(Math.max(0, c.total - a1));
    }
    var pb = document.getElementById('kPayBtn');
    if (pb && this.payMethod !== 'Belum Dibayar') pb.innerHTML = KIcon.i('banknote', 16) + T('Bayar') + ' ' + K.rp(c.total);
    var cr = document.getElementById('kChangeRow');
    var cl = document.getElementById('kChangeLbl');
    var cv = document.getElementById('kChangeView');
    if (cr && cv) {
      if (this.payMethod === 'Tunai' && c.cash > 0) {
        cr.style.display = 'flex';
        if (c.change < 0) {
          if (cl) cl.textContent = T('Uang kurang');
          cv.style.color = 'var(--red)';
          cv.textContent = K.rp(-c.change);
        } else {
          if (cl) cl.textContent = T('Kembalian');
          cv.style.color = 'var(--green)';
          cv.textContent = K.rp(c.change);
        }
      } else cr.style.display = 'none';
    }
  },

  pay: function () {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var c = this.calc();
    var ids = Object.keys(this.cart);
    if (!ids.length) return;
    var isTag = this.payMethod === 'Belum Dibayar';
    var isSplit = this.payMethod === 'Campuran';
    var bt = isTag ? (this._billType || this.billDefaultType()) : '';
    var tbl = '';
    if (isTag && bt === 'kunjungan') {
      tbl = document.getElementById('kTable') ? document.getElementById('kTable').value.trim() : '';
      var custV = document.getElementById('kCust') ? document.getElementById('kCust').value.trim() : '';
      if (!tbl && !custV) { UI.toast(T('Bon Meja butuh nomor meja atau nama pelanggan')); return; }
    }
    // cek stok agregat per menu (aman untuk multi-varian)
    var kurang = [], seenStk = {};
    for (var i = 0; i < ids.length; i++) {
      var m = this.menuOfKey(ids[i]);
      if (!m || seenStk[m.id]) continue;
      seenStk[m.id] = 1;
      if (m.track && this.cartQtyOfMenu(m.id) > m.stock) kurang.push(m.name + ' (sisa ' + m.stock + ')');
    }
    if (kurang.length) { UI.toast(T('Stok kurang: ') + kurang.join(', ')); return; }
    // M4 (audit 30 Okt 2026): qty <= 0 DITOLAK & harga di-clamp >= 0 di sini —
    // state korup/hasil sync tidak boleh membalik stok atau total.
    // M5: subtotal dihitung dari item yang SUDAH dibulatkan (3 desimal),
    // bukan dari keranjang mentah — struk & total tidak lagi selisih.
    var items = [];
    for (var j = 0; j < ids.length; j++) {
      var ck = ids[j];
      var mm = this.menuOfKey(ck);
      if (!mm) continue;
      var qBase = this.cart[ck];
      if (!(qBase > 0)) { UI.toast(T('Jumlah item tidak valid — transaksi dibatalkan')); return; }
      var kgu = K.isKg(mm);
      var un = this.cartUnit[ck];
      var vr = this.cartVar[ck];
      var udef = un ? this.unitDef(mm, un) : null;
      var qDisp = udef ? this.dispQty(mm, qBase, ck) : qBase;
      if (kgu) { qBase = Math.round(qBase * 1000) / 1000; qDisp = Math.round(qDisp * 1000) / 1000; }
      var sn = this.cartPrice[ck];
      var itemName = sn ? sn.name : (mm.name + (vr ? ' (' + vr.name + ')' : ''));
      items.push({ id: mm.id, name: itemName, cat: mm.cat || '', price: Math.max(0, this.linePrice(mm, qBase, ck)),
        cost: sn ? (sn.cost || 0) : (mm.cost || 0), qty: qDisp, baseQty: qBase,
        unit: udef ? un : (kgu ? 'kg' : (mm.unit && mm.unit !== 'pcs' ? mm.unit : 'pcs')),
        ws: sn ? (sn.ws ? 1 : 0) : (this.isWholesale(mm, qBase, ck) ? 1 : 0), note: (this.cartNote[ck] || '').trim() });
    }
    if (!items.length) return;
    var sub = 0;
    for (var s2 = 0; s2 < items.length; s2++) sub += Math.round(items[s2].price * items[s2].qty);
    var disc = c.discType === 'pct' ? Math.round(sub * Math.min(c.discRaw, 100) / 100) : Math.min(c.discRaw, sub);
    var afterDisc = Math.max(0, sub - disc);
    var st = (KDB.data && KDB.data.settings) || {};
    var svc = (Number(st.servicePct) > 0) ? Math.round(afterDisc * Number(st.servicePct) / 100) : 0;
    var tax = (Number(st.taxPct) > 0) ? Math.round((afterDisc + svc) * Number(st.taxPct) / 100) : 0;
    var ship = c.ship || 0;
    var total = afterDisc + svc + tax + ship;
    if (!isTag && this.payMethod === 'Tunai' && c.cash < total) { UI.toast(T('Uang kurang ') + K.rp(total - c.cash)); return; }
    var splits = null;
    if (isSplit) {
      var m1 = document.getElementById('kSplitM1') ? document.getElementById('kSplitM1').value : this._splitM1;
      var m2 = document.getElementById('kSplitM2') ? document.getElementById('kSplitM2').value : this._splitM2;
      var a1 = Math.max(0, K.num(document.getElementById('kSplitA1') ? document.getElementById('kSplitA1').value : 0));
      if (a1 <= 0 || a1 >= total) { UI.toast(T('Isi nominal bayar pertama lebih dari 0 dan kurang dari total')); return; }
      splits = [{ method: m1, amount: a1 }, { method: m2, amount: total - a1 }];
    }
    // kurangi stok (sesudah semua validasi lolos)
    for (var d2 = 0; d2 < items.length; d2++) {
      var md = KDB.menuById(items[d2].id);
      if (md && md.track) {
        md.stock = Math.round((md.stock - items[d2].baseQty) * 1000) / 1000;
        KDB.addStockLog(md.id, md.name, 'out', items[d2].baseQty, md.stock, 'Penjualan #' + K.pad(KDB.data.nextNo, 4));
      }
    }
    var D = KDB.data;
    var cashier = (KDB.activeEmployee && KDB.activeEmployee()) || null;
    var bangMode = (typeof BizMode !== 'undefined' && BizMode.id() === 'bangunan');
    var custName = isTag ? (document.getElementById('kCust') ? document.getElementById('kCust').value.trim() : '') : '';
    if (custName && typeof Customer !== 'undefined') {
      var cuObj = Customer.upsert(custName, '', '');
      if (isTag && cuObj && cuObj.creditLimit > 0) {
        var cuSt = Customer.statsOf(cuObj);
        if (cuSt.unpaid + total > cuObj.creditLimit) {
          UI.toast(T('Perhatian: total bon ') + custName + T(' melewati limit ') + K.rp(cuObj.creditLimit));
        }
      }
    }
    var tx = {
      id: K.uid(), no: D.nextNo, at: Date.now(), updatedAt: Date.now(), items: items,
      cashierId: cashier ? cashier.id : '',
      cashierName: cashier ? cashier.name : (D.settings.userName || ''),
      cashierRole: cashier ? cashier.role : '',
      sub: sub, disc: disc, service: svc, tax: tax, shipping: ship, total: total,
      pay: this.payMethod, splits: splits,
      cash: this.payMethod === 'Tunai' ? c.cash : (isTag ? 0 : total),
      change: this.payMethod === 'Tunai' ? Math.max(c.cash - total, 0) : 0,
      note: document.getElementById('kNote') ? document.getElementById('kNote').value.trim() : '',
      orderType: (typeof BizMode !== 'undefined' && (BizMode.id() === 'pedagang' || BizMode.id() === 'campuran')) ? (this.orderType || 'dinein') : '',
      customer: custName,
      billType: isTag ? bt : '',
      table: (isTag && bt === 'kunjungan') ? tbl : '',
      project: (isTag && bt === 'tempo' && bangMode && document.getElementById('kProj')) ? document.getElementById('kProj').value.trim() : '',
      dueDate: (isTag && bt === 'tempo' && bangMode && document.getElementById('kDue')) ? document.getElementById('kDue').value : '',
      mode: (typeof BizMode !== 'undefined') ? BizMode.id() : '',
      status: isTag ? 'unpaid' : 'paid',
      paidSoFar: isTag ? 0 : total,
      payments: [],
      voided: false
    };
    D.nextNo++;
    D.txs.unshift(tx);
    KDB.save();
    this.cart = {};
    this.cartUnit = {};
    this.cartVar = {};
    this.cartNote = {};
    this._noteOpen = {};
    this.cartPrice = {};
    this._editOrphans = [];
    this._editingTagId = null;
    this.lastTx = tx;
    this.closeCartUi();
    this.mode = 'struk';
    App.rerender();
  },

  /* ---------- struk (58mm / 80mm), tiket dapur & surat jalan ---------- */
  orderTypeLabel: function (ot) {
    if (ot === 'takeaway') return T('Bungkus');
    if (ot === 'online') return T('Online');
    if (ot === 'dinein') return T('Makan Sini');
    return '';
  },
  receiptText: function (tx) {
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
    L.push(row('No: #' + K.pad(tx.no, 4), K.fmtDateTime(tx.at)));
    var uname = String(tx.cashierName || s.userName || '').replace(/[^\x20-\x7E]/g, '').trim();
    if (uname) L.push(row(T('Kasir'), uname));
    if (tx.orderType) L.push(row(T('Tipe'), this.orderTypeLabel(tx.orderType)));
    if (tx.note) L.push(row('Ket:', tx.note));
    L.push(line);
    for (var i = 0; i < tx.items.length; i++) {
      var it = tx.items[i];
      var ikg = it.unit === 'kg';
      var iunit = !ikg && it.unit && it.unit !== 'pcs';
      var wmark = it.ws ? ' (' + this.wsWord(tx) + ')' : '';
      L.push(ikg ? K.fmtQty(it.qty, 'kg') + ' kg x ' + it.name
        : iunit ? this.fmtQtyAny(it.qty, it.unit) + ' ' + it.unit + ' x ' + it.name + wmark
        : it.qty + 'x ' + it.name + wmark);
      L.push(row('   @' + K.rp(it.price) + (ikg ? '/kg' : (iunit ? '/' + it.unit : '')), K.rp(it.price * it.qty)));
      if (it.note) L.push(('   > ' + it.note).slice(0, W));
    }
    if (tx.customer) L.push(row(T('Nama'), tx.customer));
    if (tx.table) L.push(row(T('Meja'), tx.table));
    if (tx.project) L.push(row(T('Proyek'), tx.project));
    if (tx.dueDate) L.push(row(T('Tempo'), this.fmtDue(tx.dueDate)));
    L.push(line);
    L.push(row('Subtotal', K.rp(tx.sub)));
    if (tx.disc > 0) L.push(row(T('Diskon'), '-' + K.rp(tx.disc)));
    if (tx.service > 0) L.push(row(T('Service'), K.rp(tx.service)));
    if (tx.tax > 0) L.push(row(T('Pajak'), K.rp(tx.tax)));
    if (tx.shipping > 0) L.push(row(T('Ongkir'), K.rp(tx.shipping)));
    L.push(row(T('TOTAL'), K.rp(tx.total)));
    if (tx.status === 'unpaid') {
      if (tx.paidSoFar > 0) {
        L.push(row(T('Sudah dicicil'), K.rp(tx.paidSoFar)));
        L.push(row(T('Sisa'), K.rp(this.remainingOf(tx))));
      }
      L.push(row('Status', T('BELUM DIBAYAR')));
    } else if (Array.isArray(tx.splits) && tx.splits.length) {
      for (var si = 0; si < tx.splits.length; si++) {
        L.push(row(tx.splits[si].method + (tx.splits[si].isDp ? ' (DP)' : ''), K.rp(tx.splits[si].amount)));
      }
      if (tx.change > 0) L.push(row(T('Kembalian'), K.rp(tx.change)));
    } else {
      if (tx.orderId && tx.dpPaid > 0) L.push(row(T('DP (sudah dibayar)'), K.rp(tx.dpPaid)));
      L.push(row(tx.pay + (tx.orderId && tx.dpPaid > 0 ? ' ' + T('(pelunasan)') : ''), K.rp(tx.cash)));
      if (tx.pay === 'Tunai') L.push(row(T('Kembalian'), K.rp(tx.change)));
    }
    L.push(line);
    if (s.foot) L.push(mid(s.foot));
    return L.join('\n');
  },

  kitchenText: function (tx) {
    var W = K.receiptCols();
    var line = new Array(W + 1).join('-');
    var L = ['*** TIKET DAPUR #' + K.pad(tx.no, 4) + ' ***', K.fmtDateTime(tx.at)];
    if (tx.orderType) L.push('Tipe: ' + this.orderTypeLabel(tx.orderType));
    if (tx.table) L.push('Meja: ' + tx.table);
    if (tx.customer) L.push('Nama: ' + tx.customer);
    if (tx.note) L.push('Ket : ' + tx.note);
    L.push(line);
    for (var i = 0; i < tx.items.length; i++) {
      var it = tx.items[i];
      L.push(it.qty + 'x ' + it.name);
      if (it.note) L.push(('   >> ' + it.note).slice(0, W));
    }
    L.push(line);
    return L.join('\n');
  },
  printKitchen: function (id) {
    var tx = id ? this.txById(id) : this.lastTx;
    if (!tx) return;
    var txt = this.kitchenText(tx);
    try {
      if (window.OGKasirPrinter && Printer.connected) { OGKasirPrinter.printText(txt); UI.toast(T('Tiket dapur dicetak')); return; }
    } catch (e) {}
    UI.shareText(T('Tiket Dapur #') + K.pad(tx.no, 4), txt);
  },

  suratJalanText: function (tx) {
    var s = KDB.data.settings;
    var W = K.receiptCols();
    var line = new Array(W + 1).join('-');
    var L = [s.shop.toUpperCase(), 'SURAT JALAN #' + K.pad(tx.no, 4), K.fmtDateTime(tx.at), line];
    if (tx.customer) L.push('Kepada : ' + tx.customer);
    if (tx.project) L.push('Proyek : ' + tx.project);
    if (tx.note) L.push('Catatan: ' + tx.note);
    L.push(line);
    for (var i = 0; i < tx.items.length; i++) {
      var it = tx.items[i];
      var u = it.unit && it.unit !== 'pcs' ? ' ' + it.unit : ' pcs';
      L.push(this.fmtQtyAny(it.qty, it.unit) + u + ' - ' + it.name);
    }
    L.push(line, 'Diterima oleh:', '', '(________________)', line);
    return L.join('\n');
  },
  printSuratJalan: function (id) {
    var tx = id ? this.txById(id) : this.lastTx;
    if (!tx) return;
    var txt = this.suratJalanText(tx);
    try {
      if (window.OGKasirPrinter && Printer.connected) { OGKasirPrinter.printText(txt); UI.toast(T('Surat jalan dicetak')); return; }
    } catch (e) {}
    UI.shareText(T('Surat Jalan #') + K.pad(tx.no, 4), txt);
  },

  renderStruk: function () {
    var tx = this.lastTx;
    if (!tx) { this.mode = 'kasir'; return this.render(); }
    var s = KDB.data.settings;
    var unpaid = this.isUnpaid(tx);
    var curBiz = (typeof BizMode !== 'undefined') ? BizMode.id() : 'campuran';
    var h = '<div class="k-struk-banner ' + (unpaid ? 'k-sb-warn' : 'k-sb-ok') + '">' +
      '<div class="k-sb-title">' + (unpaid ? KIcon.i('hourglass', 18) + T('Tagihan Tersimpan') : KIcon.i('check', 18) + T('Pembayaran Berhasil')) + '</div>' +
      '<div class="k-sb-total k-money">' + K.rp(tx.total) + '</div>' +
      (!unpaid && tx.pay === 'Tunai' ? '<div class="k-sb-change">' + T('Kembalian') + ': <b class="k-money">' + K.rp(tx.change) + '</b></div>' : '') +
      '</div><div class="k-card k-struk-card">';
    h += T('<div class="k-struk">');
    if (K.safeImg(s.logo) && s.receiptLogo !== false) h += '<div class="k-c" style="margin-bottom:6px"><img src="' + K.safeImg(s.logo) + '" alt="" style="max-height:64px;max-width:180px;object-fit:contain"></div>';
    h += T('<div class="k-c k-b">') + K.esc(s.shop.toUpperCase()) + '</div>';
    if (s.addr) h += '<div class="k-c">' + K.esc(s.addr) + '</div>';
    h += '<hr><div class="k-srow"><span>No: #' + K.pad(tx.no, 4) + '</span><span>' + K.fmtDateTime(tx.at) + '</span></div>';
    if (tx.cashierName || s.userName) h += T('<div class="k-srow"><span>Kasir:</span><span>') + K.esc(tx.cashierName || s.userName) + '</span></div>';
    if (tx.orderType) h += '<div class="k-srow"><span>' + T('Tipe') + ':</span><span>' + K.esc(this.orderTypeLabel(tx.orderType)) + '</span></div>';
    if (tx.customer) h += T('<div class="k-srow"><span>Nama:</span><span>') + K.esc(tx.customer) + '</span></div>';
    if (tx.table) h += '<div class="k-srow"><span>' + T('Meja') + ':</span><span>' + K.esc(tx.table) + '</span></div>';
    if (tx.project) h += '<div class="k-srow"><span>' + T('Proyek') + ':</span><span>' + K.esc(tx.project) + '</span></div>';
    if (tx.dueDate) h += '<div class="k-srow"><span>' + T('Jatuh tempo') + ':</span><span>' + this.fmtDue(tx.dueDate) + '</span></div>';
    if (tx.note) h += '<div class="k-srow"><span>Ket:</span><span>' + K.esc(tx.note) + '</span></div>';
    h += '<hr>';
    for (var i = 0; i < tx.items.length; i++) {
      var it = tx.items[i];
      var hkg = it.unit === 'kg';
      var hunit = !hkg && it.unit && it.unit !== 'pcs';
      h += '<div>' + (hkg ? K.fmtQty(it.qty, 'kg') + ' kg x ' : (hunit ? this.fmtQtyAny(it.qty, it.unit) + ' ' + K.esc(it.unit) + ' x ' : it.qty + 'x ')) + K.esc(it.name) + (it.ws ? ' <span class="k-tag k-grn">' + (tx.mode === 'bangunan' ? T('PROYEK') : T('GROSIR')) + '</span>' : '') + '</div>' +
        '<div class="k-srow"><span>&nbsp;&nbsp;@' + K.rp(it.price) + (hkg ? '/kg' : (hunit ? '/' + K.esc(it.unit) : '')) + '</span><span>' + K.rp(it.price * it.qty) + '</span></div>';
      if (it.note) h += '<div class="k-snote">' + KIcon.i('note', 12) + K.esc(it.note) + '</div>';
    }
    h += '<hr><div class="k-srow"><span>Subtotal</span><span>' + K.rp(tx.sub) + '</span></div>';
    if (tx.disc > 0) h += T('<div class="k-srow"><span>Diskon</span><span>-') + K.rp(tx.disc) + '</span></div>';
    if (tx.service > 0) h += '<div class="k-srow"><span>' + T('Service') + '</span><span>' + K.rp(tx.service) + '</span></div>';
    if (tx.tax > 0) h += '<div class="k-srow"><span>' + T('Pajak') + '</span><span>' + K.rp(tx.tax) + '</span></div>';
    if (tx.shipping > 0) h += '<div class="k-srow"><span>' + T('Ongkir') + '</span><span>' + K.rp(tx.shipping) + '</span></div>';
    h += T('<div class="k-srow k-b"><span>TOTAL</span><span>') + K.rp(tx.total) + '</span></div>';
    if (unpaid) {
      h += T('<div class="k-srow k-b"><span>Status</span><span>BELUM DIBAYAR</span></div>');
    } else if (Array.isArray(tx.splits) && tx.splits.length) {
      for (var sj = 0; sj < tx.splits.length; sj++) {
        h += '<div class="k-srow"><span>' + K.esc(I18N.payName(tx.splits[sj].method)) + (tx.splits[sj].isDp ? ' (DP)' : '') + '</span><span>' + K.rp(tx.splits[sj].amount) + '</span></div>';
      }
      if (tx.change > 0) h += T('<div class="k-srow"><span>Kembalian</span><span>') + K.rp(tx.change) + '</span></div>';
    } else {
      if (tx.orderId && tx.dpPaid > 0) h += T('<div class="k-srow"><span>DP (sudah dibayar)</span><span>') + K.rp(tx.dpPaid) + '</span></div>';
      h += '<div class="k-srow"><span>' + K.esc(tx.pay) + (tx.orderId && tx.dpPaid > 0 ? ' ' + T('(pelunasan)') : '') + '</span><span>' + K.rp(tx.cash) + '</span></div>';
      if (tx.pay === 'Tunai') h += T('<div class="k-srow"><span>Kembalian</span><span>') + K.rp(tx.change) + '</span></div>';
    }
    h += '<hr><div class="k-c">' + K.esc(s.foot || T('Terima kasih!')) + '</div></div></div>';
    h += '<div class="k-btn-row"><button class="k-btn k-sec" onclick="Kasir.shareStruk()">' + KIcon.i('share', 16) + T('Bagikan Struk') + '</button>' +
      '<button class="k-btn k-sec" onclick="Printer.printStruk(Kasir.lastTx)">' + KIcon.i('printer', 16) + T('Cetak') + '</button>' +
      (curBiz === 'bangunan' ? '<button class="k-btn k-sec" onclick="Kasir.printSuratJalan()">' + KIcon.i('truck', 16) + T('Surat Jalan') + '</button>' : '') +
      ((curBiz === 'pedagang' || curBiz === 'campuran') ? '<button class="k-btn k-sec" onclick="Kasir.printKitchen()">' + KIcon.i('utensils', 15) + T('Dapur') + '</button>' : '') +
      '<button class="k-btn k-pri" onclick="Kasir.baru()">' + KIcon.i('plus', 16) + T('Transaksi Baru') + '</button></div>';
    return h;
  },
  shareStruk: function () {
    if (!this.lastTx) return;
    UI.shareText(T('Struk #') + K.pad(this.lastTx.no, 4), this.receiptText(this.lastTx));
  },
  baru: function () { this.mode = 'kasir'; this.lastTx = null; App.rerender(); },

  /* ---------- daftar tagihan (belum dibayar): dua versi bon ---------- */
  tagihanHtml: function () {
    var tab = this.billTab();
    var meja = this.billList('kunjungan');
    var tempo = this.billList('tempo');
    var h = '<div class="k-seg" style="margin-bottom:10px">' +
      '<button class="' + (tab === 'meja' ? 'k-on' : '') + '" onclick="Kasir.setBillTab(\'meja\')">' + KIcon.i('table', 15) + T('Bon Meja') + (meja.length ? ' (' + meja.length + ')' : '') + '</button>' +
      '<button class="' + (tab === 'tempo' ? 'k-on' : '') + '" onclick="Kasir.setBillTab(\'tempo\')">' + KIcon.i('hourglass', 15) + T('Piutang Bertempo') + (tempo.length ? ' (' + tempo.length + ')' : '') + '</button></div>';
    return h + (tab === 'meja' ? this.bonMejaHtml(meja) : this.bonTempoHtml(tempo));
  },

  /* urutan nomor meja: angka menaik dulu, lalu teks A–Z */
  _tableCmp: function (a, b) {
    a = String(a == null ? '' : a); b = String(b == null ? '' : b);
    var na = parseFloat(a), nb = parseFloat(b);
    var aNum = a.trim() !== '' && !isNaN(na), bNum = b.trim() !== '' && !isNaN(nb);
    if (aNum && bNum) return na - nb;
    if (aNum) return -1;
    if (bNum) return 1;
    return a < b ? -1 : (a > b ? 1 : 0);
  },

  /* Label identitas Bon Meja apa adanya:
     meja + nama → "Meja 5 — Budi"; meja saja → "Meja 5"; nama saja → "a.n. Budi". */
  billLabel: function (t) {
    if (t.table && t.customer) return T('Meja ') + t.table + ' — ' + t.customer;
    if (t.table) return T('Meja ') + t.table;
    if (t.customer) return T('a.n. ') + t.customer;
    return T('Tanpa nama');
  },
  billSearch: function (v) {
    this._billQ = v;
    var el = document.getElementById('kBillList');
    if (el) el.innerHTML = this.bonMejaListHtml(this.billList('kunjungan'));
  },

  /* Bon Meja: tab kunjungan yang masih TERBUKA. Urutan: bernomor meja (angka menaik,
     dikelompokkan per meja) dulu, lalu tab atas-nama saja. Tanpa jatuh tempo &
     tanpa pengingat — ditutup lewat "Bayar & Tutup". */
  bonMejaHtml: function (list) {
    var MAG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>';
    var h = '<div class="k-swrap" style="margin-bottom:10px"><span class="k-sicon">' + MAG + '</span>' +
      '<input class="k-search" id="kBillQ" placeholder="' + T('Cari meja / nama') + '" value="' + K.esc(this._billQ || '') + '" oninput="Kasir.billSearch(this.value)"></div>';
    return h + '<div id="kBillList">' + this.bonMejaListHtml(list) + '</div>';
  },
  bonMejaListHtml: function (list) {
    var self = this;
    if (!list.length) return UI.empty('table', T('Belum ada Bon Meja terbuka'), T('Pelanggan yang pesan dulu dan bayar pas mau pulang muncul di sini, terurut per meja.'), '');
    var q = (this._billQ || '').trim().toLowerCase();
    var view = list;
    if (q) {
      view = list.filter(function (t) {
        return self.billLabel(t).toLowerCase().indexOf(q) >= 0 ||
          String(t.customer || '').toLowerCase().indexOf(q) >= 0 ||
          String(t.table || '').toLowerCase().indexOf(q) >= 0;
      });
      if (!view.length) return UI.empty('search', T('Tidak ada tab yang cocok'), T('Coba kata kunci lain — cari dari nomor meja atau nama pelanggan.'), '');
    }
    var tot = 0, i;
    for (i = 0; i < list.length; i++) tot += self.remainingOf(list[i]);
    var h = '<div class="k-card" style="margin-bottom:10px;border-color:var(--gold)">' +
      '<div class="k-row"><div><b class="k-page-h">' + KIcon.i('table', 16) + T('Total tab terbuka') + '</b><div class="k-small k-muted">' + list.length + ' ' + T('tab belum ditutup') + '</div></div>' +
      '<div class="k-money">' + K.rp(tot) + '</div></div></div>';
    var cardHtml = function (t) {
      var sisaT = self.remainingOf(t);
      return '<div class="k-card" style="margin-bottom:8px;border-color:var(--gold)"><div class="k-row">' +
        '<div style="flex:1;cursor:pointer" onclick="Kasir.detail(\'' + K.escQ(t.id) + '\')">' +
        '<b>' + K.esc(self.billLabel(t)) + '</b>' +
        '<div class="k-small k-muted">#' + K.pad(t.no, 4) + ' • ' + K.fmtTime(t.at) + ' • ' + self.itemsSummary(t) + (t.disc > 0 ? T(' • disc ') + K.rp(t.disc) : '') + '</div>' +
        (t.paidSoFar > 0 ? '<div class="k-small" style="color:var(--green)">' + T('Dicicil ') + K.rp(t.paidSoFar) + ' • ' + T('sisa ') + K.rp(sisaT) + '</div>' : '') +
        '</div>' +
        '<div style="text-align:right"><div class="k-money">' + K.rp(sisaT) + '</div>' +
        '<button class="k-btn k-pri" style="margin-top:6px;padding:8px 16px;font-size:14px" onclick="event.stopPropagation();Kasir.bayarTagihan(\'' + K.escQ(t.id) + '\')">' + KIcon.i('banknote', 15) + T('Bayar & Tutup') + '</button>' +
        '<div style="margin-top:6px;display:flex;gap:4px;justify-content:flex-end;flex-wrap:wrap">' +
        '<button class="k-btn k-sec" style="padding:6px 10px;font-size:12.5px" onclick="event.stopPropagation();Kasir.tambahPesanan(\'' + K.escQ(t.id) + '\')">' + KIcon.i('plus', 13) + T('Tambah') + '</button>' +
        '<button class="k-btn k-sec" style="padding:6px 10px;font-size:12.5px" onclick="event.stopPropagation();Kasir.moveTableSheet(\'' + K.escQ(t.id) + '\')">' + KIcon.i('table', 13) + T('Pindah') + '</button>' +
        (t.items && t.items.length > 1 ? '<button class="k-btn k-sec" style="padding:6px 10px;font-size:12.5px" onclick="event.stopPropagation();Kasir.splitBillSheet(\'' + K.escQ(t.id) + '\')">' + KIcon.i('split', 13) + T('Pisah') + '</button>' : '') +
        (list.length > 1 ? '<button class="k-btn k-sec" style="padding:6px 10px;font-size:12.5px" onclick="event.stopPropagation();Kasir.mergeBillsSheet(\'' + K.escQ(t.id) + '\')">' + KIcon.i('merge', 13) + T('Gabung') + '</button>' : '') +
        '</div></div></div></div>';
    };
    /* 1) tab bernomor meja: urut angka, header per meja */
    var withTable = view.filter(function (t) { return !!t.table; })
      .sort(function (a, b) { return self._tableCmp(a.table, b.table) || (a.at - b.at); });
    var lastTable = null;
    for (i = 0; i < withTable.length; i++) {
      var t = withTable[i];
      if (t.table !== lastTable) {
        lastTable = t.table;
        var sub = 0, cnt = 0;
        for (var k = 0; k < withTable.length; k++) if (withTable[k].table === t.table) { sub += withTable[k].total; cnt++; }
        h += '<div class="k-proj-head">' + KIcon.i('table', 15) + T('Meja ') + K.esc(t.table) + ' — ' + cnt + ' tab • ' + K.rp(sub) + '</div>';
      }
      h += cardHtml(t);
    }
    /* 2) tab atas-nama saja: sesudah semua meja, header pemisah jelas */
    var byName = view.filter(function (t) { return !t.table; })
      .sort(function (a, b) {
        var an = String(a.customer || '').toLowerCase(), bn = String(b.customer || '').toLowerCase();
        return an < bn ? -1 : (an > bn ? 1 : (a.at - b.at));
      });
    if (byName.length) {
      var subN = 0;
      for (i = 0; i < byName.length; i++) subN += byName[i].total;
      h += '<div class="k-proj-head">' + KIcon.i('user', 15) + T('Atas nama') + ' — ' + byName.length + ' tab • ' + K.rp(subN) + '</div>';
      for (i = 0; i < byName.length; i++) h += cardHtml(byName[i]);
    }
    return h;
  },

  /* Piutang Bertempo: perilaku versi lama persis (per hari; Bangunan per proyek + tempo) */
  bonTempoHtml: function (list) {
    if (!list.length) return UI.empty('hourglass', T('Tidak ada tagihan'), T('Transaksi "Belum Dibayar" muncul di sini. Cocok untuk pelanggan yang pesan dulu, bayar belakangan.'), '');
    var bang = (typeof BizMode !== 'undefined' && BizMode.id() === 'bangunan');
    var self = this;
    var totT = 0;
    for (var txi = 0; txi < list.length; txi++) totT += self.remainingOf(list[txi]);
    var h = '<div class="k-card" style="margin-bottom:10px;border-color:var(--gold)">' +
      '<div class="k-row"><div><b class="k-page-h">' + KIcon.i('hourglass', 16) + T('Total belum bayar') + '</b><div class="k-small k-muted">' + list.length + T(' tagihan belum dibayar') + '</div></div>' +
      '<div class="k-money">' + K.rp(totT) + '</div></div></div>';
    var rowHtml = function (t) {
      var di = bang ? self.dueInfo(t) : null;
      var diCol = di ? (di.k === 'late' ? 'var(--red)' : (di.k === 'ok' ? 'var(--muted)' : '#B7791F')) : '';
      var sisaT = self.remainingOf(t);
      return '<div class="k-card" style="margin-bottom:8px;border-color:var(--gold)"><div class="k-row">' +
        '<div style="flex:1;cursor:pointer" onclick="Kasir.detail(\'' + K.escQ(t.id) + '\')">' +
        '<b>#' + K.pad(t.no, 4) + '</b> <span class="k-tag">' + (t.customer ? K.esc(t.customer) : T('Tanpa nama')) + '</span>' +
        '<div class="k-small k-muted">' + K.fmtTime(t.at) + ' • ' + self.itemsSummary(t) + (t.disc > 0 ? T(' • disc ') + K.rp(t.disc) : '') + '</div>' +
        (t.paidSoFar > 0 ? '<div class="k-small" style="color:var(--green)">' + T('Sudah dicicil ') + K.rp(t.paidSoFar) + ' / ' + K.rp(t.total) + '</div>' : '') +
        (di ? '<div class="k-small k-page-h" style="font-weight:700;color:' + diCol + '">' + KIcon.i('clock', 13) + di.label + '</div>' : '') +
        '</div>' +
        '<div style="text-align:right"><div class="k-money">' + K.rp(sisaT) + '</div>' +
        '<button class="k-btn k-pri" style="margin-top:6px;padding:8px 16px;font-size:14px" onclick="event.stopPropagation();Kasir.bayarTagihan(\'' + K.escQ(t.id) + '\')">' + KIcon.i('banknote', 15) + T('Bayar / Cicil') + '</button>' +
        '<div style="margin-top:6px"><button class="k-btn k-sec" style="padding:6px 12px;font-size:13px" onclick="event.stopPropagation();Kasir.tambahPesanan(\'' + K.escQ(t.id) + '\')">' + KIcon.i('plus', 14) + T('Tambah') + '</button>' +
        (bang ? ' <button class="k-btn k-sec" style="padding:6px 12px;font-size:13px" onclick="event.stopPropagation();Kasir.projSheet(\'' + K.escQ(t.id) + '\')">' + KIcon.i('folder', 14) + T('Proyek') + '</button>' : '') +
        '</div></div></div>';
    };
    if (!bang) {
      var lastDay = '';
      for (var i = 0; i < list.length; i++) {
        var t = list[i];
        var day = K.fmtDate(t.at);
        if (day !== lastDay) { h += '<div class="k-small k-muted" style="margin:12px 2px 4px;font-weight:700">' + day + '</div>'; lastDay = day; }
        h += rowHtml(t);
      }
      return h;
    }
    /* Mode Bangunan: kelompok per proyek — yang terlambat tempo tampil paling atas */
    var groups = {}, order = [];
    for (var gi = 0; gi < list.length; gi++) {
      var g = list[gi].project || '';
      if (!groups[g]) { groups[g] = []; order.push(g); }
      groups[g].push(list[gi]);
    }
    var rank = function (gname) {
      if (gname === '') return 4;
      var worst = 3;
      for (var x = 0; x < groups[gname].length; x++) {
        var di = self.dueInfo(groups[gname][x]);
        if (!di) continue;
        var r = di.k === 'late' ? 0 : (di.k === 'ok' ? 2 : 1);
        if (r < worst) worst = r;
      }
      return worst;
    };
    order.sort(function (a, b) { return rank(a) - rank(b); });
    for (var oi = 0; oi < order.length; oi++) {
      var gn = order[oi], gt = 0, gDue = null;
      for (var gj = 0; gj < groups[gn].length; gj++) {
        gt += self.remainingOf(groups[gn][gj]);
        var gd = self.dueInfo(groups[gn][gj]);
        if (gd && (!gDue || gd.k === 'late')) gDue = gd;
      }
      h += '<div class="k-proj-head">' + KIcon.i('folder', 15) + (gn ? K.esc(gn) : T('Tanpa proyek')) +
        ' — ' + T('sisa') + ' ' + K.rp(gt) + (gDue ? ' • ' + KIcon.i('clock', 13) + gDue.label : '') + '</div>';
      for (var gk = 0; gk < groups[gn].length; gk++) h += rowHtml(groups[gn][gk]);
    }
    return h;
  },

  /* atur nama proyek + tempo pada tagihan yang sudah ada (Mode Bangunan) */
  projSheet: function (id) {
    var tx = this.txById(id);
    if (!tx || !this.isUnpaid(tx)) return;
    var h = '<h3 class="k-sheet-t">' + KIcon.i('folder', 18) + T('Bon Proyek #') + K.pad(tx.no, 4) + '</h3>' +
      '<div class="k-fld"><label>' + T('Nama proyek') + '</label>' +
      '<input class="k-in" id="pProj" value="' + K.esc(tx.project || '') + '" placeholder="' + T('cth: Renovasi Pak Haji') + '"></div>' +
      '<div class="k-fld"><label>' + T('Jatuh tempo / tempo') + '</label>' +
      '<input class="k-in" id="pDue" type="date" value="' + K.esc(tx.dueDate || '') + '"></div>' +
      T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">Batal</button>') +
      '<button class="k-btn k-pri" onclick="Kasir.projSave(\'' + K.escQ(tx.id) + '\')">' + T('Simpan') + '</button></div>';
    UI.openSheet(h);
  },
  projSave: function (id) {
    var tx = this.txById(id);
    if (!tx) return;
    var pe = document.getElementById('pProj'), de = document.getElementById('pDue');
    if (pe) tx.project = pe.value.trim();
    if (de) tx.dueDate = de.value || '';
    tx.updatedAt = Date.now();
    KDB.save();
    UI.closeSheet();
    UI.toast(T('Bon proyek tersimpan'));
    App.rerender();
  },

  /* ---------- pelunasan tagihan ---------- */
  bayarTagihan: function (id) {
    var tx = this.txById(id);
    if (!tx || !this.isUnpaid(tx)) return;
    this._payTagId = id;
    this._payTagMethod = 'Tunai';
    this.bayarTagihanRender();
  },
  payBtnTag: function (name, icon) {
    return '<button class="k-pay' + (this._payTagMethod === name ? ' k-on' : '') +
      '" onclick="Kasir.setPayTag(\'' + name + '\')"><span class="k-pe">' + KIcon.get(icon, 20) + '</span>' + I18N.payName(name) + '</button>';
  },
  setPayTag: function (name) {
    this._payTagMethod = name;
    this.bayarTagihanRender();
  },
  bayarTagihanRender: function () {
    var tx = this.txById(this._payTagId);
    if (!tx || !this.isUnpaid(tx)) { UI.closeSheet(); return; }
    var sisa = this.remainingOf(tx);
    var h = '<h3 class="k-sheet-t">' + KIcon.i('banknote', 18) + T('Bayar Tagihan #') + K.pad(tx.no, 4) + '</h3>';
    h += '<div class="k-small k-muted" style="margin-bottom:10px">' +
      (tx.customer ? K.esc(tx.customer) + ' • ' : '') + K.fmtDateTime(tx.at) +
      (tx.paidSoFar > 0 ? '<br>' + T('Total ') + K.rp(tx.total) + ' • ' + T('Sudah dicicil ') + K.rp(tx.paidSoFar) : '') + '</div>';
    h += '<div class="k-fld"><label>' + T('Nominal dibayar (ubah lebih kecil untuk cicilan / termin)') + '</label>' +
      '<input class="k-in" id="kTagPayAmt" type="number" inputmode="numeric" value="' + sisa + '"></div>';
    h += T('<div class="k-fld"><label>Metode pembayaran</label><div class="k-paygrid">') +
      this.payBtnTag('Tunai', 'banknote') + this.payBtnTag('QRIS', 'qr') +
      this.payBtnTag('Transfer', 'bank') + this.payBtnTag('E-Wallet', 'wallet') + '</div></div>';
    h += '<div id="kTagCashBox" style="display:' + (this._payTagMethod === 'Tunai' ? 'block' : 'none') + '">' +
      T('<div class="k-fld"><label>Uang diterima</label>') +
      '<input class="k-in" id="kTagCash" type="number" inputmode="numeric" placeholder="' + sisa + '">' +
      '<div class="k-cashgrid">' +
      '<button type="button" class="k-cash k-cash-exact" onclick="Kasir.setTagCash(' + sisa + ')">' + T('Uang pas') + '</button>' +
      '<button type="button" class="k-cash" onclick="Kasir.setTagCash(10000)">10rb</button>' +
      '<button type="button" class="k-cash" onclick="Kasir.setTagCash(20000)">20rb</button>' +
      '<button type="button" class="k-cash" onclick="Kasir.setTagCash(50000)">50rb</button>' +
      '<button type="button" class="k-cash" onclick="Kasir.setTagCash(100000)">100rb</button>' +
      '<button type="button" class="k-cash" onclick="Kasir.setTagCash(150000)">150rb</button></div></div></div>';
    h += '<div class="k-sumbox">' + '<div class="k-total-row k-grand"><span>' + T('Sisa tagihan') + '</span><span class="k-money">' + K.rp(sisa) + '</span></div>';
    h += T('<div class="k-total-row" id="kTagChangeRow" style="display:none"><span>Kembalian</span><span class="k-money" id="kTagChangeView" style="color:var(--green)">Rp0</span></div></div>');
    h += T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">Batal</button>') +
      '<button class="k-btn k-pri" onclick="Kasir.confirmBayarTagihan()">' + KIcon.i('check', 16) + T('Konfirmasi Bayar') + '</button></div>';
    UI.openSheet(h);
    var self = this;
    var kc = document.getElementById('kTagCash');
    if (kc) kc.oninput = function () { self.recalcTagihan(); };
    var ka = document.getElementById('kTagPayAmt');
    if (ka) ka.oninput = function () { self.recalcTagihan(); };
  },
  setTagCash: function (v) {
    var el = document.getElementById('kTagCash');
    if (el) { el.value = v; this.recalcTagihan(); }
  },

  /* stok tersedia; dlm mode edit termasuk qty tagihan yg akan dikembalikan saat simpan */
  availStock: function (id) {
    var m = KDB.menuById(id);
    if (!m) return 0;
    var s = m.stock;
    if (this._editingTagId) {
      var tx = this.txById(this._editingTagId);
      if (tx) for (var i = 0; i < tx.items.length; i++)
        if (tx.items[i].id === id) s = Math.round((s + (tx.items[i].baseQty != null ? tx.items[i].baseQty : tx.items[i].qty)) * 1000) / 1000;
    }
    return s;
  },

  /* ---------- tambah pesanan ke tagihan (mode edit) ---------- */
  tambahPesanan: function (id) {
    var tx = this.txById(id);
    if (!tx || !this.isUnpaid(tx)) return;
    var self = this;
    var mulai = function () { self._mulaiEdit(id); };
    if (Object.keys(this.cart).length && !this._editingTagId) {
      UI.confirm(T('Keranjang ada isinya — ganti dengan item tagihan ini?'), T('Ganti'), function () { mulai(); });
    } else mulai();
  },
  _mulaiEdit: function (id) {
    var tx = this.txById(id);
    if (!tx || !this.isUnpaid(tx)) return;
    this.cart = {};
    this.cartUnit = {};
    this.cartNote = {};
    this._noteOpen = {};
    this.cartPrice = {};
    this._editOrphans = [];
    for (var i = 0; i < tx.items.length; i++) {
      var it = tx.items[i];
      var im = KDB.menuById(it.id);
      if (!im) {
        /* M2 (audit 30 Okt 2026): item yang menunya terhapus TIDAK hilang
           diam-diam — diteruskan apa adanya (nama/harga snapshot) dan
           tetap tampil + terhitung selama edit. */
        this._editOrphans.push(it);
        continue;
      }
      this.cart[it.id] = (this.cart[it.id] || 0) + (it.baseQty != null ? it.baseQty : it.qty);
      /* M1: bekukan harga/modal/nama snapshot item tx — edit tidak boleh
         menilai ulang dengan harga menu terkini. Item BARU yang ditambah
         saat edit tidak punya snapshot -> harga menu saat itu. */
      if (!this.cartPrice[it.id]) {
        this.cartPrice[it.id] = { price: it.price || 0, cost: it.cost || 0, name: it.name || im.name, ws: it.ws ? 1 : 0 };
      }
      if (this.unitDef(im, it.unit)) this.cartUnit[it.id] = it.unit; // pulihkan satuan pilihan pembeli
      if (it.note) this.cartNote[it.id] = this.cartNote[it.id] ? this.cartNote[it.id] + ', ' + it.note : it.note;
    }
    this._editingTagId = id;
    this.payMethod = 'Belum Dibayar';
    this.mode = 'kasir';
    this.renderCartBar();
    App.rerender();
    UI.toast(T('Tambah pesanan #') + K.pad(tx.no, 4) + T(' — pilih menu, lalu simpan di keranjang') +
      (this._editOrphans.length ? ' • ' + this._editOrphans.length + T(' item menunya sudah dihapus — tetap dihitung') : ''));
  },
  cancelEdit: function () {
    this.cart = {};
    this.cartUnit = {};
    this.cartNote = {};
    this._noteOpen = {};
    this.cartPrice = {};
    this._editOrphans = [];
    this._editingTagId = null;
    this.closeCartUi();
    this.renderCartBar();
  },
  saveEdit: function () {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var tx = this.txById(this._editingTagId);
    if (!tx || !this.isUnpaid(tx)) { this._editingTagId = null; this.closeCartUi(); return; }
    var c = this.calc();
    var ids = Object.keys(this.cart);
    if (!ids.length && !this._editOrphans.length) { UI.toast(T('Keranjang kosong')); return; }
    /* M4: qty tidak valid ditolak SEBELUM stok lama dikembalikan */
    for (var v = 0; v < ids.length; v++) {
      if (!(this.cart[ids[v]] > 0)) { UI.toast(T('Jumlah item tidak valid — perubahan dibatalkan')); return; }
    }
    // stok item lama akan dikembalikan dulu → ketersediaan termasuk itu
    var kurang = [];
    for (var j = 0; j < ids.length; j++) {
      var mm = KDB.menuById(ids[j]);
      if (mm && mm.track && this.cart[ids[j]] > this.availStock(ids[j]))
        kurang.push(mm.name + ' (sisa ' + this.availStock(ids[j]) + ')');
    }
    if (kurang.length) { UI.toast(T('Stok kurang: ') + kurang.join(', ')); return; }
    // 1. kembalikan stok item lama (satuan DASAR)
    for (var k = 0; k < tx.items.length; k++) {
      var io = tx.items[k];
      var mo = KDB.menuById(io.id);
      if (mo && mo.track) {
        var iob = (io.baseQty != null ? io.baseQty : io.qty);
        mo.stock = Math.round((mo.stock + iob) * 1000) / 1000;
        KDB.addStockLog(mo.id, mo.name, 'in', iob, mo.stock, 'Edit tagihan #' + K.pad(tx.no, 4));
      }
    }
    // 2. susun item baru + kurangi stok (seperti pay, termasuk konversi satuan)
    var items = [];
    for (var n = 0; n < ids.length; n++) {
      var m2 = KDB.menuById(ids[n]);
      if (!m2) continue;
      var qB = this.cart[ids[n]];
      var kgu = K.isKg(m2);
      var unE = this.cartUnit[ids[n]];
      var udE = unE ? this.unitDef(m2, unE) : null;
      var qD = udE ? this.dispQty(m2, qB) : qB;
      if (kgu) { qB = Math.round(qB * 1000) / 1000; qD = Math.round(qD * 1000) / 1000; }
      /* M1: item lama memakai harga/modal/nama SNAPSHOT; item baru
         (tanpa snapshot) memakai harga menu saat ini. */
      var snE = this.cartPrice[ids[n]];
      items.push({ id: m2.id, name: snE ? snE.name : m2.name, price: Math.max(0, this.linePrice(m2, qB)),
        cost: snE ? (snE.cost || 0) : (m2.cost || 0), qty: qD, baseQty: qB,
        unit: udE ? unE : (kgu ? 'kg' : (m2.unit && m2.unit !== 'pcs' ? m2.unit : 'pcs')),
        ws: snE ? (snE.ws ? 1 : 0) : (udE ? 0 : (this.isWholesale(m2, qB) ? 1 : 0)), note: (this.cartNote[ids[n]] || '').trim() });
      if (m2.track) {
        m2.stock = Math.round((m2.stock - qB) * 1000) / 1000;
        KDB.addStockLog(m2.id, m2.name, 'out', qB, m2.stock, 'Edit tagihan #' + K.pad(tx.no, 4));
      }
    }
    /* M2: item yatim diteruskan apa adanya ke tagihan hasil edit */
    for (var o2 = 0; o2 < this._editOrphans.length; o2++) items.push(this._editOrphans[o2]);
    /* M5: total dari item terbulatkan (sama seperti pay) */
    var subE = 0;
    for (var s3 = 0; s3 < items.length; s3++) subE += Math.round((items[s3].price || 0) * (items[s3].qty || 0));
    var discE = c.discType === 'pct' ? Math.round(subE * Math.min(c.discRaw, 100) / 100) : Math.min(c.discRaw, subE);
    tx.items = items;
    tx.sub = subE;
    tx.disc = discE;
    tx.total = subE - discE;
    tx.updatedAt = Date.now();
    var noteEl = document.getElementById('kNote');
    if (noteEl) tx.note = noteEl.value.trim();
    var custEl = document.getElementById('kCust');
    if (custEl) tx.customer = custEl.value.trim();
    var projEl = document.getElementById('kProj');
    if (projEl) tx.project = projEl.value.trim();
    var dueEl = document.getElementById('kDue');
    if (dueEl) tx.dueDate = dueEl.value || '';
    var shipEl = document.getElementById('kShip');
    if (shipEl) {
      tx.shipping = Math.max(0, K.num(shipEl.value));
      tx.total = Math.max(0, subE - discE + (tx.service || 0) + (tx.tax || 0) + tx.shipping);
    }
    KDB.save();
    this.cart = {};
    this.cartUnit = {};
    this.cartVar = {};
    this.cartNote = {};
    this._noteOpen = {};
    this.cartPrice = {};
    this._editOrphans = [];
    this._editingTagId = null;
    this.lastTx = tx;
    this.closeCartUi();
    this.mode = 'struk';
    App.rerender();
    UI.toast(T('Tagihan #') + K.pad(tx.no, 4) + T(' diperbarui'));
  },

  recalcTagihan: function () {
    var tx = this.txById(this._payTagId);
    if (!tx) return;
    var sisa = this.remainingOf(tx);
    var amtEl = document.getElementById('kTagPayAmt');
    var payAmt = amtEl ? Math.min(sisa, Math.max(0, K.num(amtEl.value))) : sisa;
    var cash = K.num(document.getElementById('kTagCash') ? document.getElementById('kTagCash').value : 0);
    var cr = document.getElementById('kTagChangeRow');
    if (cr) {
      if (this._payTagMethod === 'Tunai' && cash > 0) {
        cr.style.display = 'flex';
        document.getElementById('kTagChangeView').textContent = K.rp(Math.max(cash - payAmt, 0));
      } else cr.style.display = 'none';
    }
  },
  confirmBayarTagihan: function () {
    if (typeof Perm !== 'undefined' && !Perm.guard('kasir')) return;
    var tx = this.txById(this._payTagId);
    if (!tx || !this.isUnpaid(tx)) return;
    var method = this._payTagMethod || 'Tunai';
    var sisa = this.remainingOf(tx);
    var amtEl = document.getElementById('kTagPayAmt');
    var payAmt = amtEl && amtEl.value !== '' ? Math.min(sisa, Math.max(0, K.num(amtEl.value))) : sisa;
    if (!(payAmt > 0)) { UI.toast(T('Isi nominal bayar dulu')); return; }
    var cash = K.num(document.getElementById('kTagCash') ? document.getElementById('kTagCash').value : 0);
    if (method === 'Tunai' && cash < payAmt) { UI.toast(T('Uang kurang ') + K.rp(payAmt - cash)); return; }
    if (!Array.isArray(tx.payments)) tx.payments = [];
    var isPartial = payAmt < sisa;
    if (isPartial || tx.payments.length > 0) {
      tx.payments.push({ at: Date.now(), amount: payAmt, method: method });
    }
    tx.paidSoFar = Math.min(tx.total, (tx.paidSoFar || 0) + payAmt);
    tx.updatedAt = Date.now();
    if (isPartial) {
      KDB.save();
      this._payTagId = null;
      UI.closeSheet();
      UI.toast(T('Cicilan ') + K.rp(payAmt) + T(' dicatat • sisa ') + K.rp(this.remainingOf(tx)));
      App.rerender();
      return;
    }
    tx.status = 'paid';
    tx.pay = method;
    tx.paidAt = Date.now();
    tx.cash = method === 'Tunai' ? cash : payAmt;
    tx.change = method === 'Tunai' ? Math.max(cash - payAmt, 0) : 0;
    if (tx.payments.length > 1) {
      tx.splits = tx.payments.map(function (p) { return { method: p.method, amount: p.amount }; });
    }
    KDB.save();
    this._payTagId = null;
    UI.closeSheet();
    UI.toast(T('Tagihan #') + K.pad(tx.no, 4) + T(' lunas'));
    App.rerender();
  },

  /* ---------- pindah meja, gabung bon & pisah tagihan (Bon Meja F&B) ---------- */
  moveTableSheet: function (id) {
    var tx = this.txById(id);
    if (!tx || !this.isUnpaid(tx)) return;
    var h = '<h3 class="k-sheet-t">' + KIcon.i('table', 18) + T('Pindah Meja') + ' #' + K.pad(tx.no, 4) + '</h3>' +
      '<div class="k-fld"><label>' + T('Nomor meja baru') + '</label><input class="k-in" id="mvTbl" value="' + K.esc(tx.table || '') + '" placeholder="cth: 5"></div>' +
      '<div class="k-fld"><label>' + T('Nama pelanggan (opsional)') + '</label><input class="k-in" id="mvCust" value="' + K.esc(tx.customer || '') + '"></div>' +
      '<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button>' +
      '<button class="k-btn k-pri" onclick="Kasir.moveTableSave(\'' + K.escQ(tx.id) + '\')">' + T('Simpan') + '</button></div>';
    UI.openSheet(h);
  },
  moveTableSave: function (id) {
    var tx = this.txById(id);
    if (!tx || !this.isUnpaid(tx)) return;
    var t = (document.getElementById('mvTbl').value || '').trim();
    var c = (document.getElementById('mvCust').value || '').trim();
    if (!t && !c) { UI.toast(T('Isi nomor meja atau nama pelanggan')); return; }
    tx.table = t; tx.customer = c; tx.updatedAt = Date.now();
    KDB.save(); UI.closeSheet(); UI.toast(T('Meja diperbarui')); App.rerender();
  },

  mergeBillsSheet: function (srcId) {
    var src = this.txById(srcId);
    if (!src || !this.isUnpaid(src)) return;
    var others = this.billList('kunjungan').filter(function (x) { return x.id !== srcId; });
    if (!others.length) { UI.toast(T('Tidak ada bon meja lain untuk digabung')); return; }
    var h = '<h3 class="k-sheet-t">' + KIcon.i('merge', 18) + T('Gabung Bon') + ' #' + K.pad(src.no, 4) + '</h3>' +
      '<div class="k-small k-muted" style="margin-bottom:10px">' + T('Pilih bon tujuan — seluruh item dari ') + K.esc(this.billLabel(src)) + T(' akan dipindahkan ke bon tujuan:') + '</div>';
    for (var i = 0; i < others.length; i++) {
      var o = others[i];
      h += '<button class="k-btn k-sec" style="margin-bottom:8px;justify-content:space-between" onclick="Kasir.doMergeBills(\'' + K.escQ(src.id) + '\',\'' + K.escQ(o.id) + '\')">' +
        '<span><b>' + K.esc(this.billLabel(o)) + '</b> (#' + K.pad(o.no, 4) + ')</span><span class="k-money">' + K.rp(o.total) + '</span></button>';
    }
    h += '<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button></div>';
    UI.openSheet(h);
  },
  doMergeBills: function (srcId, dstId) {
    var src = this.txById(srcId), dst = this.txById(dstId);
    if (!src || !dst || !this.isUnpaid(src) || !this.isUnpaid(dst) || src.id === dst.id) return;
    for (var i = 0; i < src.items.length; i++) dst.items.push(src.items[i]);
    dst.sub = (dst.sub || 0) + (src.sub || 0);
    dst.disc = (dst.disc || 0) + (src.disc || 0);
    dst.total = Math.max(0, dst.sub - dst.disc + (dst.service || 0) + (dst.tax || 0) + (dst.shipping || 0));
    dst.paidSoFar = (dst.paidSoFar || 0) + (src.paidSoFar || 0);
    dst.updatedAt = Date.now();
    src.voided = true; src.mergedInto = dst.id; src.updatedAt = Date.now();
    KDB.save(); UI.closeSheet(); UI.toast(T('Bon berhasil digabung ke ') + this.billLabel(dst)); App.rerender();
  },

  splitBillSheet: function (id) {
    var tx = this.txById(id);
    if (!tx || !this.isUnpaid(tx) || !tx.items || tx.items.length < 2) return;
    var h = '<h3 class="k-sheet-t">' + KIcon.i('split', 18) + T('Pisah Tagihan') + ' #' + K.pad(tx.no, 4) + '</h3>' +
      '<div class="k-small k-muted" style="margin-bottom:8px">' + T('Centang item yang ingin dipindahkan ke bon baru:') + '</div>';
    for (var i = 0; i < tx.items.length; i++) {
      var it = tx.items[i];
      h += '<label class="k-check" style="margin-bottom:6px"><input type="checkbox" class="k-sp-chk" value="' + i + '"> ' +
        K.esc(it.qty + 'x ' + it.name) + ' (' + K.rp(it.price * it.qty) + ')</label>';
    }
    h += '<div class="k-fld" style="margin-top:8px"><label>' + T('Nama / meja untuk bon baru') + '</label>' +
      '<input class="k-in" id="spCust" placeholder="' + T('cth: Teman Meja 3') + '" value="' + K.esc((tx.customer || tx.table || '') + ' (2)') + '"></div>' +
      '<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button>' +
      '<button class="k-btn k-pri" onclick="Kasir.doSplitBill(\'' + K.escQ(tx.id) + '\')">' + KIcon.i('split', 15) + T('Pisahkan') + '</button></div>';
    UI.openSheet(h);
  },
  doSplitBill: function (id) {
    var tx = this.txById(id);
    if (!tx || !this.isUnpaid(tx)) return;
    var chks = document.querySelectorAll('.k-sp-chk:checked');
    var idxs = [];
    for (var i = 0; i < chks.length; i++) idxs.push(parseInt(chks[i].value, 10));
    if (!idxs.length || idxs.length >= tx.items.length) { UI.toast(T('Pilih minimal 1 item dan sisakan minimal 1 item')); return; }
    var moved = [], kept = [], subM = 0, subK = 0;
    for (var j = 0; j < tx.items.length; j++) {
      var it = tx.items[j];
      if (idxs.indexOf(j) >= 0) { moved.push(it); subM += Math.round(it.price * it.qty); }
      else { kept.push(it); subK += Math.round(it.price * it.qty); }
    }
    tx.items = kept; tx.sub = subK; tx.total = Math.max(0, subK - (tx.disc || 0)); tx.updatedAt = Date.now();
    var newCust = (document.getElementById('spCust').value || '').trim();
    var newTx = {
      id: K.uid(), no: KDB.data.nextNo++, at: Date.now(), updatedAt: Date.now(), items: moved,
      cashierId: tx.cashierId || '', cashierName: tx.cashierName || '', cashierRole: tx.cashierRole || '',
      sub: subM, disc: 0, total: subM, pay: 'Belum Dibayar', cash: 0, change: 0,
      note: tx.note || '', customer: newCust || tx.customer || '', billType: tx.billType || 'kunjungan',
      table: tx.table || '', mode: tx.mode || '', status: 'unpaid', paidSoFar: 0, payments: [], voided: false
    };
    KDB.data.txs.unshift(newTx);
    KDB.save(); UI.closeSheet(); UI.toast(T('Tagihan dipisah menjadi #') + K.pad(newTx.no, 4)); App.rerender();
  },

  /* Ringkasan isi tx utk daftar: item satuan non-pcs ditampilkan dgn qty + satuannya
     (mis. "2,5 kg"), item pcs tetap dihitung sebagai "N item". */
  itemsSummary: function (t) {
    var pcs = 0, byUnit = {}, order = [];
    for (var j = 0; j < t.items.length; j++) {
      var it = t.items[j];
      var u = it.unit || 'pcs';
      if (u === 'pcs') pcs += it.qty;
      else {
        if (!(u in byUnit)) { byUnit[u] = 0; order.push(u); }
        byUnit[u] += it.qty;
      }
    }
    var parts = [];
    for (var i = 0; i < order.length; i++) parts.push(this.fmtQtyAny(byUnit[order[i]], order[i]) + ' ' + K.esc(order[i]));
    if (pcs > 0 || !parts.length) parts.push(pcs + ' item');
    return parts.join(' + ');
  },

  /* ---------- riwayat (lunas) ---------- */
  riwayatHtml: function () {
    var txs = KDB.data.txs.filter(function (t) { return !t.voided && t.status !== 'unpaid'; });
    var h = '';
    if (!txs.length) return UI.empty('clock', T('Belum ada transaksi'), T('Transaksi yang sudah dibayar muncul di sini.'), '');
    var lastDay = '';
    for (var i = 0; i < txs.length; i++) {
      var t = txs[i];
      var day = K.fmtDate(t.at);
      if (day !== lastDay) { h += '<div class="k-small k-muted" style="margin:12px 2px 4px;font-weight:700">' + day + '</div>'; lastDay = day; }
      h += T('<div class="k-card" style="margin-bottom:8px;cursor:pointer" onclick="Kasir.detail(\'') + K.escQ(t.id) + '\')">' +
        '<div class="k-row"><div><b>#' + K.pad(t.no, 4) + '</b> <span class="k-tag">' + K.esc(t.pay) + '</span>' +
        (t.note ? ' <span class="k-small k-muted">' + K.esc(t.note) + '</span>' : '') +
        '<div class="k-small k-muted">' + K.fmtTime(t.at) + ' • ' + this.itemsSummary(t) + (t.disc > 0 ? T(' • disc ') + K.rp(t.disc) : '') + '</div></div>' +
        '<div class="k-money">' + K.rp(t.total) + '</div></div></div>';
    }
    return h;
  },

  detail: function (id) {
    var tx = this.txById(id);
    if (!tx || tx.voided) return;
    var unpaid = this.isUnpaid(tx);
    var h = T('<h3 class="k-sheet-t">Transaksi #') + K.pad(tx.no, 4) + '</h3>';
    if (unpaid) h += '<div style="margin-bottom:10px"><span class="k-tag" style="background:rgba(255,213,79,.15);border:1px solid var(--gold);color:var(--gold)">' + KIcon.i('hourglass', 13) + T('BELUM DIBAYAR') + '</span></div>';
    h += '<div class="k-small k-muted" style="margin-bottom:10px">' + K.fmtDateTime(tx.at) + ' • ' + K.esc(tx.pay) +
      (tx.customer ? ' • ' + K.esc(tx.customer) : '') +
      (tx.table ? ' • ' + T('Meja ') + K.esc(tx.table) : '') +
      (tx.project ? ' • ' + T('Proyek: ') + K.esc(tx.project) : '') +
      (tx.dueDate ? ' • ' + T('Tempo: ') + this.fmtDue(tx.dueDate) : '') +
      (tx.note ? ' • ' + K.esc(tx.note) : '') + '</div>';
    for (var j = 0; j < tx.items.length; j++) {
      var it = tx.items[j];
      var dkg = it.unit === 'kg';
      var dunit = !dkg && it.unit && it.unit !== 'pcs';
      h += T('<div class="k-total-row"><span>') + (dkg ? K.fmtQty(it.qty, 'kg') + ' kg x ' : (dunit ? this.fmtQtyAny(it.qty, it.unit) + ' ' + K.esc(it.unit) + ' x ' : it.qty + 'x ')) + K.esc(it.name) + (it.ws ? ' (' + this.wsWord(tx) + ')' : '') +
        (it.note ? '<br><span class="k-snote">' + KIcon.i('note', 12) + K.esc(it.note) + '</span>' : '') + '</span><span>' + K.rp(it.price * it.qty) + '</span></div>';
    }
    h += T('<div class="k-total-row"><span>Subtotal</span><span>') + K.rp(tx.sub) + '</span></div>';
    if (tx.disc > 0) h += T('<div class="k-total-row"><span>Diskon</span><span>-') + K.rp(tx.disc) + '</span></div>';
    if (tx.service > 0) h += '<div class="k-total-row"><span>' + T('Service') + '</span><span>' + K.rp(tx.service) + '</span></div>';
    if (tx.tax > 0) h += '<div class="k-total-row"><span>' + T('Pajak') + '</span><span>' + K.rp(tx.tax) + '</span></div>';
    if (tx.shipping > 0) h += '<div class="k-total-row"><span>' + T('Ongkir') + '</span><span>' + K.rp(tx.shipping) + '</span></div>';
    h += T('<div class="k-total-row k-grand"><span>Total</span><span class="k-money">') + K.rp(tx.total) + '</span></div>';
    if (Array.isArray(tx.payments) && tx.payments.length) {
      h += '<div class="k-small k-muted" style="margin-top:8px"><b>' + T('Riwayat cicilan') + ':</b><br>' +
        tx.payments.map(function (p) { return K.fmtDateTime(p.at) + ' • ' + K.esc(I18N.payName(p.method)) + ' ' + K.rp(p.amount); }).join('<br>') + '</div>';
    }
    if (Array.isArray(tx.returns) && tx.returns.length) {
      h += '<div class="k-small" style="margin-top:8px;color:var(--red)"><b>' + T('Retur parsial') + ':</b> ' +
        tx.returns.map(function (r) { return K.rp(r.amount) + ' (' + r.items.map(function (it) { return it.qty + 'x ' + K.esc(it.name); }).join(', ') + ')'; }).join(' • ') + '</div>';
    }
    var curBiz = (typeof BizMode !== 'undefined') ? BizMode.id() : 'campuran';
    h += T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">Tutup</button>') +
      (unpaid ? '' : '<button class="k-btn k-sec" onclick="Kasir.shareOne(\'' + K.escQ(tx.id) + '\')">' + KIcon.i('share', 15) + T('Struk') + '</button>') +
      '<button class="k-btn k-sec" onclick="Printer.printStruk(Kasir.txById(\'' + K.escQ(tx.id) + '\'))">' + KIcon.i('printer', 15) + T('Cetak') + '</button>' +
      (curBiz === 'bangunan' ? '<button class="k-btn k-sec" onclick="Kasir.printSuratJalan(\'' + K.escQ(tx.id) + '\')">' + KIcon.i('truck', 15) + T('Surat Jalan') + '</button>' : '') +
      (unpaid ? '<button class="k-btn k-pri" onclick="Kasir.bayarTagihan(\'' + K.escQ(tx.id) + '\')">' + KIcon.i('banknote', 15) + T('Bayar') + '</button>' : '') + '</div>' +
      '<div class="k-btn-row">' +
      (!unpaid && !tx.orderId ? '<button class="k-btn k-sec" onclick="Kasir.returnSheet(\'' + K.escQ(tx.id) + '\')">' + KIcon.i('rotate', 15) + T('Retur Item') + '</button>' : '') +
      T('<button class="k-btn k-danger" onclick="Kasir.voidTx(\'') + K.escQ(tx.id) + T('\')">Batalkan</button></div>');
    UI.openSheet(h);
  },

  /* ---------- retur barang parsial (Ritel / Bangunan / Umum) ---------- */
  returnSheet: function (id) {
    if (typeof Perm !== 'undefined' && !Perm.guard('dashboard')) return;
    var tx = this.txById(id);
    if (!tx || tx.voided || tx.status === 'unpaid' || tx.orderId) return;
    var h = '<h3 class="k-sheet-t">' + KIcon.i('rotate', 18) + T('Retur Item') + ' #' + K.pad(tx.no, 4) + '</h3>' +
      '<div class="k-small k-muted" style="margin-bottom:10px">' + T('Isi jumlah yang dikembalikan — stok otomatis masuk kembali & total transaksi disesuaikan.') + '</div>';
    for (var i = 0; i < tx.items.length; i++) {
      var it = tx.items[i];
      if (!(it.qty > 0)) continue;
      h += '<div class="k-li"><div class="k-tx"><div class="k-t1">' + K.esc(it.name) + '</div>' +
        '<div class="k-t2">' + T('Dibeli ') + it.qty + ' × ' + K.rp(it.price) + '</div></div>' +
        '<input class="k-in k-ret-qty" data-idx="' + i + '" type="number" inputmode="decimal" min="0" max="' + it.qty + '" value="0" style="max-width:78px;text-align:center"></div>';
    }
    h += '<div class="k-btn-row" style="margin-top:12px"><button class="k-btn k-ghost" onclick="UI.closeSheet()">' + T('Batal') + '</button>' +
      '<button class="k-btn k-pri" onclick="Kasir.doReturn(\'' + K.escQ(tx.id) + '\')">' + KIcon.i('check', 16) + T('Proses Retur') + '</button></div>';
    UI.openSheet(h);
  },
  doReturn: function (id) {
    if (typeof Perm !== 'undefined' && !Perm.guard('dashboard')) return;
    var tx = this.txById(id);
    if (!tx || tx.voided || tx.status === 'unpaid') return;
    var inps = document.querySelectorAll('.k-ret-qty');
    var retItems = [], refund = 0;
    for (var i = 0; i < inps.length; i++) {
      var idx = parseInt(inps[i].getAttribute('data-idx'), 10);
      var rq = Math.max(0, K.numDec(inps[i].value));
      var it = tx.items[idx];
      if (!it || !(rq > 0)) continue;
      rq = Math.min(rq, it.qty);
      var ratio = it.qty > 0 ? rq / it.qty : 1;
      var retBase = Math.round(((it.baseQty != null ? it.baseQty : it.qty) * ratio) * 1000) / 1000;
      var amt = Math.round(it.price * rq);
      retItems.push({ id: it.id, name: it.name, qty: rq, baseQty: retBase, amount: amt });
      refund += amt;
      it.qty = Math.round((it.qty - rq) * 1000) / 1000;
      if (it.baseQty != null) it.baseQty = Math.round((it.baseQty - retBase) * 1000) / 1000;
      var m = KDB.menuById(it.id);
      if (m && m.track) {
        m.stock = Math.round((m.stock + retBase) * 1000) / 1000;
        KDB.addStockLog(m.id, m.name, 'in', retBase, m.stock, T('Retur #') + K.pad(tx.no, 4));
      }
    }
    if (!retItems.length) { UI.toast(T('Isi minimal 1 item untuk diretur')); return; }
    if (!Array.isArray(tx.returns)) tx.returns = [];
    tx.returns.push({ at: Date.now(), items: retItems, amount: refund, method: tx.pay || 'Tunai' });
    tx.sub = Math.max(0, (tx.sub || 0) - refund);
    tx.total = Math.max(0, (tx.total || 0) - refund);
    tx.updatedAt = Date.now();
    KDB.save();
    UI.closeSheet();
    UI.toast(T('Retur berhasil — pengembalian ') + K.rp(refund));
    App.rerender();
  },
  shareOne: function (id) {
    var txs = KDB.data.txs;
    for (var i = 0; i < txs.length; i++) if (txs[i].id === id) {
      UI.shareText(T('Struk #') + K.pad(txs[i].no, 4), this.receiptText(txs[i]));
      return;
    }
  },
  voidTx: function (id) {
    /* S4: membatalkan transaksi = aksi administratif -> hak 'dashboard' */
    if (typeof Perm !== 'undefined' && !Perm.guard('dashboard')) return;
    var txs = KDB.data.txs, tx = null;
    for (var i = 0; i < txs.length; i++) if (txs[i].id === id) tx = txs[i];
    if (!tx || tx.voided) return;
    var self = this;
    /* D-07 (audit putaran 2): tx hasil pelunasan order BUKAN void biasa */
    var ordTx = (tx.orderId && typeof Order !== 'undefined') ? Order.byId(tx.orderId) : null;
    var confirmMsg = ordTx
      ? T('Batalkan transaksi #') + K.pad(tx.no, 4) + ' (' + K.rp(tx.total) + T(')? Pelunasan order dibatalkan: order kembali ke Selesai & bisa dilunasi ulang. Stok TIDAK dikembalikan (barang sudah dibawa pelanggan).')
      : T('Batalkan transaksi #') + K.pad(tx.no, 4) + ' (' + K.rp(tx.total) + T(')? Stok akan dikembalikan.');
    UI.confirm(confirmMsg, T('Batalkan'), function () {
      if (tx.voided) return; // cegah eksekusi ganda
      if (ordTx) {
        /* D-07: pembatalan pelunasan TERKOORDINASI — stok order dipotong
           saat order DIBUAT (bukan saat settle), jadi stok TIDAK
           dikembalikan dari tx.items. Order kembali ke 'selesai',
           txId dikosongkan, paidTotal kembali ke DP — order bisa
           dilunasi ulang (settle membuat tx deterministik baru). */
        ordTx.status = 'selesai';
        ordTx.txId = '';
        ordTx.paidTotal = ordTx.dp || 0;
        ordTx.takenAt = 0;
        ordTx.updatedAt = Date.now();
      } else {
        for (var j = 0; j < tx.items.length; j++) {
          var it = tx.items[j];
          var m = KDB.menuById(it.id);
          if (m && m.track) {
            var bq = (it.baseQty != null ? it.baseQty : it.qty); // stok kembali dalam satuan DASAR
            m.stock = Math.round((m.stock + bq) * 1000) / 1000;
            KDB.addStockLog(m.id, m.name, 'in', bq, m.stock, T('Void #') + K.pad(tx.no, 4));
          }
        }
      }
      tx.voided = true;
      tx.updatedAt = Date.now();
      KDB.save();
      UI.closeSheet();
      UI.toast(ordTx ? T('Pelunasan dibatalkan — order kembali menunggu diambil') : T('Transaksi dibatalkan, stok dikembalikan'));
      App.rerender();
    });
  }
};
