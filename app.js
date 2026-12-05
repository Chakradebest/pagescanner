'use strict';
{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const abs = p => new URL(p, location.href).href;

const LANGS = [['eng', 'English'], ['spa', 'Spanish'], ['fra', 'French'], ['deu', 'German'], ['ita', 'Italian'], ['por', 'Portuguese'], ['nld', 'Dutch'], ['pol', 'Polish'], ['swe', 'Swedish'], ['tur', 'Turkish'], ['rus', 'Russian'], ['ukr', 'Ukrainian'], ['ell', 'Greek'], ['ara', 'Arabic'], ['heb', 'Hebrew'], ['hin', 'Hindi'], ['ben', 'Bengali'], ['chi_sim', 'Chinese (simplified)'], ['chi_tra', 'Chinese (traditional)'], ['jpn', 'Japanese'], ['kor', 'Korean'], ['vie', 'Vietnamese'], ['ind', 'Indonesian']];
const MAX_SIDE = 3000;          // long side fed to OCR: ~300 dpi for a book page that fills the frame
const S = { pages: [], paused: false };
let seq = Date.now(), openId = null;

/* ================= storage: keeps the book if the page reloads ================= */
let dbp = null;
try { dbp = new Promise((res, rej) => { const r = indexedDB.open('bookscan', 2); r.onupgradeneeded = () => { const db = r.result; if (!db.objectStoreNames.contains('p')) db.createObjectStore('p', { keyPath: 'id' }); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); dbp.catch(() => {}); } catch (e) {}
async function store(fn) { try { const db = await dbp; fn(db.transaction('p', 'readwrite').objectStore('p')); } catch (e) {} }
function persist(p) {
  const { url, ...rest } = p;
  store(o => o.put({ ...rest, status: p.status === 'done' ? 'done' : 'queued', order: S.pages.indexOf(p) }));
}
function persistAll() { S.pages.forEach(persist); }
const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } };
async function load() {
  $('#title').value = ls('bookTitle') || '';
  $('#spread').checked = ls('spread') === '1';
  $('#enhance').checked = ls('enhance') !== '0';
  try {
    const db = await dbp;
    const all = await new Promise((res, rej) => { const r = db.transaction('p').objectStore('p').getAll(); r.onsuccess = () => res(r.result); r.onerror = rej; });
    all.sort((a, b) => a.order - b.order);
    for (const r of all) S.pages.push({ ...r, url: URL.createObjectURL(r.img) });
  } catch (e) {}
  render(); pump();
}

/* ================= image preparation ================= */
const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const jpeg = (c, q) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
function enhance(ctx, w, h) {
  // grey + contrast stretch: paper goes white, ink goes black, detail kept
  const im = ctx.getImageData(0, 0, w, h), d = im.data, hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) { const g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; d[i] = g; hist[g]++; }
  const n = w * h; let lo = 0, hi = 255, acc = 0;
  for (; lo < 255; lo++) { acc += hist[lo]; if (acc > n * 0.01) break; }
  acc = 0; for (; hi > 0; hi--) { acc += hist[hi]; if (acc > n * 0.05) break; }
  const span = Math.max(40, hi - lo), lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) lut[v] = Math.round(Math.pow(Math.min(1, Math.max(0, (v - lo) / span)), 1.3) * 255);
  for (let i = 0; i < d.length; i += 4) { const g = lut[d[i]]; d[i] = d[i + 1] = d[i + 2] = g; }
  ctx.putImageData(im, 0, 0);
}
// Draw a region of src into a new canvas: scaled, optionally turned by quarter turns (deg) and/or a small skew angle (radians).
function draw(src, sx, sy, sw, sh, max, opt = {}) {
  const k = Math.min(1, max / Math.max(sw, sh)), w = Math.round(sw * k), h = Math.round(sh * k);
  const quarter = (opt.deg || 0) % 180 !== 0;
  const c = quarter ? canvasOf(h, w) : canvasOf(w, h), ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((opt.deg || 0) * Math.PI / 180 + (opt.rad || 0));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (opt.enhance) enhance(ctx, c.width, c.height);
  return c;
}
let prepChain = Promise.resolve();
function addImage(source) {
  // source: File/Blob or ImageBitmap/canvas. Processed one at a time, in order.
  prepChain = prepChain.then(async () => {
    let bmp;
    try { bmp = source instanceof Blob ? await createImageBitmap(source, { imageOrientation: 'from-image' }) : source; }
    catch (e) { note('A photo could not be opened. Use JPEG or PNG photos.'); return; }
    const W = bmp.width, H = bmp.height, enh = $('#enhance').checked;
    const parts = $('#spread').checked ? [[0, 0, W / 2, H], [W / 2, 0, W / 2, H]] : [[0, 0, W, H]];
    for (const r of parts) {
      const c = draw(bmp, ...r, MAX_SIDE, { enhance: enh });
      const img = await jpeg(c, 0.9);
      const p = { id: 'p' + (seq++), img, w: c.width, h: c.height, url: URL.createObjectURL(img), status: 'queued', text: '', chapter: '' };
      S.pages.push(p); persist(p);
    }
    if (bmp.close) bmp.close();
    render(); pump();
  }).catch(e => note('Could not add a photo: ' + e.message));
  return prepChain;
}
$('#pick').onchange = e => { for (const f of e.target.files) addImage(f); e.target.value = ''; };

