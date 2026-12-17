// app.js — 화상과외 노트
import { getStroke } from './vendor/perfect-freehand.js';
import * as C from './core.js';

const CFG = Object.assign({ prefix: 'yjnote-', iceServers: [{ urls: 'stun:stun.l.google.com:19302' }], signal: { host: '0.peerjs.com', port: 443, path: '/', secure: true } }, window.TUTOR_CONFIG || {});
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = {
  get(k, d) { try { const v = localStorage.getItem('yjnote.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('yjnote.' + k, JSON.stringify(v)); } catch {} },
};

// ---------------- 상태 ----------------
const PEN_COLORS = ['#1b2a33', '#e5484d', '#2a6fdb', '#12957a', '#e8830c', '#7a5af0'];
const HL_COLORS = ['#ffe066', '#a9e5bb', '#9fd3f2', '#ffb8b0', '#e3c4f5'];
const SIZES = { pen: [1.6, 2.6, 4, 6.5], hl: [14, 22, 32], eraser: [8, 18, 36] };

const S = {
  role: null, name: LS.get('name', ''), room: '', peerName: '',
  doc: null, assets: {}, imgs: {},
  tool: 'pen', prevTool: 'eraser',
  pen: LS.get('pen', { size: 2.6, style: 'fountain' }),
  penColor: Object.assign({ t: '#1b2a33', s: '#1b2a33', corr: '#e5484d', q: '#7a5af0' }, LS.get('penColor', {})),
  hl: LS.get('hl', { color: '#ffe066', size: 22 }),
  eraser: LS.get('eraser', { mode: 'stroke', size: 18 }),
  opt: LS.get('opt', { stylusOnly: false, autoStylus: true, snap: true }),
  stylusSeen: false, penDownAt: 0, penUpAt: 0,
  undo: [], redo: [], clip: null,
  boards: [], active: null, split: false, showNb: null,
  hideCorr: false, badge: {}, peerView: null, lastView: null,
  vFollow: true, vViews: {}, vSound: false, vkey: '', askOn: false,
  connected: false, fresh: false, mats: null,
  dev: LS.get('dev', '') || (() => { const d = C.uid(10); LS.set('dev', d); return d; })(),
  penHoverAt: 0,
};

// ---------------- 공용 ----------------
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms);
}
// 역할: t 선생님(방장), s 학생, v 선생님 보조 화면(PC에서 보기만)
const canEdit = (nb) => S.role === 't' || (S.role === 's' && (nb === 's' || S.askOn));
// 페이지 추가·삭제·배경·교재는 자기 노트에만 (질문하기 중에도 선생님 노트의 쪽은 못 바꿔요)
const canPage = (nb) => S.role === 't' || (S.role === 's' && nb === 's');
const isHidden = (nb, s) => S.hideCorr && nb === 's' && s.by === 't';
const canTouchStroke = (nb, s) => !isHidden(nb, s) && (S.role === 't' || s.by !== 't');
function nbName(nb) {
  if (S.role === 't') return nb === 't' ? '내 노트' : '학생 노트';
  if (S.role === 'v') return nb === 't' ? '선생님 노트' : '학생 노트';
  return nb === 's' ? '내 노트' : (S.askOn ? '선생님 노트 (질문 중)' : '선생님 노트');
}
function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------------- 저장 (IndexedDB) ----------------
// 아이폰 사파리는 열기가 멈추거나, 백그라운드에 다녀오면 연결이 끊기기도 해서 시간 제한과 재시도를 둬요
const DB = {
  db: null, opening: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    if (this.opening) return this.opening;
    this.opening = new Promise((res) => {
      let done = false;
      const fin = (v) => { if (!done) { done = true; this.opening = null; res(v); } };
      try {
        const r = indexedDB.open('yjnote', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('docs'); r.result.createObjectStore('assets'); };
        r.onsuccess = () => {
          const db = r.result;
          db.onclose = () => { if (this.db === db) this.db = null; };
          db.onversionchange = () => { try { db.close(); } catch {} if (this.db === db) this.db = null; };
          this.db = db; fin(db);
        };
        r.onerror = () => fin(null);
      } catch { fin(null); }
      setTimeout(() => fin(this.db), 2500);
    });
    return this.opening;
  },
  async tx(store, mode, fn) {
    for (let k = 0; k < 2; k++) {
      const db = await this.open(); if (!db) return null;
      try {
        return await new Promise((res) => {
          const t = db.transaction(store, mode);
          const r = fn(t.objectStore(store));
          t.oncomplete = () => res(r && r.result !== undefined ? r.result : null);
          t.onerror = t.onabort = () => res(null);
        });
      } catch { this.db = null; }
    }
    return null;
  },
  get(store, key) { return this.tx(store, 'readonly', (os) => os.get(key)); },
  put(store, key, val) { return this.tx(store, 'readwrite', (os) => os.put(val, key)); },
};
try { navigator.storage && navigator.storage.persist && navigator.storage.persist().catch(() => {}); } catch {}

let saveTimer = 0;
function saveNow() {
  clearTimeout(saveTimer);
  if (!S.doc || !S.role) return;
  return DB.put('docs', S.role + ':' + S.room, { doc: S.doc, at: Date.now(), log: S.role === 's' ? Net.log : undefined, seq: S.role === 's' ? Net.seq : undefined });
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 700);
}
function addAsset(id, data, save = true) {
  if (!data || typeof data !== 'string') return;
  const known = S.assets[id] === data;
  S.assets[id] = data;
  if (!known || !S.imgs[id]) {
    const img = new Image();
    img.onload = () => { S.imgs[id] = img; dirtyAll(); if (id.startsWith(MAT)) for (const bd of S.boards) bd.scheduleHires(); };
    img.src = data;
  }
  if (save && !known) DB.put('assets', id, data);
}

// ---------------- 교재 (사이트의 materials 폴더) ----------------
const MAT = 'mat:';
function siteBase() {
  if (CFG.publicUrl) return CFG.publicUrl.replace(/\/?$/, '/');
  return new URL('./', location.href).href;
}
function matBase() { return (CFG.materialsBase || siteBase() + 'materials/').replace(/\/?$/, '/'); }
function matUrl(file) { return matBase() + String(file).split('/').map(encodeURIComponent).join('/'); }
function matTitle(file) { return String(file).split('/').pop().replace(/\.pdf$/i, ''); }
function parseMatId(id) {
  const k = id.lastIndexOf('#');
  return { file: id.slice(MAT.length, k), page: +id.slice(k + 1) };
}

const here = (p) => new URL(p, (import.meta && import.meta.url) || document.baseURI).href;
let pdfjs = null;
async function getPdfjs() {
  if (!pdfjs && window.pdfjsLib && window.pdfjsLib.getDocument) pdfjs = window.pdfjsLib; // 이미 실린 pdf.js가 있으면 그대로 씀
  if (!pdfjs) {
    const lib = await import('./vendor/pdf.min.js');
    lib.GlobalWorkerOptions.workerSrc = here('./vendor/pdf.worker.min.js');
    pdfjs = lib;
  }
  return pdfjs;
}
function pdfOpts(src) {
  return Object.assign({
    cMapUrl: here('./vendor/pdfjs/cmaps/'), cMapPacked: true,
    standardFontDataUrl: here('./vendor/pdfjs/standard_fonts/'),
    isEvalSupported: false,
  }, src);
}
const pdfCache = new Map(); // 교재 파일 → 열린 PDF
function matDoc(file) {
  let p = pdfCache.get(file);
  if (p) { pdfCache.delete(file); pdfCache.set(file, p); return p; }
  p = getPdfjs().then((lib) => lib.getDocument(pdfOpts({ url: matUrl(file) })).promise);
  p.catch(() => { if (pdfCache.get(file) === p) pdfCache.delete(file); });
  pdfCache.set(file, p);
  while (pdfCache.size > 3) {
    const [k, v] = pdfCache.entries().next().value;
    pdfCache.delete(k);
    setTimeout(() => v.then((d) => d.destroy()).catch(() => {}), 30000);
  }
  return p;
}
// PDF 한 쪽을 JPEG로 그림. 아이패드 사파리 메모리 한도 때문에 캔버스는 바로 비워요
async function renderPdfPage(page, maxW = 1800) {
  const v0 = page.getViewport({ scale: 1 });
  const scale = Math.min(2.5, maxW / v0.width);
  const vp = page.getViewport({ scale });
  const cv = document.createElement('canvas');
  cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
  const c = cv.getContext('2d');
  if (!c) throw new Error('메모리가 부족해요. 쪽 수를 줄여 주세요');
  c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  await page.render({ canvasContext: c, viewport: vp }).promise;
  const data = cv.toDataURL('image/jpeg', 0.84);
  const h = Math.round(C.PAGE_W * cv.height / cv.width);
  cv.width = cv.height = 0;
  try { page.cleanup(); } catch {}
  return { data, h };
}
let renderChain = Promise.resolve();
function queued(fn) { const p = renderChain.then(fn, fn); renderChain = p.catch(() => {}); return p; }
function renderMatPage(id) {
  return queued(async () => {
    const { file, page } = parseMatId(id);
    const doc = await matDoc(file);
    const pg = await doc.getPage(page);
    return (await renderPdfPage(pg, 1400)).data;
  });
}
// ---------- 확대하면 교재를 선명하게 ----------
// 교재 쪽은 먼저 가벼운 그림으로 보여 주고, 확대가 멈추면 보이는 부분만 원본 PDF에서 그 배율로 다시 그려 덮어요.
// 아이패드·안드로이드 메모리 한도 때문에 한 장 크기와 개수를 제한하고, 안 보이면 바로 비워요.
const hires = new Map(); // 'nb:쪽id' → { cv, id, x0, y0, x1, y1, ppu }
const HIRES_MAX = /iPad|iPhone|Android|Macintosh.*Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent)) ? 4e6 : 8e6;
function freeHires(k) { const e = hires.get(k); if (!e) return; hires.delete(k); e.cv.width = e.cv.height = 0; }
function renderMatRegion(job) {
  return queued(async () => {
    const { file, page } = parseMatId(job.id);
    const doc = await matDoc(file);
    const pg = await doc.getPage(page);
    const v0 = pg.getViewport({ scale: 1 });
    const sc = job.s * C.PAGE_W / v0.width;
    const vp = pg.getViewport({ scale: sc, offsetX: -job.x0 * job.s, offsetY: -job.y0 * job.s });
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round((job.x1 - job.x0) * job.s)); cv.height = Math.max(1, Math.round((job.y1 - job.y0) * job.s));
    const c = cv.getContext('2d');
    if (!c) return null;
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    await pg.render({ canvasContext: c, viewport: vp }).promise;
    return cv;
  });
}
// 저장된 그림 → 교재에서 직접 그리기 → 상대에게 부탁하기 순서로 찾음
const inflight = new Set();
async function loadAsset(id) {
  if (S.assets[id]) return S.assets[id];
  let d = await DB.get('assets', id);
  if (d) { addAsset(id, d, false); return d; }
  if (id.startsWith(MAT)) {
    d = await renderMatPage(id).catch((e) => { console.warn('교재 페이지', id, e); return null; });
    if (d) { addAsset(id, d); return d; }
  }
  return null;
}
function needAsset(id) {
  if (S.assets[id] || inflight.has(id)) return;
  inflight.add(id);
  loadAsset(id).then((d) => {
    if (d) { inflight.delete(id); return; }
    Net.send({ t: 'need', id }, true);
    setTimeout(() => inflight.delete(id), 8000);
  });
}
async function loadMaterials(force) {
  if (S.mats && !force) return S.mats;
  try {
    const r = await fetch(matBase() + 'list.json', { cache: 'no-cache' });
    if (r.ok) {
      const j = await r.json();
      const items = (Array.isArray(j) ? j : j.items || []).filter((x) => x && x.file);
      S.mats = items; return items;
    }
  } catch {}
  // list.json이 없으면 GitHub 저장소 목록에서 직접 찾아봄 (github.io 주소일 때만)
  try {
    const u = new URL(siteBase());
    const m = /^([^.]+)\.github\.io$/i.exec(u.hostname);
    if (m) {
      const repo = u.pathname.split('/').filter(Boolean)[0] || (m[1] + '.github.io');
      const r = await fetch(`https://api.github.com/repos/${m[1]}/${repo}/git/trees/HEAD?recursive=1`);
      if (r.ok) {
        const j = await r.json();
        const items = (j.tree || []).map((x) => x.path).filter((p) => /^(site\/)?materials\/.+\.pdf$/i.test(p))
          .map((p) => ({ file: p.replace(/^(site\/)?materials\//, '') }));
        S.mats = items; return items;
      }
    }
  } catch {}
  return [];
}

// ---------------- 연산 / 실행 취소 ----------------
const pathCache = new Map();
function invalidate(op) {
  if (op.k === 'batch') return op.ops.forEach(invalidate);
  if (op.k === 'xf' || op.k === 'set') (op.ids || Object.keys(op.map)).forEach((id) => pathCache.delete(id));
}
function applyAny(nb, op, remote) {
  C.applyOp(S.doc, nb, op);
  invalidate(op);
  for (const b of S.boards) if (b.nb === nb) { b.layout(); if (b.W) b.clampCam(); b.dirtyBase = true; b.checkSel(); }
  if (remote) {
    const removedLive = [];
    (function walk(o) { if (o.k === 'batch') o.ops.forEach(walk); else if (o.k === 'add') o.s.forEach((s) => removedLive.push(s.id)); })(op);
    for (const b of S.boards) for (const id of removedLive) if (b.live.delete(id)) b.dirty = true;
    if (!S.boards.some((b) => b.nb === nb)) { S.badge[nb] = true; renderTabs(); }
  }
  scheduleSave();
  updatePageBar();
}
function doOp(nb, op, inv) {
  S.fresh = false;
  applyAny(nb, op, false);
  Net.send({ t: 'op', nb, op });
  if (inv) { S.undo.push({ nb, op, inv }); if (S.undo.length > 300) S.undo.shift(); S.redo = []; }
  updateUndo();
}
function pushHistory(nb, op, inv) { S.undo.push({ nb, op, inv }); S.redo = []; updateUndo(); }
function undo() {
  const e = S.undo.pop(); if (!e) return;
  applyAny(e.nb, e.inv, false); Net.send({ t: 'op', nb: e.nb, op: e.inv });
  S.redo.push(e); clearSel(); updateUndo();
}
function redo() {
  const e = S.redo.pop(); if (!e) return;
  applyAny(e.nb, e.op, false); Net.send({ t: 'op', nb: e.nb, op: e.op });
  S.undo.push(e); clearSel(); updateUndo();
}
function updateUndo() { $('#undoBtn').disabled = !S.undo.length; $('#redoBtn').disabled = !S.redo.length; }

// ---------------- 그리기 ----------------
function strokeOpts(s, last) {
  const hl = s.tool === 'hl';
  const thin = hl || s.shape ? 0 : s.style === 'ball' ? 0.22 : s.style === 'brush' ? 0.82 : 0.6;
  const taper = s.style === 'brush' && !s.shape ? s.size * 6 : 0;
  return {
    size: s.size, thinning: thin, smoothing: 0.62, streamline: hl ? 0.5 : 0.32,
    simulatePressure: !!s.sim && !s.shape, last,
    start: { taper, cap: true }, end: { taper, cap: true },
  };
}
function outlinePath(pts) {
  const n = pts.length;
  if (!n) return new Path2D();
  if (n < 3) { const p = new Path2D(); p.arc(pts[0][0], pts[0][1], 1, 0, 7); return p; }
  let d = `M${pts[0][0].toFixed(2)},${pts[0][1].toFixed(2)} Q`;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    d += `${a[0].toFixed(2)},${a[1].toFixed(2)} ${((a[0] + b[0]) / 2).toFixed(2)},${((a[1] + b[1]) / 2).toFixed(2)} `;
  }
  return new Path2D(d + 'Z');
}
function strokePath(s) {
  let c = pathCache.get(s.id);
  if (c && c.n === s.pts.length && c.size === s.size) return c.path;
  const path = outlinePath(getStroke(s.pts, strokeOpts(s, true)));
  pathCache.set(s.id, { n: s.pts.length, size: s.size, path });
  return path;
}
function fillStroke(ctx, s, path) {
  if (s.tool === 'hl') {
    ctx.save(); ctx.globalAlpha = 0.42; ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = s.color; ctx.fill(path); ctx.restore();
  } else { ctx.fillStyle = s.color; ctx.fill(path); }
}
function drawLiveStroke(ctx, s, extra) {
  const pts = extra && extra.length ? s.pts.concat(extra) : s.pts;
  fillStroke(ctx, s, outlinePath(getStroke(pts, strokeOpts(s, false))));
}
// 페이지 배경과 내용 그리기. ctx는 페이지 좌표계로 변환된 상태. z는 화면 배율
function drawPage(ctx, nb, pg, z, hideIds) {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, pg.w, pg.h);
  const img = pg.img && S.imgs[pg.img];
  if (img) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, pg.w, pg.h);
    const hr = hires.get(nb + ':' + pg.id);
    if (hr && hr.id === pg.img) ctx.drawImage(hr.cv, hr.x0, hr.y0, hr.x1 - hr.x0, hr.y1 - hr.y0);
  } else if (pg.img) {
    needAsset(pg.img);
    ctx.fillStyle = '#8aa1ae'; ctx.font = '28px sans-serif';
    ctx.fillText(pg.img.startsWith(MAT) ? '교재 페이지 불러오는 중…' : '배경 불러오는 중…', 40, 80);
  }
  if (pg.tpl && pg.tpl !== 'blank') {
    ctx.save();
    const lw = Math.max(0.5, 1 / z);
    if (pg.tpl === 'grid') {
      ctx.strokeStyle = '#dce8ef'; ctx.lineWidth = lw; ctx.beginPath();
      for (let x = 40; x < pg.w; x += 40) { ctx.moveTo(x, 0); ctx.lineTo(x, pg.h); }
      for (let y = 40; y < pg.h; y += 40) { ctx.moveTo(0, y); ctx.lineTo(pg.w, y); }
      ctx.stroke();
    } else if (pg.tpl === 'lined') {
      ctx.strokeStyle = '#d2e1ea'; ctx.lineWidth = lw; ctx.beginPath();
      for (let y = 130; y < pg.h - 30; y += 46) { ctx.moveTo(0, y); ctx.lineTo(pg.w, y); }
      ctx.stroke();
      ctx.strokeStyle = '#f3c0b8'; ctx.beginPath(); ctx.moveTo(90, 0); ctx.lineTo(90, pg.h); ctx.stroke();
    } else if (pg.tpl === 'dot') {
      ctx.fillStyle = '#bccfda';
      const r = Math.max(1.4, 1.2 / z);
      for (let y = 40; y < pg.h; y += 40) for (let x = 40; x < pg.w; x += 40) { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); }
    }
    ctx.restore();
  }
  // 형광펜이 아래, 펜이 위 (굿노트 방식)
  for (const pass of ['hl', 'ink']) {
    for (const s of pg.strokes) {
      if ((s.tool === 'hl') !== (pass === 'hl')) continue;
      if (hideIds && hideIds.has(s.id)) continue;
      if (isHidden(nb, s)) continue;
      fillStroke(ctx, s, strokePath(s));
    }
  }
}

