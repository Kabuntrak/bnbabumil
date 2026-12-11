const API_URL = 'https://script.google.com/macros/s/AKfycbwbCU033TlfzYExZ-Hw_1gl19Y0LPQZxPgqzy8L1y7MxdM8OC1CKyvEPqaodwZBXlx2aQ/exec';

(() => {
'use strict';

/* ---------- Util ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const on = (s, ev, fn) => $(s)?.addEventListener(ev, fn);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast('Penyimpanan HP penuh, data tidak tersimpan', 'danger'); return false; } };
// Ambil kolom tanpa peduli huruf besar/kecil
const pick = (o, ...keys) => {
  for (const k of keys) {
    const f = Object.keys(o || {}).find(x => x.toLowerCase() === k.toLowerCase());
    if (f && o[f] !== '' && o[f] != null) return o[f];
  }
  return '';
};
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
const toISO = v => { const m = String(v || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : String(v || '').slice(0, 10); };
const modal = id => bootstrap.Modal.getOrCreateInstance($(id));
const loading = (show, text = 'Memproses…') => { const el = $('#loadingOverlay'); if (el) el.hidden = !show; if ($('#loadingText')) $('#loadingText').textContent = text; };
function toast(msg, type = 'success') {
  const el = document.createElement('div');
  el.className = `toast show text-bg-${type} border-0 mb-2`;
  el.innerHTML = `<div class="toast-body">${esc(msg)}</div>`;
  $('#toastContainer')?.append(el);
  setTimeout(() => el.remove(), 4500);
}
function confirmBox(message) {
  return new Promise(resolve => {
    let yes = false;
    $('#confirmMessage').textContent = message;
    $('#btnConfirmYes').onclick = () => { yes = true; modal('#modalConfirm').hide(); };
    $('#modalConfirm').addEventListener('hidden.bs.modal', () => resolve(yes), { once: true });
    modal('#modalConfirm').show();
  });
}

/* ---------- State & API ---------- */
let session = load('session', null);
let cache = load('cache', { wilayah: [], bumil: [], users: [], at: null });
let step = 1, page = 1, editing = null, syncing = false;
const PER_PAGE = 20;
const apiUrl = () => localStorage.getItem('apiUrl') || API_URL;
const isAdmin = () => session?.user.role === 'ADMIN';

async function api(action, payload = {}) {
  let json;
  const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 45000);
  try {
    const res = await fetch(apiUrl(), {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: session?.token, ...payload })
    });
    json = await res.json();
  } catch {
    throw Object.assign(new Error('Koneksi ke server gagal'), { network: true });
  } finally { clearTimeout(timer); }
  if (!json.success) {
    const code = json.error?.code || '';
    if (action !== 'login' && /SESSION|TOKEN|UNAUTHORIZED/i.test(code)) endSession();
    throw Object.assign(new Error(json.error?.message || 'Permintaan ditolak'), { code });
  }
  return json.data || {};
}
// Bungkus aksi online: loading + pesan error
async function run(fn) {
  loading(true);
  try { await fn(); } catch (e) { toast(e.message, 'danger'); } finally { loading(false); }
}