/* ================= OCR engine (Tesseract, runs on the phone) ================= */
const E = { workers: [], idle: [], lang: null, ready: null, active: 0, failed: false };
const nWorkers = () => Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1, (navigator.deviceMemory || 4) >= 4 ? 3 : 2));
function langPath(code) { return code === 'eng' ? abs('vendor/lang') : 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/' + code + '/4.0.0_best_int'; }
function startEngine(code) {
  if (E.lang === code && E.ready) return E.ready;
  const old = E.workers; E.workers = []; E.idle = []; old.forEach(w => w.terminate().catch(() => {}));
  E.lang = code; E.failed = false;
  const n = nWorkers(); let loaded = 0;
  setEngine('Preparing the text reader…');
  E.ready = (async () => {
    const make = async () => {
      const w = await Tesseract.createWorker(code, 1, {
        workerPath: abs('vendor/worker.min.js'), corePath: abs('vendor/core'), langPath: langPath(code),
        workerBlobURL: false, gzip: true, cacheMethod: 'write',
        logger: m => { if (/loading/.test(m.status) && loaded === 0) setEngine('Preparing the text reader… ' + Math.round((m.progress || 0) * 100) + '%'); },
      });
      await w.setParameters({ user_defined_dpi: '300', preserve_interword_spaces: '1', tessedit_pageseg_mode: '3' });
      loaded++; E.workers.push(w); E.idle.push(w); pump(); return w;
    };
    await make();                          // first one ready quickly; then the rest
    setEngine('');
    for (let i = 1; i < n; i++) make().catch(() => {});
  })().catch(e => { E.failed = true; E.ready = null; setEngine('The text reader could not start (' + (e.message || e) + '). For other languages you need to be online the first time. Reload to try again.'); throw e; });
  return E.ready;
}
function setEngine(t) { $('#engine').textContent = t; }

function findChapter(blocks, H) {
  const lines = [];
  for (const b of blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    const t = (l.text || '').replace(/\s+/g, ' ').trim();
    if (t) lines.push({ t, h: l.rowAttributes?.rowHeight || (l.bbox.y1 - l.bbox.y0), y: l.bbox.y0, c: l.confidence });
  }
  if (lines.length < 2) return '';
  const hs = lines.map(l => l.h).sort((a, b) => a - b), med = hs[Math.floor(hs.length / 2)];
  const top = lines.filter(l => l.y < H * 0.5 && l.c > 45);
  const kw = /^(chapter|chap\.|part|book|prologue|epilogue|introduction|preface|foreword|afterword|appendix|interlude|conclusion|acknowledg|kapitel|cap[ií]tulo|chapitre|capitolo|teil|parte|partie)\b/i;
  const words = l => /[\p{L}\p{N}]{2,}|^[\p{N}IVXLC]+$/u.test(l.t);
  let pick = [];
  const k = top.findIndex(l => kw.test(l.t) && l.t.length < 70);
  if (k >= 0) {
    pick = [top[k]];
    const nx = top[k + 1];
    if (nx && nx.h >= med * 1.25 && words(nx) && !kw.test(nx.t)) pick.push(nx);
  } else {
    const big = top.filter(l => l.h >= med * 1.5 && words(l));
    if (big.length && big.length <= 4 && lines.length >= 4) pick = big.slice(0, 2).filter(l => l.y - big[0].y < big[0].h * 6);
  }
  if (!pick.length) return '';
  let t = pick.map(l => l.t.replace(/[.:]+$/, '')).join(': ');
  if (/^([0-9]{1,3}|[IVXLC]{1,7})(:|$)/.test(t)) t = 'Chapter ' + t;
  return t.slice(0, 100);
}
function cleanText(blocks, H) {
  const lineOf = l => ({ t: (l.text || '').replace(/\s+/g, ' ').trim(), x0: l.bbox.x0, x1: l.bbox.x1, y0: l.bbox.y0, y1: l.bbox.y1, h: l.rowAttributes?.rowHeight || (l.bbox.y1 - l.bbox.y0) });
  const bl = (blocks || []).map(b => (b.paragraphs || []).flatMap(p => (p.lines || []).map(lineOf)).filter(l => l.t)).filter(x => x.length);
  const all = bl.flat(); if (!all.length) return '';
  const med = all.map(l => l.h).sort((a, b) => a - b)[Math.floor(all.length / 2)];
  const pn = /^[-–—\s]*([0-9]{1,4}|[ivxlc]{1,7})[-–—\s]*$/i;
  // running header / footer / page number: a lone short line at the very top or bottom edge
  const edge = b => b.length <= 2 && b.every(l => l.t.length < 60 && l.h <= med * 1.25) && (b[0].y0 < H * 0.09 || b[b.length - 1].y1 > H * 0.92 || b.every(l => pn.test(l.t)));
  const paras = [];
  for (const b of bl) {
    if (bl.length > 1 && edge(b)) continue;
    const left = Math.min(...b.map(l => l.x0)), right = Math.max(...b.map(l => l.x1)), wid = right - left;
    const pitches = b.slice(1).map((l, i) => l.y0 - b[i].y0).sort((x, y) => x - y), pitch = pitches[Math.floor(pitches.length / 2)] || med * 1.5;
    let s = '', prev = null;
    for (const l of b) {
      if (prev) {
        const gap = l.y0 - prev.y0 > pitch * 1.4, indent = l.x0 - left > med * 0.9 && wid > med * 15;
        const shortEnd = prev.x1 < right - wid * 0.12 && /[.!?:"”’»)]$/.test(prev.t);
        const sizeJump = Math.abs(l.h - prev.h) > med * 0.35;
        if (gap || indent || shortEnd || sizeJump) { paras.push(s); s = ''; }
      }
      if (!s) s = l.t;
      else if (/[\p{L}]-$/u.test(s) && /^\p{Ll}/u.test(l.t)) s = s.slice(0, -1) + l.t;
      else s += ' ' + l.t;
      prev = l;
    }
    if (s) paras.push(s);
  }
  // re-join a paragraph that was split mid-sentence across layout blocks
  const out = [];
  for (const t of paras) {
    const last = out[out.length - 1];
    if (last && !/[.!?:"”’»)]$/.test(last) && /^[\p{Ll}]/u.test(t)) out[out.length - 1] = /[\p{L}]-$/u.test(last) ? last.slice(0, -1) + t : last + ' ' + t;
    else out.push(t);
  }
  return out.join('\n\n');
}
async function ocr(p, w) {
  p.status = 'reading'; p.err = ''; render();
  try {
    const r = await w.recognize(p.img, { rotateAuto: true, pdfTextOnly: true }, { text: false, blocks: true, pdf: true });
    if (!S.pages.includes(p)) return;
    const d = r.data, rad = d.rotateRadians || 0;
    if (Math.abs(rad) >= 0.005) {
      // straighten the stored photo exactly as the reader did, so the hidden text sits on the words
      const bmp = await createImageBitmap(p.img), c = draw(bmp, 0, 0, p.w, p.h, 1e5, { rad: rad });
      if (bmp.close) bmp.close();
      p.img = await jpeg(c, 0.9); URL.revokeObjectURL(p.url); p.url = URL.createObjectURL(p.img);
    }
    p.tpdf = new Uint8Array(d.pdf).buffer;
    p.text = cleanText(d.blocks, p.h);
    if (!p.chapterEdited) p.chapter = findChapter(d.blocks, p.h);
    p.status = 'done';
  } catch (e) {
    p.status = 'error'; p.err = 'Failed'; console.error(e);
  }
  persist(p); render();
}
function pump() {
  if (S.paused || !S.pages.some(p => p.status === 'queued')) return;
  if (!E.ready && !E.failed) { startEngine($('#lang').value).catch(() => {}); return; }
  while (E.idle.length) {
    const p = S.pages.find(x => x.status === 'queued'); if (!p) break;
    const w = E.idle.shift();
    ocr(p, w).finally(() => { if (E.workers.includes(w)) E.idle.push(w); pump(); });
  }
}

/* ================= camera ================= */
const C = { stream: null, track: null, ic: null, busy: false, auto: false, timer: null, prev: null, moved: false, still: 0, wake: null, n: 0 };
async function openCam() {
  if (!navigator.mediaDevices?.getUserMedia) { $('#pick').click(); return; }
  try {
    C.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 4096 }, height: { ideal: 3072 } } });
  } catch (e) {
    note('Camera not available (' + (e.name || 'error') + '). Allow camera access for this site, or use Add photos.'); return;
  }
  C.track = C.stream.getVideoTracks()[0];
  try { await C.track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) {}
  C.ic = ('ImageCapture' in window) ? new ImageCapture(C.track) : null;
  const caps = C.track.getCapabilities ? C.track.getCapabilities() : {};
  $('#torch').hidden = !caps.torch;
  const v = $('#video'); v.srcObject = C.stream; await v.play().catch(() => {});
  $('#cam').classList.add('open'); C.n = 0; camCount();
  try { C.wake = await navigator.wakeLock?.request('screen'); } catch (e) {}
  if (C.auto) startAuto();
}
function closeCam() {
  stopAuto();
  C.stream?.getTracks().forEach(t => t.stop()); C.stream = null;
  $('#cam').classList.remove('open'); $('#torch').setAttribute('aria-pressed', 'false');
  try { C.wake?.release(); } catch (e) {}
}
function camCount() { $('#count').textContent = C.n ? C.n + ' taken · ' + S.pages.length + ' pages in book' : S.pages.length + ' pages in book'; }
async function shoot() {
  if (C.busy || !C.stream) return; C.busy = true;
  const f = $('#flash'); f.style.opacity = '.7'; setTimeout(() => f.style.opacity = '0', 120);
  navigator.vibrate?.(25);
  try {
    const v = $('#video'); let src;
    // a 4K video frame is instant; on lower-res streams take a full-resolution still instead
    if (Math.max(v.videoWidth, v.videoHeight) >= 2400 || !C.ic) src = await createImageBitmap(v);
    else { try { src = await C.ic.takePhoto(); } catch (e) { src = await createImageBitmap(v); } }
    const small = await createImageBitmap(src, { resizeWidth: 120, resizeQuality: 'low' }).catch(() => null);
    if (small) { const c = canvasOf(small.width, small.height); c.getContext('2d').drawImage(small, 0, 0); $('#last').src = c.toDataURL('image/jpeg', 0.6); }
    C.n++; addImage(src).then(camCount); camCount();
  } catch (e) { $('#hint').textContent = 'Could not take the photo. Try again.'; }
  C.busy = false;
}
// Auto-capture: after the page is turned (movement), shoot once the picture holds still.
function startAuto() {
  stopAuto(); const c = canvasOf(64, 48), ctx = c.getContext('2d', { willReadFrequently: true }), v = $('#video');
  C.moved = C.n === 0 ? true : C.moved; C.still = 0; C.prev = null;
  C.timer = setInterval(() => {
    if (!v.videoWidth || C.busy) return;
    ctx.drawImage(v, 0, 0, 64, 48); const d = ctx.getImageData(0, 0, 64, 48).data;
    const g = new Uint8Array(64 * 48); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] + d[i * 4 + 1] * 2 + d[i * 4 + 2]) >> 2;
    if (C.prev) {
      let s = 0; for (let i = 0; i < g.length; i++) s += Math.abs(g[i] - C.prev[i]); s /= g.length;
      if (s > 10) { C.moved = true; C.still = 0; $('#hint').textContent = 'Hold still…'; }
      else if (C.moved && s < 2.5) { if (++C.still >= 5) { C.moved = false; C.still = 0; shoot(); $('#hint').textContent = 'Got it. Turn the page.'; } }
      else if (C.moved) C.still = 0;
    }
    C.prev = g;
  }, 140);
  $('#hint').textContent = 'Auto is on: turn the page, then hold still.';
}
function stopAuto() { clearInterval(C.timer); C.timer = null; }
$('#openCam').onclick = openCam;
$('#camDone').onclick = closeCam;
$('#shutter').onclick = shoot;
$('#auto').onclick = () => { C.auto = !C.auto; $('#auto').setAttribute('aria-pressed', C.auto); if (C.auto) startAuto(); else { stopAuto(); $('#hint').textContent = 'Tap the white button to take a page'; } };
$('#torch').onclick = async () => { const on = $('#torch').getAttribute('aria-pressed') !== 'true'; try { await C.track.applyConstraints({ advanced: [{ torch: on }] }); $('#torch').setAttribute('aria-pressed', on); } catch (e) {} };
document.addEventListener('visibilitychange', () => { if (document.hidden && C.stream) closeCam(); });