// ---------------- 보드 (노트 한 권을 보여주는 화면) ----------------
class Board {
  constructor(nb, host) {
    this.nb = nb;
    this.el = document.createElement('div'); this.el.className = 'board';
    this.el.innerHTML = `<span class="label"></span>`;
    host.appendChild(this.el);
    this.cv = document.createElement('canvas'); this.el.appendChild(this.cv);
    this.ctx = this.cv.getContext('2d', { desynchronized: true }) || this.cv.getContext('2d');
    this.base = document.createElement('canvas'); this.bctx = this.base.getContext('2d');
    this.cam = { x: 0, y: 0, z: 1 }; this.fitted = false;
    this.dirtyBase = true; this.dirty = true;
    this.active = null; this.erase = null; this.lasso = null; this.sel = null; this.drag = null;
    this.live = new Map(); this.laser = []; this.hover = null; this.pred = null;
    this.touches = new Map(); this.gesture = null; this.pan = null;
    this.layout();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(this.el);
    this.bind();
    this.setLabel();
  }
  setLabel() { $('.label', this.el).textContent = nbName(this.nb); $('.label', this.el).hidden = !S.split; }
  get pages() { return S.doc.nb[this.nb].pages; }
  destroy() { this.ro.disconnect(); this.el.remove(); clearTimeout(this.hiresT); this.hiresGen = (this.hiresGen || 0) + 1; for (const k of [...hires.keys()]) if (k.startsWith(this.nb + ':')) freeHires(k); }
  layout() {
    let y = 0;
    this.lay = this.pages.map((p) => { const r = { p, y }; y += p.h + C.PAGE_GAP; return r; });
    this.totalH = y;
  }
  resize() {
    const r = this.el.getBoundingClientRect();
    this.W = r.width; this.H = r.height;
    // 고해상도 화면은 3배까지 (캔버스가 너무 커지면 메모리 한도 안으로 줄임)
    let dpr = Math.min(window.devicePixelRatio || 1, 3);
    const area = Math.max(1, this.W * this.H);
    if (area * dpr * dpr > 9e6) dpr = Math.max(1, Math.sqrt(9e6 / area));
    this.dpr = dpr;
    for (const c of [this.cv, this.base]) { c.width = Math.round(this.W * this.dpr); c.height = Math.round(this.H * this.dpr); }
    if (!this.fitted && this.W > 0) { this.fit(); this.fitted = true; }
    this.dirtyBase = true; this.scheduleHires();
  }
  scheduleHires() { clearTimeout(this.hiresT); this.hiresT = setTimeout(() => this.updateHires(), 280); }
  updateHires() {
    if (!this.W || !this.lay) return;
    const z = this.cam.z, ppu = z * this.dpr, gen = (this.hiresGen = (this.hiresGen || 0) + 1);
    const top = this.cam.y, bot = this.cam.y + this.H / z, left = this.cam.x, right = this.cam.x + this.W / z;
    const want = new Set(), jobs = [];
    for (const l of this.lay) {
      const id = l.p.img;
      if (!id || !id.startsWith(MAT) || l.y + l.p.h < top || l.y > bot) continue;
      const base = S.imgs[id]; if (!base || !base.naturalWidth) continue;
      const basePpu = base.naturalWidth / l.p.w;
      if (ppu <= basePpu * 1.15) continue;
      let x0 = Math.max(0, left), x1 = Math.min(l.p.w, right), y0 = Math.max(0, top - l.y), y1 = Math.min(l.p.h, bot - l.y);
      if (x1 <= x0 || y1 <= y0) continue;
      const mx = (x1 - x0) * 0.1, my = (y1 - y0) * 0.1;
      x0 = Math.max(0, x0 - mx); x1 = Math.min(l.p.w, x1 + mx); y0 = Math.max(0, y0 - my); y1 = Math.min(l.p.h, y1 + my);
      let sc = ppu;
      const a = (x1 - x0) * (y1 - y0);
      if (a * sc * sc > HIRES_MAX) sc = Math.sqrt(HIRES_MAX / a);
      if (sc <= basePpu * 1.15) continue;
      const k = this.nb + ':' + l.p.id; want.add(k);
      const e = hires.get(k);
      if (e && e.id === id && e.x0 <= x0 + 1 && e.y0 <= y0 + 1 && e.x1 >= x1 - 1 && e.y1 >= y1 - 1 && e.ppu >= sc * 0.9 && e.ppu <= sc * 1.6) continue;
      jobs.push({ k, id, x0, y0, x1, y1, s: sc });
    }
    for (const k of [...hires.keys()]) if (k.startsWith(this.nb + ':') && !want.has(k)) { freeHires(k); this.dirtyBase = true; }
    for (const j of jobs) {
      renderMatRegion(j).then((cv) => {
        if (!cv) return;
        if (gen !== this.hiresGen || !this.lay) { cv.width = cv.height = 0; return; }
        freeHires(j.k);
        hires.set(j.k, { cv, id: j.id, x0: j.x0, y0: j.y0, x1: j.x1, y1: j.y1, ppu: j.s });
        this.dirtyBase = true;
      }).catch((err) => console.warn('선명하게 다시 그리기', err));
    }
  }
  fit() {
    const pad = this.W < 600 ? 8 : 28;
    this.cam.z = Math.min(2, (this.W - pad * 2) / C.PAGE_W);
    this.cam.x = -pad / this.cam.z; this.cam.y = -12 / this.cam.z;
  }
  clampCam() {
    const z = this.cam.z, vw = this.W / z, vh = this.H / z;
    this.cam.x = Math.min(Math.max(this.cam.x, -vw + 120 / z), C.PAGE_W - 120 / z);
    this.cam.y = Math.min(Math.max(this.cam.y, -vh + 120 / z), this.totalH - 120 / z);
  }
  toWorld(sx, sy) { return { x: sx / this.cam.z + this.cam.x, y: sy / this.cam.z + this.cam.y }; }
  evPos(e) { const r = this.cv.getBoundingClientRect(); return { sx: e.clientX - r.left, sy: e.clientY - r.top }; }
  pageAtY(wy) { return this.lay.find((l) => wy >= l.y && wy < l.y + l.p.h); }
  layOf(pid) { return this.lay.find((l) => l.p.id === pid); }
  local(w, pid) { const l = this.layOf(pid); return l ? { x: w.x, y: w.y - l.y } : null; }
  currentIndex() {
    // 가로 PDF·사진처럼 낮은 쪽은 한 화면에 여러 장 보여요. 이때는 다 보이는 첫 쪽이 지금 쪽이에요 (가운데로 재면 쪽을 건너뛰어요)
    const full = this.lay.findIndex((l) => l.y >= this.cam.y && l.y + l.p.h <= this.cam.y + this.H / this.cam.z);
    if (full >= 0) return full;
    const cy = this.cam.y + this.H / this.cam.z / 2;
    let best = 0;
    this.lay.forEach((l, i) => { if (cy >= l.y - C.PAGE_GAP) best = i; });
    return best;
  }
  goPage(i) {
    i = Math.max(0, Math.min(this.lay.length - 1, i));
    this.cam.y = this.lay[i].y - 12 / this.cam.z; this.camChanged();
  }
  camChanged() { this.clampCam(); this.dirtyBase = true; updatePageBar(); sendView(); this.scheduleHires(); }
  zoomAt(sx, sy, nz) {
    nz = Math.min(8, Math.max(0.12, nz));
    const w = this.toWorld(sx, sy);
    this.cam.z = nz; this.cam.x = w.x - sx / nz; this.cam.y = w.y - sy / nz;
    this.camChanged();
  }

  // ----- 렌더 -----
  renderBase() {
    const c = this.bctx, d = this.dpr, z = this.cam.z;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#e8eff3'; c.fillRect(0, 0, this.base.width, this.base.height);
    const top = this.cam.y, bot = this.cam.y + this.H / z;
    const hide = this.drag ? this.sel.ids : null;
    for (const l of this.lay) {
      if (l.y + l.p.h < top || l.y > bot) continue;
      c.setTransform(d * z, 0, 0, d * z, -this.cam.x * z * d, (l.y - this.cam.y) * z * d);
      c.save(); c.shadowColor = 'rgba(27,42,51,0.10)'; c.shadowBlur = 6 * d; c.shadowOffsetY = 1 * d;
      c.fillStyle = '#fff'; c.fillRect(0, 0, l.p.w, l.p.h); c.restore();
      c.strokeStyle = '#d3e0e7'; c.lineWidth = 1 / z; c.strokeRect(0, 0, l.p.w, l.p.h);
      c.save(); c.beginPath(); c.rect(0, 0, l.p.w, l.p.h); c.clip();
      drawPage(c, this.nb, l.p, z, hide);
      c.restore();
    }
    this.dirtyBase = false; this.dirty = true;
  }
  renderOverlay() {
    const c = this.ctx, d = this.dpr, z = this.cam.z;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.base, 0, 0);
    const toPage = (pid) => {
      const l = this.layOf(pid); if (!l) return false;
      c.setTransform(d * z, 0, 0, d * z, -this.cam.x * z * d, (l.y - this.cam.y) * z * d);
      return l;
    };
    // 상대가 쓰고 있는 획
    for (const lv of this.live.values()) {
      const l = toPage(lv.pid); if (!l) continue;
      c.save(); c.beginPath(); c.rect(0, 0, l.p.w, l.p.h); c.clip();
      drawLiveStroke(c, lv.s); c.restore();
    }
    // 내가 쓰고 있는 획
    if (this.active) {
      const l = toPage(this.active.pid);
      if (l) { c.save(); c.beginPath(); c.rect(0, 0, l.p.w, l.p.h); c.clip(); drawLiveStroke(c, this.active.s, this.active.snapped ? null : this.pred); c.restore(); }
    }
    // 옮기는 중인 선택
    if (this.sel) {
      const l = toPage(this.sel.pid);
      if (l) {
        const strokes = l.p.strokes.filter((s) => this.sel.ids.has(s.id));
        if (this.drag) {
          c.save(); c.beginPath(); c.rect(0, 0, l.p.w, l.p.h); c.clip();
          const m = this.drag.m; c.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
          for (const s of strokes) fillStroke(c, s, strokePath(s));
          c.restore();
        }
        const b = this.selBox(strokes);
        if (b) {
          c.save(); c.setLineDash([6 / z, 5 / z]); c.lineWidth = 1.6 / z; c.strokeStyle = '#2f7fb5';
          c.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
          c.setLineDash([]); c.fillStyle = '#fff'; c.beginPath(); c.arc(b.x1, b.y1, 9 / z, 0, 7); c.fill(); c.stroke();
          c.restore();
        }
      }
    }
    if (this.lasso) {
      const l = toPage(this.lasso.pid);
      if (l && this.lasso.pts.length > 1) {
        c.save(); c.setLineDash([6 / z, 5 / z]); c.lineWidth = 1.6 / z; c.strokeStyle = '#2f7fb5'; c.fillStyle = 'rgba(47,127,181,0.07)';
        c.beginPath(); this.lasso.pts.forEach((p, i) => (i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1]))); c.closePath(); c.fill(); c.stroke(); c.restore();
      }
    }
    // 레이저
    const now = performance.now();
    this.laser = this.laser.filter((p) => now - p.t < 900);
    for (const p of this.laser) {
      const l = toPage(p.pid); if (!l) continue;
      const a = 1 - (now - p.t) / 900;
      c.fillStyle = p.remote ? `rgba(232,131,12,${a})` : `rgba(229,72,77,${a})`;
      c.beginPath(); c.arc(p.x, p.y, (4 + 6 * a) / z, 0, 7); c.fill();
    }
    // 지우개 커서
    if (this.hover && (S.tool === 'eraser' || this.erase)) {
      c.setTransform(d, 0, 0, d, 0, 0);
      c.strokeStyle = '#5d7380'; c.lineWidth = 1.2; c.beginPath(); c.arc(this.hover.sx, this.hover.sy, S.eraser.size * z, 0, 7); c.stroke();
    }
    this.dirty = this.laser.length > 0;
    if (this.sel && !this.drag) positionSelBar(this);
  }
  selBox(strokes) {
    if (!strokes.length) return null;
    const b = C.strokesBBox(strokes);
    if (this.drag) {
      const m = this.drag.m;
      return { x0: m[0] * b.x0 + m[4], y0: m[3] * b.y0 + m[5], x1: m[0] * b.x1 + m[4], y1: m[3] * b.y1 + m[5] };
    }
    return { x0: b.x0 - 6, y0: b.y0 - 6, x1: b.x1 + 6, y1: b.y1 + 6 };
  }
  checkSel() {
    if (!this.sel) return;
    const l = this.layOf(this.sel.pid);
    if (!l) return clearSel();
    const have = new Set(l.p.strokes.map((s) => s.id));
    for (const id of [...this.sel.ids]) if (!have.has(id)) this.sel.ids.delete(id);
    if (!this.sel.ids.size) clearSel();
  }

  // ----- 입력 -----
  bind() {
    const cv = this.cv;
    cv.addEventListener('pointerdown', (e) => this.down(e));
    cv.addEventListener('pointermove', (e) => this.move(e));
    cv.addEventListener('pointerup', (e) => this.up(e));
    cv.addEventListener('pointercancel', (e) => this.up(e, true));
    cv.addEventListener('pointerleave', () => { if (this.hover) { this.hover = null; this.dirty = true; } });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    // iOS: 돋보기/스크롤/스크리블 막기
    for (const t of ['touchstart', 'touchmove', 'touchend']) cv.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const { sx, sy } = this.evPos(e);
      if (e.ctrlKey || e.metaKey) this.zoomAt(sx, sy, this.cam.z * Math.exp(-e.deltaY * 0.01));
      else { const k = e.deltaMode === 1 ? 30 : 1; this.cam.x += (e.shiftKey ? e.deltaY : e.deltaX) * k / this.cam.z; this.cam.y += (e.shiftKey ? 0 : e.deltaY) * k / this.cam.z; this.camChanged(); }
    }, { passive: false });
  }
  setActiveBoard() { if (S.active !== this) { S.active = this; renderTabs(); updatePageBar(); sendView(); } }
  down(e) {
    this.setActiveBoard();
    closePop();
    const pos = this.evPos(e);
    if (e.pointerType === 'touch') return this.touchDown(e, pos);
    if (e.pointerType === 'pen') {
      S.penDownAt = performance.now();
      if (!S.stylusSeen) {
        S.stylusSeen = true;
        if (S.opt.autoStylus && !S.opt.stylusOnly) { S.opt.stylusOnly = true; LS.set('opt', S.opt); toast('펜이 감지되어 손가락은 화면 이동·확대에만 쓰여요'); }
      }
      // 펜으로 쓰기 시작하면 손바닥이 먼저 그린 획은 버림
      for (const b of S.boards) if (b.active && b.active.touch) b.cancelActive();
      for (const b of S.boards) { b.touches.clear(); b.gesture = null; }
    }
    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2 || spaceDown)) return this.startPan(e, pos);
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    let tool = S.tool;
    if (e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) || e.button === 2 || (e.buttons & 2))) tool = 'eraser';
    this.cv.setPointerCapture(e.pointerId);
    this.startTool(tool, e, pos);
  }
  touchDown(e, pos) {
    const now = performance.now();
    if (S.penDownAt > S.penUpAt || now - S.penUpAt < 400) return; // 펜 쓰는 중 손바닥 무시
    if (S.stylusSeen && (now - S.penHoverAt < 500 || e.width > 60)) return; // 펜을 띄워 둔 채 손바닥이 닿은 경우
    this.touches.set(e.pointerId, pos);
    this.cv.setPointerCapture(e.pointerId);
    const drawTool = ['pen', 'hl', 'eraser', 'lasso', 'laser'].includes(S.tool);
    if (this.touches.size === 1 && !S.opt.stylusOnly && drawTool && !this.gesture) {
      this.startTool(S.tool, e, pos, true);
      this.touchToolStart = now;
      return;
    }
    // 두 번째 손가락: 막 시작한 획은 취소하고 확대/이동
    if (this.active && this.active.touch) this.cancelActive();
    if (this.lasso) { this.lasso = null; this.dirty = true; }
    if (this.erase) this.endErase();
    this.startGesture();
  }
  startGesture() {
    const pts = [...this.touches.values()];
    const c = pts.reduce((a, p) => ({ x: a.x + p.sx / pts.length, y: a.y + p.sy / pts.length }), { x: 0, y: 0 });
    const dist = pts.length > 1 ? Math.hypot(pts[0].sx - pts[1].sx, pts[0].sy - pts[1].sy) : 0;
    const g = this.gesture;
    this.gesture = { c, dist, z: this.cam.z, w: this.toWorld(c.x, c.y), t0: g ? g.t0 : performance.now(), max: Math.max(g ? g.max : 0, pts.length), moved: g ? g.moved : false };
  }
  startPan(e, pos) {
    this.cv.setPointerCapture(e.pointerId);
    this.pan = { sx: pos.sx, sy: pos.sy, x: this.cam.x, y: this.cam.y, id: e.pointerId };
  }
  startTool(tool, e, pos, touch = false) {
    const w = this.toWorld(pos.sx, pos.sy);
    if (tool === 'hand') return this.startPan(e, pos);
    const l = this.pageAtY(w.y);
    if (tool === 'laser' && S.role !== 'v') { if (l) this.addLaser(l, w); this.toolPtr = { id: e.pointerId, tool }; return; }
    if (!canEdit(this.nb)) {
      if (!S.viewHint) { S.viewHint = true; toast(S.role === 'v' ? '보조 화면은 보기만 해요. 끌면 화면이 움직여요. 필기는 태블릿에서 해 주세요' : '선생님 노트는 보기만 할 수 있어요. 끌면 화면이 움직이고, 레이저는 쓸 수 있어요', 3500); }
      return this.startPan(e, pos);
    }
    if (tool === 'pen' || tool === 'hl') {
      if (!l) return;
      const sim = e.pointerType !== 'pen' || !e.pressure;
      const pr = sim ? 0.5 : e.pressure;
      const isHl = tool === 'hl';
      const s = {
        id: C.uid(), by: S.role, tool, color: isHl ? S.hl.color : currentPenColor(this.nb),
        size: isHl ? S.hl.size : S.pen.size, style: isHl ? undefined : S.pen.style, sim: sim || undefined,
        pts: [[C.round2(w.x), C.round2(w.y - l.y), pr]],
      };
      this.active = { pid: l.p.id, s, ptr: e.pointerId, touch, sent: 0, still: { sx: pos.sx, sy: pos.sy, t: performance.now() }, snapped: null };
      this.armHold();
      this.dirty = true;
      return;
    }
    if (tool === 'eraser') {
      if (!l) return;
      this.erase = { pid: l.p.id, ptr: e.pointerId, orig: new Map(), created: new Set(), touch };
      this.hover = pos;
      this.eraseAt(w);
      return;
    }
    if (tool === 'lasso') {
      if (this.sel) {
        const sl = this.layOf(this.sel.pid);
        const b = this.selBox(sl.p.strokes.filter((s) => this.sel.ids.has(s.id)));
        const lp = { x: w.x, y: w.y - sl.y };
        const hr = 22 / this.cam.z;
        if (b && Math.hypot(lp.x - b.x1, lp.y - b.y1) < hr) {
          this.drag = { mode: 'scale', ptr: e.pointerId, ax: b.x0, ay: b.y0, w0: Math.max(1, b.x1 - b.x0), h0: Math.max(1, b.y1 - b.y0), m: [1, 0, 0, 1, 0, 0] };
          $('#selBar').hidden = true; this.dirtyBase = true; return;
        }
        if (b && lp.x >= b.x0 - 10 && lp.x <= b.x1 + 10 && lp.y >= b.y0 - 10 && lp.y <= b.y1 + 10) {
          this.drag = { mode: 'move', ptr: e.pointerId, x: lp.x, y: lp.y, m: [1, 0, 0, 1, 0, 0] };
          $('#selBar').hidden = true; this.dirtyBase = true; return;
        }
        clearSel();
      }
      if (!l) return;
      this.lasso = { pid: l.p.id, ptr: e.pointerId, pts: [[w.x, w.y - l.y]], touch };
      this.dirty = true;
    }
  }
  armHold() {
    clearTimeout(this.holdT);
    if (!S.opt.snap || !this.active || this.active.snapped) return;
    this.holdT = setTimeout(() => this.trySnap(), 600);
  }
  trySnap() {
    const a = this.active; if (!a || a.snapped || a.s.pts.length < 6) return;
    const sh = C.recognizeShape(a.s.pts);
    if (!sh) return;
    a.snapped = sh; a.raw = a.s.pts; a.rawSim = a.s.sim; a.snapAt = { sx: a.still.sx, sy: a.still.sy };
    a.s.pts = sh.pts; a.s.shape = sh.type; a.s.sim = undefined;
    if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
    this.dirty = true;
  }
  move(e) {
    const pos = this.evPos(e);
    if (e.pointerType === 'pen' && !e.buttons) S.penHoverAt = performance.now();
    if (e.pointerType !== 'touch') {
      const show = S.tool === 'eraser' || this.erase;
      if (show) { this.hover = pos; this.dirty = true; }
    }
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, pos);
      if (this.gesture) return this.moveGesture();
    }
    if (this.pan && this.pan.id === e.pointerId) {
      this.cam.x = this.pan.x - (pos.sx - this.pan.sx) / this.cam.z;
      this.cam.y = this.pan.y - (pos.sy - this.pan.sy) / this.cam.z;
      this.camChanged(); return;
    }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const list = evs.length ? evs : [e];
    if (this.active && this.active.ptr === e.pointerId) {
      const a = this.active, l = this.layOf(a.pid); if (!l) return;
      if (a.snapped && a.snapped.type !== 'line' && Math.hypot(pos.sx - a.snapAt.sx, pos.sy - a.snapAt.sy) > 14) {
        // 도형으로 바뀐 뒤 펜을 계속 움직이면 원래 필기로 되돌림
        a.s.pts = a.raw; a.s.sim = a.rawSim; delete a.s.shape; a.snapped = null; a.sent = 0;
      }
      if (a.snapped) {
        if (a.snapped.type === 'line') {
          const w = this.toWorld(pos.sx, pos.sy);
          a.s.pts = C.lineShape(a.snapped.a, [w.x, w.y - l.y]);
          this.dirty = true;
        }
        return;
      }
      for (const ev of list) {
        const p = this.evPos(ev), w = this.toWorld(p.sx, p.sy);
        const pr = a.s.sim ? 0.5 : (ev.pressure || 0.5);
        const last = a.s.pts[a.s.pts.length - 1];
        const x = C.round2(w.x), y = C.round2(w.y - l.y);
        if (Math.abs(last[0] - x) < 0.15 && Math.abs(last[1] - y) < 0.15) continue;
        a.s.pts.push([x, y, Math.round(pr * 1000) / 1000]);
      }
      // 예측 점으로 지연 줄이기
      const pe = e.getPredictedEvents ? e.getPredictedEvents() : [];
      this.pred = pe.slice(0, 2).map((ev) => { const p = this.evPos(ev), w = this.toWorld(p.sx, p.sy); return [w.x, w.y - l.y, a.s.pts[a.s.pts.length - 1][2]]; });
      if (Math.hypot(pos.sx - a.still.sx, pos.sy - a.still.sy) > 3) { a.still = { sx: pos.sx, sy: pos.sy, t: performance.now() }; this.armHold(); }
      this.sendLive();
      this.dirty = true;
      return;
    }
    if (this.erase && this.erase.ptr === e.pointerId) {
      for (const ev of list) { const p = this.evPos(ev); this.eraseAt(this.toWorld(p.sx, p.sy)); }
      return;
    }
    if (this.lasso && this.lasso.ptr === e.pointerId) {
      const w = this.toWorld(pos.sx, pos.sy), l = this.layOf(this.lasso.pid);
      this.lasso.pts.push([w.x, w.y - l.y]); this.dirty = true; return;
    }
    if (this.drag && this.drag.ptr === e.pointerId) {
      const l = this.layOf(this.sel.pid), w = this.toWorld(pos.sx, pos.sy), lp = { x: w.x, y: w.y - l.y };
      const d = this.drag;
      if (d.mode === 'move') d.m = [1, 0, 0, 1, lp.x - d.x, lp.y - d.y];
      else {
        const k = Math.max(0.1, Math.max((lp.x - d.ax) / d.w0, (lp.y - d.ay) / d.h0));
        d.m = [k, 0, 0, k, d.ax - k * d.ax, d.ay - k * d.ay];
      }
      this.dirty = true; return;
    }
    if (this.toolPtr && this.toolPtr.id === e.pointerId && this.toolPtr.tool === 'laser') {
      const w = this.toWorld(pos.sx, pos.sy), l = this.pageAtY(w.y);
      if (l) this.addLaser(l, w);
    }
  }
  moveGesture() {
    const g = this.gesture, pts = [...this.touches.values()];
    const c = pts.reduce((a, p) => ({ x: a.x + p.sx / pts.length, y: a.y + p.sy / pts.length }), { x: 0, y: 0 });
    let z = g.z;
    if (pts.length > 1 && g.dist > 0) z = Math.min(8, Math.max(0.12, g.z * Math.hypot(pts[0].sx - pts[1].sx, pts[0].sy - pts[1].sy) / g.dist));
    if (Math.hypot(c.x - g.c.x, c.y - g.c.y) > 8 || Math.abs(z / g.z - 1) > 0.04) g.moved = true;
    this.cam.z = z; this.cam.x = g.w.x - c.x / z; this.cam.y = g.w.y - c.y / z;
    this.camChanged();
  }
  up(e, cancel = false) {
    if (e.pointerType === 'pen') S.penUpAt = performance.now();
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.delete(e.pointerId);
      if (this.gesture) {
        if (this.touches.size === 0) {
          const g = this.gesture; this.gesture = null;
          if (!g.moved && performance.now() - g.t0 < 350) { if (g.max === 2) { undo(); toast('실행 취소', 900); } else if (g.max >= 3) { redo(); toast('다시 실행', 900); } }
        } else this.startGesture();
        return;
      }
    }
    if (this.pan && this.pan.id === e.pointerId) { this.pan = null; return; }
    if (this.toolPtr && this.toolPtr.id === e.pointerId) { this.toolPtr = null; return; }
    if (this.active && this.active.ptr === e.pointerId) {
      clearTimeout(this.holdT);
      if (cancel) return this.cancelActive();
      const a = this.active; this.active = null; this.pred = null;
      // 펜으로 여러 번 문지르면 그 아래 필기를 지움 (굿노트·삼성노트의 문질러 지우기)
      if (a.s.tool === 'pen' && !a.snapped && S.opt.scratch !== false && C.isScratch(a.s.pts)) {
        const l = this.layOf(a.pid);
        const cand = l ? l.p.strokes.filter((s) => canTouchStroke(this.nb, s)) : [];
        const ids = C.scratchTargets(cand, a.s.pts, a.s.size);
        if (ids.length) {
          const gone = cand.filter((s) => ids.includes(s.id)).map(C.clone);
          doOp(this.nb, { k: 'del', p: a.pid, ids }, { k: 'add', p: a.pid, s: gone });
          Net.send({ t: 'liveEnd', id: a.s.id }, true);
          toast(`문질러서 ${ids.length}개 지웠어요`, 1200);
          this.dirty = true;
          return;
        }
      }
      a.s.pts = a.s.pts.map((p) => [p[0], p[1], p[2]]);
      if (!a.s.shape) delete a.s.shape;
      if (!a.s.sim) delete a.s.sim;
      if (a.s.style === undefined) delete a.s.style;
      doOp(this.nb, { k: 'add', p: a.pid, s: [a.s] }, { k: 'del', p: a.pid, ids: [a.s.id] });
      Net.send({ t: 'liveEnd', id: a.s.id }, true);
      this.dirty = true;
      return;
    }
    if (this.erase && this.erase.ptr === e.pointerId) { this.endErase(); this.hover = e.pointerType === 'touch' ? null : this.hover; return; }
    if (this.lasso && this.lasso.ptr === e.pointerId) {
      const ls = this.lasso; this.lasso = null;
      const l = this.layOf(ls.pid);
      if (l && ls.pts.length > 3) {
        const ids = l.p.strokes.filter((s) => canTouchStroke(this.nb, s) && C.strokeInLasso(s, ls.pts)).map((s) => s.id);
        if (ids.length) { this.sel = { pid: ls.pid, ids: new Set(ids) }; }
      }
      this.dirty = true;
      return;
    }
    if (this.drag && this.drag.ptr === e.pointerId) {
      const d = this.drag; this.drag = null;
      const ids = [...this.sel.ids];
      const moved = d.m.some((v, i) => Math.abs(v - [1, 0, 0, 1, 0, 0][i]) > 0.01);
      if (moved) doOp(this.nb, { k: 'xf', p: this.sel.pid, ids, m: d.m.map(C.round2) }, { k: 'xf', p: this.sel.pid, ids, m: C.invertMatrix(d.m.map(C.round2)) });
      this.dirtyBase = true;
    }
  }
  cancelActive() {
    if (!this.active) return;
    clearTimeout(this.holdT);
    Net.send({ t: 'liveEnd', id: this.active.s.id }, true);
    this.active = null; this.pred = null; this.dirty = true;
  }
  sendLive() {
    const a = this.active;
    const now = performance.now();
    if (now - (a.lastSend || 0) < 33) return;
    a.lastSend = now;
    const msg = { t: 'live', nb: this.nb, p: a.pid, id: a.s.id, from: a.sent, a: a.s.pts.slice(a.sent) };
    if (a.sent === 0) msg.s = { tool: a.s.tool, color: a.s.color, size: a.s.size, style: a.s.style, sim: a.s.sim, by: a.s.by };
    a.sent = a.s.pts.length;
    Net.send(msg, true);
  }
  eraseAt(w) {
    const er = this.erase, l = this.layOf(er.pid); if (!l) return;
    const x = w.x, y = w.y - l.y, r = S.eraser.size;
    const ops = [];
    for (const s of l.p.strokes) {
      if (!canTouchStroke(this.nb, s)) continue;
      if (S.eraser.mode === 'stroke') {
        if (C.strokeHit(s, x, y, r)) ops.push({ k: 'del', p: er.pid, ids: [s.id] });
        else continue;
      } else {
        const pieces = C.splitStroke(s, x, y, r);
        if (!pieces) continue;
        ops.push({ k: 'del', p: er.pid, ids: [s.id] });
        if (pieces.length) ops.push({ k: 'add', p: er.pid, s: pieces });
        pieces.forEach((pc) => er.created.add(pc.id));
      }
      if (er.created.has(s.id)) er.created.delete(s.id); else er.orig.set(s.id, C.clone(s));
    }
    if (ops.length) doOp(this.nb, { k: 'batch', ops }, null);
  }
  endErase() {
    const er = this.erase; this.erase = null; if (!er) return;
    if (!er.orig.size) return;
    const l = this.layOf(er.pid);
    const created = l ? l.p.strokes.filter((s) => er.created.has(s.id)).map(C.clone) : [];
    const fwd = { k: 'batch', ops: [{ k: 'del', p: er.pid, ids: [...er.orig.keys()] }, { k: 'add', p: er.pid, s: created }] };
    const inv = { k: 'batch', ops: [{ k: 'del', p: er.pid, ids: created.map((s) => s.id) }, { k: 'add', p: er.pid, s: [...er.orig.values()] }] };
    pushHistory(this.nb, fwd, inv);
  }
  addLaser(l, w) {
    const p = { pid: l.p.id, x: w.x, y: w.y - l.y, t: performance.now() };
    this.laser.push(p); this.dirty = true;
    Net.send({ t: 'laser', nb: this.nb, p: p.pid, x: C.round2(p.x), y: C.round2(p.y) }, true);
  }
}

