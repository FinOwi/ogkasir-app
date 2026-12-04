/* OGKasir - Cloud Backup dengan Enkripsi End-to-End (E2EE) sisi klien.
   Backend utama: Supabase (anon key = public by design, aman di client;
   tabel TANPA policy -> hanya 2 RPC di bawah yang bisa diakses anon).
   JANGAN PERNAH menanam service_role key di app.
   Fallback: server custom via settings.cloudUrl (format REST /api/backup).

   ENKRIPSI SISI KLIEN (v1 — ChaCha20 + HMAC-SHA256 Encrypt-then-MAC + PBKDF2):
   - Berjalan murni di JS (Uint8Array/Uint32Array) -> deterministik & identik
     di Android WebView (file:// tanpa crypto.subtle), browser HTTPS, & Node.
   - Pemisahan kunci (zero-knowledge): server menerima p_key hasil hash satu
     arah ('K2-' + SHA-256('OGK-CLOUD-AUTH-V1|' + key)) sehingga server tidak
     pernah menerima kode pemulihan mentah untuk akun/perangkat baru.
   - Payload dienkripsi dengan ChaCha20 (RFC 8439) memakai kunci turunan
     PBKDF2-HMAC-SHA256 (10.000 iterasi, salt acak 16 byte, nonce acak 12 byte)
     + otentikasi HMAC-SHA256 atas (header + salt + nonce + ciphertext).
   - Backward-compatible: backup lama (plaintext / p_key mentah) tetap bisa
     dipulihkan otomatis tanpa hilang data. */