/* ================= UI ================= */
function note(t) { $('#warn').innerHTML = t ? `<div class="note">${esc(t)}</div>` : ''; }
const STATUS = { done: 'Read', reading: 'Reading', queued: 'Waiting', error: 'Failed' };
function render() {
  const P = S.pages, done = P.filter(p => p.status === 'done').length, q = P.filter(p => p.status === 'queued' || p.status === 'reading').length, err = P.filter(p => p.status === 'error').length;
  $('#stat').innerHTML = `<span><b>${P.length}</b>pages</span><span><b>${done}</b>read</span>${q ? `<span><b>${q}</b>waiting</span>` : ''}${err ? `<span class="s-error"><b>${err}</b>failed</span>` : ''}`;
  $('#progW').hidden = !P.length; $('#prog').style.width = P.length ? (done / P.length * 100) + '%' : '0';
  $('#ctl').innerHTML = err ? '<button id="retry">Retry failed pages</button>' : '';
  $('#grid').innerHTML = P.length
    ? P.map((p, i) => `<button class="pg" data-id="${p.id}" aria-label="Page ${i + 1}">${p.chapter ? `<span class="ch">${esc(p.chapter)}</span>` : ''}<img src="${p.url}" alt="" loading="lazy"><span class="cap"><span>${i + 1}</span><span class="s-${p.status}">${STATUS[p.status]}</span></span></button>`).join('')
    : `<div class="empty"><svg viewBox="0 0 120 90" aria-hidden="true"><path d="M60 18C46 10 26 9 8 12v66c18-3 38-2 52 6 14-8 34-9 52-6V12C94 9 74 10 60 18Z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M60 18v66" stroke="currentColor" stroke-width="3"/><path d="M18 26h30M18 36h32M18 46h28M18 56h31M70 26h32M70 36h30M70 46h32M70 56h26" stroke="currentColor" stroke-width="2" opacity=".5"/></svg>No pages yet. Tap <b>Scan pages</b> below to start.</div>`;
  const ch = P.map((p, i) => p.chapter ? { t: p.chapter, i, id: p.id } : null).filter(Boolean);
  $('#chl').innerHTML = ch.length ? ch.map(c => `<li><span class="n">p. ${c.i + 1}</span><span>${esc(c.t)}</span><button data-ch="${c.id}">Edit</button></li>`).join('') : `<li class="mute small" style="display:block">None found yet.</li>`;
  $('#pdf').disabled = $('#txt').disabled = $('#copy').disabled = !P.length;
  if ($('#cam').classList.contains('open')) camCount();
}
$('#ctl').onclick = e => { if (e.target.id === 'retry') { S.pages.forEach(p => { if (p.status === 'error') p.status = 'queued'; }); render(); pump(); } };
$('#grid').onclick = e => { const b = e.target.closest('.pg'); if (b) openSheet(b.dataset.id); };
$('#chl').onclick = e => { const b = e.target.closest('[data-ch]'); if (b) openSheet(b.dataset.ch, true); };
$('#title').oninput = () => ls('bookTitle', $('#title').value);
$('#spread').onchange = () => ls('spread', $('#spread').checked ? '1' : '0');
$('#enhance').onchange = () => ls('enhance', $('#enhance').checked ? '1' : '0');
$('#lang').innerHTML = LANGS.map(([c, n]) => `<option value="${c}">${n}</option>`).join('');
$('#lang').value = ls('lang') || 'eng';
$('#lang').onchange = () => {
  ls('lang', $('#lang').value); E.ready = null; E.failed = false;
  startEngine($('#lang').value).catch(() => {});
  if (S.pages.some(p => p.status === 'done')) note('New language applies to new pages. To re-read an earlier page, tap it and choose Re-read.');
};