function currentPenColor(nb) {
  if (S.role === 't' && nb === 's') return S.penColor.corr;
  if (S.role === 's' && nb === 't') return S.penColor.q;
  return S.penColor[nb];
}
function setPenColor(nb, c) {
  if (S.role === 't' && nb === 's') S.penColor.corr = c; else if (S.role === 's' && nb === 't') S.penColor.q = c; else S.penColor[nb] = c;
  LS.set('penColor', S.penColor);
}

// ---------------- 선택 ----------------
function selBoard() { return S.boards.find((b) => b.sel); }
function clearSel() {
  for (const b of S.boards) if (b.sel) { b.sel = null; b.drag = null; b.dirty = true; b.dirtyBase = true; }
  $('#selBar').hidden = true;
}
function positionSelBar(b) {
  const bar = $('#selBar');
  const l = b.layOf(b.sel.pid); if (!l) return;
  const strokes = l.p.strokes.filter((s) => b.sel.ids.has(s.id));
  const box = b.selBox(strokes); if (!box) return;
  const br = b.el.getBoundingClientRect(), ar = $('#app').getBoundingClientRect();
  const sx = (box.x0 - b.cam.x) * b.cam.z + br.left - ar.left;
  const sy = (box.y0 + l.y - b.cam.y) * b.cam.z + br.top - ar.top;
  bar.hidden = false;
  const bw = bar.offsetWidth || 260;
  bar.style.left = Math.max(6, Math.min(ar.width - bw - 6, sx)) + 'px';
  bar.style.top = Math.max(br.top - ar.top + 6, sy - 52) + 'px';
}
function selStrokes(b) {
  const l = b.layOf(b.sel.pid);
  return l ? l.p.strokes.filter((s) => b.sel.ids.has(s.id)) : [];
}
function selAction(act) {
  const b = selBoard(); if (!b) return;
  const strokes = selStrokes(b), pid = b.sel.pid;
  if (act === 'del') {
    doOp(b.nb, { k: 'del', p: pid, ids: strokes.map((s) => s.id) }, { k: 'add', p: pid, s: strokes.map(C.clone) });
    clearSel();
  } else if (act === 'copy') {
    S.clip = strokes.map(C.clone); $('#pasteBtn').hidden = false; toast('복사했어요. 다른 페이지나 노트에서 붙여넣기를 눌러요');
  } else if (act === 'dup') {
    const copies = strokes.map((s) => { const c = C.clone(s); c.id = C.uid(); c.by = S.role; C.transformStroke(c, [1, 0, 0, 1, 24, 24]); return c; });
    doOp(b.nb, { k: 'add', p: pid, s: copies }, { k: 'del', p: pid, ids: copies.map((s) => s.id) });
    b.sel = { pid, ids: new Set(copies.map((s) => s.id)) }; b.dirty = true;
  } else if (act === 'color') {
    openPop($('#selBar'), `<h4>선택한 필기 색</h4><div class="row">${PEN_COLORS.concat(HL_COLORS).map((c) => `<button class="sw" data-c="${c}" style="background:${c}"></button>`).join('')}</div>`, (pop) => {
      pop.onclick = (e) => {
        const c = e.target.dataset.c; if (!c) return;
        const map = {}, prev = {};
        strokes.forEach((s) => { map[s.id] = { color: c }; prev[s.id] = { color: s.color }; });
        doOp(b.nb, { k: 'set', p: pid, map }, { k: 'set', p: pid, map: prev });
        closePop();
      };
    });
  }
}
function paste() {
  const b = S.active; if (!b || !S.clip) return;
  if (!canEdit(b.nb)) return toast('이 노트에는 붙여넣을 수 없어요');
  const l = b.lay[b.currentIndex()];
  const bb = C.strokesBBox(S.clip);
  const cx = b.cam.x + b.W / b.cam.z / 2, cy = b.cam.y + b.H / b.cam.z / 2 - l.y;
  const dx = Math.min(Math.max(cx, 60), l.p.w - 60) - (bb.x0 + bb.x1) / 2;
  const dy = Math.min(Math.max(cy, 60), l.p.h - 60) - (bb.y0 + bb.y1) / 2;
  const copies = S.clip.map((s) => { const c = C.clone(s); c.id = C.uid(); c.by = S.role; C.transformStroke(c, [1, 0, 0, 1, dx, dy]); return c; });
  doOp(b.nb, { k: 'add', p: l.p.id, s: copies }, { k: 'del', p: l.p.id, ids: copies.map((s) => s.id) });
  clearSel();
  setTool('lasso');
  b.sel = { pid: l.p.id, ids: new Set(copies.map((s) => s.id)) }; b.dirty = true;
}

// ---------------- 렌더 루프 ----------------
function dirtyAll() { for (const b of S.boards) b.dirtyBase = true; }
function loop() {
  requestAnimationFrame(loop);
  for (const b of S.boards) {
    if (!b.W) continue;
    try {
      if (b.dirtyBase) b.renderBase();
      if (b.dirty) b.renderOverlay();
    } catch (err) { console.error(err); b.dirtyBase = false; b.dirty = false; }
  }
}

