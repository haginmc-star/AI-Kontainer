(function () {
  'use strict';
  const cfg = window.APP_CONFIG, KEY = 'kontainer.session';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const fmtDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || ''); return m ? `${m[3]} ${BULAN[+m[2] - 1]} ${m[1]}` : d || ''; };
  const fmtTime = t => (t || '').slice(0, 5);
  const fmtId = n => /^[A-Z]{4}\d{7}$/.test(n || '') ? `${n.slice(0, 4)} ${n.slice(4, 10)} ${n.slice(10)}` : n || '';

  /* ---------- Toast & busy ---------- */
  function toast(msg, type) {
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'error' ? ' toast--error' : '');
    el.textContent = msg;
    const box = $('#toasts'); box.append(el);
    // popover = lapisan teratas, sehingga toast tampil di atas dialog modal
    try { if (box.matches(':popover-open')) box.hidePopover(); box.showPopover(); } catch (_) { /* browser lama: tampil biasa */ }
    setTimeout(() => { el.remove(); if (!box.children.length) { try { box.hidePopover(); } catch (_) { /* abaikan */ } } }, type === 'error' ? 6500 : 4200);
  }
  function busy(btn, on) { btn.disabled = on; btn.classList.toggle('busy', on); }

  /* ---------- Session ---------- */
  const Session = {
    get() { try { localStorage.removeItem(KEY); /* hapus sesi lama */ const s = JSON.parse(sessionStorage.getItem(KEY)); return s && s.exp > Date.now() ? s : null; } catch (_) { return null; } },
    set(s) { try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch (_) { /* storage diblokir */ } },
    clear() { try { sessionStorage.removeItem(KEY); } catch (_) { /* abaikan */ } }
  };
  let session = Session.get();

  /* ---------- API ---------- */
  class ApiError extends Error { constructor(m, code, fields) { super(m); this.code = code; this.fields = fields || null; } }
  const configured = () => /^https:\/\/script\.google(usercontent)?\.com\//.test(cfg.API_URL);
  async function api(action, data) {
    if (!configured()) throw new ApiError('URL API belum diisi di js/config.js.', 'CONFIG');
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 60000);
    let res;
    try {
      // text/plain menghindari preflight CORS yang tidak didukung Apps Script
      res = await fetch(cfg.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action, token: session && session.token, data: data || {} }), signal: ctrl.signal });
    } catch (e) {
      throw new ApiError(e.name === 'AbortError' ? 'Koneksi terlalu lama. Coba lagi.' : 'Tidak bisa terhubung ke server. Periksa internet.', 'NETWORK');
    } finally { clearTimeout(timer); }
    let json;
    try { json = await res.json(); } catch (_) { throw new ApiError('Respons server tidak valid. Pastikan Web App di-deploy dengan akses "Anyone".', 'BAD_RESPONSE'); }
    if (!json.ok) {
      if (json.code === 'UNAUTHORIZED') { endSession(); }
      throw new ApiError(json.message, json.code, json.fields);
    }
    return json.data;
  }
  const fail = e => { if (e.code !== 'UNAUTHORIZED') toast(e.message, 'error'); };

  /* ---------- Normalisasi & validasi ---------- */
  const N = {
    text: v => v.replace(/\s+/g, ' ').trim(),
    kontainer: v => v.toUpperCase().replace(/[^A-Z0-9]/g, ''),
    plat: v => v.toUpperCase().replace(/\s+/g, ' ').trim(),
    segel: v => v.toUpperCase().replace(/\s+/g, '')
  };
  const req = (label, min, max) => v => !v ? `${label} wajib diisi.` : v.length < min || v.length > max ? `${label} harus ${min}-${max} karakter.` : '';
  const V = {
    kontainer: v => !v ? 'No. kontainer wajib diisi.' : /^[A-Z]{4}\d{7}$/.test(v) ? '' : 'Format harus 4 huruf + 7 angka, contoh MSKU1234567.',
    ukuran: v => v ? '' : 'Pilih ukuran kontainer.',
    pilih: v => v ? '' : 'Pilih kontainer yang akan keluar.',
    plat: v => !v ? 'Plat truk wajib diisi.' : /^[A-Z]{1,2} ?\d{1,4} ?[A-Z]{0,3}$/.test(v) ? '' : 'Format plat tidak valid, contoh DA 1234 AB.',
    sopir: v => !v ? 'Nama sopir wajib diisi.' : /^[\p{L}.' -]{3,60}$/u.test(v) ? '' : 'Nama sopir 3-60 huruf.',
    segel: v => !v ? 'No. segel wajib diisi.' : /^[A-Z0-9-]{3,20}$/.test(v) ? '' : 'No. segel 3-20 huruf/angka.',
    teks: label => req(label, 3, 80)
  };

  /* ---------- Foto: kamera/galeri + kompres di browser ---------- */
  function compress(file) {
    return new Promise((ok, no) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const k = Math.min(1, cfg.IMAGE_MAX_PX / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        ok(c.toDataURL('image/jpeg', cfg.IMAGE_QUALITY));
      };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error('Gambar tidak bisa dibaca. Gunakan JPG atau PNG.')); };
      img.src = url;
    });
  }
  function PhotoField(slot) {
    slot.append($('#tpl-photo').content.cloneNode(true));
    const prev = $('.photo__prev', slot), img = $('img', prev), err = $('[data-photo-error]', slot);
    let value = '';
    const clear = () => { value = ''; prev.hidden = true; img.removeAttribute('src'); $$('input[type=file]', slot).forEach(i => i.value = ''); };
    async function pick(file) {
      if (!file) return;
      try { value = await compress(file); img.src = value; prev.hidden = false; err.textContent = ''; }
      catch (e) { toast(e.message, 'error'); }
    }
    $('[data-cam]', slot).onclick = () => $('[data-in-cam]', slot).click();
    $('[data-gal]', slot).onclick = () => $('[data-in-gal]', slot).click();
    $$('input[type=file]', slot).forEach(i => i.onchange = () => pick(i.files[0]));
    $('.photo__rm', slot).onclick = clear;
    return { get value() { return value; }, clear: () => { clear(); err.textContent = ''; }, error: m => { err.textContent = m || ''; } };
  }

  /* ---------- Form helper ---------- */
  function makeForm(form, fields, onSubmit, opts = {}) {
    const slot = $('[data-photo]', form), photo = slot ? PhotoField(slot) : null;
    const errEl = n => $(`[data-error-for="${n}"]`, form);
    function show(n, msg) {
      const el = form.elements[n]; if (errEl(n)) errEl(n).textContent = msg || '';
      if (el) msg ? el.setAttribute('aria-invalid', 'true') : el.removeAttribute('aria-invalid');
    }
    const read = n => (fields[n].norm || N.text)(form.elements[n].value);
    Object.keys(fields).forEach(n => {
      const el = form.elements[n];
      el.addEventListener('blur', () => { if (el.tagName === 'INPUT') el.value = read(n); show(n, fields[n].check(read(n))); });
      el.addEventListener('input', () => { if (el.hasAttribute('aria-invalid')) show(n, fields[n].check(read(n))); });
      if (el.tagName === 'SELECT') el.addEventListener('change', () => show(n, fields[n].check(read(n))));
    });
    form.addEventListener('submit', async ev => {
      ev.preventDefault();
      const vals = {}; let first = null;
      Object.keys(fields).forEach(n => { vals[n] = read(n); const m = fields[n].check(vals[n]); show(n, m); if (m && !first) first = form.elements[n]; });
      if (photo) { vals.foto = photo.value; if (!vals.foto && !opts.photoOptional) { photo.error('Foto bukti wajib diambil.'); first = first || $('[data-cam]', form); } }
      if (first) { first.focus(); first.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      const btn = $('[type=submit]', form); busy(btn, true);
      try { await onSubmit(vals); form.reset(); if (photo) photo.clear(); }
      catch (e) {
        const f = e.fields || {};
        Object.keys(f).forEach(n => n === 'foto' ? photo && photo.error(f[n]) : show(n, f[n]));
        fail(e);
      } finally { busy(btn, false); }
    });
    return { reset() { form.reset(); if (photo) photo.clear(); Object.keys(fields).forEach(n => show(n, '')); } };
  }

  /* ---------- Login / logout ---------- */
  function showScreen(app) { $('#screen-login').hidden = app; $('#screen-app').hidden = !app; }
  function endSession() { session = null; Session.clear(); showScreen(false); }
  $('#form-login').addEventListener('submit', async ev => {
    ev.preventDefault();
    const f = ev.target, u = f.username.value.trim(), p = f.password.value, out = $('#login-error');
    $$('[data-error-for]', f).forEach(e => e.textContent = '');
    out.textContent = '';
    if (!u) { $('[data-error-for=username]', f).textContent = 'Username wajib diisi.'; f.username.focus(); return; }
    if (!p) { $('[data-error-for=password]', f).textContent = 'Password wajib diisi.'; f.password.focus(); return; }
    const btn = $('[type=submit]', f); busy(btn, true);
    try {
      const d = await api('login', { username: u, password: p });
      session = { token: d.token, nama: d.nama, exp: Date.now() + (d.expiresIn - 300) * 1000 };
      Session.set(session); f.reset(); enterApp();
    } catch (e) { out.textContent = e.message; }
    finally { busy(btn, false); }
  });
  $('#btn-logout').onclick = async () => {
    try { await api('logout'); } catch (_) { /* tetap logout lokal */ }
    endSession(); toast('Anda sudah keluar.');
  };

  /* ---------- Router ---------- */
  const VIEWS = { dashboard: loadDashboard, masuk: () => { }, keluar: loadInside, history: loadHistory };
  function current() { const v = location.hash.replace('#/', ''); return VIEWS[v] ? v : 'dashboard'; }
  function render() {
    if (!session) return;
    const v = current();
    $$('.view').forEach(s => s.hidden = s.dataset.view !== v);
    $$('.nav a').forEach(a => { const on = a.dataset.nav === v; a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'); });
    window.scrollTo(0, 0); VIEWS[v]();
  }
  function enterApp() {
    showScreen(true); $('#who').textContent = session.nama;
    if (!location.hash) history.replaceState(null, '', '#/dashboard');
    render();
  }
  window.addEventListener('hashchange', render);
  const go = v => { location.hash = '#/' + v; };

  /* ---------- Dashboard ---------- */
  let recent = [];
  async function loadDashboard() {
    $('#dash-name').textContent = session.nama;
    $('#dash-date').textContent = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    try {
      const d = await api('dashboard'), s = d.ringkasan, cap = cfg.YARD_SLOTS || 40;
      $('#st-total').textContent = s.totalMasuk; $('#st-in').textContent = s.didalam; $('#st-out').textContent = s.keluar;
      $('#st-tin').textContent = s.masukHariIni; $('#st-tout').textContent = s.keluarHariIni; $('#cap').textContent = cap;
      $('#slots').innerHTML = Array.from({ length: cap }, (_, i) => `<i class="${i < s.didalam ? (i >= s.didalam - Math.min(s.masukHariIni, s.didalam) ? 'f new' : 'f') : ''}" style="--d:${i * 14}ms"></i>`).join('');
      recent = d.terbaru;
      $('#recent').innerHTML = d.terbaru.length ? d.terbaru.map((t, i) => `<li><button type="button" class="row-btn" data-i="${i}"><div><span class="mono">${esc(fmtId(t.noKontainer))}</span>
        <span class="sub">${esc(t.plat)}, ${fmtDate(t.tanggal)} jam ${fmtTime(t.waktu)}</span></div>
        <span class="badge ${t.tipe === 'MASUK' ? '' : 'badge--out'}">${t.tipe === 'MASUK' ? 'Masuk' : 'Keluar'}</span></button></li>`).join('')
        : '<li class="empty">Belum ada transaksi. Mulai dari menu Masuk.</li>';
      loadChart();
    } catch (e) { fail(e); }
  }
  // Grafik 7 hari dihitung di browser dari data riwayat (tidak perlu ubah backend)
  async function loadChart() {
    try {
      const items = (await api('history')).items, two = n => String(n).padStart(2, '0');
      const data = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(); d.setDate(d.getDate() - (6 - i));
        return { k: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, lbl: d.toLocaleDateString('id-ID', { weekday: 'short' }), in: 0, out: 0, today: i === 6 };
      });
      items.forEach(t => { const x = data.find(y => y.k === t.tanggal); if (x) t.tipe === 'MASUK' ? x.in++ : x.out++; });
      const max = Math.max(1, ...data.map(x => Math.max(x.in, x.out))), sum = k => data.reduce((a, x) => a + x[k], 0);
      $('#chart').setAttribute('aria-label', `Grafik 7 hari terakhir. Total masuk ${sum('in')}, total keluar ${sum('out')}.`);
      $('#chart').innerHTML = data.map(x => `<div class="bars__day${x.today ? ' today' : ''}"><div class="bars__pair">
        <span class="bar bar--in" style="--h:${x.in / max * 100}%"><b>${x.in}</b></span><span class="bar bar--out" style="--h:${x.out / max * 100}%"><b>${x.out}</b></span></div>
        <span class="bars__lbl">${x.today ? 'Hari ini' : esc(x.lbl)}</span></div>`).join('');
    } catch (_) { $('#chart').setAttribute('aria-label', 'Grafik tidak bisa dimuat.'); }
  }

  /* ---------- Masuk ---------- */
  makeForm($('#form-masuk'), {
    noKontainer: { norm: N.kontainer, check: V.kontainer }, ukuran: { check: V.ukuran }, plat: { norm: N.plat, check: V.plat },
    sopir: { check: V.sopir }, asal: { check: V.teks('Asal kiriman') }, barang: { check: V.teks('Jenis barang') }, segel: { norm: N.segel, check: V.segel }
  }, async v => { const r = await api('addMasuk', v); toast(`Kontainer ${r.noKontainer} tercatat masuk.`); go('dashboard'); });

  $('#m-no').addEventListener('input', e => {
    const v = N.kontainer(e.target.value), h = $('#m-no-hint'), ok = /^[A-Z]{4}\d{7}$/.test(v);
    h.textContent = ok ? 'Format benar' : `4 huruf + 7 angka (${v.length}/11)`; h.classList.toggle('ok', ok);
  });

  /* ---------- Keluar ---------- */
  let inside = [];
  makeForm($('#form-keluar'), {
    idMasuk: { check: V.pilih }, plat: { norm: N.plat, check: V.plat }, sopir: { check: V.sopir },
    tujuan: { check: V.teks('Tujuan') }, segel: { norm: N.segel, check: V.segel }
  }, async v => { const r = await api('addKeluar', v); toast(`Kontainer ${r.noKontainer} tercatat keluar.`); go('dashboard'); });
  async function loadInside() {
    try {
      inside = (await api('listInside')).items;
      $('#form-keluar').elements.idMasuk.value = '';
      $('#keluar-empty').hidden = inside.length > 0; $('#form-keluar').hidden = !inside.length;
      $('#k-list').innerHTML = inside.map(i => `<button type="button" role="radio" aria-checked="false" data-id="${esc(i.id)}">
        <span class="mono">${esc(fmtId(i.noKontainer))}</span><span class="sub">${esc(i.barang)}, ${esc(i.ukuran)}</span></button>`).join('');
      showDetail();
    } catch (e) { fail(e); }
  }
  function showDetail() {
    const id = $('#form-keluar').elements.idMasuk.value, i = inside.find(x => x.id === id), dl = $('#k-detail');
    $$('#k-list button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.id === id)));
    dl.hidden = !i;
    if (i) dl.innerHTML = `<dt>Masuk</dt><dd>${fmtDate(i.tanggal)} jam ${fmtTime(i.waktu)}</dd><dt>Truk masuk</dt><dd>${esc(i.plat)}, ${esc(i.sopir)}</dd>
      <dt>Asal</dt><dd>${esc(i.asal)}</dd><dt>Segel masuk</dt><dd>${esc(i.segel)}</dd>`;
  }
  $('#k-list').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const f = $('#form-keluar'); f.elements.idMasuk.value = b.dataset.id;
    $('[data-error-for=idMasuk]', f).textContent = ''; showDetail();
  });

  /* ---------- Riwayat ---------- */
  let items = [], histTipe = '', shown = [];
  async function loadHistory() {
    try { items = (await api('history')).items; renderHistory(); } catch (e) { fail(e); }
  }
  function thumb(url) {
    const m = /\/d\/([\w-]+)/.exec(url || '');
    return m ? `https://drive.google.com/thumbnail?id=${m[1]}&sz=w${arguments[1] || 200}` : '';
  }
  function renderHistory() {
    const q = $('#h-q').value.trim().toLowerCase(), tipe = histTipe;
    const rows = items.filter(t => (!tipe || t.tipe === tipe) && (!q || [t.noKontainer, t.plat, t.sopir, t.lokasi, t.barang, t.segel].join(' ').toLowerCase().includes(q)));
    $('#h-count').textContent = `${rows.length} transaksi`; shown = rows;
    $('#h-body').innerHTML = rows.length ? rows.map((t, i) => `<tr data-i="${i}" class="${t.tipe === 'MASUK' ? 'in' : ''}">
      <td data-l="Waktu">${fmtDate(t.tanggal)} ${fmtTime(t.waktu)}</td>
      <td data-l="Transaksi"><span class="badge ${t.tipe === 'MASUK' ? '' : 'badge--out'}">${t.tipe === 'MASUK' ? 'Masuk' : 'Keluar'}</span></td>
      <td data-l="Kontainer"><button type="button" class="row-link mono">${esc(fmtId(t.noKontainer))}</button> <span class="sub">${esc(t.ukuran)}</span></td>
      <td data-l="Jenis barang">${esc(t.barang)}</td>
      <td data-l="Truk dan sopir">${esc(t.plat)} <span class="sub">${esc(t.sopir)}</span></td>
      <td data-l="Asal atau tujuan">${esc(t.lokasi)}</td>
      <td data-l="Segel">${esc(t.segel)}</td>
      <td data-l="Status"><span class="badge ${t.status === 'Di Dalam' ? '' : 'badge--out'}">${t.status === 'Di Dalam' ? 'Di dalam' : 'Sudah keluar'}</span></td>
      <td data-l="Foto">${t.foto ? `<button class="thumb" data-foto="${esc(t.foto)}" aria-label="Lihat foto ${esc(t.noKontainer)}"><img src="${thumb(t.foto)}" alt="" loading="lazy"></button>` : '-'}</td></tr>`).join('')
      : '<tr><td class="empty" colspan="9">Tidak ada transaksi yang cocok.</td></tr>';
  }
  $('#h-q').addEventListener('input', renderHistory); $$('.seg button').forEach(b => b.addEventListener('click', () => {
    histTipe = b.dataset.t; $$('.seg button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); renderHistory();
  }));
  $('#h-body').addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.replaceWith('Lihat'); }, true);
  $('#h-body').addEventListener('click', e => {
    const b = e.target.closest('[data-foto]');
    if (!b) { const tr = e.target.closest('tr[data-i]'); if (tr) openDetail(shown[+tr.dataset.i]); return; }
    $('#dlg-img').src = thumb(b.dataset.foto, 1200); $('#dlg-link').href = b.dataset.foto; $('#dlg').showModal();
  });

  /* ---------- Detail & ubah data (dialog bersama) ---------- */
  let row = null;
  const showView = () => { $('#dd-view').hidden = false; $$('#dlg-detail form').forEach(f => f.hidden = true); };
  function openDetail(t) {
    if (!t) return;
    row = t; showView();
    $('#dd-title').textContent = fmtId(t.noKontainer);
    const m = t.tipe === 'MASUK';
    $('#dd-edit').hidden = !m; $('#dd-note').hidden = m;
    $('#dd-list').innerHTML = `<dt>Transaksi</dt><dd>${m ? 'Masuk' : 'Keluar'}</dd><dt>Waktu</dt><dd>${fmtDate(t.tanggal)} jam ${fmtTime(t.waktu)}</dd>
      <dt>Status</dt><dd>${t.status === 'Di Dalam' ? 'Di dalam depo' : 'Sudah keluar'}</dd><dt>Ukuran</dt><dd>${esc(t.ukuran)}</dd>
      <dt>Jenis barang</dt><dd>${esc(t.barang)}</dd><dt>Plat truk</dt><dd>${esc(t.plat)}</dd><dt>Sopir</dt><dd>${esc(t.sopir)}</dd>
      <dt>${m ? 'Asal' : 'Tujuan'}</dt><dd>${esc(t.lokasi)}</dd><dt>Segel</dt><dd>${esc(t.segel)}</dd>
      <dt>Foto</dt><dd>${t.foto ? `<a href="${esc(t.foto)}" target="_blank" rel="noopener">Buka foto di Drive</a>` : '-'}</dd>`;
    $('#dlg-detail').showModal();
  }
  async function afterEdit(r) {
    toast(`Data kontainer ${r.noKontainer} diperbarui.`); $('#dlg-detail').close(); VIEWS[current()]();
  }
  const editMasuk = makeForm($('#form-edit-masuk'), {
    ukuran: { check: V.ukuran }, plat: { norm: N.plat, check: V.plat }, sopir: { check: V.sopir },
    asal: { check: V.teks('Asal kiriman') }, barang: { check: V.teks('Jenis barang') }, segel: { norm: N.segel, check: V.segel }
  }, async v => afterEdit(await api('updateMasuk', Object.assign({ id: row.id }, v))), { photoOptional: true });
  $('#dd-edit').onclick = () => {
    const f = $('#form-edit-masuk'); editMasuk.reset();
    const set = (n, v) => { f.elements[n].value = v || ''; };
    set('ukuran', row.ukuran); set('plat', row.plat); set('sopir', row.sopir); set('asal', row.lokasi); set('barang', row.barang); set('segel', row.segel);
    $('#dd-view').hidden = true; f.hidden = false;
  };
  $$('[data-cancel]').forEach(b => b.onclick = showView);
  $('#dd-close').onclick = () => $('#dlg-detail').close();
  $('#recent').addEventListener('click', e => { const b = e.target.closest('.row-btn'); if (b) openDetail(recent[+b.dataset.i]); });

  /* ---------- Start ---------- */
  $('#cfg-warning').hidden = configured();
  session ? enterApp() : showScreen(false);
})();