const cur = () => S.pages.find(p => p.id === openId);
function openSheet(id, focusCh) {
  openId = id; const p = cur(); if (!p) return;
  $('#sImg').src = p.url; $('#sCh').value = p.chapter || ''; $('#sTx').value = p.text || '';
  $('#sheet').classList.add('open'); (focusCh ? $('#sCh') : $('#sSave')).focus();
}
const closeSheet = () => { $('#sheet').classList.remove('open'); openId = null; };
$('#sX').onclick = closeSheet;
$('#sheet').onclick = e => { if (e.target.id === 'sheet') closeSheet(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeSheet(); if (C.stream) closeCam(); } if (e.key === ' ' && C.stream) { e.preventDefault(); shoot(); } });
$('#sSave').onclick = () => { const p = cur(); if (!p) return; p.text = $('#sTx').value; const ch = $('#sCh').value.trim(); if (ch !== (p.chapter || '')) p.chapterEdited = true; p.chapter = ch; persist(p); render(); closeSheet(); };
$('#sRe').onclick = () => { const p = cur(); if (!p) return; p.status = 'queued'; p.chapterEdited = false; closeSheet(); render(); pump(); };
$('#sRot').onclick = async () => {
  const p = cur(); if (!p) return; closeSheet();
  const bmp = await createImageBitmap(p.img), c = draw(bmp, 0, 0, p.w, p.h, 1e5, { deg: 90 }); if (bmp.close) bmp.close();
  p.img = await jpeg(c, 0.9); p.w = c.width; p.h = c.height; URL.revokeObjectURL(p.url); p.url = URL.createObjectURL(p.img);
  p.status = 'queued'; p.chapterEdited = false; p.tpdf = null; persist(p); render(); pump();
};
const move = d => { const p = cur(), i = S.pages.indexOf(p), j = i + d; if (!p || j < 0 || j >= S.pages.length) return; S.pages.splice(i, 1); S.pages.splice(j, 0, p); persistAll(); render(); };
$('#sL').onclick = () => move(-1); $('#sR').onclick = () => move(1);
$('#sDel').onclick = () => { const p = cur(); if (!p) return; S.pages.splice(S.pages.indexOf(p), 1); store(o => o.delete(p.id)); URL.revokeObjectURL(p.url); closeSheet(); persistAll(); render(); };
let armed = 0;
$('#clear').onclick = () => {
  if (Date.now() - armed > 4000) { armed = Date.now(); $('#clear').textContent = 'Tap again to delete all pages'; setTimeout(() => { $('#clear').textContent = 'Start a new book'; }, 4000); return; }
  S.pages.forEach(p => URL.revokeObjectURL(p.url)); S.pages = []; store(o => o.clear()); $('#title').value = ''; ls('bookTitle', ''); armed = 0; $('#clear').textContent = 'Start a new book'; render();
};