// ---------------- 화면 구성 ----------------
function buildBoards() {
  const host = $('#boards');
  const keep = new Map(S.boards.map((b) => [b.nb, b]));
  const want = S.split ? (S.role === 's' ? ['s', 't'] : ['t', 's']) : [S.showNb];
  for (const [nb, b] of keep) if (!want.includes(nb)) { b.destroy(); keep.delete(nb); }
  S.boards = want.map((nb) => keep.get(nb) || new Board(nb, host));
  const splitChanged = S.lastSplit !== S.split; S.lastSplit = S.split;
  S.boards.forEach((b) => { host.appendChild(b.el); b.setLabel(); if (splitChanged) b.fitted = false; });
  if (!S.boards.includes(S.active)) S.active = S.boards.find((b) => b.nb === S.showNb) || S.boards[0];
  // 새로 만든 보드는 크기를 바로 재 둬요. 늦게 재면 방금 이동한 쪽이 첫 쪽으로 되돌아가요
  for (const b of S.boards) if (!b.fitted) b.resize();
  for (const b of S.boards) S.badge[b.nb] = false;
  clearSel();
  renderTabs(); updatePageBar(); sendView();
}
function renderTabs() {
  const order = S.role === 's' ? ['s', 't'] : ['t', 's'];
  const activeNb = S.active ? S.active.nb : S.showNb;
  $('#tabs').innerHTML = order.map((nb) => `<button data-nb="${nb}" class="${nb === activeNb ? 'on' : ''}">${nbName(nb)}${S.badge[nb] ? '<i class="badge"></i>' : ''}</button>`).join('');
  $('#corrBtn').hidden = !(activeNb === 's');
  $('#corrBtn').textContent = S.hideCorr ? '첨삭 보기' : '첨삭 숨기기';
  $('#splitBtn').classList.toggle('on', S.split);
  updateFollow();
}
function updatePageBar() {
  const b = S.active; if (!b) return;
  $('#pageNo').textContent = `${b.currentIndex() + 1} / ${b.lay.length}`;
}
function updateFollow() {
  const f = $('#followBtn'), pv = S.peerView;
  if (S.role === 'v') {
    f.hidden = false; f.classList.toggle('off', !S.vFollow);
    f.textContent = S.vFollow ? '따라보기 켜짐' : '따라보기 꺼짐';
    f.title = '켜 두면 선생님·학생이 쓰는 쪽과 자리로 화면이 따라가요';
    return;
  }
  if (!pv || !S.connected) { f.hidden = true; return; }
  const who = S.role === 't' ? '학생' : '선생님';
  f.hidden = false;
  f.textContent = `${who}: ${nbName(pv.nb)} ${pv.i + 1}쪽 보기`;
}
function followPeer() {
  if (S.role === 'v') {
    S.vFollow = !S.vFollow; updateFollow();
    if (S.vFollow) { if (S.vViews.s) viewerFollow(S.vViews.s); if (S.vViews.t) viewerFollow(S.vViews.t); }
    return;
  }
  const pv = S.peerView; if (!pv) return;
  let b = S.boards.find((x) => x.nb === pv.nb);
  if (!b) { S.showNb = pv.nb; buildBoards(); b = S.boards.find((x) => x.nb === pv.nb); }
  const i = b.lay.findIndex((l) => l.p.id === pv.p);
  b.goPage(i >= 0 ? i : pv.i); S.active = b; renderTabs();
}
// ---------- 질문하기: 학생이 선생님 노트 위에 쓰기 ----------
function setAsk(on, fromPeer = false) {
  on = !!on;
  const was = S.askOn; S.askOn = on;
  if (S.role === 's') {
    if (!on) {
      // 선생님 노트에 쓴 것의 실행 취소 기록은 지움 (선생님이 받지 않아요)
      S.undo = S.undo.filter((e) => e.nb !== 't'); S.redo = S.redo.filter((e) => e.nb !== 't'); updateUndo();
      for (const b of S.boards) if (b.nb === 't' && b.active) b.cancelActive();
      if (S.active && S.active.nb === 't' && !S.split) { S.showNb = 's'; buildBoards(); }
    } else if (!fromPeer) {
      if (S.split) S.active = S.boards.find((b) => b.nb === 't') || S.active;
      else { S.showNb = 't'; buildBoards(); }
      renderToolOptions();
    }
    if (!fromPeer) Net.send({ t: 'ask', on }, true);
    if (on && !was && !fromPeer) toast('선생님 노트에 질문을 써요. 다 쓰면 질문하기를 다시 눌러 끄세요', 3500);
    if (!on && was && fromPeer) toast('선생님이 질문 쓰기를 마쳤어요');
  } else if (S.role === 't') {
    if (!fromPeer) Net.send({ t: 'ask', on }, true);
    if (on && !was) toast(`${S.peerName || '학생'} 님이 선생님 노트에 질문을 쓰고 있어요`, 3500);
    Net.fan({ t: 'ask', on });
  }
  updateAsk(); renderTabs();
}
function updateAsk() {
  const a = $('#askBtn'), t = $('#askBadge');
  if (a) { a.hidden = S.role !== 's'; a.classList.toggle('on', S.askOn); a.textContent = S.askOn ? '질문 끝내기' : '질문하기'; }
  if (t) { t.hidden = !(S.role !== 's' && S.askOn); t.textContent = S.role === 't' ? '학생 질문 중 · 끄기' : '학생 질문 중'; }
}
// 선생님: 학생이 선생님 노트에 보낸 필기가 질문하기 범위(자기 필기만)인지
function askOpOk(op) {
  if (!S.askOn || !op) return false;
  if (op.k === 'batch') return Array.isArray(op.ops) && op.ops.every(askOpOk);
  const pg = C.findPage(S.doc, 't', op.p); if (!pg) return false;
  const mine = (id) => { const st = pg.strokes.find((x) => x.id === id); return !st || st.by === 's'; };
  if (op.k === 'add') return Array.isArray(op.s) && op.s.every((x) => x && x.by === 's');
  if (op.k === 'del' || op.k === 'xf') return Array.isArray(op.ids) && op.ids.every(mine);
  if (op.k === 'set') return op.map && Object.keys(op.map).every(mine);
  return false;
}
// 보조 화면: 선생님·학생이 보고 있는 쪽으로 화면을 옮김 (같은 노트면 선생님 쪽 우선)
function viewerFollow(m) {
  if (!S.vFollow || !m || (m.nb !== 't' && m.nb !== 's')) return;
  if (m.who === 's' && S.vViews.t && S.vViews.t.nb === m.nb) return;
  let b = S.boards.find((x) => x.nb === m.nb);
  if (!b) {
    if (m.who !== 't') return;
    S.showNb = m.nb; buildBoards(); b = S.boards.find((x) => x.nb === m.nb); if (!b) return;
  }
  const i = b.lay.findIndex((l) => l.p.id === m.p);
  if (i >= 0 && i !== b.currentIndex()) b.goPage(i);
}
// 보조 화면: 지금 쓰고 있는 획이 화면 밖이면 그쪽으로 옮김
function viewerFollowLive(m) {
  if (!S.vFollow || !m.a || !m.a.length) return;
  const b = S.boards.find((x) => x.nb === m.nb); if (!b || !b.W) return;
  const l = b.layOf(m.p); if (!l) return;
  const pt = m.a[m.a.length - 1], x = pt[0], y = l.y + pt[1];
  const z = b.cam.z, vw = b.W / z, vh = b.H / z, mx = vw * 0.12, my = vh * 0.12;
  if (x >= b.cam.x + mx && x <= b.cam.x + vw - mx && y >= b.cam.y + my && y <= b.cam.y + vh - my) return;
  b.cam.x = x - vw / 2; b.cam.y = y - vh / 2; b.camChanged();
}
let viewT = 0;
function sendView() {
  clearTimeout(viewT);
  viewT = setTimeout(() => {
    const b = S.active; if (!b || !b.lay.length) return;
    const i = b.currentIndex();
    Net.send({ t: 'view', nb: b.nb, p: b.lay[i].p.id, i }, true);
  }, 250);
}

// ---------------- 도구 막대 ----------------
function setTool(t) {
  if (t !== 'lasso') clearSel();
  if (t !== S.tool) S.prevTool = S.tool;
  S.tool = t;
  updateSwap();
  $$('#tools .tool[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  renderToolOptions();
  for (const b of S.boards) { b.hover = null; b.dirty = true; }
}
// 애플펜슬 두 번 톡 대신: 직전 도구로 바로 바꾸는 버튼 (펜 ↔ 지우개 등)
const TOOL_NAMES = { pen: '펜', hl: '형광펜', eraser: '지우개', lasso: '올가미', hand: '이동', laser: '레이저' };
function swapTool() { setTool(S.prevTool && S.prevTool !== S.tool ? S.prevTool : (S.tool === 'pen' ? 'eraser' : 'pen')); }
function updateSwap() {
  const b = $('#swapBtn'); if (!b) return;
  b.hidden = S.role === 'v' || S.opt.swap === false;
  const to = S.prevTool && S.prevTool !== S.tool ? S.prevTool : (S.tool === 'pen' ? 'eraser' : 'pen');
  const ic = document.querySelector(`#tools .tool[data-tool="${to}"] svg`);
  b.innerHTML = (ic ? ic.outerHTML : '') + `<span>${TOOL_NAMES[to] || ''}</span>`;
  b.title = `${TOOL_NAMES[to] || ''}(으)로 바꾸기 (X)`;
  b.classList.toggle('left', S.opt.swapSide !== 'right');
}
function renderToolOptions() {
  const nb = S.active ? S.active.nb : S.showNb;
  let colors = '', sizes = '';
  if (S.tool === 'pen') {
    const cur = currentPenColor(nb);
    colors = PEN_COLORS.map((c) => `<button class="sw ${c === cur ? 'on' : ''}" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('')
      + `<label class="sw custom ${PEN_COLORS.includes(cur) ? '' : 'on'}" title="다른 색"><input type="color" value="${cur}" style="opacity:0;width:100%;height:100%"></label>`;
    sizes = SIZES.pen.map((v) => `<button class="sz ${v === S.pen.size ? 'on' : ''}" data-s="${v}"><i style="width:${3 + v * 1.6}px;height:${3 + v * 1.6}px;background:${cur}"></i></button>`).join('')
      + `<button class="chip" id="penMore">${{ fountain: '만년필', ball: '볼펜', brush: '붓펜' }[S.pen.style]}</button>`;
  } else if (S.tool === 'hl') {
    colors = HL_COLORS.map((c) => `<button class="sw ${c === S.hl.color ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('');
    sizes = SIZES.hl.map((v) => `<button class="sz ${v === S.hl.size ? 'on' : ''}" data-s="${v}"><i style="width:${v / 1.6}px;height:${Math.max(4, v / 3)}px;border-radius:3px;background:${S.hl.color}"></i></button>`).join('');
  } else if (S.tool === 'eraser') {
    colors = `<button class="chip ${S.eraser.mode === 'stroke' ? 'on' : ''}" data-em="stroke">획 지우개</button><button class="chip ${S.eraser.mode === 'part' ? 'on' : ''}" data-em="part">부분 지우개</button>`;
    sizes = SIZES.eraser.map((v) => `<button class="sz ${v === S.eraser.size ? 'on' : ''}" data-s="${v}"><i style="width:${6 + v / 2.4}px;height:${6 + v / 2.4}px;background:none;border:1.5px solid var(--ink)"></i></button>`).join('');
  } else if (S.tool === 'lasso') {
    colors = `<span class="tool-tip">필기를 둘러싸서 선택 → 끌어서 이동, 모서리 점으로 크기 조절</span>`;
  }
  $('#colors').innerHTML = colors; $('#colors').hidden = !colors;
  $('#sizes').innerHTML = sizes; $('#sizes').hidden = !sizes;
}
function bindToolbar() {
  $$('#tools .tool[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#swapBtn').addEventListener('click', swapTool);
  $('#askBtn').onclick = () => setAsk(!S.askOn);
  $('#askBadge').onclick = () => { if (S.role === 't' && S.askOn) setAsk(false); };
  $('#colors').addEventListener('click', (e) => {
    const c = e.target.closest('[data-c]'), em = e.target.closest('[data-em]');
    const nb = S.active ? S.active.nb : S.showNb;
    if (c) { if (S.tool === 'pen') setPenColor(nb, c.dataset.c); else { S.hl.color = c.dataset.c; LS.set('hl', S.hl); } renderToolOptions(); }
    if (em) { S.eraser.mode = em.dataset.em; LS.set('eraser', S.eraser); renderToolOptions(); }
  });
  $('#colors').addEventListener('change', (e) => {
    if (e.target.type === 'color') { setPenColor(S.active ? S.active.nb : S.showNb, e.target.value); renderToolOptions(); }
  });
  $('#sizes').addEventListener('click', (e) => {
    const s = e.target.closest('[data-s]');
    if (s) {
      const v = +s.dataset.s;
      if (S.tool === 'pen') { S.pen.size = v; LS.set('pen', S.pen); }
      if (S.tool === 'hl') { S.hl.size = v; LS.set('hl', S.hl); }
      if (S.tool === 'eraser') { S.eraser.size = v; LS.set('eraser', S.eraser); }
      renderToolOptions();
    }
    if (e.target.id === 'penMore') penPop(e.target);
  });
  $('#undoBtn').onclick = undo; $('#redoBtn').onclick = redo;
  $('#pasteBtn').onclick = paste;
  $('#corrBtn').onclick = () => { S.hideCorr = !S.hideCorr; clearSel(); dirtyAll(); renderTabs(); };
  $('#followBtn').onclick = followPeer;
  $('#selBar').addEventListener('click', (e) => { const a = e.target.dataset.sel; if (a) selAction(a); });
  $('#tabs').addEventListener('click', (e) => {
    const nb = e.target.closest('[data-nb]')?.dataset.nb; if (!nb) return;
    if (S.split) { S.active = S.boards.find((b) => b.nb === nb); renderTabs(); updatePageBar(); renderToolOptions(); return; }
    if (S.showNb !== nb) { S.showNb = nb; buildBoards(); renderToolOptions(); }
  });
  $('#splitBtn').onclick = () => { S.split = !S.split; buildBoards(); };
  $('#prevPage').onclick = () => S.active && S.active.goPage(S.active.currentIndex() - 1);
  $('#nextPage').onclick = () => S.active && S.active.goPage(S.active.currentIndex() + 1);
  $('#addPage').onclick = (e) => addPagePop(e.currentTarget);
  $('#menuBtn').onclick = (e) => menuPop(e.currentTarget);
  $('#inviteBtn').onclick = inviteDialog;
  $('#bookBtn').onclick = materialsDialog;
  $('#pageNo').onclick = jumpDialog;
}
function penPop(anchor) {
  const html = `<h4>펜 종류</h4><div class="row">${[['fountain', '만년필'], ['ball', '볼펜'], ['brush', '붓펜']].map(([k, n]) => `<button class="chip ${S.pen.style === k ? 'on' : ''}" data-st="${k}">${n}</button>`).join('')}</div>
  <h4>굵기 ${S.pen.size}</h4><div class="row"><input type="range" min="0.8" max="12" step="0.2" value="${S.pen.size}" id="penRange"></div>
  <div class="row"><label class="chip" style="display:flex;gap:6px;align-items:center"><input type="checkbox" id="snapChk" ${S.opt.snap ? 'checked' : ''}>그리고 멈추면 도형 반듯하게</label></div>`;
  openPop(anchor, html, (pop) => {
    pop.onclick = (e) => { const st = e.target.dataset.st; if (st) { S.pen.style = st; LS.set('pen', S.pen); renderToolOptions(); penPop($('#penMore')); } };
    $('#penRange', pop).oninput = (e) => { S.pen.size = +e.target.value; LS.set('pen', S.pen); $('h4:nth-of-type(2)', pop).textContent = '굵기 ' + S.pen.size; };
    $('#penRange', pop).onchange = () => renderToolOptions();
    $('#snapChk', pop).onchange = (e) => { S.opt.snap = e.target.checked; LS.set('opt', S.opt); };
  });
}
function openPop(anchor, html, init) {
  const pop = $('#pop');
  pop.innerHTML = html; pop.hidden = false;
  const r = anchor.getBoundingClientRect(), ar = $('#app').getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = r.left - ar.left, top = r.bottom - ar.top + 6;
  if (top + ph > ar.height - 8) top = r.top - ar.top - ph - 6;
  pop.style.left = Math.max(6, Math.min(ar.width - pw - 6, left)) + 'px';
  pop.style.top = Math.max(6, top) + 'px';
  if (init) init(pop);
  setTimeout(() => document.addEventListener('pointerdown', outsidePop, true), 0);
}
function outsidePop(e) { if (!$('#pop').contains(e.target)) closePop(); }
function closePop() { $('#pop').hidden = true; document.removeEventListener('pointerdown', outsidePop, true); }

function addPagePop(anchor) {
  const b = S.active;
  if (!b || !canPage(b.nb)) return toast('이 노트에는 페이지를 추가할 수 없어요');
  openPop(anchor, `<div class="menu">
    <button data-tpl="blank">빈 페이지</button><button data-tpl="grid">모눈 페이지</button><button data-tpl="lined">줄 페이지</button><button data-tpl="dot">점 페이지</button>
    <hr><button data-imp="1">PDF·사진 가져오기 (문제지 위에 필기)</button></div>`, (pop) => {
    pop.onclick = (e) => {
      const t = e.target.dataset.tpl;
      if (t) { closePop(); addPages(b, [C.newPage(t)]); }
      if (e.target.dataset.imp) { closePop(); importFile(b); }
    };
  });
}
function addPages(b, pages) {
  const at = b.lay.length ? b.currentIndex() + 1 : 0;
  const ops = pages.map((p, k) => ({ k: 'pageAdd', i: at + k, page: p }));
  const inv = pages.map((p) => ({ k: 'pageDel', id: p.id }));
  doOp(b.nb, { k: 'batch', ops }, { k: 'batch', ops: inv });
  b.goPage(at);
}
function deletePage() {
  const b = S.active; if (!b || !canPage(b.nb)) return;
  if (b.lay.length <= 1) return toast('마지막 한 장은 지울 수 없어요');
  const i = b.currentIndex(), pg = C.clone(b.lay[i].p);
  confirmDlg(`${i + 1}쪽을 지울까요?`, '실행 취소로 되돌릴 수 있어요.', '지우기', () => {
    doOp(b.nb, { k: 'pageDel', id: pg.id }, { k: 'pageAdd', i, page: pg });
  });
}
function setBackground(b, tpl) {
  const i = b.currentIndex(), pg = b.lay[i].p;
  doOp(b.nb, { k: 'bg', id: pg.id, tpl }, { k: 'bg', id: pg.id, tpl: pg.tpl });
}

// ---------------- 가져오기 (PDF / 사진) ----------------
function importFile(b) {
  const inp = $('#fileIn');
  inp.value = '';
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    try {
      let pages = [];
      if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) pages = await pdfToPages(f);
      else pages = [await imageToPage(f)];
      if (pages.length) { addPages(b, pages); toast(`${pages.length}쪽을 넣었어요`); }
    } catch (err) { console.error(err); toast('파일을 열지 못했어요: ' + (err.message || err), 4000); }
  };
  inp.click();
}
function newAsset(dataUrl) {
  const id = 'a' + C.uid(12);
  addAsset(id, dataUrl);
  Net.send({ t: 'asset', id, d: dataUrl });
  return id;
}
async function imageToPage(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('그림 파일을 읽지 못했어요')); i.src = url; });
    const k = Math.min(1, 1600 / img.naturalWidth);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(img, 0, 0, cv.width, cv.height);
    const id = newAsset(cv.toDataURL('image/jpeg', 0.85));
    const h = Math.round(C.PAGE_W * cv.height / cv.width);
    cv.width = cv.height = 0;
    return C.newPage('blank', id, h);
  } finally { URL.revokeObjectURL(url); }
}
// 쪽 범위 묻기. 취소하면 null
function rangeDlg(title, n) {
  return new Promise((res) => {
    dialog(`<h3>${esc(title)}</h3><p>모두 ${n}쪽이에요. 필요한 쪽만 넣으면 더 빨라요.</p>
      <label>넣을 쪽 (비우면 전체)<input type="text" id="rgIn" inputmode="numeric" placeholder="예: 1-12, 15" autocomplete="off"></label>
      <div class="btns"><button value="ok" class="primary">넣기</button><button value="no">취소</button></div>`, (f, d) => {
      d.onclose = () => {
        d.onclose = null;
        if (d.returnValue !== 'ok') return res(null);
        const list = C.parseRange($('#rgIn', f).value, n);
        if (!list.length) { toast('쪽 범위를 다시 확인해 주세요 (예: 1-12, 15)'); return res(null); }
        res(list);
      };
    });
  });
}
async function pdfToPages(file) {
  const lib = await getPdfjs();
  const doc = await lib.getDocument(pdfOpts({ data: await file.arrayBuffer() })).promise;
  try {
    const n = doc.numPages;
    let list = Array.from({ length: n }, (_, i) => i + 1);
    if (n > 12) { list = await rangeDlg('PDF에서 넣을 쪽 고르기', n); if (!list) return []; }
    if (list.length > 60 && !(await askDlg(`${list.length}쪽을 넣을까요?`, '쪽이 많으면 상대 기기로 보내는 데 시간이 걸려요. 교재라면 materials 폴더에 넣어 두는 게 더 빨라요.', '모두 넣기'))) return [];
    const pages = [];
    let k = 0;
    for (const i of list) {
      toast(`PDF 변환 중 ${++k} / ${list.length}`, 4000);
      const { data, h } = await renderPdfPage(await doc.getPage(i));
      pages.push(C.newPage('blank', newAsset(data), h));
    }
    return pages;
  } finally { doc.destroy().catch(() => {}); }
}