/* ---------- Sesi & Role ---------- */
function showApp() {
  $('#view-login').hidden = !!session;
  $('#view-app').hidden = !session;
  if (!session) return;
  const u = session.user;
  $('#headerUserName').textContent = u.nama;
  $('#headerUserRole').textContent = u.role;
  if ($('#menuUserInfo')) $('#menuUserInfo').textContent = `${u.nama} (${u.role})`;
  $$('.admin-only').forEach(el => el.hidden = !isAdmin());
  renderAll();
  resetForm();
  showTab(location.hash === '#tambah' ? 'form' : 'data');
}
function endSession() {
  // Antrean offline sengaja dipertahankan; cache berisi NIK dibersihkan
  localStorage.removeItem('session'); localStorage.removeItem('cache');
  session = null; cache = { wilayah: [], bumil: [], users: [], at: null };
  showApp();
}
function showTab(tab) {
  if (tab === 'admin' && !isAdmin()) tab = 'data';
  $$('section[data-tab-section]').forEach(s => { const a = s.dataset.tabSection === tab; s.hidden = !a; s.classList.toggle('active', a); });
  $$('.nav-btn[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  window.scrollTo(0, 0);
}
async function refresh(silent) {
  if (!navigator.onLine) { if (!silent) toast('Sedang offline, memakai data tersimpan', 'warning'); return; }
  try {
    const d = await api('getInitData');
    cache = { wilayah: d.wilayah || [], bumil: d.bumil || [], users: d.users || [], at: new Date().toISOString() };
    store('cache', cache); renderAll();
    if (!silent) toast('Data diperbarui');
  } catch (e) { if (!silent) toast(e.message, 'danger'); }
}

/* ---------- Wilayah & Dropdown ---------- */
const uniq = a => [...new Set(a.filter(Boolean))].sort();
function allowedDesa() {
  const all = uniq(cache.wilayah.map(w => pick(w, 'Desa')));
  if (isAdmin()) return all;
  const mine = String(session?.user.desa || '').split(',').map(s => s.trim().toUpperCase());
  return all.filter(d => mine.includes(String(d).toUpperCase()));
}
function fill(sel, values) {
  if (!sel) return;
  const keep = sel.value, first = sel.querySelector('option[value=""]')?.textContent || 'Pilih…';
  sel.innerHTML = `<option value="">${esc(first)}</option>` + values.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if (values.map(String).includes(keep)) sel.value = keep;
}
const posyanduOf = desa => uniq(cache.wilayah.filter(w => pick(w, 'Desa') === desa).map(w => pick(w, 'Posyandu')));
function onDesaChange() {
  const desa = $('#Desa').value, w = cache.wilayah.find(x => pick(x, 'Desa') === desa);
  $('#Posyandu').value = '';
  fill($('#Posyandu'), posyanduOf(desa));
  $('#Posyandu').disabled = !desa;
  $('#Kecamatan').value = pick(w, 'Kecamatan');
  $('#Puskesmas').value = pick(w, 'Puskesmas');
}
function fillSelects() {
  const y = new Date().getFullYear();
  $$('[data-year-select]').forEach(s => fill(s, [y + 1, y, y - 1, y - 2, y - 3].map(String)));
  $$('[data-desa-select]').forEach(s => fill(s, allowedDesa()));
  fill($('#fPosyandu'), posyanduOf($('#fDesa').value));
}

/* ---------- Antrean Offline ---------- */
const queueAll = () => load('offline_queue', []);
const queue = () => queueAll().filter(q => q.owner === session?.user.username);
const dropQueue = id => store('offline_queue', queueAll().filter(q => q.data.ID_Data !== id));
function putQueue(op, data, error = '') {
  const list = queueAll().filter(q => q.data.ID_Data !== data.ID_Data);
  list.push({ op, data, error, owner: session.user.username });
  return store('offline_queue', list);
}
function updateBadge() {
  const n = queue().length;
  ['#pendingCount', '#statPending'].forEach(s => { if ($(s)) $(s).textContent = n; });
  if ($('#pendingCount')) $('#pendingCount').hidden = !n;
  if ($('#btnSync')) { $('#btnSync').hidden = !n; $('#btnSync').title = 'Sinkronkan Sekarang'; $('#btnSync').disabled = !navigator.onLine || syncing; }
  if ($('#offlineBanner')) $('#offlineBanner').hidden = navigator.onLine;
  if ($('#exportOfflineWarn')) $('#exportOfflineWarn').hidden = navigator.onLine;
  if ($('#btnExport')) $('#btnExport').disabled = !navigator.onLine;
}
async function sync() {
  if (syncing || !session || !navigator.onLine || !queue().length) return;
  syncing = true; updateBadge();
  let sent = 0, failed = '';
  const fail = (q, msg) => { failed = msg; putQueue(q.op, q.data, msg); };
  try {
    const news = queue().filter(q => q.op === 'save');
    for (let i = 0; i < news.length; i += 100) {
      const batch = news.slice(i, i + 100);
      const d = await api('saveBumil', { items: batch.map(q => ({ ...q.data, clientId: q.data.ID_Data })) });
      const results = d.results || d.items || (Array.isArray(d) ? d : []);
      batch.forEach((q, n) => {
        const r = results.find(x => [x.clientId, x.ID_Data].includes(q.data.ID_Data)) || results[n];
        // Hanya hapus dari antrean jika server benar-benar mengonfirmasi
        if (['SAVED', 'DUPLICATE_SKIPPED'].includes(r?.status)) { dropQueue(q.data.ID_Data); sent++; }
        else fail(q, r?.error?.message || r?.message || r?.error || 'Belum dikonfirmasi server');
      });
    }
    for (const q of queue().filter(q => q.op === 'update')) {
      try { await api('updateBumil', { ID_Data: q.data.ID_Data, data: q.data }); dropQueue(q.data.ID_Data); sent++; }
      catch (e) { if (e.network) throw e; fail(q, e.message); }
    }
  } catch (e) { failed = e.message; }
  syncing = false;
  if (sent) { toast(`${sent} data terkirim`); await refresh(true); }
  if (failed) toast(`Data tetap di antrean: ${failed}`, 'warning');
  renderAll();
}

/* ---------- Daftar Bumil ---------- */
function records() {
  const map = new Map(cache.bumil.map(r => [String(pick(r, 'ID_Data')), r]));
  queue().forEach(q => map.set(q.data.ID_Data, { ...q.data, _pending: true, _error: q.error }));
  const allowed = allowedDesa();
  return [...map.values()].filter(r => isAdmin() || r._pending || allowed.includes(pick(r, 'Desa')));
}
function renderData() {
  const all = records(), term = $('#fSearch').value.trim().toLowerCase();
  const filters = { Bulan: $('#fBulan').value, Tahun: $('#fTahun').value, Desa: $('#fDesa').value, Posyandu: $('#fPosyandu').value };
  const rows = all.filter(r => Object.entries(filters).every(([k, v]) => !v || String(pick(r, k)) === v)
    && (!term || ['nama', 'NIK', 'nama_suami'].some(k => String(pick(r, k)).toLowerCase().includes(term))));
  const sort = $('#fSort')?.value || '';
  if (/nama|az/i.test(sort)) rows.sort((a, b) => String(pick(a, 'nama')).localeCompare(pick(b, 'nama'))); else rows.reverse();
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  page = Math.min(page, pages);
  $('#bumilTbody').innerHTML = rows.slice((page - 1) * PER_PAGE, page * PER_PAGE).map((r, i) => `<tr data-id="${esc(pick(r, 'ID_Data'))}">
    <td data-label="No">${(page - 1) * PER_PAGE + i + 1}</td>
    <td data-label="Nama" class="cell-main">${esc(pick(r, 'nama'))} ${r._pending ? `<span class="badge text-bg-warning" title="${esc(r._error)}">Tertunda</span>` : ''}${r._error ? `<div class="small text-danger">${esc(r._error)}</div>` : ''}</td>
    <td data-label="NIK">${esc(pick(r, 'NIK') || 'Belum ada')}</td>
    <td data-label="Desa">${esc(pick(r, 'Desa'))}</td>
    <td data-label="Posyandu">${esc(pick(r, 'Posyandu'))}</td>
    <td data-label="Periode">${esc(pick(r, 'Bulan'))}/${esc(pick(r, 'Tahun'))}</td>
    <td data-label="Aksi">${[['detail', 'eye'], ['edit', 'pencil'], ['delete', 'trash']].map(([a, ic]) => `<button class="btn btn-sm btn-outline-secondary me-1" data-action="${a}" aria-label="${a}"><i class="bi bi-${ic}"></i></button>`).join('')}</td></tr>`).join('');
  $('#bumilEmpty').hidden = rows.length > 0;
  $('#bumilCountText').textContent = `${rows.length} data`;
  $('#bumilPagination').innerHTML = pages > 1 ? [-1, 1].map(d => `<li class="page-item ${page + d < 1 || page + d > pages ? 'disabled' : ''}"><button class="page-link" data-page="${page + d}">${d < 0 ? 'Sebelumnya' : 'Berikutnya'}</button></li>`).join('') : '';
  $('#statTotal').textContent = all.length;
  const punya = all.filter(r => pick(r, 'Status_NIK') === 'PUNYA_NIK').length;
  $('#statPunya').textContent = punya; $('#statBelum').textContent = all.length - punya;
  if ($('#lastSyncText')) $('#lastSyncText').textContent = cache.at ? new Date(cache.at).toLocaleString('id-ID') : 'Belum pernah';
}
function detail(r) {
  $('#detailBody').innerHTML = `<dl class="row">${Object.entries(r).filter(([k]) => !k.startsWith('_')).map(([k, v]) => `<dt class="col-5">${esc(k.replace(/_/g, ' '))}</dt><dd class="col-7">${esc(v || '-')}</dd>`).join('')}</dl>`;
  $('#btnDetailEdit').onclick = () => { modal('#modalDetail').hide(); editBumil(r); };
  modal('#modalDetail').show();
}
async function removeBumil(r) {
  const id = String(pick(r, 'ID_Data'));
  const q = queue().find(x => x.data.ID_Data === id);
  if (!await confirmBox(q ? `Buang perubahan tertunda ${pick(r, 'nama')}?` : `Hapus data ${pick(r, 'nama')}?`)) return;
  if (q) { dropQueue(id); renderAll(); return; }
  if (!navigator.onLine) return toast('Hapus hanya bisa saat online', 'warning');
  run(async () => { await api('deleteBumil', { ID_Data: id, id }); toast('Data dihapus'); await refresh(true); });
}

/* ---------- Wizard ---------- */
const form = () => $('#bumilForm');
const field = n => $(`[name="${n}"]`, form());
const status = () => $('[name="Status_NIK"]:checked', form())?.value;
function showStep(n) {
  step = n;
  $$('.wizard-pane').forEach(p => p.classList.toggle('active', +p.dataset.step === n));
  $$('#wizardSteps li').forEach(li => { li.classList.toggle('active', +li.dataset.step === n); li.classList.toggle('done', +li.dataset.step < n); });
  $('#btnPrev').hidden = n === 1; $('#btnNext').hidden = n === 4; $('#btnSubmit').hidden = n !== 4;
  if (n === 4) $('#reviewSummary').innerHTML = ['nama', 'NIK', 'Desa', 'Posyandu', 'hpht'].map(k => `<div><b>${k}:</b> ${esc(field(k)?.value || '-')}</div>`).join('');
}
function nikState() {
  const none = status() === 'BELUM_NIK', nik = $('#NIK');
  if (none) { nik.value = ''; nik.classList.remove('is-invalid'); }
  nik.disabled = none;
  if ($('#nikReq')) $('#nikReq').hidden = none;
  if ($('#nikDisabledInfo')) $('#nikDisabledInfo').hidden = !none;
  counters();
}
function counters() {
  $$('.digit-counter').forEach(c => {
    const len = $('#' + c.dataset.counterFor).value.length;
    c.textContent = `${len}/16`; c.classList.toggle('ok', len === 16); c.classList.toggle('bad', len > 0 && len !== 16);
  });
}
function validateStep(n) {
  const pane = $(`.wizard-pane[data-step="${n}"]`);
  const required = { 1: ['Bulan', 'Tahun', 'Desa', 'Posyandu'], 2: ['nama', 'tanggal_lahir', ...(status() === 'PUNYA_NIK' ? ['NIK', 'no_kk'] : [])] }[n] || [];
  let bad = null;
  $$('input, select, textarea', pane).forEach(el => {
    if (el.type === 'radio' || el.type === 'hidden') return;
    const v = el.value.trim();
    const invalid = !el.disabled && ((required.includes(el.name) && !v) || (el.dataset.digits && v && !/^\d{16}$/.test(v)) || !el.checkValidity());
    el.classList.toggle('is-invalid', !!invalid);
    if (invalid) bad ||= el;
  });
  const noStatus = n === 1 && !status();
  if ($('#statusNikError')) $('#statusNikError').hidden = !noStatus;
  if (noStatus) bad ||= $('#statusPunya');
  $(`#wizardSteps li[data-step="${n}"]`)?.classList.toggle('error', !!bad);
  if (bad) { showStep(n); bad.focus(); toast('Lengkapi isian wajib. NIK dan No. KK harus 16 digit.', 'warning'); }
  return !bad;
}
function health() {
  const h = $('#hpht').value;
  let hpl = '-', age = '-';
  if (h) {
    const start = Date.parse(h), days = Math.floor((Date.now() - start) / 864e5);
    hpl = new Date(start + 280 * 864e5).toLocaleDateString('id-ID', { dateStyle: 'long', timeZone: 'UTC' });
    if (days >= 0) age = `${Math.floor(days / 7)} minggu ${days % 7} hari`;
  }
  $('#hplValue').textContent = hpl; $('#usiaKehamilanValue').textContent = age;
  if ($('#hplInfo')) $('#hplInfo').hidden = !h;
  const lila = parseFloat($('#lila').value), bb = parseFloat($('#berat_badan_sebelum_hamil').value), tb = parseFloat($('#tinggi_sebelum_hamil').value) / 100;
  const info = $('#giziInfo');
  if (info) {
    info.hidden = !(lila || (bb && tb));
    info.textContent = [bb && tb ? `IMT ${(bb / tb / tb).toFixed(1)}` : '', lila ? (lila < 23.5 ? 'Risiko KEK (LiLA < 23,5 cm)' : 'LiLA normal') : ''].filter(Boolean).join(', ');
    info.classList.toggle('warning', lila > 0 && lila < 23.5); info.classList.toggle('success', !(lila < 23.5));
  }
  const born = $('#tanggal_lahir').value;
  if ($('#umurInfo')) $('#umurInfo').textContent = born ? `Umur ${Math.floor((Date.now() - Date.parse(born)) / 31557600000)} tahun` : '';
}
function jobState() {
  const other = $('#pekerjaan').value === 'Lainnya';
  $('#pekerjaanLainnyaWrap').hidden = !other;
}
function resetForm() {
  editing = null; form().reset();
  $('#ID_Data').value = '';
  $$('.is-invalid', form()).forEach(el => el.classList.remove('is-invalid'));
  $$('#wizardSteps li').forEach(li => li.classList.remove('error'));
  $('#Bulan').selectedIndex = [...$('#Bulan').options].filter(o => o.value).length === 12 ? new Date().getMonth() + ($('#Bulan').options[0].value ? 0 : 1) : 0;
  $('#Tahun').value = new Date().getFullYear();
  const desa = allowedDesa(), locked = !isAdmin() && desa.length === 1;
  $('#Desa').value = locked ? desa[0] : '';
  $('#Desa').disabled = locked;
  if ($('#desaLockInfo')) $('#desaLockInfo').hidden = !locked;
  onDesaChange(); nikState(); jobState(); health(); showStep(1);
  $('#formTitle').textContent = 'Tambah Data Ibu Hamil';
  $('#btnSubmitText').textContent = 'Simpan';
  $('#btnCancelEdit').hidden = true;
}
function editBumil(r) {
  resetForm(); editing = r;
  const set = n => {
    const el = field(n);
    if (!el) return;
    let v = String(pick(r, n));
    if (el.type === 'date') v = toISO(v);
    if (el.tagName === 'SELECT' && v && ![...el.options].some(o => o.value === v)) el.add(new Option(v, v));
    el.value = v;
  };
  set('Desa'); onDesaChange();
  new Set([...form().elements].map(e => e.name).filter(n => n && n !== 'Status_NIK')).forEach(set);
  $$('[name="Status_NIK"]', form()).forEach(x => x.checked = x.value === pick(r, 'Status_NIK'));
  const job = String(pick(r, 'pekerjaan'));
  if (job.startsWith('Lainnya - ')) { $('#pekerjaan').value = 'Lainnya'; $('#pekerjaan_lainnya').value = job.slice(10); }
  nikState(); jobState(); health();
  $('#formTitle').textContent = 'Edit Data Ibu Hamil';
  $('#btnSubmitText').textContent = 'Simpan Perubahan';
  $('#btnCancelEdit').hidden = false;
  showTab('form');
}
async function submitBumil(e) {
  e.preventDefault();
  if (step < 4) { if (validateStep(step)) showStep(step + 1); return; }
  if (![1, 2, 3, 4].every(validateStep)) return;
  const data = {};
  [...form().elements].forEach(el => { if (el.name && (el.type !== 'radio' || el.checked)) data[el.name] = el.value.trim(); });
  if (data.pekerjaan === 'Lainnya' && $('#pekerjaan_lainnya').value.trim()) data.pekerjaan = `Lainnya - ${$('#pekerjaan_lainnya').value.trim()}`;
  data.ID_Data ||= uuid();
  const pending = queue().find(q => q.data.ID_Data === data.ID_Data);
  const op = pending ? pending.op : editing ? 'update' : 'save';
  if (!putQueue(op, data)) return;
  resetForm(); showTab('data'); renderAll();
  if (!navigator.onLine) return toast('Offline: data disimpan di antrean', 'warning');
  loading(true, 'Menyimpan…');
  await sync();
  loading(false);
}

/* ---------- Admin ---------- */
const wid = w => String(pick(w, 'ID_Wilayah', 'ID'));
const uid = u => String(pick(u, 'ID_User', 'ID'));
function renderAdmin() {
  if (!isAdmin()) return;
  const table = (body, empty, search, list, id, cols) => {
    const t = $(search).value.toLowerCase();
    const rows = list.filter(x => cols.some(c => String(pick(x, ...c)).toLowerCase().includes(t)));
    $(body).innerHTML = rows.map(x => `<tr data-id="${esc(id(x))}">${cols.map((c, i) => `<td data-label="${esc(c[0].replace(/_/g, ' '))}" class="${i ? '' : 'cell-main'}">${esc(pick(x, ...c))}</td>`).join('')}<td data-label="Aksi"><button class="btn btn-sm btn-outline-secondary me-1" data-action="edit">Edit</button><button class="btn btn-sm btn-outline-danger" data-action="delete">Hapus</button></td></tr>`).join('');
    $(empty).hidden = rows.length > 0;
  };
  table('#wilayahTbody', '#wilayahEmpty', '#wilayahSearch', cache.wilayah, wid, [['Kecamatan'], ['Puskesmas'], ['Desa'], ['Posyandu']]);
  table('#userTbody', '#userEmpty', '#userSearch', cache.users, uid, [['Nama', 'Nama_Lengkap', 'namaLengkap'], ['Username'], ['Role'], ['Desa_Binaan'], ['Status']]);
  if ($('#desaDatalist')) $('#desaDatalist').innerHTML = uniq(cache.wilayah.map(w => pick(w, 'Desa'))).map(d => `<option value="${esc(d)}">`).join('');
}
function openWilayah(w) {
  $('#wilayahForm').reset();
  $('#wID').value = w ? wid(w) : '';
  ['Kecamatan', 'Puskesmas', 'Desa', 'Posyandu'].forEach(k => $('#w' + k).value = pick(w, k));
  modal('#modalWilayah').show();
}
function userRole() { $('#uDesaWrap').hidden = $('#uRole').value !== 'BIDAN'; }
function openUser(u) {
  $('#userForm').reset();
  $('#uID').value = u ? uid(u) : '';
  $('#uNama').value = pick(u, 'Nama', 'Nama_Lengkap', 'namaLengkap');
  $('#uUsername').value = pick(u, 'Username');
  if (u) { $('#uRole').value = pick(u, 'Role'); $('#uStatus').value = pick(u, 'Status'); }
  $('#uPassword').required = !u;
  if ($('#uPasswordReq')) $('#uPasswordReq').hidden = !!u;
  const mine = String(pick(u, 'Desa_Binaan')).split(',').map(s => s.trim());
  $('#desaBinaanChecklist').innerHTML = uniq(cache.wilayah.map(w => pick(w, 'Desa'))).map(d => `<label class="form-check"><input class="form-check-input" type="checkbox" value="${esc(d)}" ${mine.includes(d) ? 'checked' : ''}> ${esc(d)}</label>`).join('');
  userRole(); modal('#modalUser').show();
}
function adminSave(action, data, dialog) {
  if (!navigator.onLine) return toast('Pengaturan hanya bisa diubah saat online', 'warning');
  run(async () => { await api(action, { data, ...data }); if (dialog) modal(dialog).hide(); toast('Berhasil'); await refresh(true); });
}
function adminClick(e, list, id, open, delAction, key) {
  const btn = e.target.closest('[data-action]'), item = btn && list.find(x => id(x) === btn.closest('tr').dataset.id);
  if (!item) return;
  if (btn.dataset.action === 'edit') return open(item);
  confirmBox('Hapus data pengaturan ini?').then(ok => ok && adminSave(delAction, { ID: id(item), id: id(item), [key]: id(item) }));
}

/* ---------- Export ---------- */
function exportExcel(e) {
  e.preventDefault();
  if (!navigator.onLine) return toast('Export butuh koneksi internet', 'warning');
  const p = Object.fromEntries(new FormData(e.target));
  run(async () => {
    const d = await api('exportExcel', p), a = $('#exportDownloadLink');
    if (a.href.startsWith('blob:')) URL.revokeObjectURL(a.href);
    if (d.base64) {
      const bytes = Uint8Array.from(atob(d.base64), c => c.charCodeAt(0));
      a.href = URL.createObjectURL(new Blob([bytes], { type: d.mimeType }));
      a.download = d.fileName;
    } else { a.href = d.downloadUrl || d.url || d.link; a.removeAttribute('download'); a.target = '_blank'; a.rel = 'noopener'; }
    $('#exportFileName').textContent = d.fileName || 'Laporan BNBA';
    $('#exportResult').hidden = false;
    if (d.base64) a.click();
  });
}

function renderAll() { if (!session) return; fillSelects(); renderData(); renderAdmin(); updateBadge(); }

/* ---------- Event ---------- */
on('#loginForm', 'submit', e => {
  e.preventDefault();
  run(async () => {
    const d = await api('login', { username: $('#loginUsername').value.trim(), password: $('#loginPassword').value });
    const u = d.user || d;
    session = { token: d.token, user: {
      username: pick(u, 'Username'), nama: pick(u, 'Nama', 'Nama_Lengkap', 'namaLengkap', 'Username'),
      role: String(pick(u, 'Role')).toUpperCase(), desa: String(pick(u, 'Desa_Binaan', 'desaBinaan')) } };
    store('session', session); $('#loginForm').reset();
    await refresh(true); showApp(); sync();
  });
});
on('#btnTogglePassword', 'click', () => { const i = $('#loginPassword'); i.type = i.type === 'password' ? 'text' : 'password'; });
$$('[data-toggle-password]').forEach(b => b.onclick = () => { const i = $(b.dataset.togglePassword) || $('#' + b.dataset.togglePassword) || b.parentElement.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; });
on('#btnSaveApiUrl', 'click', () => { localStorage.setItem('apiUrl', $('#apiUrlInput').value.trim()); toast('URL API disimpan'); });
on('#btnTestApi', 'click', async () => {
  try { const j = await (await fetch(apiUrl() + '?action=ping')).json(); $('#apiTestResult').textContent = j.success ? 'Terhubung' : 'Server menolak'; }
  catch { $('#apiTestResult').textContent = 'Gagal terhubung'; }
});
on('#btnLogout', 'click', async () => {
  const n = queue().length;
  if (!await confirmBox(n ? `Ada ${n} data belum terkirim (tetap tersimpan di HP ini). Keluar?` : 'Keluar dari aplikasi?')) return;
  if (navigator.onLine) api('logout').catch(() => {});
  endSession();
});
on('#btnChangePassword', 'click', () => { $('#passwordForm').reset(); modal('#modalPassword').show(); });
on('#passwordForm', 'submit', e => {
  e.preventDefault();
  const oldPassword = $('#oldPassword').value, newPassword = $('#newPassword').value;
  if (newPassword !== $('#confirmPassword').value) return toast('Konfirmasi password tidak sama', 'warning');
  adminSave('changePassword', { oldPassword, newPassword }, '#modalPassword');
});
on('#btnSync', 'click', sync);
on('#btnRefreshData', 'click', () => refresh());
$$('.nav-btn[data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));
on('#fabAdd', 'click', () => { resetForm(); showTab('form'); });

['#fSearch', '#fBulan', '#fTahun', '#fDesa', '#fPosyandu', '#fSort'].forEach(s => on(s, s === '#fSearch' ? 'input' : 'change', () => {
  if (s === '#fDesa') { $('#fPosyandu').value = ''; fill($('#fPosyandu'), posyanduOf($('#fDesa').value)); }
  page = 1; renderData();
}));
on('#btnResetFilter', 'click', () => { ['#fSearch', '#fBulan', '#fTahun', '#fDesa', '#fPosyandu'].forEach(s => $(s).value = ''); page = 1; renderData(); });
on('#bumilPagination', 'click', e => { const p = e.target.dataset.page; if (p) { page = +p; renderData(); } });
on('#bumilTbody', 'click', e => {
  const btn = e.target.closest('[data-action]'), r = btn && records().find(x => String(pick(x, 'ID_Data')) === btn.closest('tr').dataset.id);
  if (r) ({ detail, edit: editBumil, delete: removeBumil })[btn.dataset.action](r);
});

on('#bumilForm', 'submit', submitBumil);
on('#btnNext', 'click', () => { if (validateStep(step)) showStep(step + 1); });
on('#btnPrev', 'click', () => showStep(step - 1));
on('#btnCancelEdit', 'click', () => { resetForm(); showTab('data'); });
on('#Desa', 'change', onDesaChange);
on('#pekerjaan', 'change', jobState);
$$('[name="Status_NIK"]').forEach(r => r.addEventListener('change', nikState));
$$('[data-digits]').forEach(i => i.addEventListener('input', () => { i.value = i.value.replace(/\D/g, '').slice(0, 16); counters(); }));
['#hpht', '#lila', '#berat_badan_sebelum_hamil', '#tinggi_sebelum_hamil', '#tanggal_lahir'].forEach(s => on(s, 'input', health));

on('#btnAddWilayah', 'click', () => openWilayah());
on('#btnAddUser', 'click', () => openUser());
on('#uRole', 'change', userRole);
on('#wilayahSearch', 'input', renderAdmin);
on('#userSearch', 'input', renderAdmin);
on('#wilayahTbody', 'click', e => adminClick(e, cache.wilayah, wid, openWilayah, 'deleteWilayah', 'ID_Wilayah'));
on('#userTbody', 'click', e => adminClick(e, cache.users, uid, openUser, 'deleteUser', 'ID_User'));
on('#wilayahForm', 'submit', e => {
  e.preventDefault();
  const data = { ID: $('#wID').value, ID_Wilayah: $('#wID').value };
  ['Kecamatan', 'Puskesmas', 'Desa', 'Posyandu'].forEach(k => data[k] = $('#w' + k).value.trim());
  adminSave('saveWilayah', data, '#modalWilayah');
});
on('#userForm', 'submit', e => {
  e.preventDefault();
  const role = $('#uRole').value, desa = $$('#desaBinaanChecklist input:checked').map(i => i.value);
  const noDesa = role === 'BIDAN' && !desa.length;
  $('#desaBinaanError').hidden = !noDesa;
  if (noDesa) return;
  // Kirim beberapa variasi nama field agar cocok dengan yang dibaca API.gs
  const data = {};
  const put = (keys, value) => keys.forEach(k => data[k] = value);
  put(['ID', 'id', 'ID_User'], $('#uID').value);
  put(['Nama', 'nama', 'Nama_Lengkap', 'nama_lengkap', 'namaLengkap'], $('#uNama').value.trim());
  put(['Username', 'username'], $('#uUsername').value.trim());
  put(['Password', 'password'], $('#uPassword').value);
  put(['Role', 'role'], role);
  put(['Status', 'status'], $('#uStatus').value);
  put(['Desa_Binaan', 'desa_binaan', 'desaBinaan'], role === 'BIDAN' ? desa.join(',') : '');
  adminSave('saveUser', data, '#modalUser');
});
on('#exportForm', 'submit', exportExcel);

let installEvent;
if ($('#btnInstallApp')) $('#btnInstallApp').hidden = true;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; $('#btnInstallApp').hidden = false; });
on('#btnInstallApp', 'click', () => installEvent?.prompt());
window.addEventListener('online', () => { updateBadge(); toast('Sinyal kembali. Tekan Sinkronkan Sekarang bila ada data tertunda.'); });
window.addEventListener('offline', updateBadge);

if ($('#apiUrlInput')) $('#apiUrlInput').value = localStorage.getItem('apiUrl') || '';
showApp();
if (session) refresh(true);
})();