/* ================= export ================= */
const bookName = () => ($('#title').value.trim() || 'Scanned book').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 120);
const allText = () => S.pages.map(p => (p.chapter ? '\n\n' + p.chapter.toUpperCase() + '\n\n' : '') + (p.text || '')).join('\n\n').replace(/\n{4,}/g, '\n\n\n').trim();
async function saveFile(name, blob) {
  const file = new File([blob], name, { type: blob.type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  $('#out').innerHTML = `Saved <b>${esc(name)}</b> to your Downloads. `;
  if (navigator.canShare?.({ files: [file] })) {
    const b = document.createElement('button'); b.textContent = 'Share / send to PC'; b.style.marginTop = '8px';
    b.onclick = () => navigator.share({ files: [file], title: name }).catch(() => {});
    $('#out').appendChild(b);
  }
}
$('#txt').onclick = () => saveFile(bookName() + '.txt', new Blob([allText()], { type: 'text/plain;charset=utf-8' }));
$('#copy').onclick = async () => { try { await navigator.clipboard.writeText(allText()); $('#out').textContent = 'All text copied.'; } catch (e) { $('#out').textContent = 'Copy was blocked. Use Save text instead.'; } };
$('#pdf').onclick = async () => {
  const b = $('#pdf'), pending = S.pages.filter(p => p.status !== 'done').length;
  b.disabled = true; b.textContent = 'Building PDF…';
  try {
    const bytes = await buildPdf(n => { b.textContent = `Building PDF… ${n}/${S.pages.length}`; });
    await saveFile(bookName() + '.pdf', new Blob([bytes], { type: 'application/pdf' }));
    if (pending) $('#out').insertAdjacentText('afterbegin', `Note: ${pending} page(s) were not read yet and have no copyable text. `);
  } catch (e) { console.error(e); $('#out').textContent = 'Could not build the PDF: ' + (e.message || e); }
  b.disabled = false; b.textContent = 'Save searchable PDF';
};

async function buildPdf(progress) {
  const L = PDFLib, doc = await L.PDFDocument.create(), ctx = doc.context;
  doc.setTitle(bookName()); doc.setCreator('Book Scanner'); doc.setProducer('Book Scanner (Tesseract OCR)');
  doc.setLanguage(({ eng: 'en', spa: 'es', fra: 'fr', deu: 'de', ita: 'it', por: 'pt' })[$('#lang').value] || '');
  const hb = await doc.embedFont(L.StandardFonts.HelveticaBold), hr = await doc.embedFont(L.StandardFonts.Helvetica);
  const okSet = new Set(hr.getCharacterSet());
  const latin = s => [...s].map(ch => okSet.has(ch.codePointAt(0)) ? ch : ([...ch.normalize('NFKD')].filter(c => okSet.has(c.codePointAt(0))).join('') || '?')).join('');
  const chapters = S.pages.map((p, i) => p.chapter ? { t: p.chapter, i } : null).filter(Boolean);
  const PER = 28, tocPages = [];
  for (let k = 0; k < Math.ceil(chapters.length / PER); k++) tocPages.push(doc.addPage([612, 792]));
  const refs = [];
  for (let i = 0; i < S.pages.length; i++) {
    const p = S.pages[i], img = await doc.embedJpg(await p.img.arrayBuffer());
    const W = 612, H = Math.round(612 * p.h / p.w), pg = doc.addPage([W, H]);
    pg.drawImage(img, { x: 0, y: 0, width: W, height: H });
    if (p.status === 'done' && p.tpdf) {
      // Tesseract's own invisible, word-positioned text layer (works for every language)
      const [layer] = await doc.embedPdf(p.tpdf.slice(0));
      pg.drawPage(layer, { x: 0, y: 0, width: W, height: H });
    }
    refs.push(pg.ref); progress(i + 1);
    if (i % 6 === 5) await new Promise(r => setTimeout(r));
  }
  if (chapters.length) {
    tocPages.forEach((tp, k) => {
      let y = 792 - 72;
      if (k === 0) { tp.drawText(latin(bookName()), { x: 64, y, size: 20, font: hb, maxWidth: 484 }); y -= 36; tp.drawText('Contents', { x: 64, y, size: 14, font: hb }); y -= 30; }
      for (const c of chapters.slice(k * PER, (k + 1) * PER)) {
        let t = latin(c.t); const full = t; while (t.length > 3 && hr.widthOfTextAtSize(t, 12) > 410) t = t.slice(0, -2);
        if (t !== full) t = t.trimEnd() + '...';
        const num = String(c.i + 1 + tocPages.length);
        tp.drawText(t, { x: 64, y, size: 12, font: hr, color: L.rgb(0.1, 0.2, 0.55) });
        tp.drawText(num, { x: 548 - hr.widthOfTextAtSize(num, 12), y, size: 12, font: hr });
        tp.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [60, y - 4, 552, y + 14], Border: [0, 0, 0], Dest: [refs[c.i], 'XYZ', null, null, null] })));
        y -= 22;
      }
    });
    // Bookmarks: the chapter list in the side panel of any PDF reader
    const outRef = ctx.nextRef(), items = [{ t: 'Contents', ref: tocPages[0].ref }, ...chapters.map(c => ({ t: c.t, ref: refs[c.i] }))], ir = items.map(() => ctx.nextRef());
    items.forEach((it, k) => {
      const d = { Title: L.PDFHexString.fromText(it.t), Parent: outRef, Dest: [it.ref, 'XYZ', null, null, null] };
      if (k > 0) d.Prev = ir[k - 1];
      if (k < items.length - 1) d.Next = ir[k + 1];
      ctx.assign(ir[k], ctx.obj(d));
    });
    ctx.assign(outRef, ctx.obj({ Type: 'Outlines', First: ir[0], Last: ir[ir.length - 1], Count: items.length }));
    doc.catalog.set(L.PDFName.of('Outlines'), outRef);
    doc.catalog.set(L.PDFName.of('PageMode'), L.PDFName.of('UseOutlines'));
  }
  return doc.save();
}
window.__bs = { S, buildPdf, E };

/* ================= start ================= */
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
if (!window.Tesseract || !window.PDFLib) note('Some app files did not load. Check that the whole folder (including vendor/) was uploaded, then reload.');
else load();
}