// ---------------- 교재 고르기 ----------------
async function materialsDialog() {
  const b = S.active;
  const targets = S.role === 't' ? ['t', 's'] : ['s'];
  let target = S.role === 't' ? (b ? b.nb : 't') : 's';
  dialog(`<h3>교재</h3><p id="matInfo">교재 목록을 불러오는 중…</p>
    ${targets.length > 1 ? `<div class="seg" id="matTarget">${targets.map((nb) => `<button type="button" data-nb="${nb}" class="${nb === target ? 'on' : ''}">${nbName(nb)}에 넣기</button>`).join('')}</div>` : ''}
    <input type="search" id="matSearch" placeholder="교재 이름으로 찾기" hidden autocomplete="off">
    <div class="mat-list" id="matList"></div>
    <label>쪽 범위 (비우면 전체)<input type="text" id="matRange" inputmode="numeric" placeholder="예: 1-12, 15" autocomplete="off"></label>
    <div class="btns"><button type="button" id="devPdf">내 기기에서 PDF·사진 올리기</button><button value="x">닫기</button></div>`, async (f, d) => {
    $('#devPdf', f).onclick = () => {
      d.close('x');
      const nbb = boardFor(target); if (nbb) importFile(nbb);
    };
    const seg = $('#matTarget', f);
    if (seg) seg.onclick = (e) => { const nb = e.target.dataset.nb; if (!nb) return; target = nb; $$('button', seg).forEach((x) => x.classList.toggle('on', x.dataset.nb === nb)); };
    const items = await loadMaterials(true);
    if (!d.open || !f.contains($('#matList', f))) return;
    const list = $('#matList', f);
    if (!items.length) {
      $('#matInfo', f).textContent = '아직 올라간 교재가 없어요. 교재 PDF를 materials 폴더에 넣고 다시 배포하면 여기에 나와요. 지금은 내 기기의 파일을 올릴 수 있어요.';
      return;
    }
    $('#matInfo', f).textContent = '고른 교재는 지금 보는 쪽 바로 뒤에 들어가요. 상대 화면에도 같이 들어가요.';
    const draw = (q) => {
      const groups = new Map();
      for (const it of items) {
        const title = it.title || matTitle(it.file);
        if (q && !(title + ' ' + it.file).toLowerCase().includes(q.toLowerCase())) continue;
        const g = it.file.includes('/') ? it.file.split('/').slice(0, -1).join(' / ') : '';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push({ ...it, title });
      }
      list.innerHTML = [...groups].map(([g, arr]) => `${g ? `<h4>${esc(g)}</h4>` : ''}${arr.map((it) => `<button type="button" class="mat" data-f="${esc(it.file)}"><b>${esc(it.title)}</b>${it.pages ? `<span>${it.pages}쪽</span>` : ''}</button>`).join('')}`).join('') || '<p class="empty">찾는 교재가 없어요</p>';
    };
    draw('');
    if (items.length > 6) { const s = $('#matSearch', f); s.hidden = false; s.oninput = () => draw(s.value.trim()); }
    list.onclick = (e) => {
      const bt = e.target.closest('[data-f]'); if (!bt) return;
      const it = items.find((x) => x.file === bt.dataset.f);
      const range = $('#matRange', f).value;
      d.close('x');
      addMaterial(it, target, range);
    };
  });
}
function boardFor(nb) {
  let b = S.boards.find((x) => x.nb === nb);
  if (!b) { S.showNb = nb; buildBoards(); renderToolOptions(); b = S.boards.find((x) => x.nb === nb); }
  if (b && !canPage(b.nb)) { toast('이 노트에는 넣을 수 없어요'); return null; }
  return b;
}
async function addMaterial(it, nb, rangeText) {
  const b = boardFor(nb); if (!b) return;
  const title = it.title || matTitle(it.file);
  toast(`'${title}' 여는 중…`, 6000);
  try {
    const doc = await matDoc(it.file);
    const n = doc.numPages;
    const list = C.parseRange(rangeText, n);
    if (!list.length) return toast('쪽 범위를 다시 확인해 주세요 (예: 1-12, 15)');
    if (list.length > 120 && !(await askDlg(`${list.length}쪽을 모두 넣을까요?`, '쪽 범위를 정하면 더 가볍게 쓸 수 있어요.', '모두 넣기'))) return;
    const pages = [];
    for (const i of list) {
      const pg = await doc.getPage(i);
      const v = pg.getViewport({ scale: 1 });
      pages.push(C.newPage('blank', MAT + it.file + '#' + i, Math.round(C.PAGE_W * v.height / v.width)));
    }
    addPages(b, pages);
    toast(`'${title}' ${pages.length}쪽을 넣었어요`);
  } catch (err) {
    console.error(err);
    toast(`교재를 열지 못했어요. 파일 이름이나 인터넷 연결을 확인해 주세요`, 4500);
  }
}
function jumpDialog() {
  const b = S.active; if (!b) return;
  const n = b.lay.length;
  if (n < 2) return;
  dialog(`<h3>쪽으로 가기</h3><label>몇 쪽으로 갈까요? (1-${n})<input type="number" id="jmpIn" min="1" max="${n}" value="${b.currentIndex() + 1}" inputmode="numeric"></label>
    <div class="btns"><button value="ok" class="primary">이동</button><button value="no">취소</button></div>`, (f, d) => {
    setTimeout(() => { const i = $('#jmpIn', f); i.focus(); i.select(); }, 50);
    d.onclose = () => { d.onclose = null; if (d.returnValue === 'ok') { const v = parseInt($('#jmpIn', f).value, 10); if (v >= 1) b.goPage(Math.min(n, v) - 1); } };
  });
}