var CloudCrypto = (function () {
  var K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ]);
  var W = new Uint32Array(64);

  function sha256(msg) {
    var h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a,
      h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    var len = msg.length, bitLen = len * 8;
    var padLen = ((55 - (len % 64)) + 64) % 64;
    var tot = len + 1 + padLen + 8;
    var buf = new Uint8Array(tot);
    buf.set(msg);
    buf[len] = 0x80;
    var hi = Math.floor(bitLen / 0x100000000), lo = bitLen >>> 0;
    buf[tot - 8] = hi >>> 24; buf[tot - 7] = hi >>> 16; buf[tot - 6] = hi >>> 8; buf[tot - 5] = hi;
    buf[tot - 4] = lo >>> 24; buf[tot - 3] = lo >>> 16; buf[tot - 2] = lo >>> 8; buf[tot - 1] = lo;
    for (var off = 0; off < tot; off += 64) {
      var i;
      for (i = 0; i < 16; i++) {
        W[i] = (buf[off + i * 4] << 24) | (buf[off + i * 4 + 1] << 16) | (buf[off + i * 4 + 2] << 8) | buf[off + i * 4 + 3];
      }
      for (i = 16; i < 64; i++) {
        var wa = W[i - 15], wb = W[i - 2];
        var s0 = ((wa >>> 7) | (wa << 25)) ^ ((wa >>> 18) | (wa << 14)) ^ (wa >>> 3);
        var s1 = ((wb >>> 17) | (wb << 15)) ^ ((wb >>> 19) | (wb << 13)) ^ (wb >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      var a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (i = 0; i < 64; i++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    var out = new Uint8Array(32), hs = [h0, h1, h2, h3, h4, h5, h6, h7];
    for (var j = 0; j < 8; j++) {
      out[j * 4] = hs[j] >>> 24; out[j * 4 + 1] = hs[j] >>> 16;
      out[j * 4 + 2] = hs[j] >>> 8; out[j * 4 + 3] = hs[j];
    }
    return out;
  }

  function hmac(key, msg) {
    var k = key.length > 64 ? sha256(key) : key;
    var ik = new Uint8Array(64 + msg.length), ok = new Uint8Array(96), i;
    for (i = 0; i < 64; i++) {
      var b = i < k.length ? k[i] : 0;
      ik[i] = b ^ 0x36;
      ok[i] = b ^ 0x5c;
    }
    ik.set(msg, 64);
    ok.set(sha256(ik), 64);
    return sha256(ok);
  }

  function pbkdf2(pwBytes, salt, iter, dkLen) {
    var out = new Uint8Array(dkLen), blocks = Math.ceil(dkLen / 32), b, i, j;
    for (b = 1; b <= blocks; b++) {
      var sb = new Uint8Array(salt.length + 4);
      sb.set(salt);
      sb[salt.length] = (b >>> 24) & 0xff;
      sb[salt.length + 1] = (b >>> 16) & 0xff;
      sb[salt.length + 2] = (b >>> 8) & 0xff;
      sb[salt.length + 3] = b & 0xff;
      var u = hmac(pwBytes, sb), t = new Uint8Array(u);
      for (i = 1; i < iter; i++) {
        u = hmac(pwBytes, u);
        for (j = 0; j < 32; j++) t[j] ^= u[j];
      }
      out.set(t.subarray(0, Math.min(32, dkLen - (b - 1) * 32)), (b - 1) * 32);
    }
    return out;
  }

  /* RFC 8439 ChaCha20 (256-bit key, 96-bit nonce, 32-bit counter) */
  function rotl(v, n) { return ((v << n) | (v >>> (32 - n))) >>> 0; }
  function u32le(b, o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; }
  function qr(s, a, b, c, d) {
    s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl(s[d] ^ s[a], 16);
    s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl(s[b] ^ s[c], 12);
    s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl(s[d] ^ s[a], 8);
    s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl(s[b] ^ s[c], 7);
  }
  function chacha20(key, nonce, counter, input) {
    var st = new Uint32Array(16), wk = new Uint32Array(16), out = new Uint8Array(input.length);
    st[0] = 0x61707865; st[1] = 0x3320646e; st[2] = 0x79622d32; st[3] = 0x6b206574;
    var i;
    for (i = 0; i < 8; i++) st[4 + i] = u32le(key, i * 4);
    st[12] = counter >>> 0;
    st[13] = u32le(nonce, 0); st[14] = u32le(nonce, 4); st[15] = u32le(nonce, 8);
    var blk = new Uint8Array(64);
    for (var pos = 0; pos < input.length; pos += 64) {
      wk.set(st);
      for (i = 0; i < 10; i++) {
        qr(wk, 0, 4, 8, 12); qr(wk, 1, 5, 9, 13); qr(wk, 2, 6, 10, 14); qr(wk, 3, 7, 11, 15);
        qr(wk, 0, 5, 10, 15); qr(wk, 1, 6, 11, 12); qr(wk, 2, 7, 8, 13); qr(wk, 3, 4, 9, 14);
      }
      for (i = 0; i < 16; i++) {
        var v = (wk[i] + st[i]) >>> 0;
        blk[i * 4] = v & 0xff; blk[i * 4 + 1] = (v >>> 8) & 0xff;
        blk[i * 4 + 2] = (v >>> 16) & 0xff; blk[i * 4 + 3] = (v >>> 24) & 0xff;
      }
      st[12] = (st[12] + 1) >>> 0;
      var lim = Math.min(64, input.length - pos);
      for (i = 0; i < lim; i++) out[pos + i] = input[pos + i] ^ blk[i];
    }
    return out;
  }

  function strToUtf8(s) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    var u = unescape(encodeURIComponent(s)), b = new Uint8Array(u.length);
    for (var i = 0; i < u.length; i++) b[i] = u.charCodeAt(i);
    return b;
  }
  function utf8ToStr(b) {
    if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(b);
    var s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return decodeURIComponent(escape(s));
  }
  function toB64(bytes) {
    var bin = '', i;
    for (i = 0; i < bytes.length; i += 8192) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(bytes.length, i + 8192)));
    }
    return btoa(bin);
  }
  function fromB64(s) {
    var bin = atob(s), b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  }
  function toHex(b) {
    var s = '';
    for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? '0' : '') + b[i].toString(16);
    return s;
  }
  function randBytes(n) {
    var b = new Uint8Array(n);
    try { (window.crypto || window.msCrypto).getRandomValues(b); }
    catch (e) { for (var i = 0; i < n; i++) b[i] = Math.floor(Math.random() * 256); }
    return b;
  }
  function eqConst(a, b) {
    if (a.length !== b.length) return false;
    var diff = 0;
    for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return diff === 0;
  }
  function macPayload(salt, nonce, ct) {
    var hdr = strToUtf8('OGK-ENC-V1|');
    var buf = new Uint8Array(hdr.length + salt.length + nonce.length + ct.length);
    buf.set(hdr, 0);
    buf.set(salt, hdr.length);
    buf.set(nonce, hdr.length + salt.length);
    buf.set(ct, hdr.length + salt.length + nonce.length);
    return buf;
  }

  var ITER = 10000;

  return {
    ITER: ITER,
    sha256: sha256,
    chacha20: chacha20,
    /* Token otentikasi server (satu arah) — server tidak pernah melihat kode pemulihan mentah */
    authKey: function (key) {
      return 'K2-' + toHex(sha256(strToUtf8('OGK-CLOUD-AUTH-V1|' + String(key || '').trim()))).slice(0, 32);
    },
    isEncrypted: function (v) {
      return !!(v && typeof v === 'object' && v._ogk_enc === 1 && typeof v.ct === 'string' && typeof v.mac === 'string');
    },
    encrypt: function (plainText, key, iter) {
      var it = iter || ITER;
      var salt = randBytes(16), nonce = randBytes(12);
      var dk = pbkdf2(strToUtf8(String(key || '').trim()), salt, it, 64);
      var encKey = dk.subarray(0, 32), macKey = dk.subarray(32, 64);
      var ct = chacha20(encKey, nonce, 1, strToUtf8(plainText));
      var mac = toHex(hmac(macKey, macPayload(salt, nonce, ct)));
      return {
        _ogk_enc: 1,
        alg: 'chacha20-hmac-sha256',
        iter: it,
        salt: toB64(salt),
        nonce: toB64(nonce),
        ct: toB64(ct),
        mac: mac
      };
    },
    decrypt: function (env, key) {
      if (!this.isEncrypted(env)) throw new Error('not_encrypted');
      var it = Math.max(1000, Math.min(200000, parseInt(env.iter, 10) || ITER));
      var salt = fromB64(env.salt), nonce = fromB64(env.nonce), ct = fromB64(env.ct);
      if (salt.length !== 16 || nonce.length !== 12) throw new Error('bad_envelope');
      var dk = pbkdf2(strToUtf8(String(key || '').trim()), salt, it, 64);
      var encKey = dk.subarray(0, 32), macKey = dk.subarray(32, 64);
      var wantMac = toHex(hmac(macKey, macPayload(salt, nonce, ct)));
      if (!eqConst(wantMac, String(env.mac || '').toLowerCase())) throw new Error('mac_mismatch');
      return utf8ToStr(chacha20(encKey, nonce, 1, ct));
    }
  };
})();