// ---------------- 내보내기 ----------------
function pageCanvas(nb, pg, scale = 1.6) {
  const cv = document.createElement('canvas');
  cv.width = Math.round(pg.w * scale); cv.height = Math.round(pg.h * scale);
  const c = cv.getContext('2d');
  if (!c) throw new Error('메모리가 부족해요');
  c.scale(scale, scale);
  drawPage(c, nb, pg, scale, null);
  return cv;
}
// 앱(안드로이드)에서는 내려받기가 안 돼서 공유 창으로 보냄
async function saveFile(blob, name) {
  const cap = isNativeApp() && window.Capacitor;
  if (cap && typeof cap.nativePromise === 'function') {
    try {
      const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
      const safe = name.replace(/[\\/:*?"<>|]/g, '_');
      const w = await cap.nativePromise('Filesystem', 'writeFile', { path: safe, data: b64, directory: 'CACHE' });
      await cap.nativePromise('Share', 'share', { title: safe, files: [w.uri], dialogTitle: '저장하거나 보낼 곳 고르기' });
      return;
    } catch (err) {
      if (/cancel/i.test(String(err && (err.message || err.code)))) return;
      console.warn(err); toast('파일을 내보내지 못했어요');
      return;
    }
  }
  download(blob, name);
}
async function ensureAssetsFor(pages) {
  for (const p of pages) if (p.img && !S.imgs[p.img]) {
    const d = await loadAsset(p.img);
    if (d && !S.imgs[p.img]) await new Promise((res) => { const i = new Image(); i.onload = () => { S.imgs[p.img] = i; res(); }; i.onerror = res; i.src = d; });
  }
}
async function exportPNG() {
  const b = S.active; const pg = b.lay[b.currentIndex()].p;
  await ensureAssetsFor([pg]);
  const cv = pageCanvas(b.nb, pg, 2);
  cv.toBlob((bl) => { cv.width = cv.height = 0; if (bl) saveFile(bl, `${S.room}-${nbName(b.nb)}-${b.currentIndex() + 1}쪽.png`); }, 'image/png');
}
async function exportPDF() {
  const b = S.active;
  try {
    toast('PDF 만드는 중…', 5000);
    if (!window.jspdf) await loadScript('vendor/jspdf.umd.min.js');
    await ensureAssetsFor(b.lay.map((l) => l.p));
    const { jsPDF } = window.jspdf;
    let pdf = null;
    for (const l of b.lay) {
      const w = 595, h = Math.round(595 * l.p.h / l.p.w);
      if (!pdf) pdf = new jsPDF({ unit: 'pt', format: [w, h], orientation: h >= w ? 'p' : 'l' });
      else pdf.addPage([w, h], h >= w ? 'p' : 'l');
      const cv = pageCanvas(b.nb, l.p, 1.7);
      pdf.addImage(cv.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, w, h);
      cv.width = cv.height = 0;
    }
    await saveFile(pdf.output('blob'), `${S.room}-${nbName(b.nb)}.pdf`);
  } catch (err) { console.error(err); toast('PDF를 만들지 못했어요: ' + (err.message || err), 4000); }
}
function exportJSON() {
  const used = new Set();
  for (const nb of ['t', 's']) for (const p of S.doc.nb[nb].pages) if (p.img) used.add(p.img);
  const assets = {}; for (const id of used) if (S.assets[id] && !id.startsWith(MAT)) assets[id] = S.assets[id];
  saveFile(new Blob([JSON.stringify({ app: 'yjnote', v: 1, room: S.room, doc: S.doc, assets })], { type: 'application/json' }), `${S.room}-수업노트.json`);
}
function importJSON() {
  const inp = $('#jsonIn'); inp.value = '';
  inp.onchange = async () => {
    try {
      const data = JSON.parse(await inp.files[0].text());
      if (data.app !== 'yjnote' || !C.validDoc(data.doc)) throw new Error('이 앱의 수업 파일이 아니에요');
      for (const [id, d] of Object.entries(data.assets || {})) addAsset(id, d);
      data.doc.acks = Object.assign({}, S.doc.acks, data.doc.acks);
      S.doc = data.doc; S.undo = []; S.redo = []; updateUndo(); clearSel();
      pathCache.clear();
      for (const b of S.boards) { b.layout(); b.clampCam(); b.dirtyBase = true; }
      scheduleSave(); updatePageBar();
      Net.sendState();
      toast('수업 파일을 불러왔어요');
    } catch (err) { toast('불러오지 못했어요: ' + err.message); }
  };
  inp.click();
}

// ---------------- 메뉴 / 대화상자 ----------------
function menuPop(anchor) {
  const b = S.active, edit = b && canPage(b.nb);
  openPop(anchor, `<div class="menu">
    ${S.role === 't' ? '<button data-m="invite">학생 초대 링크</button><button data-m="second">PC 보조 화면 연결</button>' : ''}
    <button data-m="books">교재 펼치기</button>
    <button data-m="fit">화면에 맞추기</button>
    ${edit ? `<button data-m="bg">이 페이지 배경 바꾸기</button><button data-m="delpage">이 페이지 지우기</button>` : ''}
    <hr><button data-m="png">이 페이지 그림(PNG)으로 저장</button><button data-m="pdf">이 노트 전체 PDF로 저장</button>
    <button data-m="json">수업 파일 백업(.json)</button>${S.role === 't' ? '<button data-m="load">수업 파일 불러오기</button>' : ''}
    <hr><button data-m="settings">펜·연결 설정</button><button data-m="help">사용법</button><button data-m="leave">수업 나가기</button></div>`, (pop) => {
    pop.onclick = (e) => {
      const m = e.target.dataset.m; if (!m) return;
      closePop();
      ({
        invite: inviteDialog, second: secondScreenDialog, books: materialsDialog, fit: () => { b.fit(); b.camChanged(); }, delpage: deletePage,
        bg: () => openPop(anchor, `<div class="menu">${[['blank', '빈 종이'], ['grid', '모눈'], ['lined', '줄'], ['dot', '점']].map(([k, n]) => `<button data-bg="${k}">${n}</button>`).join('')}</div>`, (p2) => { p2.onclick = (ev) => { if (ev.target.dataset.bg) { setBackground(b, ev.target.dataset.bg); closePop(); } }; }),
        png: exportPNG, pdf: exportPDF, json: exportJSON, load: importJSON, settings: settingsDialog, help: helpDialog,
        leave: () => confirmDlg('수업에서 나갈까요?', '노트는 이 기기에 저장돼 있어요. 같은 코드로 다시 들어오면 이어서 쓸 수 있어요.', '나가기', async () => { await saveNow(); Net.close(); location.href = location.pathname; }),
      })[m]?.();
    };
  });
}
// <dialog>가 없는 옛 사파리(15.3 이하)를 위한 간단한 대체
function polyDialog(d) {
  if (typeof d.showModal === 'function') return;
  d.classList.add('poly');
  let val = '';
  d.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && b.type !== 'button') val = b.value || ''; }, true);
  $('form', d).addEventListener('submit', (e) => { e.preventDefault(); d.close(val); });
  d.showModal = () => { d.open = true; d.setAttribute('open', ''); document.body.classList.add('dlg-open'); };
  d.close = (v) => { if (!d.open) return; d.returnValue = v ?? ''; d.open = false; d.removeAttribute('open'); document.body.classList.remove('dlg-open'); d.dispatchEvent(new Event('close')); };
  d.addEventListener('keydown', (e) => { if (e.key === 'Escape') d.close(''); });
}
function dialog(html, init) {
  const d = $('#dlg'), f = $('#dlgForm');
  // 다른 대화상자가 열려 있으면 '취소'로 닫고 바꿔 띄움
  if (d.open && d.onclose) { const prev = d.onclose; d.onclose = null; d.returnValue = ''; try { prev(); } catch (err) { console.warn(err); } }
  d.onclose = null;
  d.returnValue = '';
  f.innerHTML = html;
  if (init) init(f, d);
  if (!d.open) d.showModal();
  return d;
}
function confirmDlg(title, text, ok, fn) {
  dialog(`<h3>${esc(title)}</h3><p>${esc(text)}</p><div class="btns"><button value="ok" class="primary">${esc(ok)}</button><button value="no">취소</button></div>`, (f, d) => {
    d.onclose = () => { d.onclose = null; if (d.returnValue === 'ok') fn(); };
  });
}
function askDlg(title, text, ok) {
  return new Promise((res) => {
    dialog(`<h3>${esc(title)}</h3><p>${esc(text)}</p><div class="btns"><button value="ok" class="primary">${esc(ok)}</button><button value="no">취소</button></div>`, (f, d) => {
      d.onclose = () => { d.onclose = null; res(d.returnValue === 'ok'); };
    });
  });
}
function isNativeApp() { return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); }
function studentLink() {
  const base = CFG.publicUrl ? siteBase() : (isNativeApp() ? '' : location.origin + location.pathname);
  return base ? base + '?room=' + encodeURIComponent(S.room) : '';
}
function viewerKey() {
  let k = LS.get('vkey:' + S.room, '');
  if (!k) { k = C.uid(12); LS.set('vkey:' + S.room, k); }
  return k;
}
async function secondScreenDialog() {
  const link = studentLink();
  const full = link ? link + '&view=' + encodeURIComponent(viewerKey()) : '';
  const how = 'PC에서 열면 이 기기의 두 노트(내 노트·학생 노트)와 학생 영상을 큰 화면으로 같이 봐요. 필기는 지금처럼 이 기기에서 하고, PC는 보기만 해요. 소리는 이 기기에서 나고, PC에서도 켤 수 있어요.';
  if (!full) {
    dialog(`<h3>PC 보조 화면</h3><p>${how}</p><p>PC에서 수업 링크를 열고 <b>보조 화면으로 보기</b>를 고른 뒤 코드 <b>${esc(S.room)}</b>를 넣어요. 처음 한 번은 이 기기에서 허락해 주면 돼요.</p><div class="btns"><button value="x" class="primary">닫기</button></div>`);
    return;
  }
  dialog(`<h3>PC 보조 화면</h3><p>${how}</p><p>이 링크는 선생님 전용이에요. 학생에게 보내지 마세요.</p>
    <div class="linkbox" id="lnk">${esc(full)}</div><div class="qr" id="qrBox"></div>
    <div class="btns"><button type="button" id="cpBtn" class="primary">링크 복사</button>${navigator.share ? '<button type="button" id="shBtn">보내기</button>' : ''}<button value="x">닫기</button></div>`, (f) => {
    $('#cpBtn', f).onclick = async () => {
      try { await navigator.clipboard.writeText(full); toast('링크를 복사했어요. PC로 보내서 열어 주세요'); }
      catch { const r = document.createRange(); r.selectNodeContents($('#lnk', f)); getSelection().removeAllRanges(); getSelection().addRange(r); toast('길게 눌러 복사해 주세요'); }
    };
    const sh = $('#shBtn', f);
    if (sh) sh.onclick = () => navigator.share({ title: '화상과외 노트 보조 화면', url: full }).catch(() => {});
  });
  try {
    if (!window.qrcode) await loadScript('vendor/qrcode.js');
    const q = window.qrcode(0, 'M'); q.addData(full); q.make();
    const box = $('#qrBox'); if (box) box.innerHTML = q.createImgTag(4, 8);
  } catch {}
}
async function inviteDialog() {
  const link = studentLink();
  if (!link) {
    dialog(`<h3>학생 초대</h3><p>학생에게 수업 링크와 코드 <b>${esc(S.room)}</b>를 알려 주세요. 앱 안에서는 링크 주소를 알 수 없어서, config.js의 publicUrl에 수업 링크를 넣으면 여기에 바로 떠요.</p><div class="btns"><button value="x" class="primary">닫기</button></div>`);
    return;
  }
  dialog(`<h3>학생 초대</h3><p>학생이 이 링크를 열고 이름만 넣으면 들어와요. 수업 코드는 <b>${esc(S.room)}</b>예요. 처음 들어오는 학생은 선생님이 한 번 확인하고 들여보내요.</p>
    <div class="linkbox" id="lnk">${esc(link)}</div><div class="qr" id="qrBox"></div>
    <div class="btns"><button type="button" id="cpBtn" class="primary">링크 복사</button>${navigator.share ? '<button type="button" id="shBtn">보내기</button>' : ''}<button value="x">닫기</button></div>`, (f) => {
    $('#cpBtn', f).onclick = async () => {
      try { await navigator.clipboard.writeText(link); toast('링크를 복사했어요'); }
      catch { const r = document.createRange(); r.selectNodeContents($('#lnk', f)); getSelection().removeAllRanges(); getSelection().addRange(r); toast('길게 눌러 복사해 주세요'); }
    };
    const sh = $('#shBtn', f);
    if (sh) sh.onclick = () => navigator.share({ title: '화상과외 노트', text: `수업 코드 ${S.room}`, url: link }).catch(() => {});
  });
  try {
    if (!window.qrcode) await loadScript('vendor/qrcode.js');
    const q = window.qrcode(0, 'M'); q.addData(link); q.make();
    const box = $('#qrBox'); if (box) box.innerHTML = q.createImgTag(5, 8);
  } catch {}
}
function helpDialog() {
  dialog(`<h3>사용법</h3><div class="help">
    <p><b>펜 고르기</b> 펜을 한 번 더 누르면 만년필·볼펜·붓펜과 굵기를 고를 수 있어요.</p>
    <p><b>도형·곡선</b> 직선, 원, 사각형, 삼각형, 원호, 포물선, 물결선을 그리고 펜을 잠깐 멈추면 반듯해져요. 다시 움직이면 원래대로 돌아와요.</p>
    <p><b>문질러 지우기</b> 펜으로 지울 글씨 위를 여러 번 왔다 갔다 문지르면 그 글씨가 지워져요.</p>
    <p><b>직전 도구</b> 화면 아래 동그란 버튼을 누르면 바로 전 도구(펜 ↔ 지우개 등)로 바뀌어요. 키보드는 X예요.</p>
    <p><b>실행 취소</b> 두 손가락으로 톡 치면 취소, 세 손가락이면 다시 실행이에요.</p>
    <p><b>화면 이동</b> 두 손가락으로 끌고 벌려요. PC는 휠, Ctrl+휠로 확대해요.</p>
    <p><b>S펜·애플펜슬</b> 펜을 쓰면 손가락은 화면 이동만 해요. S펜 버튼을 누른 채 쓰면 지워져요.</p>
    <p><b>질문하기</b> 학생이 질문하기를 누르면 선생님 노트 위에 보라색으로 쓸 수 있어요. 선생님은 위의 '학생 질문 중 · 끄기'로 끌 수 있어요.</p>
    <p><b>카메라 고르기</b> PC에서는 영상 창의 '전환'을 누르면 카메라 목록이 나와요. 휴대폰·태블릿에서는 앞/뒤 카메라가 바뀌어요.</p>
    <p><b>PC 보조 화면</b> 선생님 메뉴(⋯)의 'PC 보조 화면 연결' 링크를 PC에서 열면 두 노트와 학생 영상을 큰 화면으로 같이 봐요.</p>
    <p><b>교재</b> 위쪽 교재 버튼에서 고르면 지금 쪽 뒤에 들어가고 상대에게도 보여요.</p>
    <p><b>단축키</b> P 펜, H 형광펜, E 지우개, L 올가미, X 직전 도구, Ctrl+Z 취소, PageUp/PageDown 쪽 넘기기</p>
  </div><div class="btns"><button value="x" class="primary">닫기</button></div>`);
}
function settingsDialog() {
  const turn = LS.get('turn', { urls: '', username: '', credential: '' });
  dialog(`<h3>펜·연결 설정</h3>
    <label class="check"><input type="checkbox" id="optStylus" ${S.opt.stylusOnly ? 'checked' : ''}> 펜으로만 쓰기 (손가락은 화면 이동·확대만)</label>
    <label class="check"><input type="checkbox" id="optAuto" ${S.opt.autoStylus ? 'checked' : ''}> 펜이 감지되면 자동으로 켜기</label>
    <label class="check"><input type="checkbox" id="optSnap" ${S.opt.snap ? 'checked' : ''}> 그리고 멈추면 도형·곡선 반듯하게</label>
    <label class="check"><input type="checkbox" id="optScratch" ${S.opt.scratch !== false ? 'checked' : ''}> 펜으로 여러 번 문지르면 지우기</label>
    <label class="check"><input type="checkbox" id="optSwap" ${S.opt.swap !== false ? 'checked' : ''}> 직전 도구로 바꾸는 동그란 버튼 보이기</label>
    <label class="check"><input type="checkbox" id="optSwapR" ${S.opt.swapSide === 'right' ? 'checked' : ''}> 그 버튼을 오른쪽에 두기 (왼손잡이)</label>
    <p>연결이 계속 안 되면 TURN 서버를 넣어 보세요 (선택).</p>
    <label>TURN 주소<input type="text" id="tUrl" placeholder="turn:example.com:3478" value="${esc(turn.urls)}" autocomplete="off"></label>
    <label>아이디<input type="text" id="tUser" value="${esc(turn.username)}" autocomplete="off"></label>
    <label>비밀번호<input type="password" id="tPass" value="${esc(turn.credential)}" autocomplete="off"></label>
    <div class="btns"><button value="ok" class="primary">저장</button><button value="no">취소</button></div>`, (f, d) => {
    d.onclose = () => {
      d.onclose = null;
      if (d.returnValue !== 'ok') return;
      S.opt.stylusOnly = $('#optStylus', f).checked; S.opt.autoStylus = $('#optAuto', f).checked; S.opt.snap = $('#optSnap', f).checked;
      S.opt.scratch = $('#optScratch', f).checked; S.opt.swap = $('#optSwap', f).checked; S.opt.swapSide = $('#optSwapR', f).checked ? 'right' : 'left';
      LS.set('opt', S.opt); updateSwap();
      const urls = $('#tUrl', f).value.trim();
      if (urls && !/^turns?:[^\s]+$/i.test(urls)) { toast('TURN 주소는 turn: 이나 turns: 로 시작해야 해요. 연결 설정은 저장하지 않았어요', 4500); return; }
      LS.set('turn', { urls, username: $('#tUser', f).value.trim(), credential: $('#tPass', f).value });
      toast('저장했어요. 연결 설정은 다시 들어오면 적용돼요');
    };
  });
}
// ---------------- 영상 ----------------
// 휴대폰·태블릿은 앞/뒤 카메라 '전환', PC는 카메라 목록에서 고르기
const CAM_LIST = !(/Android|iPhone|iPad/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent)));
async function camPop(anchor) {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return toast('이 브라우저에서는 카메라를 쓸 수 없어요');
  const list = await V.cams(), cur = V.camId();
  if (!list.length || !list.some((d) => d.label)) return toast('카메라를 찾지 못했어요. 카메라 권한을 허용했는지 확인해 주세요', 5000);
  openPop(anchor, `<h4>카메라 고르기</h4><div class="menu">${list.map((d, i) => `<button data-cam="${i}"${d.deviceId === cur ? ' class="on" aria-current="true"' : ''}>${esc(d.label || '카메라 ' + (i + 1))}</button>`).join('')}</div>`, (pop) => {
    pop.onclick = (e) => { const b = e.target.closest('[data-cam]'); if (!b) return; closePop(); V.pickCam(list[+b.dataset.cam]); };
  });
}
const V = {
  stream: new MediaStream(), camTrack: null, micTrack: null, dummyV: null, dummyA: null,
  facing: 'user', camOn: true, micOn: true, sharing: null, ready: null, picking: false,
  // ---- PC에서 카메라 고르기 (OBS Virtual Camera 같은 가상 카메라 포함). 고른 카메라는 이 기기에 기억해요 ----
  async cams() {
    try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput' && d.deviceId); } catch { return []; }
  },
  camId() { try { return (this.camTrack && this.camTrack.readyState === 'live' && this.camTrack.getSettings().deviceId) || ''; } catch { return ''; } },
  // 기억해 둔 카메라로 먼저 열고, 없어졌거나 안 열리면 예전 방식(video)으로 열어요
  async openCam(video, audio) {
    const ask = (v) => navigator.mediaDevices.getUserMedia(audio ? { video: v, audio } : { video: v });
    const saved = CAM_LIST ? LS.get('cam', null) : null;
    if (!saved || !saved.id) return ask(video);
    const exact = (id) => { const v = { ...video, deviceId: { exact: id } }; delete v.facingMode; return v; };
    try { return await ask(exact(saved.id)); } catch (err) {
      if (err && err.name === 'NotAllowedError') throw err;
      // 브라우저가 카메라 번호를 새로 매겼으면 이름으로 다시 찾음
      const same = saved.label && (await this.cams()).find((d) => d.label === saved.label && d.deviceId !== saved.id);
      if (same) { try { const s = await ask(exact(same.deviceId)); LS.set('cam', { id: same.deviceId, label: same.label }); return s; } catch {} }
      const s = await ask(video);
      toast(`고른 카메라(${saved.label || '이름 없음'})를 열지 못해서 기본 카메라로 켰어요`, 6000);
      return s;
    }
  },
  async pickCam(dev) {
    if (this.picking) return;
    if (dev.deviceId === this.camId()) { LS.set('cam', { id: dev.deviceId, label: dev.label }); return; }
    this.picking = true;
    try {
      const old = this.camTrack, had = !!old && old.readyState === 'live';
      // 새 카메라가 켜진 다음에 예전 카메라를 꺼서, 실패해도 보던 화면이 그대로 남아요
      const s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: dev.deviceId }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } });
      this.camTrack = this.watchTrack(s.getVideoTracks()[0]);
      if (had) this.camTrack.enabled = this.camOn; else this.camOn = true;   // 카메라를 꺼 둔 중이면 꺼진 채로
      this.facing = this.camTrack.getSettings().facingMode === 'environment' ? 'environment' : 'user';
      if (!this.sharing) { await this.replaceVideo(this.camTrack); $('#localV').classList.toggle('back', this.facing === 'environment'); }
      if (old && old.readyState !== 'ended') old.stop();
      LS.set('cam', { id: dev.deviceId, label: dev.label });
      toast((dev.label || '고른 카메라') + (this.camOn ? '로 바꿨어요' : '로 바꿨어요 (지금은 카메라 꺼짐)'));
      this.ui(); Net.send({ t: 'media', mic: this.micOn, cam: this.camOn }, true);
    } catch (err) {
      const why = err && err.name;
      toast(why === 'NotAllowedError' ? '카메라 권한이 없어요. 주소창 옆 권한 설정에서 허용해 주세요'
        : why === 'NotReadableError' || why === 'AbortError' ? '다른 프로그램이 이 카메라를 쓰고 있어서 열지 못했어요'
          : '이 카메라를 열지 못했어요', 5000);
    } finally { this.picking = false; }
  },
  async start() {
    let st = null;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast('이 브라우저에서는 카메라를 쓸 수 없어요. 크롬이나 사파리로 열어 주세요', 5000);
    } else {
      try {
        st = await this.openCam(
          { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
          { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        );
      } catch {
        try { st = await navigator.mediaDevices.getUserMedia({ audio: true }); toast('카메라를 쓸 수 없어 소리만 연결해요'); }
        catch (err) {
          // 마이크가 없거나 안 열리는 PC에서는 영상만이라도 연결
          if (err && err.name !== 'NotAllowedError') st = await this.openCam({ facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } }).catch(() => null);
          toast(st ? '마이크를 쓸 수 없어 영상만 연결해요. 마이크를 확인하고 [마이크 꺼짐]을 눌러 주세요' : '카메라·마이크 권한이 없어요. 주소창 옆 권한 설정에서 허용해 주세요', 5000);
        }
      }
    }
    this.stream = st || new MediaStream();
    this.camTrack = this.watchTrack(this.stream.getVideoTracks()[0] || null);
    this.micTrack = this.watchTrack(this.stream.getAudioTracks()[0] || null);
    if (!this.camTrack) { this.camOn = false; this.stream.addTrack(this.dummyVideo()); }
    if (!this.micTrack) { this.micOn = false; const a = this.dummyAudio(); if (a) this.stream.addTrack(a); }
    $('#localV').srcObject = this.stream;
    this.ui();
    return this.stream;
  },
  // 쓰던 카메라·마이크가 도중에 빠지면(선 빠짐, 가상 카메라 꺼짐, 전화 등) 알려 주고, 버튼으로 다시 켤 수 있게 해요
  // (앱이 직접 끈 트랙은 ended를 알리지 않아요)
  watchTrack(t) {
    if (t) t.addEventListener('ended', async () => {
      if (t === this.camTrack) {
        this.camOn = false;
        if (!this.sharing) await this.replaceVideo(this.dummyVideo());
        toast('카메라가 끊겼어요. 카메라를 확인하고 [카메라 꺼짐]을 눌러 다시 켜 주세요', 6000);
      } else if (t === this.micTrack) {
        this.micOn = false;
        toast('마이크가 끊겼어요. 마이크를 확인하고 [마이크 꺼짐]을 눌러 다시 켜 주세요', 6000);
      } else return;
      this.ui(); Net.send({ t: 'media', mic: this.micOn, cam: this.camOn }, true);
    });
    return t;
  },
  dummyVideo() {
    if (this.dummyV && this.dummyV.readyState === 'live') return this.dummyV;
    const cv = document.createElement('canvas'); cv.width = 160; cv.height = 120;
    const c = cv.getContext('2d'); const fill = () => { c.fillStyle = '#dfe9ee'; c.fillRect(0, 0, 160, 120); }; fill();
    const t = cv.captureStream ? cv.captureStream(1).getVideoTracks()[0] : null;
    // 그림이 한 장도 안 가면 상대 화면이 재생을 시작하지 못하고 검게 멈춰 있어서, 계속 다시 칠해 보내요
    if (t) setInterval(fill, 1000);
    this.dummyV = t; return t;
  },
  dummyAudio() {
    try { const ac = new (window.AudioContext || window.webkitAudioContext)(); const d = ac.createMediaStreamDestination(); this.dummyA = d.stream.getAudioTracks()[0]; return this.dummyA; } catch { return null; }
  },
  sender(kind) {
    const pc = Net.call && Net.call.peerConnection;
    if (!pc) return null;
    const ss = pc.getSenders();
    return ss.find((s) => s.track && s.track.kind === kind) || ss.find((s) => !s.track) || null;
  },
  async replaceVideo(track) {
    if (!track) return;
    const old = this.stream.getVideoTracks()[0];
    if (old === track) return;
    if (old) this.stream.removeTrack(old);
    this.stream.addTrack(track);
    const sd = this.sender('video'); if (sd) await sd.replaceTrack(track).catch(() => {});
    $('#localV').srcObject = this.stream;
  },
  async toggleMic() {
    if (!this.micTrack || this.micTrack.readyState === 'ended') {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        this.micTrack = this.watchTrack(s.getAudioTracks()[0]);
        const sd = this.sender('audio'); if (sd) await sd.replaceTrack(this.micTrack).catch(() => {});
        const o = this.stream.getAudioTracks()[0]; if (o) this.stream.removeTrack(o);
        this.stream.addTrack(this.micTrack); this.micOn = true;
      } catch { return toast('마이크 권한이 없어요'); }
    } else { this.micOn = !this.micOn; this.micTrack.enabled = this.micOn; }
    this.ui(); Net.send({ t: 'media', mic: this.micOn, cam: this.camOn }, true);
  },
  async toggleCam() {
    if (!this.camTrack || this.camTrack.readyState === 'ended') {
      try {
        const s = await this.openCam({ facingMode: this.facing, width: { ideal: 640 }, height: { ideal: 480 } });
        this.camTrack = this.watchTrack(s.getVideoTracks()[0]);
        if (!this.sharing) await this.replaceVideo(this.camTrack);
        this.camOn = true;
      } catch { return toast('카메라 권한이 없어요'); }
    } else { this.camOn = !this.camOn; this.camTrack.enabled = this.camOn; }
    this.ui(); Net.send({ t: 'media', mic: this.micOn, cam: this.camOn }, true);
  },
  async flip() {
    const facing = this.facing === 'user' ? 'environment' : 'user';
    const old = this.camTrack;
    // 새 카메라를 먼저 켜 보고, 되면 예전 카메라를 끔 (일부 폰은 동시에 못 켜서 실패하면 끄고 다시 시도)
    const get = () => navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: facing }, width: { ideal: 1280 }, height: { ideal: 720 } } })
      .catch(() => navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } }));
    let s = await get().catch(() => null);
    if (!s && old) { old.stop(); s = await get().catch(() => null); }
    if (!s) {
      toast('카메라를 바꾸지 못했어요');
      if (old && old.readyState === 'ended') { this.camTrack = null; this.camOn = false; await this.toggleCam(); }
      return this.ui();
    }
    if (old && old.readyState !== 'ended') old.stop();
    this.camTrack = this.watchTrack(s.getVideoTracks()[0]); this.facing = facing; this.camOn = true;
    if (!this.sharing) await this.replaceVideo(this.camTrack);
    $('#localV').classList.toggle('back', facing === 'environment');
    toast(facing === 'environment' ? '뒤 카메라: 공책이나 문제지를 비춰 보여줄 수 있어요' : '앞 카메라');
    this.ui(); Net.send({ t: 'media', mic: this.micOn, cam: this.camOn }, true);
  },
  async share() {
    if (this.sharing) { this.sharing.stop(); return this.endShare(); }
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true });
      this.sharing = s.getVideoTracks()[0];
      this.sharing.onended = () => this.endShare();
      await this.replaceVideo(this.sharing);
      $('#localV').classList.add('back');
    } catch { toast('화면 공유를 시작하지 못했어요'); }
    this.ui();
  },
  async endShare() {
    if (!this.sharing) return;
    this.sharing = null;
    if (this.camTrack && this.camTrack.readyState === 'live') await this.replaceVideo(this.camTrack);
    else await this.replaceVideo(this.dummyVideo());
    $('#localV').classList.toggle('back', this.facing === 'environment');
    this.ui();
  },
  ui() {
    $('#micBtn').classList.toggle('off', !this.micOn); $('#micBtn').textContent = this.micOn ? '마이크' : '마이크 꺼짐';
    $('#camBtn').classList.toggle('off', !this.camOn); $('#camBtn').textContent = this.camOn ? '카메라' : '카메라 꺼짐';
    $('#shareBtn').textContent = this.sharing ? '공유 중지' : '화면공유';
    $('#shareBtn').hidden = !navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia || /Android|iPhone|iPad/i.test(navigator.userAgent);
  },
  setRemote(stream) {
    const v = $('#remoteV');
    $('#remoteEmpty').hidden = true;
    if (S.role === 't' && this.remote !== stream) { this.remote = stream; Net.relayAll(); }
    if (S.role === 'v') {
      if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
      v.muted = !S.vSound; $('#unmuteBtn').hidden = S.vSound;
      return;
    }
    // PeerJS는 소리·영상 트랙마다 같은 스트림으로 두 번 알려 줘요. 다시 넣으면 재생이 끊겨서 막아요
    if (v.srcObject === stream) return;
    v.srcObject = stream; v.muted = false;
    const p = v.play();
    if (p && p.catch) p.catch((e) => {
      if (!e || e.name !== 'NotAllowedError') return;
      v.muted = true; v.play().catch(() => {}); $('#unmuteBtn').hidden = false;
    });
  },
  clearRemote(text = '상대를 기다리는 중') {
    if (S.role === 't' && this.remote) { this.remote = null; Net.unrelayAll(); }
    $('#remoteV').srcObject = null; $('#unmuteBtn').hidden = true;
    $('#remoteEmpty').hidden = false; $('#remoteEmpty').textContent = text;
  },
};
function bindVideo() {
  $('#micBtn').onclick = () => V.toggleMic();
  $('#camBtn').onclick = () => V.toggleCam();
  $('#flipBtn').onclick = (e) => (CAM_LIST ? camPop(e.currentTarget) : V.flip());
  if (CAM_LIST) { $('#flipBtn').textContent = '전환 ▾'; $('#flipBtn').title = '카메라 고르기'; }
  $('#shareBtn').onclick = () => V.share();
  $('#unmuteBtn').onclick = () => { const v = $('#remoteV'); if (S.role === 'v') S.vSound = true; v.muted = false; v.play().catch(() => {}); $('#unmuteBtn').hidden = true; };
  $('#vFold').onclick = () => { $('#video').classList.toggle('fold'); $('#vFold').textContent = $('#video').classList.contains('fold') ? '+' : '–'; clampVideo(); };
  $('#vSize').onclick = () => { const v = $('#video'); const order = ['v-s', 'v-m', 'v-l']; const i = order.findIndex((c) => v.classList.contains(c)); v.classList.remove(...order); v.classList.add(order[(i + 1) % 3]); requestAnimationFrame(clampVideo); };
  // 영상 창 끌어서 옮기기
  const head = $('#vHead'), box = $('#video');
  let drag = null;
  head.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    const r = box.getBoundingClientRect(), ar = $('#app').getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, ar };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const w = box.offsetWidth, h = box.offsetHeight;
    box.style.left = Math.max(0, Math.min(drag.ar.width - w, e.clientX - drag.ar.left - drag.dx)) + 'px';
    box.style.top = Math.max(0, Math.min(drag.ar.height - h, e.clientY - drag.ar.top - drag.dy)) + 'px';
    box.style.right = 'auto'; box.style.bottom = 'auto';
  });
  const end = () => { drag = null; };
  head.addEventListener('pointerup', end); head.addEventListener('pointercancel', end);
  addEventListener('resize', clampVideo);
}
// 화면을 돌리거나 창 크기가 바뀌어도 영상 창이 화면 안에 남게
function clampVideo() {
  const box = $('#video'); if (!box.style.left) return;
  const ar = $('#app').getBoundingClientRect();
  const w = box.offsetWidth, h = box.offsetHeight;
  box.style.left = Math.max(0, Math.min(ar.width - w, parseFloat(box.style.left) || 0)) + 'px';
  box.style.top = Math.max(0, Math.min(ar.height - h, parseFloat(box.style.top) || 0)) + 'px';
}
// ---------------- 네트워크 (PeerJS / WebRTC) ----------------
// 선생님이 방장(고정 id), 학생이 접속. 선생님 노트가 기준이고, 학생이 보낸 필기는 번호를 붙여
// 선생님이 받았다고 알려 줄 때까지 보관했다가, 끊겼다 다시 이어지면 다시 보내요.
const FAN = new Set(['op', 'live', 'liveEnd', 'laser', 'view', 'asset']);
const Net = {
  peer: null, conn: null, call: null, q: [], closed: false, stopped: false,
  log: [], seq: 0,                       // 학생: 아직 확인 못 받은 필기
  base: 0,                               // 학생: 이 기기에 저장돼 있던 마지막 번호
  cands: new Map(), admitQ: [], admitting: null, // 선생님: 들여보낼지 묻는 중인 연결
  viewers: new Set(),                    // 선생님: PC 보조 화면 연결들
  hb: 0, wd: 0, retryT: 0, openT: 0, lastReconnect: 0, calling: false, callAt: 0,
  opts() {
    const ice = (CFG.iceServers || []).slice();
    const turn = LS.get('turn', null);
    if (turn && turn.urls && /^turns?:/i.test(turn.urls)) ice.push({ urls: turn.urls, username: turn.username, credential: turn.credential });
    const sig = CFG.signal || {};
    return { host: sig.host, port: sig.port, path: sig.path || '/', secure: sig.secure !== false, key: sig.key || 'peerjs', debug: 1, config: { iceServers: ice, sdpSemantics: 'unified-plan' } };
  },
  hostId() { return CFG.prefix + S.room + '-t'; },
  status(text, cls) { $('#connText').textContent = text; $('#connDot').className = cls || ''; $('#connText').title = text;
    // 휴대폰에서는 위쪽 글자가 안 보여서(점만 보임), 학생에게는 영상 칸에도 상태를 보여 줘요
    if (S.role === 's' && !S.connected) $('#remoteEmpty').textContent = text;
  },
  liveConn() { return this.conn && this.conn.open ? this.conn : null; },
  start() {
    clearInterval(this.wd); this.wd = setInterval(() => this.watch(), 5000);
    clearInterval(this.hb); this.hb = setInterval(() => this.beat(), 4000);
    this.makePeer();
  },
  makePeer() {
    if (this.closed) return;
    if (!window.Peer) { this.status('연결 부품(vendor 폴더)이 없어요', 'bad'); return; }
    this.status('연결 서버에 접속 중', 'wait');
    let p;
    try { p = S.role === 't' ? new Peer(this.hostId(), this.opts()) : new Peer(this.opts()); }
    catch (err) { console.error(err); this.status('연결을 시작하지 못했어요', 'bad'); return; }
    this.peer = p;
    p.on('open', () => {
      if (this.peer !== p) return;
      if (S.role === 't') { if (!this.liveConn()) this.status(`학생 기다리는 중 · 코드 ${S.room}`, 'wait'); }
      else if (!this.liveConn()) this.connect();
    });
    p.on('connection', (c) => {
      if (this.peer !== p) return;
      if (S.role !== 't') { try { c.close(); } catch {} return; }
      this.cands.set(c, null); this.wire(c);
    });
    p.on('call', (call) => this.incomingCall(call, p));
    p.on('disconnected', () => {
      if (this.peer !== p || this.closed) return;
      if (!this.liveConn()) this.status('연결 서버와 다시 연결하는 중', 'wait');
      this.reconnectSoon();
    });
    p.on('error', (err) => this.onError(err, p));
  },
  reconnectSoon() {
    const p = this.peer; if (!p || p.destroyed) return;
    const now = Date.now(); if (now - this.lastReconnect < 3000) return;
    this.lastReconnect = now;
    setTimeout(() => { if (this.peer === p && p.disconnected && !p.destroyed) { try { p.reconnect(); } catch {} } }, 1500);
  },
  // 5초마다: 연결 서버와 끊겼으면 다시 잇고, 완전히 닫혔으면 새로 만듦 (이미 이어진 수업 연결은 건드리지 않음)
  watch() {
    if (this.closed) return;
    const p = this.peer;
    if (!p || p.destroyed) { this.peer = null; this.makePeer(); return; }
    if (p.disconnected) this.reconnectSoon();
    // 필기는 이어졌는데 영상 통화가 빠져 있으면(연결 서버가 잠깐 끊긴 사이 등) 학생 쪽에서 다시 걸어요
    else if (S.role === 's' && S.connected && (!this.call || (!this.call.open && Date.now() - this.callAt > 20000))) this.startCall();
  },
  onError(err, p) {
    if (this.peer !== p) return;
    const t = err && err.type;
    if (t === 'peer-unavailable') {
      if (S.role === 't') return;   // 막 나간 학생·보조 화면에 보내려던 것. 선생님 화면의 상태 글은 그대로 둬요
      if (this.conn && !this.conn.open) { const c = this.conn; this.conn = null; try { c.close(); } catch {} }
      this.status('선생님이 아직 수업방을 열지 않았어요. 기다리는 중', 'wait'); this.retry(3000);
    } else if (t === 'unavailable-id') {
      this.peer = null;   // 먼저 비워 둬야 아래 안내가 '다시 연결하는 중'으로 바로 덮이지 않아요 (새 접속은 watch가 5초마다 시도)
      this.status('이 수업 코드가 다른 창이나 기기에서 열려 있어요. 그쪽을 닫거나, PC라면 보조 화면으로 들어와 주세요', 'bad');
      try { p.destroy(); } catch {}
    } else if (['network', 'socket-error', 'socket-closed', 'server-error', 'disconnected'].includes(t)) {
      if (!this.liveConn()) this.status('인터넷 연결을 확인하는 중', 'bad');
    } else if (t === 'browser-incompatible') {
      this.status('이 브라우저는 실시간 연결을 지원하지 않아요. 크롬이나 사파리로 열어 주세요', 'bad');
      this.closed = true;
    } else {
      console.warn(err);
      if (!this.liveConn()) { this.status('연결 오류: 다시 시도하는 중', 'bad'); this.retry(4000); }
    }
  },
  retry(ms) { clearTimeout(this.retryT); if (S.role !== 't' && !this.stopped && !this.closed) this.retryT = setTimeout(() => this.connect(), ms); },
  connect() {
    if (this.closed || this.stopped || !this.peer || this.peer.destroyed || this.liveConn()) return;
    if (this.peer.disconnected || !this.peer.id) { this.reconnectSoon(); return this.retry(2500); }
    if (this.conn) { const old = this.conn; this.conn = null; try { old.close(); } catch {} }
    this.status('선생님과 연결하는 중', 'wait');
    let c = null;
    try { c = this.peer.connect(this.hostId(), { reliable: true, serialization: 'raw' }); } catch (err) { console.warn(err); }
    if (!c) return this.retry(3000);
    this.conn = c; this.wire(c);
    clearTimeout(this.openT);
    this.openT = setTimeout(() => {
      if (!c.open && this.conn === c) {
        this.status('연결이 안 돼요. 와이파이를 끄고 휴대폰 데이터로 (또는 반대로) 바꿔 보세요', 'bad');
        this.conn = null; try { c.close(); } catch {}
        this.retry(5000);   // 안내를 읽을 시간을 두고 다시 시도
      }
    }, 20000);
  },
  wire(c) {
    c._reas = new C.Reassembler();
    c.on('open', () => this.opened(c));
    c.on('data', (d) => {
      if (c !== this.conn && !this.cands.has(c) && !this.viewers.has(c)) return;
      c._last = Date.now();
      let m = null;
      try { m = c._reas.push(d); } catch (err) { console.warn('알 수 없는 메시지', err); }
      if (!m) return;
      if (this.cands.has(c)) return this.candMessage(c, m);
      if (this.viewers.has(c)) return this.viewerMessage(c, m);
      try { onMessage(m); } catch (err) { console.error('메시지 처리 오류', m.t, err); }
    });
    c.on('close', () => this.dropped(c));
    c.on('error', () => this.dropped(c));
  },
  opened(c) {
    c._last = Date.now();
    const dc = c.dataChannel;
    if (dc) { dc.bufferedAmountLowThreshold = 256 * 1024; dc.onbufferedamountlow = () => { if (c === this.conn) this.pump(); else if (this.viewers.has(c)) this.pumpV(c); }; }
    if (S.role === 's' && c === this.conn) {
      clearTimeout(this.openT);
      this.status('선생님이 확인하는 중', 'wait');
      this.raw({ t: 'hello', role: 's', name: S.name, dev: S.dev, w: C.docWeight(S.doc), seq: this.seq, has: Object.keys(S.assets).filter((id) => !id.startsWith(MAT)) });
    }
    if (S.role === 'v' && c === this.conn) {
      clearTimeout(this.openT);
      this.status('태블릿에서 허락하기를 기다리는 중', 'wait');
      this.raw({ t: 'hello', role: 'v', name: S.name, dev: S.dev, key: S.vkey || '' });
    }
  },
  beat() {
    const now = Date.now();
    const all = [...this.cands.keys(), ...this.viewers];
    if (this.conn) all.push(this.conn);
    for (const c of all) {
      if (!c.open) continue;
      const ping = { t: 'ping' };
      if (S.role === 't' && c === this.conn) ping.ack = this.ackFor(c);
      this.sendTo(c, ping);
      if (now - (c._last || now) > 15000) this.dropped(c);
    }
  },
  dropped(c) {
    if (this.viewers.has(c)) {
      this.viewers.delete(c);
      if (c._call) { const call = c._call; c._call = null; try { call.close(); } catch {} }
      try { c.close(); } catch {}
      toast('PC 보조 화면 연결이 끊겼어요');
      return;
    }
    if (this.cands.has(c)) {
      this.cands.delete(c); this.admitQ = this.admitQ.filter((x) => x.c !== c);
      try { c.close(); } catch {}
      return;
    }
    if (this.conn !== c) return;
    this.conn = null; S.connected = false; this.q = [];
    try { c.close(); } catch {}
    if (this.call) { const call = this.call; this.call = null; try { call.close(); } catch {} }
    V.clearRemote(S.role === 't' ? '학생 연결이 끊겼어요' : '다시 연결하는 중');
    for (const b of S.boards) { b.live.clear(); b.dirty = true; }
    S.peerView = null; updateFollow();
    if (S.role === 't') { this.status(`학생 기다리는 중 · 코드 ${S.room}`, 'wait'); this.fan({ t: 'peer', on: false }); if (S.askOn) setAsk(false, true); }
    else if (!this.stopped) { this.status('연결이 끊겨 다시 연결하는 중', 'bad'); this.retry(2000); }
  },
  // ----- 선생님: 들여보내기 -----
  candMessage(c, m) {
    if (m.t !== 'hello' || this.cands.get(c)) return;
    const name = String(m.name || '').trim().slice(0, 20) || (m.role === 'v' ? 'PC' : '학생');
    m.name = name;
    this.cands.set(c, m);
    if (m.role === 'v') {
      const key = LS.get('vkey:' + S.room, ''), devs = LS.get('vdev:' + S.room, []);
      if ((key && m.key === key) || devs.includes(m.dev)) return this.admitViewer(c, m);
      this.admitQ.push({ c, m }); return this.nextAdmit();
    }
    const allowed = LS.get('admit:' + S.room, []);
    const cur = this.liveConn();
    if (allowed.includes(name) && (!cur || cur._dev === m.dev || cur._name === name)) return this.admit(c, m);
    this.admitQ.push({ c, m }); this.nextAdmit();
  },
  nextAdmit() {
    if (this.admitting) return;
    const it = this.admitQ.shift(); if (!it) return;
    if (!it.c.open || !this.cands.has(it.c)) return this.nextAdmit();
    this.admitting = it;
    const cur = this.liveConn(), name = it.m.name;
    if (it.m.role === 'v') {
      dialog(`<h3>보조 화면이 연결하려고 해요</h3><p>${esc(name)} 이름으로 들어온 기기가 이 수업의 두 노트와 학생 영상을 보려고 해요. 선생님의 PC가 맞을 때만 허락해 주세요. 보조 화면에서는 쓸 수 없고 보기만 해요.</p><div class="btns"><button value="ok" class="primary">허락</button><button value="no">거절</button></div>`, (f, d) => {
        d.onclose = () => {
          d.onclose = null; this.admitting = null;
          const v = d.returnValue;
          if (v === 'ok' && it.c.open) {
            const a = LS.get('vdev:' + S.room, []);
            if (!a.includes(it.m.dev)) { a.push(it.m.dev); LS.set('vdev:' + S.room, a.slice(-10)); }
            this.admitViewer(it.c, it.m);
          } else if (v === 'no') this.reject(it.c, 'denied');
          else if (it.c.open) { this.admitQ.unshift(it); setTimeout(() => this.nextAdmit(), 4000); return; }
          this.nextAdmit();
        };
      });
      return;
    }
    const text = cur ? `지금 ${cur._name || '학생'} 님과 수업 중이에요. 들이면 ${cur._name || '지금 학생'} 님 연결은 끊겨요.` : '이 수업 코드에 처음 들어오는 이름이에요. 아는 학생이면 들여보내 주세요.';
    dialog(`<h3>${esc(name)} 님이 들어오려고 해요</h3><p>${esc(text)}</p><div class="btns"><button value="ok" class="primary">들이기</button><button value="no">거절</button></div>`, (f, d) => {
      d.onclose = () => {
        d.onclose = null; this.admitting = null;
        const v = d.returnValue;
        if (v === 'ok' && it.c.open) {
          const a = LS.get('admit:' + S.room, []);
          if (!a.includes(name)) { a.push(name); LS.set('admit:' + S.room, a.slice(-30)); }
          this.admit(it.c, it.m);
        } else if (v === 'no') this.reject(it.c, 'denied');
        else if (it.c.open) { this.admitQ.unshift(it); setTimeout(() => this.nextAdmit(), 4000); return; }
        this.nextAdmit();
      };
    });
  },
  reject(c, why) {
    this.sendTo(c, { t: why });
    setTimeout(() => { this.cands.delete(c); try { c.close(); } catch {} }, 400);
  },
  admit(c, m) {
    this.cands.delete(c);
    const old = this.conn;
    if (old && old !== c) {
      this.conn = null; S.connected = false;
      if (old.open) { this.sendTo(old, { t: 'replaced' }); setTimeout(() => { try { old.close(); } catch {} }, 400); }
      if (this.call) { const call = this.call; this.call = null; try { call.close(); } catch {} }
    }
    this.conn = c; this.q = []; c._name = m.name; c._dev = m.dev || 'x'; c._hello = m; c._last = Date.now();
    onMessage(m);
  },
  // ----- 선생님: PC 보조 화면 -----
  admitViewer(c, m) {
    this.cands.delete(c);
    if (this.viewers.size >= 3) { const old = this.viewers.values().next().value; this.dropped(old); }
    c._viewer = true; c._name = m.name; c._dev = m.dev || 'x'; c._q = []; c._last = Date.now();
    this.viewers.add(c);
    const st = this.liveConn();
    this.vsend(c, { t: 'hello', role: 't', name: S.name, student: (S.connected && st && st._name) || '' });
    this.vsend(c, { t: 'state', doc: S.doc });
    for (const nb of ['t', 's']) for (const p of S.doc.nb[nb].pages) if (p.img && !p.img.startsWith(MAT) && S.assets[p.img]) this.vsend(c, { t: 'asset', id: p.img, d: S.assets[p.img] });
    if (S.lastView) this.vsend(c, S.lastView);
    if (S.askOn) this.vsend(c, { t: 'ask', on: true });
    if (S.peerView && S.connected) this.vsend(c, { ...S.peerView, who: 's' });
    this.relayTo(c);
    toast('PC 보조 화면이 연결됐어요');
  },
  viewerMessage(c, m) {
    if (m.t === 'need' && typeof m.id === 'string') loadAsset(m.id).then((d) => { if (d) this.vsend(c, { t: 'asset', id: m.id, d }); });
    else if (m.t === 'bye') this.dropped(c);
  },
  vsend(c, obj) {
    if (!c || !c.open) return;
    for (const part of C.splitMessage(JSON.stringify(obj))) c._q.push(part);
    this.pumpV(c);
  },
  pumpV(c) {
    if (!c.open) return;
    const dc = c.dataChannel;
    while (c._q.length && (!dc || dc.bufferedAmount < 1024 * 1024)) {
      try { c.send(c._q[0]); c._q.shift(); } catch (e) { console.warn(e); break; }
    }
  },
  fan(obj) { if (S.role === 't') for (const c of this.viewers) this.vsend(c, obj); },
  // 학생 영상을 보조 화면으로 넘겨 줌 (보조 화면은 받기만 해요)
  relayTo(c) {
    const st = V.remote;
    if (!st || !this.peer || this.peer.destroyed || !c.open) return;
    if (c._call && c._callStream === st) return;
    if (c._call) { const old = c._call; c._call = null; try { old.close(); } catch {} }
    let call = null;
    try { call = this.peer.call(c.peer, st, { metadata: { relay: 1 } }); } catch (err) { console.warn(err); }
    if (!call) return;
    c._call = call; c._callStream = st;
    call.on('close', () => { if (c._call === call) c._call = null; });
    call.on('error', (e) => console.warn('relay', e));
  },
  relayAll() { for (const c of this.viewers) this.relayTo(c); },
  unrelayAll() {
    for (const c of this.viewers) {
      if (c._call) { const call = c._call; c._call = null; try { call.close(); } catch {} }
      this.vsend(c, { t: 'noVideo' });
    }
  },
  ackFor(c) { return (S.doc.acks && S.doc.acks[c && c._dev]) || 0; },
  // 선생님이 처음 쓰는 기기라 노트가 비어 있으면, 학생 기기에 남은 노트를 받아서 이어 감
  welcome() {
    const c = this.conn; if (!c) return;
    S.connected = true;
    this.raw({ t: 'hello', role: 't', name: S.name });
    this.sendState();
    const has = new Set((c._hello && c._hello.has) || []);
    const used = new Set();
    for (const nb of ['t', 's']) for (const p of S.doc.nb[nb].pages) if (p.img && !p.img.startsWith(MAT)) used.add(p.img);
    for (const id of used) if (!has.has(id) && S.assets[id]) this.raw({ t: 'asset', id, d: S.assets[id] });
    this.status(`학생 연결됨 · ${c._name || ''}`, 'ok');
    toast(`${c._name || '학생'} 님이 들어왔어요`);
    this.fan({ t: 'peer', on: true, name: c._name || '' });
    this.raw({ t: 'media', mic: V.micOn, cam: V.camOn });
    sendView();
  },
  // ----- 보내기 -----
  sendTo(c, obj) {
    if (!c || !c.open) return false;
    try { for (const part of C.splitMessage(JSON.stringify(obj))) c.send(part); return true; } catch (err) { console.warn(err); return false; }
  },
  raw(obj) {
    const c = this.conn; if (!c || !c.open) return false;
    for (const part of C.splitMessage(JSON.stringify(obj))) this.q.push(part);
    this.pump(); return true;
  },
  pump() {
    const c = this.conn; if (!c || !c.open) return;
    const dc = c.dataChannel;
    while (this.q.length && (!dc || dc.bufferedAmount < 1024 * 1024)) {
      try { c.send(this.q[0]); this.q.shift(); } catch (e) { console.warn(e); break; }
    }
  },
  // ephemeral=true 이면 연결이 없을 때 버림
  send(obj, ephemeral = false) {
    if (S.role === 'v') { if (obj.t === 'need' && S.connected) this.raw(obj); return; }
    if (S.role === 't' && FAN.has(obj.t)) {
      const o = obj.t === 'view' ? { ...obj, who: 't' } : obj;
      if (obj.t === 'view') S.lastView = o;
      this.fan(o);
    }
    if (S.role === 's' && !ephemeral && (obj.t === 'op' || obj.t === 'asset')) {
      obj.q = ++this.seq; this.log.push(obj); scheduleSave();
      if (S.connected) this.raw(obj);
      return;
    }
    if (S.connected) this.raw(obj);
  },
  prune(ack) { if (ack > 0) this.log = this.log.filter((e) => e.q > ack); },
  sendState() { this.raw({ t: 'state', doc: S.doc, ack: this.ackFor(this.conn) }); this.fan({ t: 'state', doc: S.doc }); },
  // ----- 영상 통화 -----
  incomingCall(call, p) {
    if (this.peer !== p) return;
    if (S.role === 'v') {
      // 보조 화면: 태블릿이 넘겨 주는 학생 영상을 받기만 함
      if (call.peer !== this.hostId()) { try { call.close(); } catch {} return; }
      if (this.call && this.call !== call) { const old = this.call; this.call = null; try { old.close(); } catch {} }
      this.call = call; this.setupCall(call);
      call.answer(new MediaStream());
      return;
    }
    const c = this.liveConn();
    if (S.role !== 't' || !c || !S.connected || call.peer !== c.peer) { try { call.close(); } catch {} return; }
    if (this.call && this.call !== call) { const old = this.call; this.call = null; try { old.close(); } catch {} }
    this.call = call; this.setupCall(call);
    Promise.resolve(V.ready).then(() => { if (this.call === call) call.answer(V.stream); });
  },
  async startCall() {
    if (S.role !== 's' || this.calling) return;
    this.calling = true; await V.ready; this.calling = false;
    if (!S.connected || !this.peer || this.peer.disconnected || this.peer.destroyed) return;
    if (this.call) { const old = this.call; this.call = null; try { old.close(); } catch {} }
    let call = null;
    try { call = this.peer.call(this.hostId(), V.stream); } catch (err) { console.warn(err); }
    if (!call) return;
    this.call = call; this.callAt = Date.now(); this.setupCall(call);
  },
  setupCall(call) {
    call.on('stream', (st) => { if (this.call === call) V.setRemote(st); });
    call.on('close', () => {
      if (this.call !== call) return;
      this.call = null;
      V.clearRemote(S.role === 'v' ? '학생 영상을 기다리는 중' : S.connected ? '영상 다시 연결 중' : '상대를 기다리는 중');
      if (S.role === 's' && S.connected) setTimeout(() => { if (!this.call && S.connected) this.startCall(); }, 2000);
    });
    call.on('error', (e) => console.warn('call', e));
    // 화면 공유/카메라 전환 중이었다면 새 연결에도 반영
    setTimeout(() => {
      if (this.call !== call) return;
      for (const kind of ['video', 'audio']) {
        const cur = kind === 'video' ? V.stream.getVideoTracks()[0] : V.stream.getAudioTracks()[0];
        const sd = V.sender(kind);
        if (sd && cur && sd.track !== cur) sd.replaceTrack(cur).catch(() => {});
      }
    }, 1500);
  },
  close() {
    this.closed = true;
    clearInterval(this.hb); clearInterval(this.wd); clearTimeout(this.retryT);
    try { this.sendTo(this.conn, { t: 'bye' }); } catch {}
    for (const c of this.viewers) { try { this.sendTo(c, { t: 'bye' }); } catch {} }
    const p = this.peer;
    setTimeout(() => { try { p && p.destroy(); } catch {} }, 150);
  },
};

function onMessage(m) {
  switch (m.t) {
    case 'ping': if (S.role === 's') Net.prune(m.ack || 0); break;
    case 'hello': {
      if (S.role === 'v') {
        S.peerName = m.student || '';
        Net.status(`보조 화면 · ${m.name || '선생님'} 수업 (보기만)`, 'ok');
        $('#vTitle').textContent = S.peerName ? `${S.peerName} 영상` : '학생 영상';
        break;
      }
      S.peerName = m.name || '';
      if (S.role === 't') {
        if (S.fresh && C.docWeight(S.doc) === 0 && m.w > 0) {
          Net.status('학생 기기에 있던 노트를 받아오는 중', 'wait');
          Net.raw({ t: 'needState' });
          return;
        }
        Net.welcome();
      } else {
        Net.status(`선생님 연결됨${S.peerName ? ' · ' + S.peerName : ''}`, 'ok');
      }
      break;
    }
    case 'needState': {
      if (S.role !== 's') break;
      for (const nb of ['t', 's']) for (const p of S.doc.nb[nb].pages) if (p.img && !p.img.startsWith(MAT) && S.assets[p.img]) Net.raw({ t: 'asset', id: p.img, d: S.assets[p.img] });
      Net.raw({ t: 'stateUp', doc: S.doc, seq: Net.seq });
      break;
    }
    case 'stateUp': {
      if (S.role !== 't' || !Net.conn) break;
      if (S.fresh && C.validDoc(m.doc)) {
        S.doc = m.doc;
        S.doc.acks = Object.assign({}, m.doc.acks, { [Net.conn._dev]: m.seq || 0 });
        S.fresh = false; S.undo = []; S.redo = []; updateUndo(); clearSel();
        pathCache.clear();
        for (const b of S.boards) { b.layout(); b.clampCam(); b.dirtyBase = true; }
        saveNow(); updatePageBar();
        toast('이 기기에 노트가 없어서 학생 기기의 노트로 이어서 해요', 4000);
      }
      Net.welcome();
      break;
    }
    case 'state': {
      if (S.role === 'v' && C.validDoc(m.doc)) {
        S.doc = m.doc; S.connected = true;
        inflight.clear(); pathCache.clear();
        for (const b of S.boards) { b.layout(); b.clampCam(); b.dirtyBase = true; }
        scheduleSave(); updatePageBar(); updateFollow();
        break;
      }
      if (S.role !== 's' || !C.validDoc(m.doc)) break;
      S.doc = m.doc;
      if (!S.doc.acks) S.doc.acks = {};
      // 이 기기에 저장이 덜 된 채 다시 들어왔으면 번호가 선생님 기록보다 뒤처져요. 그대로 두면 새 필기가
      // 이미 받은 것으로 여겨져 버려지니까, 다시 들어온 뒤 쓴 필기의 번호를 선생님 기록 뒤로 밀어요
      const gap = (m.ack || 0) - Net.base;
      if (gap > 0) { for (const e of Net.log) if (e.q > Net.base) e.q += gap; Net.seq += gap; }
      Net.base = Infinity;
      Net.prune(m.ack || 0);
      // 선생님이 아직 못 받은 내 필기를 다시 적용하고 보내기
      for (const e of Net.log) { if (e.t === 'op') C.applyOp(S.doc, e.nb, e.op); Net.raw(e); }
      S.connected = true;
      inflight.clear(); pathCache.clear();
      for (const b of S.boards) { b.layout(); b.clampCam(); b.dirtyBase = true; b.checkSel(); }
      scheduleSave(); updatePageBar();
      Net.raw({ t: 'media', mic: V.micOn, cam: V.camOn });
      if (S.askOn) Net.raw({ t: 'ask', on: true });
      sendView();
      Net.startCall();
      break;
    }
    case 'asset': {
      if (typeof m.id !== 'string' || typeof m.d !== 'string' || !m.d.startsWith('data:image/')) break;
      if (S.role === 't' && m.q) {
        const acks = S.doc.acks || (S.doc.acks = {}), dev = Net.conn && Net.conn._dev;
        if (m.q > (acks[dev] || 0)) acks[dev] = m.q;
        scheduleSave();
      }
      inflight.delete(m.id);
      addAsset(m.id, m.d);
      if (S.role === 't') Net.fan({ t: 'asset', id: m.id, d: m.d });
      break;
    }
    case 'need': {
      if (typeof m.id !== 'string') break;
      loadAsset(m.id).then((d) => { if (d) Net.raw({ t: 'asset', id: m.id, d }); });
      break;
    }
    case 'op': {
      if (m.nb !== 't' && m.nb !== 's') break;
      if (S.role === 't') {
        // 학생은 자기 노트만, 질문하기 중이면 선생님 노트의 자기 필기도 고칠 수 있어요
        const acks = S.doc.acks || (S.doc.acks = {}), dev = Net.conn && Net.conn._dev;
        if (m.q) { if (m.q <= (acks[dev] || 0)) break; acks[dev] = m.q; }
        if (m.nb !== 's' && !askOpOk(m.op)) {
          // 질문하기가 꺼진 뒤 도착한 필기: 받지 않고 학생 화면을 선생님 노트에 맞춤
          clearTimeout(Net.resyncT); Net.resyncT = setTimeout(() => Net.sendState(), 300);
          break;
        }
      }
      applyAny(m.nb, m.op, true);
      if (S.role === 't') Net.fan({ t: 'op', nb: m.nb, op: m.op });
      break;
    }
    case 'live': {
      for (const b of S.boards) {
        if (b.nb !== m.nb) continue;
        let lv = b.live.get(m.id);
        if (!lv) { if (!m.s) continue; lv = { pid: m.p, s: { ...m.s, pts: [] } }; b.live.set(m.id, lv); }
        lv.s.pts.length = Math.min(lv.s.pts.length, m.from);
        lv.s.pts.push(...m.a); lv.t = Date.now();
        b.dirty = true;
      }
      if (S.role === 't') Net.fan(m);
      if (S.role === 'v') viewerFollowLive(m);
      break;
    }
    case 'liveEnd': for (const b of S.boards) if (b.live.delete(m.id)) b.dirty = true; if (S.role === 't') Net.fan(m); break;
    case 'laser': for (const b of S.boards) if (b.nb === m.nb) { b.laser.push({ pid: m.p, x: m.x, y: m.y, t: performance.now(), remote: true }); b.dirty = true; } if (S.role === 't') Net.fan(m); break;
    case 'view':
      if (S.role === 'v') { if (m.who === 't' || m.who === 's') { S.vViews[m.who] = m; viewerFollow(m); } break; }
      S.peerView = m; updateFollow();
      if (S.role === 't') Net.fan({ ...m, who: 's' });
      break;
    case 'peer':
      if (S.role !== 'v') break;
      S.peerName = m.on ? (m.name || '') : '';
      $('#vTitle').textContent = m.on ? `${S.peerName || '학생'} 영상` : '학생 영상';
      if (!m.on) { delete S.vViews.s; V.clearRemote('학생이 나갔어요'); }
      toast(m.on ? `${S.peerName || '학생'} 님이 들어왔어요` : '학생 연결이 끊겼어요');
      break;
    case 'ask': if (S.role === 'v') { S.askOn = !!m.on; updateAsk(); } else setAsk(m.on, true); break;
    case 'noVideo': if (S.role === 'v') V.clearRemote('학생 영상을 기다리는 중'); break;
    case 'media':
      if (S.role === 't') Net.fan({ ...m, who: 's' });
      if (S.role === 'v' && m.who !== 's') break;
      $('#vTitle').textContent = `${S.peerName || (S.role === 't' ? '학생' : '선생님')}${m.mic ? '' : ' · 마이크 꺼짐'}${m.cam ? '' : ' · 카메라 꺼짐'}`; break;
    case 'bye': toast('상대가 수업에서 나갔어요'); break;
    case 'denied':
    case 'replaced': {
      if (S.role === 't') break;
      Net.stopped = true; clearTimeout(Net.retryT);
      const msg = m.t === 'denied' ? (S.role === 'v' ? '태블릿에서 보조 화면을 허락하지 않았어요' : '선생님이 입장을 받지 않았어요') : '다른 기기에서 이 수업에 들어와서 여기 연결은 멈췄어요';
      Net.status(msg, 'bad');
      confirmDlg(msg, m.t === 'denied' ? '이름이 맞는지 확인하고 다시 요청할 수 있어요.' : '이 기기에서 다시 이어서 하려면 다시 연결을 눌러요.', '다시 연결', () => { Net.stopped = false; Net.connect(); });
      break;
    }
  }
}
// 오래된 실시간 획 정리
setInterval(() => { const now = Date.now(); for (const b of S.boards) for (const [id, lv] of b.live) if (now - lv.t > 6000) { b.live.delete(id); b.dirty = true; } }, 3000);