var Cloud = {
  SUPA_URL: 'https://ypdfdaxgqgkaupsyiauy.supabase.co',
  SUPA_ANON: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InlwZGZkYXhncWdrYXVwc3lpYXV5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTE4MjQ2MzEsImV4cCI6MjEwNzQwMDYzMX0.w9d2wZhcdgevpSEsFcPYt1x122w09X2Ai1GFkAIlLRE',

  /* 'supabase' default; 'custom' bila settings.cloudUrl diisi */
  backend: function () { return (KDB.data.settings.cloudUrl || '').replace(/\/+$/, '') ? 'custom' : 'supabase'; },
  url: function () { return (KDB.data.settings.cloudUrl || '').replace(/\/+$/, ''); },
  supaUrl: function () { return (KDB.data.settings.supaUrl || this.SUPA_URL).replace(/\/+$/, ''); },
  supaAnon: function () { return KDB.data.settings.supaAnon || this.SUPA_ANON; },

  deviceId: function () {
    try { if (window.KasirKuNative && KasirKuNative.deviceId) return KasirKuNative.deviceId(); } catch (e) {}
    return 'web';
  },
  genKey: function () {
    var abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', k = '', i;
    try {
      var rnd = new Uint32Array(12);
      (window.crypto || window.msCrypto).getRandomValues(rnd);
      for (i = 0; i < 12; i++) k += abc[rnd[i] % abc.length];
    } catch (e) {
      for (i = 0; i < 12; i++) k += abc[Math.floor(Math.random() * abc.length)];
    }
    return k.slice(0, 4) + '-' + k.slice(4, 8) + '-' + k.slice(8, 12);
  },
  _hdrs: function () {
    return { 'apikey': this.supaAnon(), 'Authorization': 'Bearer ' + this.supaAnon(), 'Content-Type': 'application/json' };
  },
  /* Kunci otentikasi server untuk perangkat ini: hash satu arah untuk backup baru,
     tetap kompatibel mundur untuk perangkat lama yang sudah terlanjur terdaftar pakai kunci mentah. */
  _serverKey: function (key, useLegacy) {
    return useLegacy ? key : CloudCrypto.authKey(key);
  },

  /* auto backup bulanan: cek tiap app start. */
  AUTO_DAYS: 30,
  autoBackup: function () {
    /* C-2026-04 (audit putaran 2): demo web tidak menjalankan backup
       cloud otomatis — data contoh demo tidak boleh naik ke akun. */
    if (typeof window !== 'undefined' && window.OGK_DEMO) return;
    var s = KDB.data.settings;
    if (!s.cloudKey) return;
    if (s.cloudAuto === false) return;
    if (s.cloudTs && Date.now() - s.cloudTs < this.AUTO_DAYS * 864e5) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    this.backup(true);
  },
  toggleAuto: function (on) {
    KDB.data.settings.cloudAuto = !!on; KDB.save();
    UI.toast(T(on ? 'Backup otomatis aktif' : 'Backup otomatis mati'));
  },

  backup: function (silent) {
    var s = KDB.data.settings;
    if (!s.cloudKey) { s.cloudKey = this.genKey(); }
    var key = s.cloudKey, dev = this.deviceId(), json = JSON.stringify(KDB.exportData()); // S3: PIN tidak ikut backup cloud
    if (!silent) UI.toast(T('Mengenkripsi & mengunggah backup...'));
    var encObj;
    try { encObj = CloudCrypto.encrypt(json, key); }
    catch (e) { UI.toast(T('Gagal mengenkripsi backup')); return; }
    if (this.backend() === 'supabase') this._backupSupa(dev, key, encObj, silent, !!s.cloudAuthLegacy);
    else this._backupCustom(dev, key, JSON.stringify(encObj), silent, !!s.cloudAuthLegacy);
  },

  _backupSupa: function (dev, key, encObj, silent, useLegacy) {
    var self = this, s = KDB.data.settings;
    var pKey = this._serverKey(key, useLegacy);
    fetch(this.supaUrl() + '/rest/v1/rpc/backup_put', {
      method: 'POST', headers: this._hdrs(),
      body: JSON.stringify({ p_device_id: dev, p_key: pKey, p_data: encObj })
    }).then(function (r) { return r.json().then(function (j) { return { st: r.status, j: j }; }); })
      .then(function (rr) {
        if (rr.st === 200 || rr.st === 201) {
          s.cloudTs = Date.parse(rr.j) || Date.now();
          s.cloudAuthLegacy = !!useLegacy;
          KDB.save(); App.rerender();
          UI.toast(T(silent ? 'Backup otomatis berhasil (terenkripsi)' : 'Backup cloud berhasil (terenkripsi)'));
        } else if (!useLegacy && JSON.stringify(rr.j).indexOf('wrong_key') >= 0) {
          /* Perangkat lama yang sudah punya baris server dengan p_key mentah:
             tetap unggah payload TERENKRIPSI memakai p_key lama agar migrasi mulus. */
          self._backupSupa(dev, key, encObj, silent, true);
        } else if (JSON.stringify(rr.j).indexOf('wrong_key') >= 0) {
          UI.toast(T('Kode pemulihan tidak cocok dengan server'));
        } else {
          UI.toast(T('Gagal: ') + (rr.j.message || rr.st));
        }
      })
      .catch(function () { UI.toast(T('Tidak bisa hubungi server')); });
  },

  _backupCustom: function (dev, key, encJson, silent, useLegacy) {
    var self = this, url = this.url(), s = KDB.data.settings;
    if (!url) { UI.toast(T('URL server cloud belum diisi — hubungi admin FinOwi.')); return; }
    var pKey = this._serverKey(key, useLegacy);
    fetch(url + '/api/backup', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: dev, key: pKey, data: encJson })
    }).then(function (r) { return r.json().then(function (j) { return { st: r.status, j: j }; }); })
      .then(function (rr) {
        if (rr.st === 200 && rr.j.ok) {
          s.cloudTs = rr.j.ts;
          s.cloudAuthLegacy = !!useLegacy;
          KDB.save(); App.rerender();
          UI.toast(T(silent ? 'Backup otomatis berhasil (terenkripsi)' : 'Backup cloud berhasil (terenkripsi)'));
        } else if (!useLegacy && rr.j && rr.j.error === 'wrong_key') {
          self._backupCustom(dev, key, encJson, silent, true);
        } else if (rr.j && rr.j.error === 'wrong_key') {
          UI.toast(T('Kode pemulihan tidak cocok dengan server'));
        } else {
          UI.toast(T('Gagal: ') + ((rr.j && rr.j.error) || rr.st));
        }
      })
      .catch(function () { UI.toast(T('Tidak bisa hubungi server')); });
  },

  /* sheet pulihkan: isi device id + kode, cek -> dekripsi -> tampilkan info -> pulihkan */
  restoreSheet: function () {
    var dev = KDB.data.settings.cloudDevId || '';
    var h = '<h3 class="k-sheet-t">' + KIcon.i('download', 18) + T('Pulihkan dari Cloud') + '</h3>' +
      '<div class="k-fld"><label>Device ID</label>' +
      '<input class="k-in" id="cDev" value="' + K.esc(dev) + '"></div>';
    h += '<div class="k-fld"><label>' + T('Kode pemulihan') + '</label>' +
      T('<input class="k-in" id="cKey" placeholder="cth: AB12-CD34-EF56">') + '</div>' +
      '<div id="cInfo"></div>' +
      T('<div class="k-btn-row"><button class="k-btn k-ghost" onclick="UI.closeSheet()">Batal</button>') +
      T('<button class="k-btn k-pri" onclick="Cloud.check()">Cek Backup</button></div>');
    UI.openSheet(h);
    var d = document.getElementById('cDev');
    if (d && !d.value) d.value = this.deviceId();
  },

  check: function () {
    var dev = (document.getElementById('cDev').value || '').trim();
    var key = (document.getElementById('cKey').value || '').trim();
    if (!dev || !key) { UI.toast(T('Isi device ID dan kode dulu')); return; }
    var info = document.getElementById('cInfo');
    info.innerHTML = T('<p class="k-small k-muted">Menghubungi server...</p>');
    if (this.backend() === 'supabase') this._checkSupa(dev, key, info, false);
    else this._checkCustom(dev, key, info, false);
  },

  /* Dekripsi transparan: envelope E2EE (_ogk_enc === 1) didekripsi pakai key;
     backup lama (plaintext JSON) tetap diterima demi kompatibilitas mundur. */
  unwrapPayload: function (rawData, key) {
    var obj = (typeof rawData === 'string') ? JSON.parse(rawData) : rawData;
    if (CloudCrypto.isEncrypted(obj)) {
      return { text: CloudCrypto.decrypt(obj, key), encrypted: true };
    }
    return { text: (typeof rawData === 'string') ? rawData : JSON.stringify(rawData), encrypted: false };
  },

  _checkSupa: function (dev, key, info, useLegacy) {
    var self = this;
    var pKey = this._serverKey(key, useLegacy);
    fetch(this.supaUrl() + '/rest/v1/rpc/backup_get', {
      method: 'POST', headers: this._hdrs(),
      body: JSON.stringify({ p_device_id: dev, p_key: pKey })
    }).then(function (r) { return r.json().then(function (j) { return { st: r.status, j: j }; }); })
      .then(function (rr) {
        if ((rr.st === 200 || rr.st === 201) && rr.j && rr.j.length) {
          Cloud._showFound(info, dev, key, rr.j[0].ts, rr.j[0].data);
        } else if (!useLegacy && (rr.st === 200 || rr.st === 201 || (rr.j && JSON.stringify(rr.j).indexOf('wrong_key') >= 0))) {
          /* Fallback ke p_key mentah untuk backup lama sebelum E2EE */
          self._checkSupa(dev, key, info, true);
        } else if (rr.st === 200 || rr.st === 201) {
          info.innerHTML = T('<div class="k-alert">Tidak ada backup untuk device ini</div>');
        } else {
          /* X5 (audit 30 Okt 2026): pesan backend = data tak tepercaya */
          info.innerHTML = T('<div class="k-alert">Gagal: ') + K.esc(String((rr.j && rr.j.message) || rr.st)) + '</div>';
        }
      })
      .catch(function () { info.innerHTML = T('<div class="k-alert">Tidak bisa hubungi server</div>'); });
  },

  _checkCustom: function (dev, key, info, useLegacy) {
    var self = this, url = this.url();
    if (!url) { UI.toast(T('URL server cloud belum diisi — hubungi admin FinOwi.')); return; }
    var pKey = this._serverKey(key, useLegacy);
    fetch(url + '/api/backup?deviceId=' + encodeURIComponent(dev) + '&key=' + encodeURIComponent(pKey))
      .then(function (r) { return r.json().then(function (j) { return { st: r.status, j: j }; }); })
      .then(function (rr) {
        if (rr.st === 200 && rr.j && rr.j.ok) {
          Cloud._showFound(info, dev, key, rr.j.ts, rr.j.data);
        } else if (!useLegacy && (rr.st === 404 || (rr.j && rr.j.error === 'wrong_key'))) {
          self._checkCustom(dev, key, info, true);
        } else if (rr.st === 404) {
          info.innerHTML = T('<div class="k-alert">Tidak ada backup untuk device ini</div>');
        } else if (rr.j && rr.j.error === 'wrong_key') {
          info.innerHTML = T('<div class="k-alert">Kode pemulihan salah</div>');
        } else {
          /* X5: pesan backend custom di-escape sebelum innerHTML */
          info.innerHTML = T('<div class="k-alert">Gagal: ') + K.esc(String((rr.j && rr.j.error) || rr.st)) + '</div>';
        }
      })
      .catch(function () { info.innerHTML = T('<div class="k-alert">Tidak bisa hubungi server</div>'); });
  },

  _showFound: function (info, dev, key, ts, rawData) {
    var unwrapped;
    try {
      unwrapped = this.unwrapPayload(rawData, key);
    } catch (e) {
      info.innerHTML = T('<div class="k-alert">Kode pemulihan salah atau data backup rusak</div>');
      return;
    }
    var data = unwrapped.text;
    var dt = new Date(ts);
    info.innerHTML = '<div class="k-okbox"><span class="k-page-h">' + T('Backup ditemukan') + (unwrapped.encrypted ? ' ' + KIcon.i('lock', 14) : '') + '</span><br><span class="k-small">' +
      dt.toLocaleString('id-ID') + ' • ' + Math.round(data.length / 1024) + ' KB</span></div>' +
      '<button class="k-btn k-pri" id="cGo">' + KIcon.i('download', 16) + T('Pulihkan Sekarang') + '</button>';
    document.getElementById('cGo').onclick = function () {
      UI.closeSheet();
      KDB.data.settings.cloudDevId = dev;
      KDB.data.settings.cloudKey = key;
      AppSet.doRestore(data);
    };
  },

  copyKey: function () {
    var k = KDB.data.settings.cloudKey || '';
    if (navigator.clipboard && k) navigator.clipboard.writeText(k);
    UI.toast(T('Kode disalin'));
  }
};