// ---------------- 키보드 ----------------
let spaceDown = false;
function bindKeys() {
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || $('#dlg').open) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (mod && k === 'y') { e.preventDefault(); redo(); }
    else if (mod && k === 'c' && selBoard()) { e.preventDefault(); selAction('copy'); }
    else if (mod && k === 'v' && S.clip) { e.preventDefault(); paste(); }
    else if ((k === 'delete' || k === 'backspace') && selBoard()) { e.preventDefault(); selAction('del'); }
    else if (k === 'escape') { clearSel(); closePop(); }
    else if (k === ' ') { spaceDown = true; e.preventDefault(); }
    else if (k === 'pagedown' && S.active) { e.preventDefault(); S.active.goPage(S.active.currentIndex() + 1); }
    else if (k === 'pageup' && S.active) { e.preventDefault(); S.active.goPage(S.active.currentIndex() - 1); }
    else if (!mod && !e.altKey && k === 'x') swapTool();
    else if (!mod && !e.altKey && { p: 'pen', h: 'hl', e: 'eraser', l: 'lasso' }[k]) setTool({ p: 'pen', h: 'hl', e: 'eraser', l: 'lasso' }[k]);
  });
  addEventListener('keyup', (e) => { if (e.key === ' ') spaceDown = false; });
  addEventListener('blur', () => { spaceDown = false; });
}

// ---------------- 시작 화면 ----------------
function cleanRoom(v) { return v.toLowerCase().trim().replace(/\s+/g, '-').replace(/[^a-z0-9_-]/g, '').slice(0, 24); }
function lobby() {
  polyDialog($('#dlg'));
  const qs = new URLSearchParams(location.search);
  const roomQ = cleanRoom(qs.get('room') || '');
  S.vkey = (qs.get('view') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  $('#nameIn').value = S.name;
  // 카카오톡 안에서 열면 카메라가 안 되는 경우가 많아요
  if (/KAKAOTALK/i.test(navigator.userAgent)) {
    const box = $('#inapp'); box.hidden = false;
    if (/Android/i.test(navigator.userAgent)) {
      box.innerHTML = '카카오톡 안에서는 카메라가 안 될 수 있어요. <button type="button" id="extBtn">크롬으로 열기</button>';
      $('#extBtn').onclick = () => { location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href); };
    } else box.textContent = '카카오톡 안에서는 카메라가 안 될 수 있어요. 오른쪽 아래 공유 버튼을 눌러 사파리로 열어 주세요.';
  }
  let role = null;
  const pick = (r) => {
    role = r;
    $$('.role').forEach((b) => b.classList.toggle('on', b.dataset.role === r));
    $('#roomBox').hidden = false;
    const recent = LS.get('recent', []).filter((x) => x.role === r).slice(0, 6);
    if (r === 'v') {
      $('#roomIn').value = roomQ || recent[0]?.room || LS.get('recent', []).find((x) => x.role === 't')?.room || '';
      $('#roomHint').textContent = S.vkey ? '태블릿에서 받은 보조 화면 링크라 바로 이어져요.' : '태블릿에서 연 수업 코드를 넣어요. 처음 한 번은 태블릿에서 허락하면 돼요.';
    } else if (r === 't') {
      $('#roomIn').value = roomQ || recent[0]?.room || ('class-' + C.uid(4));
      $('#roomHint').textContent = '영문 소문자·숫자로 정해요. 학생마다 코드를 하나씩 정해 두면 그 학생 노트가 계속 이어져요 (예: sunju, yejin).';
    } else {
      $('#roomIn').value = roomQ || recent[0]?.room || '';
      $('#roomHint').textContent = roomQ ? '선생님께 받은 링크라 코드가 이미 들어 있어요.' : '선생님께 받은 수업 코드를 넣어요.';
    }
    $('#recent').innerHTML = recent.length ? '<span>최근</span>' + recent.map((x) => `<button type="button" data-r="${esc(x.room)}">${esc(x.room)}</button>`).join('') : '';
    $('#enterBtn').textContent = r === 't' ? '수업방 열기' : r === 'v' ? '보조 화면 열기' : '수업 들어가기';
  };
  $$('.role').forEach((b) => (b.onclick = () => pick(b.dataset.role)));
  $('#recent').onclick = (e) => { if (e.target.dataset.r) $('#roomIn').value = e.target.dataset.r; };
  $('#roomIn').addEventListener('input', (e) => { const c = cleanRoom(e.target.value); if (c !== e.target.value) e.target.value = c; });
  for (const id of ['#nameIn', '#roomIn']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && role) { e.preventDefault(); $('#enterBtn').click(); } });
  if (roomQ && S.vkey) pick('v'); else if (roomQ) pick('s'); else if (LS.get('lastRole', '')) pick(LS.get('lastRole', ''));
  let busy = false;
  $('#enterBtn').onclick = async () => {
    if (busy) return;
    const room = cleanRoom($('#roomIn').value).replace(/[-_]{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '');
    const name = $('#nameIn').value.trim().slice(0, 20);
    if (!name) { $('#nameIn').focus(); return toast('이름을 넣어 주세요'); }
    if (!room) { $('#roomIn').focus(); return toast('수업 코드를 넣어 주세요'); }
    busy = true;
    S.name = name; LS.set('name', name); LS.set('lastRole', role);
    const rec = LS.get('recent', []).filter((x) => !(x.room === room && x.role === role));
    rec.unshift({ room, role }); LS.set('recent', rec.slice(0, 20));
    if (role === 's') history.replaceState(null, '', '?room=' + encodeURIComponent(room));
    if (role === 'v') history.replaceState(null, '', '?room=' + encodeURIComponent(room) + (S.vkey ? '&view=' + encodeURIComponent(S.vkey) : ''));
    await enter(role, room);
  };
}

async function enter(role, room) {
  S.role = role; S.room = room;
  document.body.classList.toggle('is-t', role === 't');
  document.body.classList.toggle('is-v', role === 'v');
  $('#lobby').hidden = true; $('#app').hidden = false;
  $$('.t-only').forEach((x) => (x.hidden = role !== 't'));
  const saved = await DB.get('docs', role + ':' + room);
  S.doc = saved && C.validDoc(saved.doc) ? saved.doc : C.newDoc();
  if (!S.doc.acks) S.doc.acks = {};
  S.fresh = !saved;
  if (role === 's' && saved) { Net.log = Array.isArray(saved.log) ? saved.log : []; Net.seq = Net.base = saved.seq || 0; }
  S.showNb = role === 's' ? 's' : 't';
  S.split = (role === 't' && innerWidth >= 1200) || (role === 'v' && innerWidth >= 700);
  bindToolbar(); bindVideo(); bindKeys(); updateAsk();
  buildBoards(); setTool('pen'); updateUndo();
  requestAnimationFrame(loop);
  if (role === 'v') {
    // 보조 화면은 카메라·마이크를 쓰지 않아요 (소리 울림 방지)
    V.ready = Promise.resolve(V.stream); V.camOn = false; V.micOn = false;
    $('#vTitle').textContent = '학생 영상'; V.clearRemote('학생 영상을 기다리는 중');
    updateFollow();
  } else V.ready = V.start().catch((err) => { console.warn(err); return V.stream; });
  Net.start();
  if (role === 't' && !saved) setTimeout(inviteDialog, 600);
  addEventListener('pagehide', () => { saveNow(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveNow(); });
  addEventListener('beforeunload', () => { saveNow(); });
  addEventListener('resize', () => { if (innerWidth < 700 && S.split) { S.split = false; buildBoards(); } });
  // 아이폰 사파리는 확대 금지를 무시해서 핀치하면 앱 전체가 커져요
  document.addEventListener('gesturestart', (e) => e.preventDefault());
}

if (!window.Peer) document.body.insertAdjacentHTML('afterbegin', '<p style="position:fixed;z-index:99;inset:0 0 auto;background:#e5484d;color:#fff;margin:0;padding:10px">vendor 폴더가 빠져 있어요. 폴더 전체를 올려 주세요.</p>');
lobby();
// 홈 화면 설치·오프라인용 (지원하는 브라우저만)
if ('serviceWorker' in navigator && location.protocol === 'https:' && !isNativeApp()) {
  addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
// 테스트용으로 내부 상태 노출
window.__yj = { S, Net, C, V, hires };
