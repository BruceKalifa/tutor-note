// app.js — 여백 (화상과외 노트)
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
  stylusSeen: false, penDownAt: -1e9, penUpAt: -1e9, cut: null,
  undo: [], redo: [], clip: null,
  boards: [], active: null, split: false, showNb: null, hwMode: false,
  hideCorr: false, badge: {},
  vSound: false, vkey: '', askOn: false, askWho: '',
  vWrite: false,                     // 보조 화면: 수업을 연 기기가 쓰기를 받아 주는지
  second: false,                     // 학생: 필기만 하는 둘째 기기인지
  inputAt: -1e9, docAt: 0, openAt: 0, sess: '', baseHist: '',
  connected: false, fresh: false, mats: null,
  dev: LS.get('dev', '') || (() => { const d = C.uid(10); LS.set('dev', d); return d; })(),
  penHoverAt: -1e9, penBtnAt: -1e9,
};

// ---------------- 공용 ----------------
function toast(msg, ms = 2600) {
  const t = $('#toast'), d = $('#dlg');
  // 시작 화면에서도, 대화상자가 떠 있을 때도 보이게 (대화상자는 늘 맨 위라서 안내 글도 그 안에 있어야 보여요)
  const host = d.open && !d.classList.contains('poly') ? d : document.body;
  if (t.parentNode !== host) { host.appendChild(t); void t.offsetWidth; }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms);
}
// 역할: t 선생님(방장), s 학생, v 선생님 보조 화면(선생님의 다른 기기. 방장과 이어지면 선생님처럼 써요)
const isTeacher = () => S.role === 't' || (S.role === 'v' && S.vWrite);
const me = () => (S.role === 'v' ? 't' : S.role);   // 필기에 남기는 주인 표시
const canEdit = (nb) => isTeacher() || (S.role === 's' && (nb === 's' || S.askOn));
// 페이지 추가·삭제·배경·교재는 자기 노트에만 (질문하기 중에도 선생님 노트의 쪽은 못 바꿔요)
const canPage = (nb) => isTeacher() || (S.role === 's' && nb === 's');
const isHidden = (nb, s) => S.hideCorr && nb === 's' && s.by === 't';
const canTouchStroke = (nb, s) => !isHidden(nb, s) && (isTeacher() || s.by !== 't');
function nbName(nb) {
  if (S.role !== 's') return nb === 't' ? '내 노트' : '학생 노트';
  return nb === 's' ? '내 노트' : (S.askOn ? '선생님 노트 (질문 중)' : '선생님 노트');
}
// 라이브러리가 영어로 알려 준 오류는 우리말로 바꿔 보여 줘요
const koErr = (err, other) => (err && err.name === 'PasswordException' ? '암호가 걸린 PDF예요. 암호를 푼 파일로 올려 주세요' : /[가-힣]/.test((err && err.message) || '') ? err.message : other);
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
      const db = await this.open(); if (!db) { if (k) return null; continue; }   // 늦게 열리는 기기에서 빈 노트로 시작하지 않게 한 번 더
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
  async has(store, key) { return (await this.tx(store, 'readonly', (os) => os.getKey(key))) !== null; },
  put(store, key, val) { return this.tx(store, 'readwrite', (os) => os.put(val, key)); },
  del(store, key) { return this.tx(store, 'readwrite', (os) => os.delete(key)); },
};
try { navigator.storage && navigator.storage.persist && navigator.storage.persist().catch(() => {}); } catch {}

let saveTimer = 0, saveSince = 0, saveBad = 0;
function saveNow() {
  clearTimeout(saveTimer); saveSince = 0;
  if (!S.doc || !S.role) return;
  if (S.role === 't' && Net.taken) return saveWaiting();
  return putDoc();
}
// 같은 컴퓨터의 다른 창에서 이 수업을 하는 중이면, 기다리는 이 창의 예전 노트로 덮어 쓰지 않아요
async function saveWaiting() {
  if (S.docAt === S.openAt) return;
  const got = await DB.get('docs', 't:' + S.room);
  if (!got || !(got.at > S.openAt) || got.sess === S.sess) return putDoc();
}
// 기다리다가 방을 이어받을 때: 그사이 다른 창에서 저장한 노트가 있으면 그걸로
async function takeOver() {
  const got = await DB.get('docs', 't:' + S.room);
  if (!got || !C.validDoc(got.doc) || !(got.at > S.openAt) || got.sess === S.sess) return;
  if (S.docAt !== S.openAt) keepOld(S.doc, S.docAt, '이 창');
  adoptDoc(got.doc); S.openAt = S.docAt; S.baseHist = (S.doc.hist || []).slice(-1)[0] || '';
  Net.sendState(); toast('다른 창에서 쓴 노트로 이어서 해요', 4000);
}
function putDoc() {
  // at은 노트가 마지막으로 바뀐 때예요 (저장한 때가 아니라). 기기를 바꿔 열 때 더 새 노트를 고르는 데 써요
  const numbered = S.role !== 't', doc = S.doc, acks = { ...S.doc.acks };
  return DB.put('docs', S.role + ':' + S.room, { doc: S.doc, at: S.docAt, sess: S.sess, log: numbered ? Net.log : undefined, seq: numbered ? Net.seq : undefined })
    // 저장이 막힌 브라우저(시크릿 창 등)에서는 기다려도 저장되지 않으니 받은 것으로 쳐요
    .then((ok) => {
      if (ok !== null || !DB.db) saveBad = 0;
      else if (++saveBad === 1) setTimeout(() => { if (saveBad) saveNow(); }, 3000);   // 잠깐 그런 것일 수 있어서 한 번 더 해 보고 알려요
      else if (saveBad === 2) toast('노트를 이 기기에 저장하지 못했어요. 저장 공간을 비우거나, 메뉴(⋯)의 수업 파일 백업으로 저장해 주세요', 8000);
      if (S.doc === doc && (ok !== null || !DB.db)) for (const k of Object.keys(acks)) Net.kept[k] = Math.max(Net.kept[k] || 0, acks[k]);
    });
}
function scheduleSave() {
  clearTimeout(saveTimer);
  if (!saveSince) saveSince = Date.now();
  saveTimer = setTimeout(function go() {
    // 노트를 통째로 저장하는 동안 화면이 잠깐 멈춰요. 쓰는 중이면 펜을 뗄 때까지 미뤄요 (길어도 8초)
    if (S.boards.some((b) => b.active || b.erase) && Date.now() - saveSince < 8000) { saveTimer = setTimeout(go, 250); return; }
    saveNow();
  }, 700);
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
function matDoc(file) { return openPdf(file, async () => ({ url: matUrl(file) })); }
function openPdf(file, from) {
  let p = pdfCache.get(file);
  if (p) { pdfCache.delete(file); pdfCache.set(file, p); return p; }
  p = Promise.all([getPdfjs(), from()]).then(([lib, src]) => lib.getDocument(pdfOpts(src)).promise);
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
const HIRES_MAX = /iPad|iPhone|Android|Macintosh.*Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent)) ? 9e6 : 14e6;
function freeHires(k) { const e = hires.get(k); if (!e) return; hires.delete(k); e.cv.width = e.cv.height = 0; }
// 이 쪽을 다시 그릴 원본. max는 원본이 가진 선명함의 한계 (쪽 좌표 1에 점 몇 개)
function sharpSrc(pg) {
  if (!pg.img) return null;
  if (pg.img.startsWith(MAT)) return { mat: 1, max: Infinity };
  const o = pg.src; if (!o || !Orig.ok(o.id)) return null;
  return o.n > 0 ? { o: o.id, n: o.n, max: Infinity } : o.w > 0 ? { o: o.id, max: o.w / C.PAGE_W } : null;
}
const bigImgs = new Map(); // 올린 사진 원본. 큰 그림이라 두 장까지만 열어 둬요
async function bigImg(id) {
  let e = bigImgs.get(id);
  if (!e) {
    const blob = await Orig.load(id); if (!blob) return null;
    const url = URL.createObjectURL(blob), img = new Image();
    e = { url, p: new Promise((res, rej) => { img.onload = () => res(img); img.onerror = () => rej(new Error('원본 사진을 열지 못했어요')); img.src = url; }) };
    e.p.catch(() => { if (bigImgs.get(id) === e) bigImgs.delete(id); });
    bigImgs.set(id, e);
    while (bigImgs.size > 2) { const [k, v] = bigImgs.entries().next().value; bigImgs.delete(k); URL.revokeObjectURL(v.url); }
  }
  return e.p;
}
const freshPages = []; // 최근에 다시 그린 PDF 쪽. 스캔한 교재는 쪽마다 큰 그림이 남아서 세 쪽만 남겨 둬요
function renderRegion(job) {
  return queued(async () => {
    if (job.dead) return null;   // 기다리는 사이 화면이 다른 데로 갔어요
    const cv = document.createElement('canvas'), w = Math.max(1, Math.round((job.x1 - job.x0) * job.s)), h = Math.max(1, Math.round((job.y1 - job.y0) * job.s));
    const open = () => { cv.width = w; cv.height = h; const c = cv.getContext('2d'); if (c) { c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); } return c; };
    if (job.src.o && !job.src.n) {
      const img = await bigImg(job.src.o), c = img && open(); if (!c) return null;
      const k = img.naturalWidth / C.PAGE_W, ky = img.naturalHeight / job.h;
      c.imageSmoothingQuality = 'high'; c.drawImage(img, job.x0 * k, job.y0 * ky, (job.x1 - job.x0) * k, (job.y1 - job.y0) * ky, 0, 0, w, h);
      return cv;
    }
    const m = job.src.mat ? parseMatId(job.id) : null, doc = m ? await matDoc(m.file) : await Orig.pdf(job.src.o);
    if (!doc || job.dead) return null;
    const pg = await doc.getPage(m ? m.page : job.src.n), v0 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: job.s * C.PAGE_W / v0.width, offsetX: -job.x0 * job.s, offsetY: -job.y0 * job.s });
    const c = open(); if (!c) return null;
    const t = job.task = pg.render({ canvasContext: c, viewport: vp });
    const o = freshPages.indexOf(pg); if (o >= 0) freshPages.splice(o, 1); freshPages.push(pg);
    if (freshPages.length > 3) { try { freshPages.shift().cleanup(); } catch {} }
    try { await t.promise; } catch (e) { cv.width = cv.height = 0; if (job.dead) return null; throw e; }
    return cv;
  });
}

// ---------- 올린 PDF·사진의 원본 ----------
// 쪽에는 가벼운 그림(img)과 함께 원본의 이름(src)을 적어 둬요. 원본은 기기마다 따로 저장하고, 없으면 상대 기기에서
// 받아 와요. 필기가 늦어지지 않게 다른 보낼 것이 없을 때만 조금씩 보내요. 원본이 없으면 가벼운 그림으로 보여요.
const O_SZ = 11250, O_MAX = 64e6, O_TYPES = ['application/pdf', 'image/jpeg'];
const b64 = (u) => { let t = ''; for (let i = 0; i < u.length; i += 8190) t += String.fromCharCode.apply(null, u.subarray(i, i + 8190)); return btoa(t); };
const unb64 = (t) => { const x = atob(t), u = new Uint8Array(x.length); for (let i = 0; i < x.length; i++) u[i] = x.charCodeAt(i); return u; };
const Orig = {
  mem: new Map(), queue: [], cur: null, rest: new Map(), opening: new Map(), asked: new Map(), timer: 0,
  ok: (id) => typeof id === 'string' && /^o[a-z0-9]{8,40}$/.test(id),
  add(blob) { const id = 'o' + C.uid(14); this.put(id, blob); return id; },
  put(id, blob) { this.mem.set(id, blob); this.rest.delete(id); DB.put('assets', id, blob);
    // 없을 때 물어봤던 기기에 이제 있다고 알려 줘요
    const who = this.asked.get(id); this.asked.delete(id); if (who) for (const c of who) if (c.open) Net.toOne(c, { t: 'orig', id, have: 1 });
  },
  load(id) {
    if (this.mem.has(id)) return Promise.resolve(this.mem.get(id));
    if (!this.opening.has(id)) this.opening.set(id, DB.get('assets', id).then((d) => {
      if (typeof d === 'string') d = this.parse(d);
      if (d && d.size) { this.mem.set(id, d); return d; }
      return this.mem.get(id) || null;
    }).catch(() => null).finally(() => this.opening.delete(id)));
    return this.opening.get(id);
  },
  pdf(id) { return this.load(id).then((b) => (b ? openPdf(id, async () => ({ data: await b.arrayBuffer() })) : null)); },
  parse(d) { const m = /^data:([^;,]+);base64,/.exec(d); return m && O_TYPES.includes(m[1]) ? new Blob([unb64(d.slice(m[0].length))], { type: m[1] }) : null; },
  async dataUrl(id) { const b = await this.load(id); return b ? `data:${b.type};base64,` + b64(new Uint8Array(await b.arrayBuffer())) : null; },
  // 화면에 보이는 쪽(now)의 것을 먼저 받아요
  async need(id, now) {
    if (this.cur && this.cur.id === id) return;
    if (await this.load(id)) { if (now) sharpAll(); return; }
    if (this.cur && this.cur.id === id) return;
    const i = this.queue.indexOf(id); if (i >= 0) { if (!now) return; this.queue.splice(i, 1); }
    if (now) this.queue.unshift(id); else this.queue.push(id);
    this.next();
  },
  sources() { return S.role === 't' ? [...Net.ready(), ...Net.viewers].filter((c) => c.open && !c._wait) : S.connected && Net.conn && Net.conn.open ? [Net.conn] : []; },
  next() {
    if (this.cur) return;
    const now = Date.now(), i = this.sources().length ? this.queue.findIndex((id) => !((this.rest.get(id) || {}).at > now)) : -1;
    if (i >= 0) { this.cur = { id: this.queue.splice(i, 1)[0], parts: [], got: 0, k: 0, at: now }; this.ask(); }
    if (!this.timer && (this.cur || this.queue.length)) this.timer = setInterval(() => this.tick(), 3000);
  },
  ask() {
    const c = this.cur, list = this.sources();
    if (c.k >= Math.max(1, list.length) || !list.length) {   // 아무도 없어요. 한참 뒤에 다시 물어봐요
      const n = ((this.rest.get(c.id) || {}).n || 0) + 1;
      this.rest.set(c.id, { n, at: Date.now() + Math.min(300, 10 * 2 ** n) * 1000 }); this.queue.push(c.id); this.cur = null; return this.next();
    }
    c.at = Date.now(); c.from = list[c.k++];
    Net.toOne(c.from, { t: 'need', id: c.id, i: c.got });
  },
  tick() {
    if (this.cur && Date.now() - this.cur.at > 12000) this.ask();
    else if (!this.cur) this.next();
    if (!this.cur && !this.queue.length) { clearInterval(this.timer); this.timer = 0; }
  },
  // 새로 이어졌으면 쉬던 것도 바로 다시 물어봐요
  again() { this.rest.clear(); if (this.cur && !this.sources().includes(this.cur.from)) { this.queue.unshift(this.cur.id); this.cur = null; } this.next(); },
  take(m) {
    if (m.have) { this.rest.delete(m.id); return this.next(); }
    const c = this.cur; if (!c || m.id !== c.id) return;
    if (m.none) return this.ask();
    if (m.i !== c.got || !(m.n > 0 && m.n * O_SZ <= O_MAX + O_SZ) || !O_TYPES.includes(m.k) || typeof m.d !== 'string' || m.d.length > O_SZ * 1.4) return;
    c.parts.push(unb64(m.d)); c.got++; c.at = Date.now(); c.k = 0;
    if (c.got < m.n) return;
    this.cur = null; this.put(c.id, new Blob(c.parts, { type: m.k })); sharpAll(); this.next();
  },
  async serve(c, id, i) {
    const b = c && await this.load(id); if (!c || !c.open) return;
    if (!b) { if (!this.asked.has(id)) this.asked.set(id, new Set()); this.asked.get(id).add(c); return Net.toOne(c, { t: 'orig', id, none: 1 }); }
    const q = c._o || (c._o = []); if (q.some((e) => e.id === id)) return;
    const u = new Uint8Array(await b.arrayBuffer()), n = Math.ceil(u.length / O_SZ);
    if (q.some((e) => e.id === id)) return;
    q.push({ id, k: b.type, u, n, i: Math.max(0, Math.min(n - 1, i | 0)) }); if (S.role === 't') Net.pumpV(c); else Net.pump();
  },
};
const sharpAll = () => { for (const b of S.boards) b.scheduleHires(); };
const usedOrigs = () => [...new Set(['t', 's'].flatMap((nb) => S.doc.nb[nb].pages.map((p) => p.src && p.src.id)).filter((id) => Orig.ok(id)))];
let origT = 0;
function fetchOrigs() { clearTimeout(origT); origT = setTimeout(async () => { for (const id of usedOrigs()) await Orig.need(id); }, 4000); }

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
// 수업에 들어오면, 아직 안 펼쳐 본 쪽의 그림도 미리 받아 둬요. 안 그러면 수업이 끝난 뒤 숙제할 때 문제지가 안 떠요
let fetchT = 0;
function fetchImages() {
  clearTimeout(fetchT);
  fetchT = setTimeout(async () => {
    for (const id of usedImages()) {
      if (S.role !== 't' && !S.connected) return;
      if (S.assets[id] || inflight.has(id) || await DB.get('assets', id)) continue;
      Net.send({ t: 'need', id }, true); await new Promise((r) => setTimeout(r, 250));
    }
  }, 2000);
  Orig.again(); fetchOrigs();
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
const pathCache = new Map(), boxCache = new Map();
function invalidate(op) {
  if (op.k === 'batch') return op.ops.forEach(invalidate);
  // 되살린 획은 그사이 상대가 옮겨 둔 자리의 그림이 남아 있을 수 있어요
  if (op.k === 'add') op.s.forEach((s) => { pathCache.delete(s.id); boxCache.delete(s.id); });
  if (op.k === 'xf' || op.k === 'set') (op.ids || Object.keys(op.map)).forEach((id) => { pathCache.delete(id); boxCache.delete(id); });
}
// 이 연산이 바꾸는 자리(쪽마다 네모 하나). 쪽 추가처럼 전체가 바뀌는 연산이면 false
function opAreas(nb, op, out) {
  if (C.teacherOnly(op)) {
    const id = (op.m || op).id, at = [op.m, (S.doc.hard || []).find((x) => x.id === id)];
    for (const m of at) if (m) { const b = { x0: m.x - 60, y0: m.y - 40, x1: m.x + 60, y1: m.y + 40 }, o = out.get(m.p); out.set(m.p, o ? { x0: Math.min(o.x0, b.x0), y0: Math.min(o.y0, b.y0), x1: Math.max(o.x1, b.x1), y1: Math.max(o.y1, b.y1) } : b); }
    return true;
  }
  if (String(op.k).startsWith('hw')) return true;   // 숙제는 노트 그림과 상관없어요
  if (op.k === 'batch') return op.ops.every((o) => opAreas(nb, o, out));
  let list;
  if (op.k === 'add') list = op.s;
  else if (op.k === 'del' || op.k === 'xf' || op.k === 'set') {
    const pg = C.findPage(S.doc, nb, op.p); if (!pg) return true;
    const ids = new Set(op.ids || Object.keys(op.map || {}));
    list = pg.strokes.filter((x) => ids.has(x.id));
  } else return false;
  for (const x of list) {
    const b = strokeBox(x), o = out.get(op.p);
    if (!o) out.set(op.p, { ...b });
    else { o.x0 = Math.min(o.x0, b.x0); o.y0 = Math.min(o.y0, b.y0); o.x1 = Math.max(o.x1, b.x1); o.y1 = Math.max(o.y1, b.y1); }
  }
  return true;
}
function applyAny(nb, op, remote) {
  // 획 하나를 쓸 때마다 화면 전체를 다시 그리면 글씨가 많은 쪽에서 펜이 끊겨요. 바뀐 자리만 다시 그려요
  const areas = new Map();
  let part = opAreas(nb, op, areas);
  C.applyOp(S.doc, nb, op); S.docAt = Date.now(); stamp();
  invalidate(op);
  part = part && opAreas(nb, op, areas);
  for (const b of S.boards) if (b.nb === nb) {
    if (part) for (const [pid, a] of areas) b.areas.push({ pid, ...a });
    else b.relayout();
    b.checkSel();
  }
  if (!part) Sync.docChanged();
  if (remote) {
    const removedLive = [];
    (function walk(o) { if (o.k === 'batch') o.ops.forEach(walk); else if (o.k === 'add') o.s.forEach((s) => removedLive.push(s.id)); })(op);
    for (const b of S.boards) for (const id of removedLive) if (b.live.delete(id)) b.dirty = true;
    if (!S.boards.some((b) => b.nb === nb)) { S.badge[nb] = true; renderTabs(); }
  }
  if (String(op.k).startsWith('hw')) hwChanged(op, remote);
  if (C.teacherOnly(op) && S.tool === 'hard') renderToolOptions();
  scheduleSave();
  updatePageBar();
}
function doOp(nb, op, inv) {
  S.fresh = false; if (nb === 's' && op.k === 'add') Hw.inked = true;
  // 첨삭을 숨긴 채 첨삭을 쓰면 펜을 떼자마자 사라져 보여요. 다시 보여 줘요
  if (op.k === 'add' && op.s.some((s) => isHidden(nb, s))) { S.hideCorr = false; dirtyAll(); renderTabs(); toast('숨겨 둔 첨삭을 다시 보여 드려요'); }
  applyAny(nb, op, false);
  Net.send({ t: 'op', nb, op });
  if (inv) { S.undo.push({ nb, op, inv }); if (S.undo.length > 300) S.undo.shift(); S.redo = []; }
  updateUndo();
}
function pushHistory(nb, op, inv) { S.undo.push({ nb, op, inv }); S.redo = []; updateUndo(); }
// 쪽을 지우기 직전의 모습을 담아 둠. 처음 담은 모습으로 되살리면 그사이 상대가 쓴 필기가 사라져요
function keepPages(nb, op, back) {
  const list = (o) => (o.k === 'batch' ? o.ops : [o]);
  for (const o of list(op)) if (o.k === 'pageDel') {
    const pg = C.findPage(S.doc, nb, o.id), add = list(back).find((x) => x.k === 'pageAdd' && x.page.id === o.id);
    if (pg && add) add.page = C.clone(pg);
  }
}
function undo() {
  const e = S.undo.pop(); if (!e) return;
  keepPages(e.nb, e.inv, e.op);
  applyAny(e.nb, e.inv, false); Net.send({ t: 'op', nb: e.nb, op: e.inv });
  S.redo.push(e); clearSel(); updateUndo();
}
function redo() {
  const e = S.redo.pop(); if (!e) return;
  keepPages(e.nb, e.op, e.inv);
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
  const n = pts.length, p = new Path2D();
  if (!n) return p;
  if (n < 3) { p.arc(pts[0][0], pts[0][1], 1, 0, 7); return p; }
  p.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    p.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
  }
  p.closePath();
  return p;
}
// 펜(필압 있음)은 솔빗과 같은 방식: 지나간 점을 그대로 잇는 부드러운 곡선이라 선이 펜 끝에서 늦지 않아요.
// 쓰는 중에는 끝난 구간을 쌓아 두고 마지막 몇 점만 다시 만들어서, 긴 획에서도 느려지지 않아요.
const trueInk = (s) => s.tool === 'pen' && !s.sim && !s.shape && s.style !== 'brush';
function inkRadius(s, p) {
  p = Math.max(0, Math.min(1, p));
  return s.style === 'ball' ? s.size * (0.5 - 0.22 * (0.5 - p)) : s.size * 0.72 * (0.28 + 0.72 * Math.pow(p, 0.8));
}
function inkDisc(out, x, y, r) { out.moveTo(x + r, y); out.arc(x, y, r, 0, Math.PI * 2); out.closePath(); }
// 구간 i는 점 i에서 점 i+1까지. [from, to)를 out에 더해요
function inkSegments(s, pts, from, to, out, closeEnd) {
  const n = pts.length, at = (i) => pts[Math.max(0, Math.min(n - 1, i))];
  const rad = (i) => inkRadius(s, (at(i - 1)[2] + 2 * at(i)[2] + at(i + 1)[2]) / 4);
  for (let i = from; i < to; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2), r1 = rad(i), r2 = rad(i + 1);
    inkDisc(out, p1[0], p1[1], r1);
    const dx = p2[0] - p1[0], dy = p2[1] - p1[1], dist = Math.hypot(dx, dy);
    if (dist < 1e-6) continue;
    const k = Math.max(1, Math.min(16, Math.ceil(dist / Math.max(1, Math.min(r1, r2)))));
    const xs = [], ys = [];
    for (let j = 0; j <= k; j++) {
      const t = j / k, t2 = t * t, t3 = t2 * t;
      for (const [c, o] of [[0, xs], [1, ys]]) o.push(0.5 * (2 * p1[c] + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (3 * p1[c] - p0[c] - 3 * p2[c] + p3[c]) * t3));
    }
    const L = [], R = [];
    for (let j = 0; j <= k; j++) {
      const a = Math.max(0, j - 1), b = Math.min(k, j + 1);
      let tx = xs[b] - xs[a], ty = ys[b] - ys[a];
      // 양 끝은 곡선의 진짜 방향으로: 이웃 구간과 똑같은 선에서 만나 이음매에 틈이 안 보여요
      if (j === 0) { tx = p2[0] - p0[0]; ty = p2[1] - p0[1]; } else if (j === k) { tx = p3[0] - p1[0]; ty = p3[1] - p1[1]; }
      let len = Math.hypot(tx, ty);
      if (len < 1e-6) { tx = dx; ty = dy; len = dist; }
      const r = r1 + (r2 - r1) * j / k, nx = -ty / len * r, ny = tx / len * r;
      L.push([xs[j] + nx, ys[j] + ny]); R.push([xs[j] - nx, ys[j] - ny]);
    }
    // 조각의 도는 방향을 원과 똑같이 맞춰야 겹친 곳에 구멍이 안 생겨요
    let poly = L.concat(R.reverse()), area = 0;
    for (let j = 0; j < poly.length; j++) { const a = poly[j], b = poly[(j + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
    if (area < 0) poly = poly.reverse();
    poly.forEach((q, j) => (j ? out.lineTo(q[0], q[1]) : out.moveTo(q[0], q[1]))); out.closePath();
  }
  if (closeEnd && n) { const e = pts[n - 1]; inkDisc(out, e[0], e[1], rad(n - 1)); }
}
function strokeBox(s) {
  let c = boxCache.get(s.id); const f = s.pts[0] || [];   // 첫 점까지 같아야 같은 획이에요
  if (c && c.n === s.pts.length && c.size === s.size && c.x === f[0] && c.y === f[1]) return c.b;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of s.pts) { if (p[0] < b.x0) b.x0 = p[0]; if (p[0] > b.x1) b.x1 = p[0]; if (p[1] < b.y0) b.y0 = p[1]; if (p[1] > b.y1) b.y1 = p[1]; }
  const m = s.size * 1.2 + 4; b.x0 -= m; b.y0 -= m; b.x1 += m; b.y1 += m;
  boxCache.set(s.id, { n: s.pts.length, size: s.size, x: f[0], y: f[1], b });
  return b;
}
const boxHit = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
function strokePath(s) {
  let c = pathCache.get(s.id);
  if (c && c.n === s.pts.length && c.size === s.size) return c.path;
  let path;
  if (trueInk(s)) { path = new Path2D(); inkSegments(s, s.pts, 0, s.pts.length - 1, path, true); }
  else path = s.shape ? shapePath(s) : outlinePath(getStroke(s.pts, strokeOpts(s, true)));
  pathCache.set(s.id, { n: s.pts.length, size: s.size, path });
  return path;
}
function fillStroke(ctx, s, path) {
  if (s.tool === 'hl') {
    ctx.save(); ctx.globalAlpha = 0.42; ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = s.color; ctx.fill(path); ctx.restore();
  } else { ctx.fillStyle = s.color; ctx.fill(path); }
}
// 도형은 점을 곧게 이어 끝까지 같은 굵기로 그려요 (모서리가 뭉개지거나 닫힌 곳이 벌어지지 않게)
function shapePath(s) {
  const p = new Path2D(), r = s.size / 2, P = s.pts;
  P.forEach((b, i) => {
    inkDisc(p, b[0], b[1], r);
    const a = P[i - 1], d = a ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0; if (d < 1e-6) return;
    const x = -(b[1] - a[1]) / d * r, y = (b[0] - a[0]) / d * r;
    p.moveTo(a[0] - x, a[1] - y); p.lineTo(b[0] - x, b[1] - y); p.lineTo(b[0] + x, b[1] + y); p.lineTo(a[0] + x, a[1] + y); p.closePath();
  });
  return p;
}
const liveInk = new WeakMap();
function drawLiveStroke(ctx, s, extra) {
  if (trueInk(s)) {
    const n = s.pts.length, f = s.pts[0]; if (!n) return;
    let c = liveInk.get(s);
    if (!c || n < c.n || c.x !== f[0] || c.y !== f[1]) { c = { path: new Path2D(), seg: 0, n: 0, x: f[0], y: f[1] }; liveInk.set(s, c); }
    const done = Math.max(0, n - 3);   // 뒤에 점 두 개가 더 생긴 구간은 이제 안 바뀌어요
    if (done > c.seg) { inkSegments(s, s.pts, c.seg, done, c.path, false); c.seg = done; }
    c.n = n;
    ctx.fillStyle = s.color; ctx.fill(c.path);
    const tail = new Path2D(), pts = extra && extra.length ? s.pts.concat(extra) : s.pts;
    inkSegments(s, pts, c.seg, pts.length - 1, tail, true);
    ctx.fill(tail);
    return;
  }
  if (s.shape) return fillStroke(ctx, s, shapePath(s));
  const pts = extra && extra.length ? s.pts.concat(extra) : s.pts;
  fillStroke(ctx, s, outlinePath(getStroke(pts, strokeOpts(s, false))));
}
// ---------- 어려움 체크 (선생님만) ----------
const HARD = { 1: ['조금 어려움', '#b07a00'], 2: ['어려움', '#d9600a'], 3: ['많이 어려움', '#c9252b'] };
// 체크 개수가 곧 정도예요 (색을 구별하기 어려워도 알 수 있게). 학생 기기에는 이 자료가 아예 없어요
function drawHard(c, nb, pg) {
  if (S.role === 's') return;
  for (const m of S.doc.hard || []) {
    if (m.nb !== nb || m.p !== pg.id) continue;
    const w = 20 + m.lv * 18, x = m.x - w / 2, y = m.y - 18;
    c.save();
    c.beginPath(); c.roundRect ? c.roundRect(x, y, w, 36, 10) : c.rect(x, y, w, 36);
    c.fillStyle = 'rgba(255,255,255,0.94)'; c.fill();
    c.strokeStyle = HARD[m.lv][1]; c.lineWidth = 2.4; c.stroke();
    c.lineWidth = 4; c.lineCap = c.lineJoin = 'round'; c.beginPath();
    for (let i = 0; i < m.lv; i++) { const a = x + 13 + i * 18; c.moveTo(a, m.y + 1); c.lineTo(a + 5, m.y + 7); c.lineTo(a + 13, m.y - 8); }
    c.stroke(); c.restore();
  }
}
// 한 번씩 누를 때마다 조금 → 어려움 → 많이 → 지움
function tapHard(b, pid, x, y) {
  const old = C.hardAt(S.doc, b.nb, pid, x, y, Math.max(34, 22 / b.cam.z));
  if (!old) {
    const m = { id: C.uid(), p: pid, x: C.round2(Math.min(C.PAGE_W - 30, Math.max(30, x))), y: C.round2(Math.max(22, y)), lv: 1, at: Date.now() };
    doOp(b.nb, { k: 'lvSet', m }, { k: 'lvDel', id: m.id, m });
  } else if (old.lv < 3) doOp(b.nb, { k: 'lvSet', m: { ...old, lv: old.lv + 1 } }, { k: 'lvSet', m: { ...old } });
  else doOp(b.nb, { k: 'lvDel', id: old.id }, { k: 'lvSet', m: { ...old } });
  toast(old && old.lv === 3 ? '체크를 지웠어요' : HARD[old ? old.lv + 1 : 1][0], 900);
}
function hardPop(anchor) {
  const list = C.hardList(S.doc).sort((a, b) => b.lv - a.lv);
  openPop(anchor, `<div class="menu hard-list"><p>학생이 어려워한 문제 (학생에게는 안 보여요)</p>${list.map((m) => `<button data-id="${esc(m.id)}"><b style="color:${HARD[m.lv][1]}">${'✓'.repeat(m.lv)}</b> ${esc(nbName(m.nb))} ${m.i + 1}쪽 · ${HARD[m.lv][0]}${m.at ? ` <small>${new Date(m.at).getMonth() + 1}/${new Date(m.at).getDate()}</small>` : ''}</button>`).join('') || '<p>아직 체크한 문제가 없어요.</p>'}</div>`, (pop) => {
    pop.onclick = (e) => {
      const id = e.target.closest('[data-id]')?.dataset.id, m = id && C.hardList(S.doc).find((x) => x.id === id); if (!m) return;
      closePop();
      let b = S.boards.find((x) => x.nb === m.nb);
      if (!b) { S.showNb = m.nb; buildBoards(); b = S.boards.find((x) => x.nb === m.nb); }
      const l = b && b.layOf(m.p); if (!l) return;
      S.active = b; b.cam.y = l.y + m.y - b.H / b.cam.z / 3; b.camChanged(true, true); renderTabs();
    };
  });
}
// 페이지 배경과 내용 그리기. ctx는 페이지 좌표계로 변환된 상태. z는 화면 배율
function drawPage(ctx, nb, pg, z, hideIds, area) {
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
      if (area && !boxHit(strokeBox(s), area)) continue;
      fillStroke(ctx, s, strokePath(s));
    }
  }
}

// 네모 둘을 합친 네모 (빈 네모는 무시)
function joinBox(a, b) {
  if (!a || a.x1 <= a.x0) return b || a;
  if (!b || b.x1 <= b.x0) return a;
  return { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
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
    // cam은 가야 할 자리(모든 기기가 맞추는 값), vis는 지금 화면에 그리는 자리. 넘기거나 따라갈 때 vis가 cam으로 미끄러져 가요
    this.vis = { ...this.cam }; this.easing = 0; this.fling = null; this.stepAt = 0;
    this.painted = null; this.snap = null; this.cost = 0;
    this.dirtyBase = true; this.dirty = true;
    this.jobs = new Map(); // 선명하게 다시 그리는 중인 쪽
    this.areas = [];      // 다시 그릴 자리(쪽 좌표)
    this.shown = null;    // 지난번 위 그림판에 그린 자리(화면 점). null이면 전체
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
  // 화면 나누기가 바뀌면 폭에 다시 맞추되, 보던 자리와 확대는 그대로
  // 쓰는 중에는 움직이지 않아요 (폭이 바뀌었으면 resize가 미뤄 뒀다가 펜을 떼면 맞춰요)
  refit() { if (!busyBoards()) this.fitted = false; this.resize(); }
  destroy() { if (canEdit(this.nb)) { this.commitActive(); this.endErase(); } this.ro.disconnect(); this.el.remove(); clearTimeout(this.hiresT); this.dropJobs(); this.freeSnap(); for (const k of [...hires.keys()]) if (k.startsWith(this.nb + ':')) freeHires(k); }
  layout() {
    let y = 0;
    this.lay = this.pages.map((p) => { const r = { p, y }; y += p.h + C.PAGE_GAP; return r; });
    this.totalH = y;
  }
  // 쪽이 늘거나 줄었을 때: 보던 쪽이 화면에서 밀려나지 않게 자리를 맞춤
  relayout() {
    const v = this.W ? this.view() : null, k = v ? this.lay.findIndex((l) => l.p.id === v.a) : 0, y0 = this.cam.y;
    // 쓰는 중이면 쓰고 있는 쪽이 펜 밑에서 움직이지 않게 하고, 함께 보는 자리는 펜을 뗀 뒤에 맞춰요
    const on = this.active || this.erase || this.lasso || (this.drag && this.sel), at = on && this.layOf(on.pid);
    this.layout();
    const to = at && this.layOf(on.pid);
    if (to) { this.cam.y += to.y - at.y; Sync.hold(this.nb); }
    else if (v) {
      const l = this.layOf(v.a);
      this.cam.y = l ? l.y + v.y : this.lay[Math.min(k, this.lay.length - 1)].y - 12 / this.cam.z;
      this.clampCam();
      const d = this.cam.y - y0; if (this.pan) this.pan.y += d; if (this.gesture) this.gesture.w.y += d;
    }
    this.dirtyBase = true;
  }
  // 지금 보는 자리 (모든 기기가 함께 쓰는 꼴. core.js의 ViewSync)
  view() { const i = this.currentIndex(); return { nb: this.nb, p: this.lay[i].p.id, i, ...C.camToView(this.cam, this.W, this.lay) }; }
  // 함께 보는 자리로 옮김. 그 쪽이 아직 없으면 false
  showView(v) {
    const cam = C.viewToCam(v, this.W, this.lay); if (!cam) return false;
    this.cam = cam; this.pin = v.p; this.camChanged(false, this.fitted && !!this.painted); return true;
  }
  resize() {
    const r = this.el.getBoundingClientRect(), W0 = this.W;
    // 크기가 그대로면 할 일이 없어요 (캔버스는 크기를 다시 넣기만 해도 지워져서 깜빡여요)
    if (this.fitted && r.width === W0 && r.height === this.H && this.pxr === window.devicePixelRatio) return;
    this.pxr = window.devicePixelRatio; this.easing = 0; this.fling = null; this.painted = null;
    const seen = Sync.views[this.nb] || (W0 && this.lay.length ? this.view() : null);
    this.W = r.width; this.H = r.height;
    // 고해상도 화면은 3배까지 (캔버스가 너무 커지면 메모리 한도 안으로 줄임)
    let dpr = Math.min(window.devicePixelRatio || 1, 3);
    const area = Math.max(1, this.W * this.H);
    if (area * dpr * dpr > 9e6) dpr = Math.max(1, Math.sqrt(9e6 / area));
    this.dpr = dpr;
    // 그림판의 점과 화면의 점이 하나씩 맞게 (폭에 맞춰 늘리면 글씨가 조금 흐려져요)
    for (const c of [this.cv, this.base]) { c.width = Math.ceil(this.W * this.dpr - 0.01); c.height = Math.ceil(this.H * this.dpr - 0.01); c.style.width = c.width / this.dpr + 'px'; c.style.height = c.height / this.dpr + 'px'; }
    if (this.W > 0 && (!this.fitted || Math.abs(this.W - W0) > 0.5)) {
      if (this.fitted && busyBoards()) Sync.hold(this.nb);
      else { this.fit(); this.fitted = true; if (seen && !this.showView(seen)) Sync.hold(this.nb); }
    }
    this.dirtyBase = true; this.scheduleHires();
  }
  scheduleHires() { clearTimeout(this.hiresT); this.hiresT = setTimeout(() => this.updateHires(), 140); }
  dropJobs(keep) { for (const [k, j] of this.jobs) if (!keep || !keep.has(k)) { this.jobs.delete(k); j.dead = true; try { j.task && j.task.cancel(); } catch {} } }
  updateHires() {
    if (!this.W || !this.lay) return;
    const z = this.cam.z, ppu = z * this.dpr;
    const top = this.cam.y, bot = this.cam.y + this.H / z, left = this.cam.x, right = this.cam.x + this.W / z;
    const want = new Set();
    const good = (e, x0, y0, x1, y1, sc) => e.x0 <= x0 + 1 && e.y0 <= y0 + 1 && e.x1 >= x1 - 1 && e.y1 >= y1 - 1 && Math.abs(e.s / sc - 1) < 0.004;
    for (const l of this.lay) {
      const id = l.p.img;
      if (!id || l.y + l.p.h < top || l.y > bot) continue;
      const src = sharpSrc(l.p); if (!src) continue;
      if (src.o && !Orig.mem.has(src.o)) { Orig.need(src.o, true); continue; }
      const base = S.imgs[id]; if (!base || !base.naturalWidth) continue;
      const basePpu = base.naturalWidth / l.p.w;
      let sc = Math.min(ppu, src.max);
      // PDF는 가벼운 그림과 비슷한 크기로 볼 때도 다시 그리는 쪽이 글씨가 또렷해요. 사진은 원본이 더 클 때만
      if (sc <= basePpu * (src.max === Infinity ? 0.8 : 1.05)) continue;
      const vx0 = Math.max(0, left), vx1 = Math.min(l.p.w, right), vy0 = Math.max(0, top - l.y), vy1 = Math.min(l.p.h, bot - l.y);
      if (vx1 <= vx0 || vy1 <= vy0) continue;
      const k = this.nb + ':' + l.p.id; want.add(k);
      const e = hires.get(k), j = this.jobs.get(k);
      if (e && e.id === id && good(e, vx0, vy0, vx1, vy1, sc)) { this.dropJobs(new Set([...this.jobs.keys()].filter((x) => x !== k))); continue; }
      if (j && j.id === id && good(j, vx0, vy0, vx1, vy1, sc)) continue;
      // 조금 밀어도 흐린 데가 안 나오게 둘레를 넉넉히. 기기 한도를 넘으면 둘레부터 줄여요
      const a = (vx1 - vx0) * (vy1 - vy0), cap = HIRES_MAX;
      if (a * sc * sc > cap) sc = Math.sqrt(cap / a);
      const m = Math.max(0, Math.min(0.2, (Math.sqrt(cap / (a * sc * sc)) - 1) / 2)), mx = (vx1 - vx0) * m, my = (vy1 - vy0) * m;
      const cut = (v, up, hi) => Math.min(hi, (up ? Math.ceil(v * sc - 1e-6) : Math.floor(v * sc + 1e-6)) / sc);
      const job = { k, id, src, s: sc, h: l.p.h, x0: cut(Math.max(0, vx0 - mx), 0, l.p.w), y0: cut(Math.max(0, vy0 - my), 0, l.p.h), x1: cut(Math.min(l.p.w, vx1 + mx), 1, Math.ceil(l.p.w * sc) / sc), y1: cut(Math.min(l.p.h, vy1 + my), 1, Math.ceil(l.p.h * sc) / sc) };
      this.dropJobs(new Set([...this.jobs.keys()].filter((x) => x !== k))); this.jobs.set(k, job);
      renderRegion(job).then((cv) => {
        if (!cv) return;
        if (job.dead || this.jobs.get(k) !== job) { cv.width = cv.height = 0; return; }
        freeHires(k); hires.set(k, { cv, id, x0: job.x0, y0: job.y0, x1: job.x1, y1: job.y1, s: sc });
        this.dirtyBase = true;
      }).catch((err) => console.warn('선명하게 다시 그리기', err)).finally(() => { if (this.jobs.get(k) === job) this.jobs.delete(k); });
    }
    this.dropJobs(want);
    for (const k of [...hires.keys()]) if (k.startsWith(this.nb + ':') && !want.has(k)) { freeHires(k); this.dirtyBase = true; }
  }
  // 쪽 l이 그려지는 자리 (화면 점 단위). 점에 딱 맞춰야 다시 그린 교재가 번지지 않아요
  // (판 전체의 밀린 만큼과 쪽의 자리를 따로 맞춰서, 화면을 밀면 모든 쪽이 똑같은 점 수만큼 움직여요)
  org(l) { const k = this.vis.z * this.dpr; return [k, Math.round(-this.vis.x * k), Math.round(-this.vis.y * k) + Math.round(l.y * k)]; }
  // 화면을 한 칸 움직임 (그리기 순환에서 한 번씩)
  step(now) {
    const dt = Math.min(50, Math.max(1, now - this.stepAt)); this.stepAt = now;
    const f = this.fling;
    if (f) {
      if (this.pan || this.gesture || writing(this)) this.fling = null;
      else {
        const x = this.cam.x, y = this.cam.y; this.cam.x -= f.x * dt / this.cam.z; this.cam.y -= f.y * dt / this.cam.z;
        const slow = Math.exp(-dt / 325); f.x *= slow; f.y *= slow;
        this.camChanged(); this.fling = f;
        if (Math.hypot(f.x, f.y) < 0.03 || (Math.abs(this.cam.x - x) + Math.abs(this.cam.y - y)) * this.cam.z < 0.05) this.fling = null;
      }
    }
    const v = this.vis, c = this.cam;
    if (!this.easing) { v.x = c.x; v.y = c.y; v.z = c.z; return; }
    // 1/z로 섞으면 확대할 때 손가락·마우스가 가리키는 곳이 제자리에 있어요
    const a = 1 - Math.exp(-dt / this.easing), u = 1 / v.z + (1 / c.z - 1 / v.z) * a;
    v.x += (c.x - v.x) * a; v.y += (c.y - v.y) * a; v.z = 1 / u;
    if (Math.hypot(c.x - v.x, c.y - v.y) * c.z * this.dpr < 0.6 && Math.abs(c.z / v.z - 1) < 0.0008) { this.easing = 0; v.x = c.x; v.y = c.y; v.z = c.z; }
  }
  // 멀리 갈 때는 다 훑지 않고 가까이에서부터 미끄러져 들어가요
  glide(ms) {
    const v = this.vis, c = this.cam, far = this.H / c.z * 0.9, dy = c.y - v.y;
    if (Math.abs(dy) > far) v.y = c.y - Math.sign(dy) * far;
    this.easing = ms;
  }
  // 손이나 펜이 닿으면 움직이던 것을 바로 멈춤
  halt() { this.fling = null; if (this.easing) { this.easing = 0; this.vis = { ...this.cam }; } }
  moved() { const p = this.painted, k = this.vis.z * this.dpr; return !p || p.k !== k || p.x !== Math.round(-this.vis.x * k) || p.y !== Math.round(-this.vis.y * k); }
  freeSnap() { if (this.snap) { this.snap.cv.width = this.snap.cv.height = 0; this.snap = null; } }
  // 보는 자리만 바뀌었을 때: 그려 둔 것을 밀고 새로 보이는 띠만 그려요
  moveBase() {
    const p = this.painted, k = this.vis.z * this.dpr, x = Math.round(-this.vis.x * k), y = Math.round(-this.vis.y * k), w = this.base.width, h = this.base.height, c = this.bctx;
    if (!p) return this.renderBase();
    if (p.k !== k) return this.zoomBase(k, x, y);
    const dx = x - p.x, dy = y - p.y;
    if (p.rough || Math.abs(dx) > w * 0.7 || Math.abs(dy) > h * 0.7) return this.renderBase();
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'copy'; c.drawImage(this.base, dx, dy); c.restore();
    if (dy) this.paint({ x0: 0, y0: dy > 0 ? 0 : h + dy, x1: w, y1: dy > 0 ? dy : h });
    if (dx) this.paint({ x0: dx > 0 ? 0 : w + dx, y0: Math.max(0, dy), x1: dx > 0 ? dx : w, y1: Math.min(h, h + dy) });
    this.painted = { k, x, y }; this.shown = null; this.dirty = true;
  }
  // 확대하는 동안: 쪽에 쓴 것이 많아 다시 그리기 무거우면, 그려 둔 그림을 늘려 보여 주고 가끔만 새로 그려요
  zoomBase(k, x, y) {
    const now = performance.now(); let n = this.snap;
    if (!n && this.cost < 5) return this.renderBase();
    if (!n || now - n.at > Math.max(120, this.cost * 6)) {
      this.renderBase();
      if (!n) n = this.snap = { cv: document.createElement('canvas') };
      if (n.cv.width !== this.base.width || n.cv.height !== this.base.height) { n.cv.width = this.base.width; n.cv.height = this.base.height; }
      const c = n.cv.getContext('2d'); if (!c) { this.snap = null; return; }
      c.globalCompositeOperation = 'copy'; c.drawImage(this.base, 0, 0); n.at = performance.now(); n.p = this.painted; return;
    }
    const c = this.bctx, q = k / n.p.k;
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = '#e9e9e8'; c.fillRect(0, 0, this.base.width, this.base.height);
    c.fillStyle = '#fff'; for (const l of this.lay) { const [, ox, oy] = this.org(l); if (oy < this.base.height && oy + l.p.h * k > 0) c.fillRect(ox, oy, l.p.w * k, l.p.h * k); }
    c.drawImage(n.cv, x - n.p.x * q, y - n.p.y * q, n.cv.width * q, n.cv.height * q);
    this.painted = { k, x, y, rough: 1 }; this.shown = null; this.dirty = true;
  }
  fit() {
    this.cam.z = C.fitZoom(this.W);
    this.cam.x = C.PAGE_W / 2 - this.W / this.cam.z / 2; this.cam.y = -12 / this.cam.z;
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
    // 함께 보는 중이면 화면 크기가 달라도 모두 같은 쪽 번호를 봐요 (그 쪽이 조금이라도 보일 때)
    const pin = this.pin ? this.lay.findIndex((l) => l.p.id === this.pin) : -1;
    if (pin >= 0 && this.lay[pin].y < this.cam.y + this.H / this.cam.z && this.lay[pin].y + this.lay[pin].p.h > this.cam.y) return pin;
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
    this.cam.y = this.lay[i].y - 12 / this.cam.z; this.camChanged(true, true);
  }
  // mine: 이 기기에서 움직인 것. 다른 기기도 모두 따라와요 (따라 움직인 것은 다시 보내지 않아요)
  // ease: 바로 가지 않고 미끄러져 가기
  camChanged(mine = true, ease = false) { this.clampCam(); this.fling = null; if (ease && this.painted) this.glide(mine ? 55 : 70); else this.easing = 0; this.dirty = true; if (mine) { this.pin = null; if (S.boards.includes(this)) Sync.local(this.view()); } updatePageBar(); this.scheduleHires(); }
  zoomAt(sx, sy, nz, ease = false) {
    nz = Math.min(C.ZOOM_MAX, Math.max(C.ZOOM_MIN, nz));
    const w = this.toWorld(sx, sy);
    this.cam.z = nz; this.cam.x = w.x - sx / nz; this.cam.y = w.y - sy / nz;
    this.camChanged(true, ease);
  }

  // ----- 렌더 -----
  renderBase() {
    const t = performance.now(), k = this.vis.z * this.dpr;
    this.paint({ x0: 0, y0: 0, x1: this.base.width, y1: this.base.height });
    this.painted = { k, x: Math.round(-this.vis.x * k), y: Math.round(-this.vis.y * k) };
    this.areas = []; this.shown = null;
    this.dirtyBase = false; this.dirty = true;
    this.cost = this.cost * 0.7 + (performance.now() - t) * 0.3;
    if (this.snap && !this.gesture && !this.easing) this.freeSnap();
  }
  // 그림판의 네모(화면 점) 안을 새로 그림
  paint(r) {
    const c = this.bctx, d = this.dpr, z = this.vis.z, w = r.x1 - r.x0, h = r.y1 - r.y0; if (w <= 0 || h <= 0) return;
    const hide = this.drag ? this.sel.ids : null;
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.beginPath(); c.rect(r.x0, r.y0, w, h); c.clip();
    c.fillStyle = '#e9e9e8'; c.fillRect(r.x0, r.y0, w, h);
    for (const l of this.lay) {
      const [k, ox, oy] = this.org(l), m = 9 * d;
      if (oy + l.p.h * k < r.y0 - m || oy > r.y1 + m) continue;
      c.setTransform(k, 0, 0, k, ox, oy);
      c.save(); c.shadowColor = 'rgba(27,42,51,0.10)'; c.shadowBlur = 6 * d; c.shadowOffsetY = 1 * d;
      c.fillStyle = '#fff'; c.fillRect(0, 0, l.p.w, l.p.h); c.restore();
      c.strokeStyle = '#d3e0e7'; c.lineWidth = 1 / z; c.strokeRect(0, 0, l.p.w, l.p.h);
      c.save(); c.beginPath(); c.rect(0, 0, l.p.w, l.p.h); c.clip();
      drawPage(c, this.nb, l.p, z, hide, { x0: (r.x0 - ox) / k, y0: (r.y0 - oy) / k, x1: (r.x1 - ox) / k, y1: (r.y1 - oy) / k });
      drawHard(c, this.nb, l.p);
      c.restore();
    }
    c.restore();
  }
  // 쪽 좌표의 네모 → 화면 점 네모 (화면 밖이면 null)
  toDev(pid, a) {
    const l = this.layOf(pid); if (!l) return null;
    const [k, ox, oy] = this.org(l);
    const x0 = Math.max(0, Math.floor(Math.max(0, a.x0) * k + ox) - 1), y0 = Math.max(0, Math.floor(Math.max(0, a.y0) * k + oy) - 1);
    const x1 = Math.min(this.base.width, Math.ceil(Math.min(l.p.w, a.x1) * k + ox) + 1), y1 = Math.min(this.base.height, Math.ceil(Math.min(l.p.h, a.y1) * k + oy) + 1);
    return x1 > x0 && y1 > y0 ? { x0, y0, x1, y1 } : null;
  }
  // 바뀐 자리만 다시 그려요
  renderAreas() {
    const c = this.bctx, k = this.dpr * this.vis.z, hide = this.drag && this.sel ? this.sel.ids : null;
    for (const a of this.areas) {
      const l = this.layOf(a.pid), d = this.toDev(a.pid, a); if (!l || !d) continue;
      const [, ox, oy] = this.org(l);
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0); c.beginPath(); c.rect(d.x0, d.y0, d.x1 - d.x0, d.y1 - d.y0); c.clip();
      c.setTransform(k, 0, 0, k, ox, oy); c.beginPath(); c.rect(0, 0, l.p.w, l.p.h); c.clip();
      drawPage(c, this.nb, l.p, this.vis.z, hide, { x0: (d.x0 - ox) / k, y0: (d.y0 - oy) / k, x1: (d.x1 - ox) / k, y1: (d.y1 - oy) / k });
      drawHard(c, this.nb, l.p);
      c.restore();
      this.stale = joinBox(this.stale, d);
    }
    this.areas = []; this.dirty = true;
  }
  // 위 그림판에 지금 그릴 자리. 획만 있으면 그 둘레만, 다른 것(선택·레이저 등)이 있으면 'all'
  overlayBox() {
    if (this.sel || this.lasso || this.laser.length || (this.hover && (S.tool === 'eraser' || this.erase))) return 'all';
    let box = null;
    const add = (pid, s, extra) => {
      const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }, m = s.size * 1.2 + 4;
      for (const p of extra ? s.pts.concat(extra) : s.pts) { b.x0 = Math.min(b.x0, p[0]); b.y0 = Math.min(b.y0, p[1]); b.x1 = Math.max(b.x1, p[0]); b.y1 = Math.max(b.y1, p[1]); }
      const d = this.toDev(pid, { x0: b.x0 - m, y0: b.y0 - m, x1: b.x1 + m, y1: b.y1 + m });
      if (d) box = joinBox(box, d);
    };
    for (const lv of this.live.values()) add(lv.pid, lv.s);
    if (this.active) add(this.active.pid, this.active.s, this.pred);
    return box || { x0: 0, y0: 0, x1: 0, y1: 0 };
  }
  renderOverlay() {
    const c = this.ctx, d = this.dpr, z = this.vis.z;
    c.setTransform(1, 0, 0, 1, 0, 0);
    // 바뀐 자리만 옮겨 그려요 (큰 태블릿 화면을 매번 통째로 옮기면 펜이 늦어져요)
    const now0 = this.overlayBox();
    const area = this.shown && this.shown !== 'all' && now0 !== 'all' ? joinBox(joinBox(this.shown, now0), this.stale) : null;
    this.shown = now0; this.stale = null;
    c.save();
    if (area) {
      const w = area.x1 - area.x0, h = area.y1 - area.y0;
      if (w > 0 && h > 0) { c.beginPath(); c.rect(area.x0, area.y0, w, h); c.clip(); c.drawImage(this.base, area.x0, area.y0, w, h, area.x0, area.y0, w, h); }
    } else c.drawImage(this.base, 0, 0);
    const toPage = (pid) => {
      const l = this.layOf(pid); if (!l) return false;
      const [k, ox, oy] = this.org(l); c.setTransform(k, 0, 0, k, ox, oy);
      return l;
    };
    // 상대가 쓰고 있는 획
    for (const lv of this.live.values()) {
      const l = !isHidden(this.nb, lv.s) && toPage(lv.pid); if (!l) continue;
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
          c.save(); c.setLineDash([6 / z, 5 / z]); c.lineWidth = 1.6 / z; c.strokeStyle = '#1f5fd0';
          c.strokeRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
          c.setLineDash([]); c.fillStyle = '#fff'; c.beginPath(); c.arc(b.x1, b.y1, 9 / z, 0, 7); c.fill(); c.stroke();
          c.restore();
        }
      }
    }
    if (this.lasso) {
      const l = toPage(this.lasso.pid);
      if (l && this.lasso.pts.length > 1) {
        c.save(); c.setLineDash([6 / z, 5 / z]); c.lineWidth = 1.6 / z; c.strokeStyle = '#1f5fd0'; c.fillStyle = 'rgba(31,95,208,0.07)';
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
      c.strokeStyle = '#5d7380'; c.lineWidth = 1.2; c.beginPath(); c.arc(this.hover.sx, this.hover.sy, this.eraserScreenR(), 0, 7); c.stroke();
    }
    c.restore();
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
    cv.addEventListener('pointerup', (e) => { const wrote = writing(this); this.up(e); Sync.released(wrote); });
    cv.addEventListener('pointercancel', (e) => { const wrote = writing(this); this.up(e, true); Sync.released(wrote); });
    cv.addEventListener('pointerleave', () => { if (this.hover) { this.hover = null; this.dirty = true; } });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    // 앱을 오래 뒤로 보내 두면 기기가 그림판을 비워 버리기도 해요. 돌아오면 노트가 하얗게 남지 않게 다시 그려요
    for (const c of [cv, this.base]) c.addEventListener('contextrestored', () => {
      for (const k of [...hires.keys()]) if (k.startsWith(this.nb + ':')) freeHires(k);
      this.dirtyBase = true; this.scheduleHires();
    });
    // iOS: 돋보기/스크롤/스크리블 막기
    for (const t of ['touchstart', 'touchmove', 'touchend']) cv.addEventListener(t, (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const { sx, sy } = this.evPos(e);
      if (e.ctrlKey || e.metaKey) this.zoomAt(sx, sy, this.cam.z * Math.exp(-e.deltaY * 0.01), Math.abs(e.deltaY) >= 8);
      else { const k = e.deltaMode === 1 ? 30 : 1; this.cam.x += (e.shiftKey ? e.deltaY : e.deltaX) * k / this.cam.z; this.cam.y += (e.shiftKey ? 0 : e.deltaY) * k / this.cam.z; this.camChanged(true, e.deltaMode === 1 || Math.abs(e.deltaY) + Math.abs(e.deltaX) >= 40); }
    }, { passive: false });
  }
  setActiveBoard() { if (S.active !== this) { S.active = this; renderTabs(); updatePageBar(); sendFocus(this); } }
  down(e) {
    if (e.pointerType === 'touch' && this.isPalm(e)) return;   // 옆 노트에 닿은 손바닥이 '지금 노트'를 바꾸지 않게 가장 먼저 봐요
    const f = document.activeElement; if (f && f.tagName === 'INPUT') f.blur();   // 글자 칸을 고른 채로 남으면 화면을 따라가지 않아요
    for (const b of S.boards) b.halt();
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
    // S펜 버튼. 안드로이드 앱은 MainActivity가 버튼 신호를 '지우개 끝'(32)으로 바꿔 줘요.
    // 크롬은 펜이 닿아 있는 동안 버튼을 안 알려 줘서, 웹에서는 닿기 직전(떠 있을 때) 버튼이 눌려 있었는지로 알아내요
    if (e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) || e.button === 2 || (e.buttons & 2) || performance.now() - S.penBtnAt < 250)) { tool = 'eraser'; dropCut(); }
    this.cv.setPointerCapture(e.pointerId);
    this.startTool(tool, e, pos);
  }
  isPalm(e) {
    const now = performance.now();
    if (S.penDownAt > S.penUpAt || now - S.penUpAt < 400) return true; // 펜 쓰는 중 손바닥 무시
    return S.stylusSeen && (now - S.penHoverAt < 500 || e.width > 60); // 펜을 띄워 둔 채 손바닥이 닿은 경우
  }
  touchDown(e, pos) {
    const now = performance.now();
    this.touches.set(e.pointerId, pos);
    this.cv.setPointerCapture(e.pointerId);
    const drawTool = ['pen', 'hl', 'eraser', 'lasso', 'laser', 'hard'].includes(S.tool);
    if (this.touches.size === 1 && !S.opt.stylusOnly && drawTool && !this.gesture) {
      this.startTool(S.tool, e, pos, true);
      this.touchToolStart = now;
      return;
    }
    // 두 번째 손가락: 막 시작한 획만 취소하고 확대/이동. 이미 쓴 획은 그대로 남겨요
    if (this.active && this.active.touch) { if (this.justBegan()) this.cancelActive(); else this.commitActive(); }
    this.pan = null;   // 보기만 하는 노트에서 첫 손가락이 시작한 끌기. 남겨 두면 손을 떼도 '끄는 중'으로 남아요
    if (this.lasso) { this.lasso = null; this.dirty = true; }
    if (this.erase) { this.endErase(); this.hover = null; }
    if (this.drag) this.endDrag();   // 남겨 두면 손을 떼도 '옮기는 중'으로 남아서 화면이 더는 같이 안 넘어가요
    if (this.toolPtr && this.toolPtr.tool === 'hard') this.toolPtr = null;
    this.startGesture();
  }
  startGesture() {
    const pts = [...this.touches.values()];
    const c = pts.reduce((a, p) => ({ x: a.x + p.sx / pts.length, y: a.y + p.sy / pts.length }), { x: 0, y: 0 });
    const dist = pts.length > 1 ? Math.hypot(pts[0].sx - pts[1].sx, pts[0].sy - pts[1].sy) : 0;
    this.gesture = { c, dist, z: this.cam.z, w: this.toWorld(c.x, c.y), n: pts.length, log: [] };
  }
  startPan(e, pos) {
    this.cv.setPointerCapture(e.pointerId);
    this.pan = { sx: pos.sx, sy: pos.sy, x: this.cam.x, y: this.cam.y, id: e.pointerId };
  }
  startTool(tool, e, pos, touch = false) {
    // 펜을 뗐다는 신호를 놓쳤으면 쓰던 획부터 남겨요
    for (const b of S.boards) {
      if (touch && b !== this && ((b.active && b.active.touch) || (b.erase && b.erase.touch))) continue;   // 손가락으로 쓰는 중에 손바닥이 옆 노트에 닿은 것
      b.commitActive(); b.endErase();
    }
    const w = this.toWorld(pos.sx, pos.sy);
    if (tool === 'hand') return this.startPan(e, pos);
    const l = this.pageAtY(w.y);
    if (tool === 'laser' && (S.role !== 'v' || S.vWrite)) { if (l) this.addLaser(l, w); this.toolPtr = { id: e.pointerId, tool }; return; }
    if (!canEdit(this.nb)) {
      if (!S.viewHint) { S.viewHint = true; toast(S.role === 'v' ? (S.connected ? '수업을 연 기기의 화면이 옛 버전이라 아직 여기서 쓸 수 없어요. 그 기기를 새로고침해 주세요' : '수업을 연 기기와 이어지면 여기서도 쓸 수 있어요') : '선생님 노트는 보기만 할 수 있어요. 끌면 화면이 움직이고, 레이저는 쓸 수 있어요', 3500); }
      return this.startPan(e, pos);
    }
    if (tool === 'hard') { if (l) this.toolPtr = { id: e.pointerId, tool, pid: l.p.id, x: w.x, y: w.y - l.y, sx: pos.sx, sy: pos.sy }; return; }
    if (tool === 'pen' || tool === 'hl') {
      if (!l) return;
      const sim = e.pointerType !== 'pen' || !e.pressure;
      const pr = sim ? 0.5 : e.pressure;
      const isHl = tool === 'hl';
      const s = {
        id: C.uid(), by: me(), tool, color: isHl ? S.hl.color : currentPenColor(this.nb),
        size: isHl ? S.hl.size : S.pen.size, style: isHl ? undefined : S.pen.style, sim: sim || undefined,
        pts: [[C.round2(w.x), C.round2(w.y - l.y), pr]],
      };
      this.active = { pid: l.p.id, s, ptr: e.pointerId, touch, sent: 0, t0: performance.now(), still: { sx: pos.sx, sy: pos.sy, t: performance.now(), n: 1 }, snapped: null };
      this.armHold();
      this.dirty = true;
      return;
    }
    if (tool === 'eraser') {
      if (!l) return;
      this.erase = { pid: l.p.id, ptr: e.pointerId, orig: new Map(), created: new Set(), touch, last: null };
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
          this.drag = { mode: 'move', ptr: e.pointerId, x: lp.x, y: lp.y, box: b, m: [1, 0, 0, 1, 0, 0] };
          $('#selBar').hidden = true; this.dirtyBase = true; return;
        }
      }
      clearSel();   // 옆 노트에 남은 선택도 풀어요. 안 그러면 삭제·복사가 옆 노트 것에 돼요
      if (!l) return;
      this.lasso = { pid: l.p.id, ptr: e.pointerId, pts: [[w.x, w.y - l.y]], touch };
      this.dirty = true;
    }
  }
  // 펜이 거의 멈춰 있으면 도형으로 바꿔 봄 (손 떨림 몇 점은 멈춘 것으로 봐요)
  armHold(ms = 500) {
    clearTimeout(this.holdT);
    if (!S.opt.snap || !this.active || this.active.snapped) return;
    this.holdT = setTimeout(() => this.trySnap(), ms);
  }
  trySnap() {
    const a = this.active; if (!a || a.snapped || a.s.pts.length < 6) return;
    // 멈춘 동안 떨린 점들은 한 점으로 모아서 봐요
    const rest = a.s.pts.slice(a.still.n - 1), end = [0, 1].map((k) => rest.reduce((t, p) => t + p[k], 0) / rest.length);
    const sh = C.recognizeShape(a.s.pts.slice(0, a.still.n - 1).concat([end]));
    if (!sh) return;
    const b = C.bbox(a.s.pts), held = performance.now() - a.still.t, need = C.snapWait(sh.type, Math.hypot(b.x1 - b.x0, b.y1 - b.y0) * this.cam.z);
    if (need === Infinity) return;
    if (held < need - 20) return this.armHold(need - held);
    a.snapped = sh; a.snapAt = end;
    a.s.pts = sh.pts; a.s.shape = sh.type; a.s.sim = undefined; this.pred = null;
    a.sent = 0; this.sendLive();
    if (navigator.vibrate) try { navigator.vibrate(8); } catch {}
    this.dirty = true;
  }
  // 도형으로 바뀐 뒤 떼지 않고 움직이면 크기와 방향을 바꿈. 펜을 뗄 때 살짝 밀리는 정도는 무시해요
  dragSnap(w, l) {
    const a = this.active, f = a.snapAt, dx = w.x - f[0], dy = w.y - l.y - f[1], d = Math.hypot(dx, dy) * this.cam.z, slop = a.touch ? 12 : 8;
    if (!a.adjust && d <= slop) return;
    a.adjust = true;
    const k = Math.min(1, Math.max(0, d - slop) / (slop * 2));   // 갑자기 튀지 않고 곧 펜을 따라잡게
    a.s.pts = C.dragShape(a.snapped, f, [f[0] + dx * k, f[1] + dy * k]);
    a.sent = 0; this.sendLive();
    this.dirty = true;
  }
  move(e) {
    const pos = this.evPos(e);
    if (e.pointerType === 'pen' && S.penDownAt <= S.penUpAt) { S.penHoverAt = performance.now(); S.penBtnAt = e.buttons && !(e.pressure > 0) ? S.penHoverAt : 0; }   // 눌린 힘이 있으면 버튼이 아니라 펜촉이 닿은 거예요
    if (e.pointerType !== 'touch' || (this.erase && this.erase.ptr === e.pointerId)) {
      const show = S.tool === 'eraser' || this.erase;
      if (show) { this.hover = pos; this.dirty = true; }
    }
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, pos);
      if (this.gesture) return this.moveGesture(e);
    }
    if (this.pan && this.pan.id === e.pointerId) {
      this.cam.x = this.pan.x - (pos.sx - this.pan.sx) / this.cam.z;
      this.cam.y = this.pan.y - (pos.sy - this.pan.sy) / this.cam.z;
      this.camChanged(); this.track(this.pan, e, pos.sx, pos.sy, this.cam.z); return;
    }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    const list = evs.length ? evs : [e];
    if (this.active && this.active.ptr === e.pointerId) {
      const a = this.active, l = this.layOf(a.pid); if (!l) return;
      if (a.snapped) return this.dragSnap(this.toWorld(pos.sx, pos.sy), l);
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
      if (Math.hypot(pos.sx - a.still.sx, pos.sy - a.still.sy) > (a.touch ? 9 : 6)) { a.still = { sx: pos.sx, sy: pos.sy, t: performance.now(), n: a.s.pts.length }; this.armHold(); }
      clearTimeout(this.predT);
      if (this.pred.length) this.predT = setTimeout(() => { if (this.pred && this.pred.length) { this.pred = null; this.dirty = true; } }, 40);
      this.sendLive();
      this.dirty = true;
      return;
    }
    if (this.erase && this.erase.ptr === e.pointerId) {
      for (const ev of list) { const p = this.evPos(ev); this.eraseAt(this.toWorld(p.sx, p.sy)); }
      return;
    }
    if (this.lasso && this.lasso.ptr === e.pointerId) {
      const w = this.toWorld(pos.sx, pos.sy), l = this.layOf(this.lasso.pid); if (!l) return;   // 그사이 상대가 이 쪽을 지웠어요
      this.lasso.pts.push([w.x, w.y - l.y]); this.dirty = true; return;
    }
    if (this.drag && this.drag.ptr === e.pointerId) {
      const l = this.layOf(this.sel.pid), w = this.toWorld(pos.sx, pos.sy), lp = { x: w.x, y: w.y - l.y };
      const d = this.drag;
      if (d.mode === 'move') {
        // 쪽 밖으로 다 나가면 보이지도 고를 수도 없게 돼요. 조금은 쪽 안에 남게
        const keep = (v, a, b, size) => Math.min(size - 40 - a, Math.max(40 - b, v));
        d.m = [1, 0, 0, 1, keep(lp.x - d.x, d.box.x0, d.box.x1, l.p.w), keep(lp.y - d.y, d.box.y0, d.box.y1, l.p.h)];
      }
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
  moveGesture(e) {
    const g = this.gesture, pts = [...this.touches.values()];
    const c = pts.reduce((a, p) => ({ x: a.x + p.sx / pts.length, y: a.y + p.sy / pts.length }), { x: 0, y: 0 });
    let z = g.z;
    if (pts.length > 1 && g.dist > 0) z = Math.min(8, Math.max(0.12, g.z * Math.hypot(pts[0].sx - pts[1].sx, pts[0].sy - pts[1].sy) / g.dist));
    this.cam.z = z; this.cam.x = g.w.x - c.x / z; this.cam.y = g.w.y - c.y / z;
    this.camChanged(); this.track(g, e, c.x, c.y, z);
  }
  // 손가락의 빠르기를 재 뒀다가, 떼는 순간 빨랐으면 그대로 조금 더 미끄러져요
  // 기기가 바빠 늦게 처리해도 맞게, 손가락이 움직인 그때의 시각을 써요
  track(g, e, x, y, z) { const t = e.timeStamp || performance.now(); g.log = (g.log || []).filter((p) => t - p.t < 100); g.log.push({ t, x, y, z }); }
  toss(g, e) {
    const t = e.timeStamp || performance.now(), log = (g.log || []).filter((p) => t - p.t < 120), a = log[0], b = log[log.length - 1];
    if (!a || b.t - a.t < 12 || t - b.t > 80 || Math.abs(b.z / a.z - 1) > 0.02) return;   // 멈췄다 뗀 것과 확대한 것은 빼고
    let x = (b.x - a.x) / (b.t - a.t), y = (b.y - a.y) / (b.t - a.t);
    if (Math.abs(y) > Math.abs(x) * 2) x = 0; else if (Math.abs(x) > Math.abs(y) * 2) y = 0;
    const v = Math.hypot(x, y), cap = Math.min(1, 4 / v); if (v > 0.3) this.fling = { x: x * cap, y: y * cap };
  }
  up(e, cancel = false) {
    if (e.pointerType === 'pen') S.penUpAt = performance.now();
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.delete(e.pointerId);
      if (this.gesture) {
        // 여러 손가락 탭으로 실행 취소하던 기능은 없앴어요. 손바닥이 두 군데 닿아도 탭으로 보여서 필기가 되돌아갔어요
        // 두 손가락은 조금 어긋나게 떨어져요. 첫 손가락을 뗄 때 빠르기를 이어받아요
        const g = this.gesture; if (cancel) g.log = [];
        if (this.touches.size === 0) { this.gesture = null; if (!cancel) this.toss(g.n < 2 && g.from && g.log.length < 2 ? g.from : g, e); }
        else { this.startGesture(); this.gesture.from = g; }
        return;
      }
    }
    if (this.pan && this.pan.id === e.pointerId) { const g = this.pan; this.pan = null; if (!cancel && e.pointerType === 'touch') this.toss(g, e); return; }
    if (this.toolPtr && this.toolPtr.id === e.pointerId) {
      const t = this.toolPtr, at = this.evPos(e); this.toolPtr = null;
      if (t.tool === 'hard' && !cancel && Math.hypot(at.sx - t.sx, at.sy - t.sy) < 16) tapHard(this, t.pid, t.x, t.y);
      return;
    }
    if (this.active && this.active.ptr === e.pointerId) {
      clearTimeout(this.holdT);
      const a = this.active;
      if (cancel) {
        // 손바닥으로 판정돼 끊긴 손가락 획은 버리고, 펜 획은 끊겨도 남겨요
        if (a.touch && (S.stylusSeen || this.justBegan())) return this.cancelActive();
        const redo = S.redo;
        this.commitActive();
        // 앱은 쓰기 시작하자마자 S펜 버튼이 눌리면 획을 끊고 바로 지우개로 바꿔요. 그때만 dropCut이 이 획을 거둬요
        if (!a.touch && performance.now() - a.t0 < 400) S.cut = { nb: this.nb, pid: a.pid, id: a.s.id, at: performance.now(), redo };
        return;
      }
      // 펜으로 여러 번 문지르면 그 아래 필기를 지움 (굿노트·삼성노트의 문질러 지우기)
      if (a.s.tool === 'pen' && !a.snapped && S.opt.scratchOn === true && C.isScratch(a.s.pts)) {
        const l = this.layOf(a.pid);
        const cand = l ? l.p.strokes.filter((s) => canTouchStroke(this.nb, s)) : [];
        const ids = C.scratchTargets(cand, a.s.pts, a.s.size);
        if (ids.length) {
          this.active = null; this.pred = null;
          const gone = cand.filter((s) => ids.includes(s.id)).map(C.clone);
          doOp(this.nb, { k: 'del', p: a.pid, ids }, { k: 'add', p: a.pid, s: gone });
          Net.send({ t: 'liveEnd', id: a.s.id }, true);
          toast(`문질러서 ${ids.length}개 지웠어요`, 1200);
          this.dirty = true;
          return;
        }
      }
      this.commitActive();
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
    if (this.drag && this.drag.ptr === e.pointerId) this.endDrag();
  }
  endDrag() {
    const d = this.drag; this.drag = null;
    const ids = [...this.sel.ids];
    const moved = d.m.some((v, i) => Math.abs(v - [1, 0, 0, 1, 0, 0][i]) > 0.01);
    // 배율을 소수 둘째 자리로 자르면 손을 떼는 순간 필기가 몇 칸 튀어요
    const m = d.m.map((v) => Math.round(v * 1e6) / 1e6);
    if (moved) doOp(this.nb, { k: 'xf', p: this.sel.pid, ids, m }, { k: 'xf', p: this.sel.pid, ids, m: C.invertMatrix(m) });
    this.dirtyBase = true;
  }
  // 쓰던 획을 노트에 남김
  commitActive() {
    const a = this.active; if (!a) return;
    clearTimeout(this.holdT);
    this.active = null; this.pred = null;
    a.s.pts = a.s.pts.map((p) => [p[0], p[1], p[2]]);
    if (!a.s.shape) delete a.s.shape;
    if (!a.s.sim) delete a.s.sim;
    if (a.s.style === undefined) delete a.s.style;
    doOp(this.nb, { k: 'add', p: a.pid, s: [a.s] }, { k: 'del', p: a.pid, ids: [a.s.id] });
    Net.send({ t: 'liveEnd', id: a.s.id }, true);
    this.dirty = true;
  }
  // 두 손가락으로 확대하려다 첫 손가락이 살짝 그은 것인지
  justBegan() {
    const a = this.active; if (!a) return false;
    const b = C.strokesBBox([{ pts: a.s.pts, size: 0 }]), span = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) * this.cam.z;
    return span < 6 || (span < 40 && performance.now() - a.t0 < 300);
  }
  cancelActive() {
    if (!this.active) return;
    clearTimeout(this.holdT);
    Net.send({ t: 'liveEnd', id: this.active.s.id }, true);
    this.active = null; this.pred = null; this.dirty = true;
  }
  sendLive() {
    const a = this.active; if (!a) return;
    const now = performance.now(), gap = a.snapped ? 50 : 33;
    clearTimeout(this.liveT);
    if (now - (a.lastSend || 0) < gap) { if (a.snapped) this.liveT = setTimeout(() => this.sendLive(), gap); return; }   // 도형은 마지막 모양까지 꼭 보내요
    a.lastSend = now;
    const msg = { t: 'live', nb: this.nb, p: a.pid, id: a.s.id, from: a.sent, a: a.s.pts.slice(a.sent) };
    if (a.sent === 0) msg.s = { tool: a.s.tool, color: a.s.color, size: a.s.size, style: a.s.style, sim: a.s.sim, by: a.s.by, shape: a.s.shape };
    a.sent = a.s.pts.length;
    Net.send(msg, true);
  }
  // 지우개 반지름(화면 점). 확대해도 처음 폭 맞춤 때보다 커지지 않아요. 보이는 원과 지워지는 범위가 이 값 하나를 같이 써요
  eraserScreenR() {
    const fitZ = C.fitZoom(this.W);
    return S.eraser.size * Math.min(this.cam.z, fitZ, 1);
  }
  eraseAt(w) {
    const er = this.erase, l = this.layOf(er.pid); if (!l) return;
    const x = w.x, y = w.y - l.y, r = this.eraserScreenR() / this.cam.z;
    const { x: px, y: py } = er.last || { x, y };
    er.last = { x, y };
    const ops = [], near = { x0: Math.min(px, x) - r, y0: Math.min(py, y) - r, x1: Math.max(px, x) + r, y1: Math.max(py, y) + r };
    for (const s of l.p.strokes) {
      if (!boxHit(strokeBox(s), near) || !canTouchStroke(this.nb, s)) continue;   // 먼 획까지 점마다 재면 글씨 많은 쪽에서 지우개가 끊겨요
      if (S.eraser.mode === 'stroke') {
        if (C.strokeHit(s, x, y, r, px, py)) ops.push({ k: 'del', p: er.pid, ids: [s.id] });
        else continue;
      } else {
        const pieces = C.splitStroke(s, x, y, r, px, py);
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

// S펜 버튼 때문에 끊긴 획이면 없던 일로 (실행 취소 기록도 남기지 않아요)
function dropCut() {
  const c = S.cut; S.cut = null;
  if (!c || performance.now() - c.at > 150) return;
  const e = S.undo[S.undo.length - 1];
  if (!e || e.op.k !== 'add' || e.op.s[0].id !== c.id) return;
  S.undo.pop(); S.redo = c.redo;
  doOp(c.nb, { k: 'del', p: c.pid, ids: [c.id] }, null);
}

function currentPenColor(nb) {
  if (S.role !== 's' && nb === 's') return S.penColor.corr;
  if (S.role === 's' && nb === 't') return S.penColor.q;
  return S.penColor[nb];
}
// 고른 색은 이 기기가 쓰는 두 노트에 모두 바로 적용돼요. 노트마다 따로 두면 나란히 볼 때 옆 노트에는 예전 색으로 써져서 한 번 더 골라야 했어요
// (한 번도 안 골랐으면 첨삭은 빨강, 질문은 보라)
function setPenColor(c) {
  if (S.role === 's') S.penColor.s = S.penColor.q = c; else S.penColor.t = S.penColor.corr = c;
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
  const sx = (box.x0 - b.vis.x) * b.vis.z + br.left - ar.left;
  const sy = (box.y0 + l.y - b.vis.y) * b.vis.z + br.top - ar.top;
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
    const copies = strokes.map((s) => { const c = C.clone(s); c.id = C.uid(); c.by = me(); C.transformStroke(c, [1, 0, 0, 1, 24, 24]); return c; });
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
  const copies = S.clip.map((s) => { const c = C.clone(s); c.id = C.uid(); c.by = me(); C.transformStroke(c, [1, 0, 0, 1, dx, dy]); return c; });
  doOp(b.nb, { k: 'add', p: l.p.id, s: copies }, { k: 'del', p: l.p.id, ids: copies.map((s) => s.id) });
  clearSel();
  setTool('lasso');
  b.sel = { pid: l.p.id, ids: new Set(copies.map((s) => s.id)) }; b.dirty = true;
}

// ---------------- 렌더 루프 ----------------
function dirtyAll() { for (const b of S.boards) b.dirtyBase = true; }
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  if (Split.at !== null) try { Split.move(); } catch (err) { console.error(err); }   // 크기를 바꾼 그 자리에서 바로 그려야 깜빡이지 않아요
  for (const b of S.boards) {
    if (!b.W) continue;
    try {
      b.step(now);
      if (b.dirtyBase) b.renderBase(); else if (b.moved()) b.moveBase(); else if (b.painted.rough && !b.gesture) b.renderBase();   // 확대가 끝나면 또렷하게
      if (b.areas.length) b.renderAreas();
      if (b.dirty) b.renderOverlay();
    } catch (err) { console.error(err); b.dirtyBase = false; b.dirty = false; b.areas = []; b.shown = null; b.painted = b.painted || { k: 0, x: 0, y: 0 }; for (let i = 0; i < 5; i++) { b.ctx.restore(); b.bctx.restore(); } }
  }
}

// ---------------- 화면 구성 ----------------
// 나란히 보기의 경계선: 끌면 두 노트의 크기가 바뀌고, 두 번 누르면 반반이 돼요.
// 화면 크기는 기기마다 달라서 이 기기에만 적용해요 (보는 쪽과 확대는 계속 같이 움직여요). 가로일 때와 세로일 때를 따로 기억해요
const Split = {
  el: null, drag: null, at: null, tapAt: -1e9,
  tall: () => matchMedia('(max-aspect-ratio: 1/1)').matches,
  key: () => (Split.tall() ? 'splitAt.col' : 'splitAt.row'),
  ratio() { const r = +LS.get(Split.key(), 0.5); return r >= 0.2 && r <= 0.8 ? r : 0.5; },
  // 두 칸의 크기를 정함. r이 없으면 기억해 둔 크기로
  apply(r = Split.ratio()) { S.boards.forEach((b, i) => { b.el.style.flexGrow = S.split ? (i ? 1 - r : r) : ''; }); },
  make() {
    const el = Split.el = document.createElement('div'); el.id = 'splitLine'; el.title = '끌면 두 노트의 크기가 바뀌어요. 두 번 누르면 반반'; el.innerHTML = '<i></i>';
    el.addEventListener('pointerdown', (e) => {
      if (Split.drag || e.button !== 0 || S.boards.length < 2) return;
      if (e.pointerType === 'touch' && (e.width > 60 || S.penDownAt > S.penUpAt || performance.now() - S.penUpAt < 400 || busyBoards())) return;   // 쓰는 중에 닿은 손바닥
      e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch {}
      const tall = Split.tall(), [a, b] = S.boards.map((x) => x.el.getBoundingClientRect());
      const from = tall ? a.top : a.left, to = tall ? b.bottom : b.right, line = tall ? b.top : b.left, p = tall ? e.clientY : e.clientX;
      Split.drag = { ptr: e.pointerId, tall, from, len: to - from, off: p - line, p0: p, r: (line - from) / (to - from), moved: false };
      el.classList.add('on');
    });
    el.addEventListener('pointermove', (e) => {
      const d = Split.drag; if (!d || d.ptr !== e.pointerId) return;
      const p = d.tall ? e.clientY : e.clientX;
      if (!d.moved && Math.abs(p - d.p0) < 4) return;
      d.moved = true; Split.at = p;
    });
    const end = (e) => {
      const d = Split.drag; if (!d || d.ptr !== e.pointerId) return;
      if (Split.at !== null) Split.move();
      Split.drag = null; el.classList.remove('on');
      if (d.moved) { Split.tapAt = -1e9; LS.set(d.tall ? 'splitAt.col' : 'splitAt.row', Math.round(d.r * 1e4) / 1e4); return; }
      const now = performance.now();
      if (e.type === 'pointerup' && now - Split.tapAt < 400) { Split.tapAt = -1e9; LS.set(Split.key(), 0.5); Split.apply(); S.boards.forEach((b) => b.resize()); }
      else Split.tapAt = now;
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    return el;
  },
  // 그리기 직전에 한 번만 (펜은 1초에 수백 번 움직임을 보내요)
  move() {
    const d = Split.drag, p = Split.at; Split.at = null;
    if (!d || S.boards.length < 2 || d.tall !== Split.tall()) return;
    const min = Math.min(0.5, Math.max(0.2, 160 / d.len)), px = Math.min(d.len * (1 - min), Math.max(d.len * min, p - d.off - d.from));
    d.r = Math.abs(px - d.len / 2) < 8 ? 0.5 : px / d.len;   // 가운데 가까이에서는 딱 반반으로
    Split.apply(d.r);
    for (const b of S.boards) b.resize();
  },
};
// 두 노트를 놓는 차례. 처음에는 내 노트가 앞(왼쪽·위)이에요. 바꾼 자리는 이 기기에만 적용해요
const nbOrder = () => { const o = S.role === 's' ? ['s', 't'] : ['t', 's']; return LS.get('nbFlip', false) ? o.reverse() : o; };
function flipOrder() {
  if (busyBoards() || Split.drag) return;
  LS.set('nbFlip', !LS.get('nbFlip', false));
  // 노트마다 보던 크기는 그대로 따라가요
  for (const k of ['splitAt.row', 'splitAt.col']) { const r = +LS.get(k, 0.5); if (r !== 0.5) LS.set(k, Math.round((1 - r) * 1e4) / 1e4); }
  buildBoards(); for (const b of S.boards) b.resize();
}
// ---------- 전체화면 ----------
// 위 막대를 없애고, 쪽 넘김은 도구 막대로 옮겨요. 노트 위와 아래에 눌릴 단추가 남지 않게
const Full = {
  on: false, real: false,
  set(on) {
    if (on === Full.on) return;
    Full.on = on; closePop(); document.body.classList.toggle('full', on);
    const box = $('#fullBox'), top = $('#top'), bar = $('#pageBar');
    box.hidden = $('#fullOut').hidden = !on;
    if (on) box.append($('.conn'), $('#tabs'), bar); else { top.prepend($('.conn'), $('#tabs')); $('#swapBtn').after(bar); }
    if (isNativeApp()) return LS.set('full', on);   // 앱은 MainActivity가 태블릿의 홈·뒤로 단추를 늘 숨겨요
    const d = document, el = d.documentElement;
    if (on) {
      const go = el.requestFullscreen || el.webkitRequestFullscreen;   // 아이폰에는 없어요. 그때는 위 막대만 숨겨요
      try { const p = go && go.call(el, { navigationUI: 'hide' }); if (p && p.catch) p.catch(() => {}); } catch {}
    } else if (d.fullscreenElement || d.webkitFullscreenElement) try { const p = (d.exitFullscreen || d.webkitExitFullscreen).call(d); if (p && p.catch) p.catch(() => {}); } catch {}
  },
  bind() {
    $('#fullBtn').onclick = () => Full.set(true); $('#fullOut').onclick = () => Full.set(false);
    // Esc나 '뒤로'로 브라우저 전체화면이 끝나면 화면도 같이 돌려놔요
    const ch = () => { const now = !!(document.fullscreenElement || document.webkitFullscreenElement); if (Full.real && !now) Full.set(false); Full.real = now; };
    document.addEventListener('fullscreenchange', ch); document.addEventListener('webkitfullscreenchange', ch);
    if (isNativeApp() && LS.get('full', false)) Full.set(true);
  },
};
function buildBoards() {
  const host = $('#boards');
  const keep = new Map(S.boards.map((b) => [b.nb, b]));
  const want = S.split ? nbOrder() : [S.showNb];
  for (const [nb, b] of keep) if (!want.includes(nb)) { b.destroy(); keep.delete(nb); }
  S.boards = want.map((nb) => keep.get(nb) || new Board(nb, host));
  const splitChanged = S.lastSplit !== S.split; S.lastSplit = S.split;
  const line = Split.el || Split.make(); line.hidden = !S.split;
  S.boards.forEach((b, i) => { if (i) host.appendChild(line); host.appendChild(b.el); b.setLabel(); });
  Split.apply();
  if (!S.boards.includes(S.active)) S.active = S.boards.find((b) => b.nb === S.showNb) || S.boards[0];
  // 새로 만든 보드는 크기를 바로 재 둬요. 늦게 재면 방금 이동한 쪽이 첫 쪽으로 되돌아가요
  for (const b of S.boards) if (splitChanged || !b.fitted) b.refit();
  for (const b of S.boards) S.badge[b.nb] = false;
  clearSel();
  renderTabs(); updatePageBar(); Sync.settle();
}
function renderTabs() {
  const order = nbOrder();
  const activeNb = S.active ? S.active.nb : S.showNb;
  $('#tabs').innerHTML = order.map((nb) => `<button data-nb="${nb}" class="${nb === activeNb ? 'on' : ''}">${nbName(nb)}${S.badge[nb] ? '<i class="badge"></i>' : ''}</button>`).join('');
  $('#corrBtn').hidden = !(activeNb === 's');
  $('#corrBtn').textContent = S.hideCorr ? '첨삭 보기' : '첨삭 숨기기';
  $('#splitBtn').classList.toggle('on', S.split); $('#orderBtn').hidden = !S.split; document.body.classList.toggle('split', S.split);
  renderToolOptions();   // 지금 노트에 쓰일 색이 늘 막대에 보이게
}
function updatePageBar() {
  const b = S.active; if (!b) return;
  $('#pageNo').textContent = `${b.currentIndex() + 1} / ${b.lay.length}`;
}
// ---------- 질문하기: 학생이 선생님 노트 위에 쓰기 ----------
// 학생 화면에서 켜고 끄기. 선생님 쪽은 Net.hostAsk / Net.endAsk가 해요
function setAsk(on, fromPeer = false, own = false) {
  on = !!on;
  const was = S.askOn; S.askOn = on;
  if (!on) {
    // 선생님 노트에 쓴 것의 실행 취소 기록은 지움 (선생님이 받지 않아요)
    S.undo = S.undo.filter((e) => e.nb !== 't'); S.redo = S.redo.filter((e) => e.nb !== 't'); updateUndo();
    for (const b of S.boards) if (b.nb === 't' && b.active) b.cancelActive();
    // 학생이 스스로 끝냈을 때만 자기 노트로 (모든 기기가 같이 가요). 선생님이 껐으면 보던 노트 그대로
    if (S.active && S.active.nb === 't' && !S.split && !fromPeer) { S.showNb = 's'; buildBoards(); sendTab(); }
  } else if (!fromPeer) {
    if (S.split) S.active = S.boards.find((b) => b.nb === 't') || S.active;
    else { S.showNb = 't'; buildBoards(); }
    sendTab(); renderToolOptions();
  }
  if (!fromPeer) Net.send({ t: 'ask', on }, true);
  if (on && !was && !fromPeer) toast('선생님 노트에 질문을 써요. 다 쓰면 질문하기를 다시 눌러 끄세요', 3500);
  if (!on && was && fromPeer) toast(own ? '질문 쓰기를 마쳤어요' : '선생님이 질문 쓰기를 마쳤어요');
  updateAsk(); renderTabs();
}
function updateAsk() {
  const a = $('#askBtn'), t = $('#askBadge');
  if (a) { a.hidden = S.role !== 's'; a.classList.toggle('on', S.askOn); a.textContent = S.askOn ? '질문 끝내기' : '질문하기'; }
  if (t) { t.hidden = !(S.role !== 's' && S.askOn); t.textContent = `${S.askWho || '학생'} 질문 중${isTeacher() ? ' · 끄기' : ''}`; }
}
// 선생님: 학생이 선생님 노트에 보낸 필기가 질문하기 범위(자기 필기만)인지. on은 그 학생이 질문하기를 켰는지
function askOpOk(op, on) {
  if (!on || !op) return false;
  if (op.k === 'batch') return Array.isArray(op.ops) && op.ops.every((o) => askOpOk(o, on));
  const pg = C.findPage(S.doc, 't', op.p); if (!pg) return false;
  const mine = (id) => { const st = pg.strokes.find((x) => x.id === id); return !st || st.by === 's'; };
  if (op.k === 'add') return Array.isArray(op.s) && op.s.every((x) => x && x.by === 's');
  if (op.k === 'del' || op.k === 'xf') return Array.isArray(op.ids) && op.ids.every(mine);
  if (op.k === 'set') return op.map && Object.keys(op.map).every(mine);
  return false;
}
// ---------- 화면 함께 넘기기: 어느 기기에서 노트·쪽·자리·확대를 바꾸든 모든 기기가 같이 움직임 (규칙은 core.js의 ViewSync) ----------
const writing = (b) => !!(b.active || b.erase || b.lasso || b.drag);
const busyBoards = () => S.boards.some((b) => writing(b) || b.pan || b.gesture);
// 만진 지 좀 됐고 글자를 넣는 중도 아닐 때
const idleFor = (ms) => performance.now() - S.inputAt >= ms && !$('#dlg').open && document.activeElement?.tagName !== 'INPUT';
let Sync = null, viewSaveT = 0;
const viewKey = () => 'views:' + (S.role === 's' ? 's:' : 't:') + S.room;
// 이 기기에 이미 있는 그림 (이번에 안 펼쳐 본 쪽의 것도). 또 받지 않게 알려 줘요
async function haveImages() {
  const out = new Set(Object.keys(S.assets).filter((id) => !id.startsWith(MAT)));
  const look = async () => { for (const id of usedImages()) if (!out.has(id) && await DB.has('assets', id)) out.add(id); };
  await Promise.race([look(), new Promise((r) => setTimeout(r, 1500))]);   // 저장소가 느려도 들어가는 것을 붙잡지 않게
  return [...out];
}
function saveViews() { clearTimeout(viewSaveT); viewSaveT = 0; if (Sync && S.role) LS.set(viewKey(), Sync.dump()); }
function startSync() {
  Sync = new C.ViewSync({
    host: S.role === 't',
    now: () => performance.now(), later: (fn, ms) => setTimeout(fn, ms),
    linked: () => !S.hwMode && (S.role === 't' || S.connected),   // 혼자 숙제하는 화면은 따로 움직여요
    send: (v, from) => { if (S.role === 't') Net.fanView(v, from); else Net.send({ t: 'view', ...v }, true); },
    reply: (from, v) => Net.vsend(from, { t: 'view', ...v, who: 't' }),
    pages: (nb) => S.doc.nb[nb].pages,
    show: (nb, v) => { const b = S.boards.find((x) => x.nb === nb); return !b || !b.W || b.showView(v); },
    goNb,
    busy: busyBoards, idle: () => idleFor(2500),
    save: () => { if (!viewSaveT) viewSaveT = setTimeout(saveViews, 500); },
  });
  Sync.load(LS.get(viewKey(), null));
}
// 다른 기기가 보는 노트로. 나란히 보기에서는 그쪽 노트를 '지금 노트'로만 바꿔요
function goNb(nb) {
  const b = S.boards.find((x) => x.nb === nb);
  if (b) {
    if (S.active === b) return true;
    if (!idleFor(2500)) return false;
    S.active = b; renderTabs(); updatePageBar();
  } else { S.showNb = nb; buildBoards(); }
  renderToolOptions();
  return true;
}
// 나란히 보기에서 다른 노트를 만짐: 넘긴 것은 아니라서, 한 노트만 보는 기기가 쉬고 있을 때만 따라와요
function sendFocus(b) {
  if (!b.W || !Sync.o.linked()) return;
  const v = { ...b.view(), focus: 1 };
  if (S.role === 't') Net.fanView(v, null); else Net.send({ t: 'view', ...v }, true);
}
// 이 기기에서 노트를 바꿈
function sendTab() { const b = S.active; if (b && b.W) Sync.local(b.view(), true); }
// 지금 쓰고 있는 획이 화면 밖이면 보일 만큼만 옮김 (화면 크기가 다른 기기용. 만지는 중에는 움직이지 않아요)
let liveId = '', liveAt = -1e9;
function followLive(m) {
  if (S.hwMode || !m.a || !m.a.length || busyBoards() || !idleFor(5000)) return;
  const now = performance.now(); if (m.id !== liveId && now - liveAt < 3000 && S.boards.some((x) => x.live.has(liveId))) return;   // 둘이 함께 쓸 때 왔다 갔다 하지 않게
  liveId = m.id; liveAt = now;
  const b = S.boards.find((x) => x.nb === m.nb); if (!b || !b.W) return;
  const l = b.layOf(m.p); if (!l) return;
  const pt = m.a[m.a.length - 1], x = pt[0], y = l.y + pt[1], z = b.cam.z, vw = b.W / z, vh = b.H / z, mx = vw * 0.12, my = vh * 0.12;
  if (x >= b.cam.x && x <= b.cam.x + vw && y >= b.cam.y && y <= b.cam.y + vh) return;
  // 함께 보는 자리 가까이에서 쓸 때만. 이미 다른 쪽으로 넘어갔으면(쓰던 기기는 펜을 떼면 따라와요) 되돌아가지 않아요
  const at = Sync.views[m.nb] && C.viewToCam(Sync.views[m.nb], b.W, b.lay); if (at && (y < at.y || y > at.y + vh * 2)) return;
  b.cam.x = Math.min(Math.max(b.cam.x, x - vw + mx), x - mx); b.cam.y = Math.min(Math.max(b.cam.y, y - vh + my), y - my);
  b.camChanged(false, true);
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
const TOOL_NAMES = { pen: '펜', hl: '형광펜', eraser: '지우개', lasso: '올가미', hand: '이동', laser: '레이저', hard: '어려움' };
function swapTool() { setTool(S.prevTool && S.prevTool !== S.tool ? S.prevTool : (S.tool === 'pen' ? 'eraser' : 'pen')); }
function updateSwap() {
  const b = $('#swapBtn'); if (!b) return;
  b.hidden = (S.role === 'v' && !S.vWrite) || S.opt.swap === false;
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
  } else if (S.tool === 'hard') {
    colors = `<button class="chip" id="hardList">모아 보기 ${C.hardList(S.doc).length}</button><span class="tool-tip">문제 옆을 눌러요. 누를 때마다 조금 → 어려움 → 많이 → 지움. 학생에게는 안 보여요</span>`;
  }
  // 달라졌을 때만 다시 그려요 (누르고 있는 단추가 사라지지 않게)
  if (renderToolOptions.was === colors + sizes) return;
  renderToolOptions.was = colors + sizes;
  $('#colors').innerHTML = colors; $('#colors').hidden = !colors;
  $('#sizes').innerHTML = sizes; $('#sizes').hidden = !sizes;
}
// ---------- 단추 누르기 ----------
// 브라우저는 누른 채 조금 미끄러지거나, 손바닥이 화면에 닿아 있거나, 누르는 사이 단추가 다시 그려지면 '눌렀다'고 알려 주지 않아요.
// 그래서 막대의 단추는 뗀 자리를 직접 보고 눌러 줘요. 도구 막대를 옆으로 넘기는 것도 여기서 해요 (style.css의 touch-action:none)
const TAP_ZONES = '#top, #tools, #pageBar, #selBar, #swapBtn', TAP_SLOP = 24;
function bindTaps() {
  const downs = new Map(); let skip = false;
  const penBusy = () => S.penDownAt > S.penUpAt || performance.now() - S.penUpAt < 400;
  // 다시 그려진 단추면 새로 생긴 같은 단추를 찾음
  const same = (t) => (t.b.isConnected ? t.b : $$('button', t.z).find((x) => x.id === t.b.id && JSON.stringify(x.dataset) === JSON.stringify(t.b.dataset)));
  // 펜으로 쓰는 동안과 쓰고 난 바로 뒤에는 아래 쪽 넘김 막대가 눌리지 않고, 그 자리에도 그대로 써져요
  let offT = 0; const writes = (on) => { clearTimeout(offT); if (on) document.body.classList.add('writing'); else offT = setTimeout(() => document.body.classList.remove('writing'), 900); };
  const penOff = (e) => { if (e.pointerType === 'pen' && document.body.classList.contains('writing')) writes(false); };
  document.addEventListener('pointerup', penOff, true); document.addEventListener('pointercancel', penOff, true);
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen' && e.target.closest && e.target.closest('.board')) writes(true);
    skip = false; downs.delete(e.pointerId);
    const z = e.button === 0 && e.target.closest && e.target.closest(TAP_ZONES); if (!z) return;
    if (e.pointerType === 'touch' && (penBusy() || e.width > 60)) {   // 쓰는 중에 닿은 손바닥
      skip = S.penDownAt > S.penUpAt && S.boards.some(writing);   // 브라우저가 눌러 주는 것도 막아요 (펜을 뗀 뒤에 누른 것은 그대로)
      return;
    }
    downs.set(e.pointerId, { z, b: e.target.closest('button'), x: e.clientX, y: e.clientY, at: performance.now(), left: z.scrollLeft, moved: false });
  }, true);
  document.addEventListener('pointermove', (e) => {
    const t = downs.get(e.pointerId); if (!t) return;
    const dx = e.clientX - t.x;
    if (Math.hypot(dx, e.clientY - t.y) > TAP_SLOP) t.moved = true;
    if (t.moved && e.pointerType !== 'mouse' && t.z.id === 'tools') t.z.scrollLeft = t.left - dx;
  }, true);
  document.addEventListener('pointerup', (e) => {
    const t = downs.get(e.pointerId); downs.delete(e.pointerId);
    if (!t || !t.b || t.moved || performance.now() - t.at > 1500) return;
    if (e.pointerType === 'touch' && (penBusy() || S.penDownAt > t.at)) return;
    const b = same(t); if (!b) return;
    skip = true; b.click();
  }, true);
  document.addEventListener('pointercancel', (e) => downs.delete(e.pointerId), true);
  // 위에서 이미 눌러 준 단추를 브라우저가 한 번 더 누르지 않게
  document.addEventListener('click', (e) => { if (skip && e.isTrusted && e.detail) { skip = false; e.stopPropagation(); e.preventDefault(); } }, true);
}
// 선생님도 처음부터 나란히 보게 바뀌어서, 예전에 저장된 선생님 값은 한 번 무시해요
const splitKey = (role) => role === 't' ? 'split2.t' : 'split.' + role;
function bindToolbar() {
  if (S.role !== 's' && !$('#tools [data-tool="hard"]')) $('#tools [data-tool="laser"]').insertAdjacentHTML('afterend', '<button class="tool" data-tool="hard" title="어려움 체크 (학생에게는 안 보여요)"><svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M8 12.5l3 3 5.5-7"/></svg></button>');
  $$('#tools .tool[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('#swapBtn').addEventListener('click', swapTool);
  $('#askBtn').onclick = () => setAsk(!S.askOn);
  $('#askBadge').onclick = () => { if (S.askOn) Net.endAsk(); };
  $('#colors').addEventListener('click', (e) => {
    if (e.target.id === 'hardList') return hardPop(e.target);
    const c = e.target.closest('[data-c]'), em = e.target.closest('[data-em]');
    if (c) { if (S.tool === 'pen') setPenColor(c.dataset.c); else { S.hl.color = c.dataset.c; LS.set('hl', S.hl); } renderToolOptions(); }
    if (em) { S.eraser.mode = em.dataset.em; LS.set('eraser', S.eraser); renderToolOptions(); }
  });
  // 색판을 연 채 바로 쓰기 시작해도 고른 색으로 써지게, 고르는 동안에도 적용해요 (단추는 색판이 닫힌 뒤에 다시 그려요)
  $('#colors').addEventListener('input', (e) => { if (e.target.type === 'color') setPenColor(e.target.value); });
  $('#colors').addEventListener('change', (e) => { if (e.target.type === 'color') { setPenColor(e.target.value); renderToolOptions(); } });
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
  $('#selBar').addEventListener('click', (e) => { const a = e.target.dataset.sel; if (a) selAction(a); });
  $('#tabs').addEventListener('click', (e) => {
    const nb = e.target.closest('[data-nb]')?.dataset.nb; if (!nb) return;
    if (S.split) { S.active = S.boards.find((b) => b.nb === nb); renderTabs(); updatePageBar(); renderToolOptions(); sendTab(); return; }
    if (S.showNb !== nb) { S.showNb = nb; buildBoards(); renderToolOptions(); sendTab(); }
  });
  $('#splitBtn').onclick = () => { S.split = !S.split; LS.set(splitKey(S.role), S.split); if (!S.split && S.active) S.showNb = S.active.nb; buildBoards(); };
  $('#orderBtn').onclick = flipOrder; Full.bind();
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
  (S.boards.find((x) => x.nb === b.nb) || b).goPage(at);   // 고르는 사이 다른 기기를 따라 노트가 바뀌었을 수 있어요
}
function deletePage() {
  const b = S.active; if (!b || !canPage(b.nb)) return;
  if (b.lay.length <= 1) return toast('마지막 한 장은 지울 수 없어요');
  const i = b.currentIndex(), id = b.lay[i].p.id;
  confirmDlg(`${i + 1}쪽을 지울까요?`, '실행 취소로 되돌릴 수 있어요.', '지우기', () => {
    const pages = S.doc.nb[b.nb].pages, at = pages.findIndex((p) => p.id === id);   // 묻는 사이 상대가 쓰거나 쪽을 바꿨을 수 있어요
    if (at < 0 || pages.length <= 1) return;
    doOp(b.nb, { k: 'pageDel', id }, { k: 'pageAdd', i: at, page: C.clone(pages[at]) });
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
    } catch (err) { console.error(err); toast('파일을 열지 못했어요: ' + koErr(err, '파일이 깨졌거나 열 수 없는 형식이에요'), 4000); }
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
    const cv = document.createElement('canvas');
    // 아주 긴 캡처는 기기가 그릴 수 있는 크기를 넘어 빈 그림이 나와요. 그러면 조금씩 줄여서 다시 해요
    for (let k = Math.min(1, 1600 / img.naturalWidth); k > 0.05; k *= 0.7) {
      cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
      const c = cv.getContext('2d'); if (!c) continue;
      c.imageSmoothingQuality = 'high';
      c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(img, 0, 0, cv.width, cv.height);
      const data = cv.toDataURL('image/jpeg', 0.9); if (data.length < 50) continue;
      const h = Math.round(C.PAGE_W * cv.height / cv.width), was = cv.width;
      const pg = C.newPage('blank', newAsset(data), h), src = await bigCopy(cv, img, was).catch(() => null);
      cv.width = cv.height = 0;
      if (src) pg.src = src;
      return pg;
    }
    throw new Error('그림이 너무 커요. 나눠서 올려 주세요');
  } finally { URL.revokeObjectURL(url); }
}
// 확대해서 볼 큰 사진. 찍은 곳 같은 정보가 상대에게 가지 않게 파일을 그대로 보내지 않고 다시 저장해요
const BIG_W = 4096, BIG_AREA = 16e6;
const toJpeg = (cv, q) => new Promise((r) => cv.toBlob(r, 'image/jpeg', q));
async function bigCopy(cv, img, was) {
  const w = img.naturalWidth, k = Math.min(1, BIG_W / w, Math.sqrt(BIG_AREA / (w * img.naturalHeight)));
  if (w * k <= was * 1.1) return null;
  cv.width = Math.round(w * k); cv.height = Math.round(img.naturalHeight * k);
  const c = cv.getContext('2d'); if (!c) return null;
  c.imageSmoothingQuality = 'high'; c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(img, 0, 0, cv.width, cv.height);
  const b = await toJpeg(cv, 0.92); return b && b.size > 1000 ? { id: Orig.add(b), w: cv.width } : null;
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
  const lib = await getPdfjs(), bytes = new Uint8Array(await file.arrayBuffer());
  const doc = await lib.getDocument(pdfOpts({ data: bytes.slice() })).promise;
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
    toast('확대해도 또렷하게 준비하는 중…', 20000);
    await sharpPdf(lib, doc, bytes, list, pages).catch((e) => console.warn('원본 준비', e));
    return pages;
  } finally { doc.destroy().catch(() => {}); }
}
// 넣은 쪽에 원본을 붙여요. 고르지 않은 쪽(답지 등)은 상대에게 가면 안 되니까 고른 쪽만 떼어 낸 PDF를 쓰고,
// 떼어 낸 것이 원래와 똑같이 보일 때만 믿어요. 안 되면 한 쪽씩 큰 그림으로 대신해요
async function sharpPdf(lib, doc, bytes, list, pages) {
  const most = Math.min(O_MAX, Math.max(15e6, list.length * 4e6));
  let cut = null;
  try {
    const { cutPdf } = await import('./pdfcut.js');
    cut = await cutPdf(bytes, list);
    if (cut.length > most || !(await samePages(lib, doc, cut, list))) cut = null;
  } catch (e) { console.info('쪽만 떼어 내지 못함:', e.message); }
  if (!cut && list.length === doc.numPages && list.every((n, i) => n === i + 1) && bytes.length <= most) cut = bytes;   // 모든 쪽을 골랐으면 파일 그대로
  if (cut) { const id = Orig.add(new Blob([cut], { type: 'application/pdf' })); pages.forEach((p, i) => { p.src = { id, n: i + 1 }; }); return; }
  const cv = document.createElement('canvas');
  for (let i = 0; i < pages.length; i++) {
    toast(`확대해도 또렷하게 준비하는 중 ${i + 1} / ${pages.length}`, 8000);
    const pg = await doc.getPage(list[i]), v0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: Math.min(BIG_W / v0.width, Math.sqrt(BIG_AREA / (v0.width * v0.height))) });
    cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    const c = cv.getContext('2d'); if (!c) return;
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); await pg.render({ canvasContext: c, viewport: vp }).promise;
    const b = await toJpeg(cv, 0.88); if (b) pages[i].src = { id: Orig.add(b), w: cv.width };
    try { pg.cleanup(); } catch {}
  }
  cv.width = cv.height = 0;
}
async function samePages(lib, doc, cut, list) {
  const two = await lib.getDocument(pdfOpts({ data: cut.slice() })).promise;
  try {
    if (two.numPages !== list.length) return false;
    const draw = async (d, n) => {
      const pg = await d.getPage(n), v0 = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: 600 / v0.width }), cv = document.createElement('canvas');
      cv.width = Math.round(vp.width); cv.height = Math.round(vp.height); const c = cv.getContext('2d', { willReadFrequently: true });
      c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); await pg.render({ canvasContext: c, viewport: vp }).promise;
      const px = c.getImageData(0, 0, cv.width, cv.height).data; cv.width = cv.height = 0; try { pg.cleanup(); } catch {} return px;
    };
    for (let i = 0; i < list.length; i++) {
      const [a, b] = [await draw(doc, list[i]), await draw(two, i + 1)]; if (a.length !== b.length) return false;
      let off = 0; for (let k = 0; k < a.length; k += 4) if (Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]) > 60) off++;
      if (off > 40) return false;
    }
    return true;
  } finally { two.destroy().catch(() => {}); }
}

// ---------------- 교재 고르기 ----------------
async function materialsDialog() {
  const b = S.active;
  const targets = isTeacher() ? ['t', 's'] : ['s'];
  let target = isTeacher() ? (b ? b.nb : 't') : 's';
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
// ---------------- 숙제 ----------------
// 선생님이 문제 번호와 정답을 정해 내면, 학생은 수업이 없을 때도 풀이와 답을 쓰고 제출해요.
// 학생 기기에 저장돼 있다가 선생님과 이어지면 필기와 똑같은 길로 넘어와요 (Net.log)
const Hw = { open: false, id: '', wrong: false, news: false, timers: {}, known: new Set() };
const hwList = () => (S.doc && Array.isArray(S.doc.hw) ? S.doc.hw : []);
const hwNow = () => hwList().find((h) => h.id === Hw.id) || hwList()[hwList().length - 1];
const hwDate = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
function hwScore(h, v) {
  const res = h.q.map((n) => [n, C.gradeOne(h, n, v ? v[n] || '' : undefined)]);
  const pick = (k) => res.filter((x) => x[1] === k).map((x) => x[0]);
  return { res: new Map(res), ok: pick('ok'), no: pick('no'), none: pick('none'), wait: pick('wait') };
}
function hwSummary(h) {
  const r = hwScore(h), out = [`${h.q.length}문제 중 <b>${r.ok.length}개 맞음</b>`];
  const wrong = h.q.filter((n) => ['no', 'none'].includes(r.res.get(n)));
  if (wrong.length) out.push(`틀린 문제 <b class="bad">${wrong.map(esc).join(', ')}</b>`);
  if (r.wait.length) out.push(`직접 볼 문제 ${r.wait.map(esc).join(', ')}`);
  return out.join(' · ');
}
// 학생에게 맞고 틀림을 보여 줘도 되는지: 제출했고, 선생님이 결과를 보이게 해 둔 숙제
const hwSeen = (h) => isTeacher() || (h.show && h.subs.length > 0);
function hwChanged(op, remote) {
  if (!remote && op.k === 'hwAns' && !isTeacher()) return hwPatch(op.q);
  // 이미 받은 숙제를 선생님이 고치거나 결과를 보이게 한 것이면, 풀던 숙제에서 다른 숙제로 넘어가지 않아요
  if (remote && op.k === 'hwSet' && !isTeacher() && !Hw.known.has(op.hw.id)) { toast(`숙제가 왔어요: ${op.hw.title}`, 3500); Hw.id = op.hw.id; Hw.news = true; }
  if (remote && op.k === 'hwSub' && isTeacher()) { const h = hwList().find((x) => x.id === op.id); if (h) { toast(`학생이 숙제를 냈어요: ${h.title} (${h.q.length}문제 중 ${hwScore(h).ok.length}개 맞음)`, 5000); Hw.id = h.id; Hw.news = true; } }
  renderHw();
}
// 답 하나를 쓴 뒤에는 칸을 새로 만들지 않고 달라진 글자만 고쳐요. 새로 만들면 치던 한글이 끊기고, 누르던 단추가 사라져 두 번 눌러야 해요
const HW_MARK = { ok: '○', no: '×', none: '×', wait: '?' };
const hwSubText = (h) => `${h.subs.length ? '다시 제출하기' : '제출하기'} (${h.q.filter((n) => h.ans[n] && h.ans[n].v.trim()).length}/${h.q.length})`;
function hwPatch(q) {
  const p = $('#hwPanel'), h = hwNow(); if (!p || p.hidden || !h) return;
  const sub = $('.hw-foot .pri', p); if (sub) sub.textContent = hwSubText(h);
  if (!hwSeen(h)) return;
  const inp = $$('input[data-q]', p).find((x) => x.dataset.q === q), mk = inp && $('.mk', inp.parentNode), g = C.gradeOne(h, q), sum = $('#hwSum', p);
  if (mk) { mk.className = 'mk ' + g; mk.textContent = HW_MARK[g]; inp.parentNode.className = 'hw-row ' + g; }
  if (sum) sum.innerHTML = hwSummary(h);
}
function ensureHw() {
  if (!$('#hwBtn')) $('#splitBtn').insertAdjacentHTML('beforebegin', '<button id="hwBtn" class="icon-btn" title="숙제">숙제</button>');
  if (!$('#hwPanel')) $('#boards').insertAdjacentHTML('afterbegin', '<aside id="hwPanel" hidden></aside>');
  $('#hwBtn').onclick = () => hwToggle();
  const p = $('#hwPanel');
  p.addEventListener('click', hwClick);
  p.addEventListener('input', (e) => { if (e.target.dataset.q) hwType(e.target); });
  p.addEventListener('change', (e) => {
    if (e.target.dataset.q) hwType(e.target, true);
    else if (e.target.id === 'hwPick') { Hw.id = e.target.value; renderHw(); hwGo(); }
    else if (e.target.id === 'hwWrong') { Hw.wrong = e.target.checked; renderHw(); }
  });
  p.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.dataset.q) return;
    const all = $$('input[data-q]', p), i = all.indexOf(e.target); (all[i + 1] || e.target).focus(); if (!all[i + 1]) e.target.blur();
  });
  p.addEventListener('focusin', (e) => { if (e.target.dataset.q) Hw.last = e.target.dataset.q; });
}
function hwToggle(on = !Hw.open) {
  Hw.open = on; Hw.news = false;
  document.body.classList.toggle('hw-open', on);
  renderHw();
  requestAnimationFrame(() => S.boards.forEach((b) => b.refit()));
}
function renderHw() {
  const p = $('#hwPanel'); if (!p) return;
  const list = hwList(), t = isTeacher(); Hw.known = new Set(list.map((x) => x.id));
  $('#hwBtn').hidden = !(t || list.length || S.hwMode);
  $('#hwBtn').classList.toggle('on', Hw.open); $('#hwBtn').classList.toggle('news', Hw.news && !Hw.open);
  p.hidden = !Hw.open; if (!Hw.open) return;
  const h = hwNow(), foc = document.activeElement, keep = foc && p.contains(foc) && foc.dataset.q ? { q: foc.dataset.q, v: foc.value, a: foc.selectionStart } : null, top = p.scrollTop;
  const head = `<div class="hw-head"><b>숙제</b>${S.hwMode && S.connected ? '<button data-h="class">수업으로 가기</button>' : ''}${t ? '<button data-h="new" class="pri">새로 내기</button>' : ''}<button data-h="close" title="닫기">×</button></div>`;
  if (!h) {
    p.innerHTML = head + `<p class="hw-none">${t ? '아직 낸 숙제가 없어요. 교재나 PDF를 <b>학생 노트</b>에 넣은 다음 [새로 내기]를 눌러 정답을 적어 주세요.' : '받은 숙제가 없어요. 수업할 때 쓴 기기인지, 수업 코드가 맞는지 확인해 주세요.'}</p>`;
    return;
  }
  const seen = hwSeen(h), r = seen ? hwScore(h) : null, sub = h.subs[h.subs.length - 1], first = h.subs[0];
  const rows = h.q.filter((n) => !Hw.wrong || !seen || r.res.get(n) !== 'ok').map((n) => {
    const a = h.ans[n], v = a ? a.v : '', g = seen ? r.res.get(n) : '', was = first && first.v[n] && first.v[n] !== v ? first.v[n] : '';
    const mk = !seen ? '' : t ? `<button data-h="mark" data-n="${esc(n)}" class="mk ${g}" title="눌러서 맞음·틀림 바꾸기">${HW_MARK[g]}</button>` : `<i class="mk ${g}">${HW_MARK[g]}</i>`;
    return `<div class="hw-row ${g}"><button data-h="go" data-n="${esc(n)}" class="no" title="풀이가 있는 곳으로">${esc(n)}</button>${t
      ? `<span class="av">${v ? esc(v) : '<em>답 없음</em>'}${was ? `<small>처음 답 ${esc(was)}</small>` : ''}</span><span class="kv">${h.key && h.key[n] ? esc(h.key[n]) : ''}</span>`
      : `<input data-q="${esc(n)}" value="${esc(v)}" placeholder="답" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="next" aria-label="${esc(n)}번 답">`}${mk}</div>`;
  }).join('');
  const done = h.q.filter((n) => h.ans[n] && h.ans[n].v.trim()).length;
  p.innerHTML = head
    + (list.length > 1 ? `<select id="hwPick" aria-label="숙제 고르기">${list.slice().reverse().map((x) => `<option value="${esc(x.id)}"${x === h ? ' selected' : ''}>${esc(x.title)}${x.subs.length ? ' (제출함)' : ''}</option>`).join('')}</select>` : `<h3>${esc(h.title)}</h3>`)
    + `<p class="hw-info">${h.due ? `${esc(h.due.slice(5).replace('-', '/'))}까지 · ` : ''}${sub ? `${hwDate(sub.at)} 제출` : '아직 제출 안 함'}${t && !sub ? ` · ${done}/${h.q.length} 답함` : ''}</p>`
    + (seen && sub ? `<p class="hw-sum" id="hwSum">${hwSummary(h)}</p><label class="hw-only"><input type="checkbox" id="hwWrong"${Hw.wrong ? ' checked' : ''}>틀린 것만 보기</label>` : '')
    + (!t && sub && !h.show ? '<p class="hw-sum">냈어요. 결과는 선생님이 보여 주면 나와요.</p>' : '')
    + (t ? '<div class="hw-cap"><span>번호</span><span>학생 답</span><span>정답</span><span></span></div>' : '')
    + `<div class="hw-rows">${rows || '<p class="hw-none">다 맞았어요!</p>'}</div>`
    + (t ? `<div class="hw-foot"><button data-h="show" class="${h.show ? 'on' : ''}">${h.show ? '학생에게 결과 보임' : '학생에게 결과 숨김'}</button><button data-h="edit">고치기</button><button data-h="del">지우기</button></div>`
      : `<div class="hw-foot"><div class="hw-sym">${['√', '/', '^', '-', '±', 'π', ',', '(', ')'].map((c) => `<button data-h="sym" data-c="${c}">${c}</button>`).join('')}</div><button data-h="sub" class="pri">${hwSubText(h)}</button></div>`);
  p.scrollTop = top;
  if (keep) { const i = $$('input[data-q]', p).find((x) => x.dataset.q === keep.q); if (i) { i.value = keep.v; i.focus({ preventScroll: true }); try { i.setSelectionRange(keep.a, keep.a); } catch {} } }
}
// 답을 쓰면 잠깐 뒤에 저장. 그때 보고 있던 쪽도 같이 적어 둬서, 선생님이 번호를 누르면 풀이로 바로 가요
function hwType(inp, now = false) {
  const h = hwNow(), n = inp.dataset.q, v = inp.value.trim(); if (!h || isTeacher()) return;
  clearTimeout(Hw.timers[n]);
  const put = () => {
    if ((h.ans[n] ? h.ans[n].v : '') === v) return;
    const b = S.boards.find((x) => x.nb === 's'), l = b && b.lay[b.currentIndex()];
    // 답만 고친 것이면(그 사이 새로 쓴 풀이가 없으면) 처음 풀었던 자리를 그대로 둬요
    const a = h.ans[n], stay = a && a.p && !Hw.inked; Hw.inked = false;
    doOp('s', { k: 'hwAns', id: h.id, q: n, v, p: stay ? a.p : l ? l.p.id : undefined, y: stay ? a.y : l ? Math.round(b.cam.y - l.y) : 0 }, null);
  };
  if (now) put(); else Hw.timers[n] = setTimeout(put, 700);
}
function hwFlush() { for (const i of $$('#hwPanel input[data-q]')) hwType(i, true); }
function hwGo(n) {
  const h = hwNow(); if (!h) return;
  const a = n && h.ans[n], pid = (a && a.p) || h.pages[0];
  if (n && !a && isTeacher()) return toast('아직 답을 안 썼어요');
  let b = S.boards.find((x) => x.nb === 's'); if (!b) { S.showNb = 's'; buildBoards(); b = S.boards.find((x) => x.nb === 's'); }
  const l = b && b.layOf(pid); if (!l) return;
  b.cam.y = l.y + (a ? a.y || 0 : -12 / b.cam.z); b.camChanged(); S.active = b; renderTabs(); updatePageBar();
}
function hwClick(e) {
  const bt = e.target.closest('[data-h]'); if (!bt) return;
  const h = hwNow(), n = bt.dataset.n;
  switch (bt.dataset.h) {
    case 'close': hwFlush(); hwToggle(false); break;
    case 'class': hwFlush(); Promise.resolve(saveNow()).then(() => location.reload()); break;
    case 'new': hwDialog(); break;
    case 'edit': hwDialog(h); break;
    case 'go': hwGo(n); break;
    case 'sym': {
      const i = $$('#hwPanel input[data-q]').find((x) => x.dataset.q === Hw.last) || $('#hwPanel input[data-q]'); if (!i) break;
      i.focus(); i.setRangeText(bt.dataset.c, i.selectionStart, i.selectionEnd, 'end'); hwType(i); break;
    }
    case 'mark': { const now = C.gradeOne(h, n), v = h.ans[n] ? h.ans[n].v : ''; doOp('s', { k: 'hwMark', id: h.id, q: n, ok: now !== 'ok', v }, null); break; }
    case 'show': doOp('s', { k: 'hwSet', hw: { ...hwMeta(h), show: !h.show } }, null); break;
    case 'del': confirmDlg(`'${h.title}' 숙제를 지울까요?`, '학생이 쓴 답과 채점 결과가 지워져요. 노트에 쓴 풀이는 그대로 남아요.', '지우기', () => doOp('s', { k: 'hwDel', id: h.id }, null)); break;
    case 'sub': {
      hwFlush();
      const left = h.q.filter((x) => !(h.ans[x] && h.ans[x].v.trim()));
      const go = () => { doOp('s', { k: 'hwSub', id: h.id, at: Date.now() }, null); saveNow(); toast(S.connected ? '선생님께 냈어요' : '냈어요. 이 기기에 저장해 뒀다가 다음 수업에 연결되면 선생님께 가요', 5000); };
      if (left.length) confirmDlg('이대로 낼까요?', `아직 답을 안 쓴 문제: ${left.join(', ')}`, '제출하기', go); else go();
    }
  }
}
const hwMeta = (h) => ({ id: h.id, title: h.title, due: h.due, at: h.at, pages: h.pages, q: h.q, show: h.show, key: h.key });
function hwDialog(h) {
  const pages = S.doc.nb.s.pages, b = S.boards.find((x) => x.nb === 's'), d0 = new Date();
  const nos = h ? h.pages.map((id) => pages.findIndex((x) => x.id === id) + 1).filter(Boolean) : [b ? b.currentIndex() + 1 : pages.length];
  const key = h ? h.q.map((n) => `${n}) ${(h.key && h.key[n]) || '?'}`).join('\n') : '';
  dialog(`<h3>${h ? '숙제 고치기' : '숙제 내기'}</h3>
    ${h ? '' : '<p>교재나 PDF를 <b>학생 노트</b>에 먼저 넣어 두세요. 학생은 그 쪽에 풀이를 쓰고, 답은 따로 적어요.</p>'}
    <label>제목<input type="text" id="hwT" maxlength="40" value="${esc(h ? h.title : `${d0.getMonth() + 1}/${d0.getDate()} 숙제`)}"></label>
    <label>학생 노트 몇 쪽 (전체 ${pages.length}쪽)<input type="text" id="hwP" inputmode="numeric" value="${esc(nos.join(', '))}" placeholder="예: 3-5" autocomplete="off"></label>
    <label>정답 (한 줄에 하나씩)<textarea id="hwK" rows="7" spellcheck="false" placeholder="3&#10;1/2&#10;2√3&#10;1, 3">${esc(key)}</textarea></label>
    <p>번호를 정하려면 <b>12) 3</b>처럼 써요. 직접 채점할 문제는 <b>?</b>로 적어요. 답이 여러 개면 쉼표로 이어요.</p>
    <label>언제까지 (안 정해도 돼요)<input type="date" id="hwD" value="${esc(h ? h.due : '')}"></label>
    <label class="check"><input type="checkbox" id="hwS" ${!h || h.show ? 'checked' : ''}> 제출하면 학생도 바로 맞고 틀린 것을 봐요</label>
    <div class="btns"><button type="button" id="hwOk" class="primary">${h ? '저장' : '숙제 내기'}</button><button value="no">취소</button></div>`, (f, d) => {
    $('#hwOk', f).onclick = () => {
      const items = C.parseKey($('#hwK', f).value), list = C.parseRange($('#hwP', f).value, pages.length);
      if (!items.length) { $('#hwK', f).focus(); return toast('정답을 한 줄에 하나씩 적어 주세요. 모르면 ?로 적어도 돼요'); }
      if (!$('#hwP', f).value.trim() || !list.length) { $('#hwP', f).focus(); return toast('학생 노트의 쪽 번호를 확인해 주세요 (예: 3-5)'); }
      const hw = { id: h ? h.id : C.uid(8), at: h ? h.at : Date.now(), title: $('#hwT', f).value.trim() || '숙제', due: $('#hwD', f).value, pages: list.map((i) => pages[i - 1].id), q: items.map((x) => x.n), key: Object.fromEntries(items.filter((x) => x.a).map((x) => [x.n, x.a])), show: $('#hwS', f).checked };
      d.close('x'); Hw.id = hw.id; Hw.wrong = false;
      doOp('s', { k: 'hwSet', hw }, null);
      if (!h) toast(S.connected ? `숙제를 냈어요 (${items.length}문제)` : '숙제를 만들었어요. 학생이 들어오면 전해져요', 4000);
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
// 노트에 든 사진·PDF 쪽 그림 (교재 폴더 것은 빼고)
const usedImages = () => [...new Set(['t', 's'].flatMap((nb) => S.doc.nb[nb].pages.map((p) => p.img)).filter((id) => id && !id.startsWith(MAT)))];
async function exportJSON() {
  // 이번에 아직 안 펼쳐 본 쪽의 그림은 저장소에서 꺼내 담아요
  const assets = {}; for (const id of usedImages()) { const d = S.assets[id] || await DB.get('assets', id); if (d) assets[id] = d; }
  for (const id of usedOrigs()) { const d = await Orig.dataUrl(id); if (d) assets[id] = d; }
  saveFile(new Blob([JSON.stringify({ app: 'yjnote', v: 1, room: S.room, doc: S.doc, assets })], { type: 'application/json' }), `${S.room}-수업노트.json`);
}
function importJSON() {
  const inp = $('#jsonIn'); inp.value = '';
  inp.onchange = async () => {
    try {
      const data = JSON.parse(await inp.files[0].text());
      if (data.app !== 'yjnote' || !C.validDoc(data.doc)) throw new Error('이 앱의 수업 파일이 아니에요');
      for (const [id, d] of Object.entries(data.assets || {})) { const o = Orig.ok(id) && Orig.parse(String(d)); if (o) Orig.put(id, o); else addAsset(id, d); }
      await keepOld(S.doc, S.docAt, '불러오기 전');   // 파일을 잘못 골라도 메뉴의 '바뀌기 전 노트'로 돌아올 수 있게
      data.doc.hist = C.mergeHist(data.doc.hist, S.doc.hist);
      adoptDoc(data.doc); Net.sendState();
      toast('수업 파일을 불러왔어요');
    } catch (err) { toast('불러오지 못했어요: ' + koErr(err, '이 앱의 수업 파일이 아니거나 깨진 파일이에요')); }
  };
  inp.click();
}

// ---------------- 기기를 바꿔 수업을 열 때 노트 맞추기 ----------------
// 어제는 태블릿으로, 오늘은 PC로 방을 열면 두 기기의 노트가 달라요. doc.hist에는 이 노트를 고친 수업들의 표시가
// 차례로 들어 있어서, 어느 쪽이 더 이어진 노트인지 알 수 있어요
function stamp() {
  if (S.role !== 't' || !S.sess) return;
  const h = S.doc.hist || (S.doc.hist = []);
  if (h[h.length - 1] !== S.sess) S.doc.hist = C.mergeHist(h.filter((x) => x !== S.sess), [S.sess]);
}
// 방을 연 기기의 노트를 통째로 바꿈
function adoptDoc(doc) {
  const acks = Object.assign({}, doc.acks);
  for (const [k, v] of Object.entries(S.doc.acks || {})) acks[k] = Math.max(acks[k] || 0, v);
  S.doc = doc; S.doc.acks = acks; S.docAt = Date.now(); S.fresh = false; stamp();
  S.undo = []; S.redo = []; updateUndo(); clearSel();
  pathCache.clear(); boxCache.clear();
  for (const b of S.boards) b.relayout();
  Sync.docChanged(); saveNow(); updatePageBar(); renderHw();
}
// 처음 쓰는 기기에서 먼저 쓴 것(mine)을 받은 노트(doc)에 얹음
function graft(doc, mine) {
  for (const nb of ['t', 's']) for (const p of mine.nb[nb].pages) {
    const q = C.findPage(doc, nb, p.id);
    if (!q) doc.nb[nb].pages.push(p); else for (const x of p.strokes) if (!q.strokes.some((y) => y.id === x.id)) q.strokes.push(x);
  }
  for (const k of ['hw', 'hard']) if (Array.isArray(mine[k]) && mine[k].length) doc[k] = [...(doc[k] || []), ...mine[k].filter((x) => !(doc[k] || []).some((y) => y.id === x.id))];
}
// 고르지 않은 노트를 이 기기에 따로 남김 (최근 5개)
async function keepOld(doc, at, from) {
  if (!C.docWeight(doc)) return;
  const k = `old:${S.room}:${Date.now()}${C.uid(3)}`;
  await DB.put('docs', k, { doc: C.clone(doc), at });
  const list = [{ k, at, from, n: C.marks(doc).size }, ...LS.get('old:' + S.room, [])];
  for (const x of list.splice(5)) DB.del('docs', x.k);
  LS.set('old:' + S.room, list);
}
const whenText = (t) => (t ? new Date(t).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '날짜 모름');
const inkCount = (doc) => ['t', 's'].reduce((n, nb) => n + doc.nb[nb].pages.reduce((k, p) => k + p.strokes.length, 0), 0);
function oldNotesDialog() {
  const list = LS.get('old:' + S.room, []);
  dialog(`<h3>바뀌기 전 노트</h3><p>되살리면 지금 노트는 여기에 따로 남겨 둬요. 함께 수업 중인 기기에도 같이 바뀌어요.</p>
    <div class="btns">${list.map((x, i) => `<button value="${i}">${esc(whenText(x.at))} · ${esc(x.from)} 노트</button>`).join('')}<button value="x" class="primary">닫기</button></div>`, (f, d) => {
    d.onclose = async () => {
      d.onclose = null;
      const x = list[parseInt(d.returnValue, 10)]; if (!x) return;
      const got = await DB.get('docs', x.k);
      if (!got || !C.validDoc(got.doc)) return toast('그 노트를 찾지 못했어요');
      await keepOld(S.doc, S.docAt, '되살리기 전');
      got.doc.hist = C.mergeHist(got.doc.hist, S.doc.hist);
      adoptDoc(got.doc); Net.sendState(); toast('그 노트로 되살렸어요');
    };
  });
}

// ---------------- 메뉴 / 대화상자 ----------------
function menuPop(anchor) {
  const b = S.active, edit = b && canPage(b.nb);
  openPop(anchor, `<div class="menu">
    ${S.role === 't' ? '<button data-m="invite">학생 초대 링크</button><button data-m="second">내 태블릿 연결 (필기용 보조 화면)</button>' : ''}
    ${S.role === 's' && !S.second ? '<button data-m="pen">내 태블릿 연결 (필기용 보조 화면)</button>' : ''}
    <button data-m="books">교재 펼치기</button>
    <button data-m="fit">화면에 맞추기</button>${S.split ? '<button data-m="order">두 노트 자리 바꾸기</button>' : ''}
    ${edit ? `<button data-m="bg">이 페이지 배경 바꾸기</button><button data-m="delpage">이 페이지 지우기</button>` : ''}
    <hr><button data-m="png">이 페이지 그림(PNG)으로 저장</button><button data-m="pdf">이 노트 전체 PDF로 저장</button>
    <button data-m="json">수업 파일 백업(.json)</button>${S.role === 't' ? '<button data-m="load">수업 파일 불러오기</button>' : ''}${S.role === 't' && LS.get('old:' + S.room, []).length ? '<button data-m="old">바뀌기 전 노트</button>' : ''}
    <hr><button data-m="settings">펜·연결 설정</button><button data-m="help">사용법</button><button data-m="leave">수업 나가기</button></div>`, (pop) => {
    pop.onclick = (e) => {
      const m = e.target.dataset.m; if (!m) return;
      closePop();
      ({
        invite: inviteDialog, second: secondScreenDialog, pen: penScreenDialog, old: oldNotesDialog, books: materialsDialog, order: flipOrder, fit: () => { const i = b.currentIndex(); b.fit(); b.goPage(i); }, delpage: deletePage,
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
function bindDialog() {
  const d = $('#dlg'), f = $('#dlgForm');
  // 창을 닫자마자 다음 창을 띄우면, 앞 창의 '닫힘' 알림이 늦게 와서 새 창이 취소된 것으로 돼요
  d.addEventListener('close', (e) => { if (d.open) e.stopImmediatePropagation(); }, true);
  // 엔터는 첫 단추를 눌러요. 첫 단추가 '취소'·'닫기'뿐인 창에서는 적던 것이 사라지지 않게 막아요
  f.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    const first = $$('button', f).find((b) => b.type !== 'button');
    if (first && !first.classList.contains('primary')) { e.preventDefault(); e.target.blur(); }
  });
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
// 내 다른 기기로 보낼 링크와 QR
async function linkDialog(title, html, url, shareTitle) {
  dialog(`<h3>${title}</h3>${html}<div class="linkbox" id="lnk">${esc(url)}</div><div class="qr" id="qrBox"></div>
    <div class="btns"><button type="button" id="cpBtn" class="primary">링크 복사</button>${navigator.share ? '<button type="button" id="shBtn">보내기</button>' : ''}<button value="x">닫기</button></div>`, (f) => {
    $('#cpBtn', f).onclick = async () => {
      try { await navigator.clipboard.writeText(url); toast('링크를 복사했어요. 다른 기기로 보내서 열어 주세요'); }
      catch { const r = document.createRange(); r.selectNodeContents($('#lnk', f)); getSelection().removeAllRanges(); getSelection().addRange(r); toast('길게 눌러 복사해 주세요'); }
    };
    const sh = $('#shBtn', f);
    if (sh) sh.onclick = () => navigator.share({ title: shareTitle, url }).catch(() => {});
  });
  const box = $('#qrBox');   // 그사이 다른 창으로 바뀌어도 이 창의 QR이 거기 뜨지 않게
  try {
    if (!window.qrcode) await loadScript('vendor/qrcode.js');
    const q = window.qrcode(0, 'M'); q.addData(url); q.make();
    if (box) box.innerHTML = q.createImgTag(4, 8);
  } catch {}
}
const closeBtn = '<div class="btns"><button value="x" class="primary">닫기</button></div>';
function secondScreenDialog() {
  const link = studentLink();
  const how = `<p>이 기기는 그대로 두고, 태블릿에서는 필기만 해요. 카메라와 마이크는 지금 이 기기 것을 써요.</p><p><b>앱으로 열 때</b> 태블릿 앱에서 <b>선생님 보조 화면</b>을 고르고 코드 <b>${esc(S.room)}</b>를 넣어요. 처음 한 번은 이 기기에서 허락해 주세요.</p>`;
  if (!link) { dialog(`<h3>내 태블릿 연결</h3>${how}${closeBtn}`); return; }
  linkDialog('내 태블릿 연결', `${how}<p><b>크롬으로 열 때</b> 태블릿 카메라로 아래 QR을 찍어요. <b>선생님 전용 링크</b>라서 학생에게 보내면 안 돼요.</p>`, link + '&view=' + encodeURIComponent(viewerKey()), '화상과외 노트 보조 화면');
}
// 학생: PC로 수업을 보고 태블릿으로 필기
function penScreenDialog() {
  const link = studentLink();
  const how = `<p>이 기기는 그대로 두고, 태블릿에서는 필기만 해요. 카메라와 마이크는 지금 이 기기 것을 써요.</p><p><b>앱으로 열 때</b> 태블릿 앱에서 <b>학생 보조 화면</b>을 고르고, 이름은 똑같이 <b>${esc(S.name)}</b>, 코드는 <b>${esc(S.room)}</b>를 넣어요.</p>`;
  if (!link) { dialog(`<h3>내 태블릿 연결</h3>${how}${closeBtn}`); return; }
  // 이름은 # 뒤에 넣어서 인터넷 서버로 보내지 않아요
  linkDialog('내 태블릿 연결', `${how}<p><b>크롬으로 열 때</b> 태블릿 카메라로 아래 QR을 찍어요.</p>`, link + '#pen=' + encodeURIComponent(S.name), '화상과외 노트 필기용');
}
async function inviteDialog() {
  const link = studentLink();
  if (!link) {
    dialog(`<h3>학생 초대</h3><p>학생에게 수업 링크와 코드 <b>${esc(S.room)}</b>를 알려 주세요. 앱 안에서는 링크 주소를 알 수 없어서, config.js의 publicUrl에 수업 링크를 넣으면 여기에 바로 떠요.</p><div class="btns"><button value="x" class="primary">닫기</button></div>`);
    return;
  }
  dialog(`<h3>학생 초대</h3><p>학생이 이 링크를 열고 이름만 넣으면 들어와요. 수업 코드는 <b>${esc(S.room)}</b>예요. 처음 들어오는 학생은 선생님이 한 번 확인하고 들여보내요. 학생이 PC와 태블릿을 함께 쓰려면 PC로 들어온 뒤 메뉴(⋯)의 <b>내 태블릿 연결</b>을 누르면 돼요.</p>
    <div class="linkbox" id="lnk">${esc(link)}</div><div class="qr" id="qrBox"></div>
    <div class="btns"><button type="button" id="cpBtn" class="primary">링크 복사</button>${navigator.share ? '<button type="button" id="shBtn">보내기</button>' : ''}<button type="button" id="myPad">내 태블릿 연결</button><button value="x">닫기</button></div>`, (f) => {
    $('#cpBtn', f).onclick = async () => {
      try { await navigator.clipboard.writeText(link); toast('링크를 복사했어요'); }
      catch { const r = document.createRange(); r.selectNodeContents($('#lnk', f)); getSelection().removeAllRanges(); getSelection().addRange(r); toast('길게 눌러 복사해 주세요'); }
    };
    $('#myPad', f).onclick = secondScreenDialog;
    const sh = $('#shBtn', f);
    if (sh) sh.onclick = () => navigator.share({ title: '여백', text: `수업 코드 ${S.room}`, url: link }).catch(() => {});
  });
  const box = $('#qrBox');   // 그사이 다른 창으로 바뀌어도 이 창의 QR이 거기 뜨지 않게
  try {
    if (!window.qrcode) await loadScript('vendor/qrcode.js');
    const q = window.qrcode(0, 'M'); q.addData(link); q.make();
    if (box) box.innerHTML = q.createImgTag(5, 8);
  } catch {}
}
function helpDialog() {
  dialog(`<h3>사용법</h3><div class="help">
    <p><b>펜 고르기</b> 펜을 한 번 더 누르면 만년필·볼펜·붓펜과 굵기를 고를 수 있어요.</p>
    <p><b>도형·곡선</b> 직선, 화살표, 원, 타원, 삼각형, 사각형, 오각형, 육각형, 꺾은선, 포물선, 곡선을 그리고 펜을 떼지 않은 채 잠깐 멈추면 반듯해져요. 그대로 끌면 크기와 방향이 바뀌고, 선은 끝이 펜을 따라와요. 되돌리기를 누르면 지워져요.</p>
    <p><b>문질러 지우기</b> 설정에서 켜면, 펜으로 글씨 위를 여러 번 왔다 갔다 문질러 지울 수 있어요. 처음에는 꺼져 있어요.</p>
    <p><b>나란히 보기</b> 두 노트 사이 경계선을 끌면 크기가 바뀌어요. 두 번 누르면 다시 반반이 돼요. 위의 ⇄를 누르면 두 노트의 자리가 바뀌어요 (휴대폰은 ⋯ 메뉴).</p>
    <p><b>전체화면</b> 오른쪽 위 네모를 누르면 노트가 화면에 꽉 차고, 아래쪽 단추가 사라져서 쓰다가 눌리지 않아요. 쪽 넘김은 도구 막대로 옮겨 가요.</p>
    <p><b>직전 도구</b> 화면 아래 동그란 버튼을 누르면 바로 전 도구(펜 ↔ 지우개 등)로 바뀌어요. 키보드는 X예요.</p>
    <p><b>실행 취소</b> 도구 막대의 화살표 버튼을 눌러요. 키보드는 Ctrl+Z예요. 손가락 탭으로는 취소되지 않아요.</p>
    <p><b>화면 이동</b> 두 손가락으로 끌고 벌려요. PC는 휠, Ctrl+휠로 확대해요.</p>
    <p><b>S펜·애플펜슬</b> 펜을 쓰면 손가락은 화면 이동만 해요. S펜 버튼을 누른 채 쓰면 지워져요.</p>
    <p><b>질문하기</b> 학생이 질문하기를 누르면 선생님 노트 위에 보라색으로 쓸 수 있어요. 선생님은 위의 '학생 질문 중 · 끄기'로 끌 수 있어요.</p>
    <p><b>카메라 고르기</b> PC에서는 영상 창의 '전환'을 누르면 카메라 목록이 나와요. 휴대폰·태블릿에서는 앞/뒤 카메라가 바뀌어요.</p>
    <p><b>선생님 기기 둘</b> PC에서 '선생님으로 시작'으로 방을 열고, 태블릿에서는 '선생님 보조 화면'으로 들어가 필기해요. PC 메뉴(⋯)의 '내 태블릿 연결'에 QR이 있어요.</p>
    <p><b>학생 기기 둘</b> PC에서 '학생으로 참여'로 들어오고, 태블릿에서는 '학생 보조 화면'으로 같은 이름을 넣어 들어와요. PC 메뉴(⋯)의 '내 태블릿 연결'에 QR이 있어요. 태블릿은 카메라·마이크·소리가 꺼져 있고, 버튼을 누르면 켜져요.</p>
    <p><b>여러 학생</b> 같은 수업 코드로 함께 들어올 수 있어요. 학생 노트 한 권을 같이 써요. 작은 영상을 누르면 크게 보여요.</p>
    <p><b>함께 보기</b> 선생님이든 학생이든, 어느 기기에서 노트·쪽을 넘기거나 화면을 움직이고 확대·축소하면 모든 기기가 같이 움직여요. 쓰는 중인 기기는 펜을 뗀 뒤에 따라와요.</p>
    <p><b>숙제</b> 선생님이 교재를 학생 노트에 넣고, 위쪽 숙제 버튼의 '새로 내기'에서 정답을 적어요. 학생은 수업이 없을 때 첫 화면의 '숙제 하기'로 들어와 풀고 제출해요. 다음에 선생님과 이어질 때 풀이와 답이 넘어와요.</p>
    ${S.role === 's' ? '' : '<p><b>어려움 체크</b> 네모 체크 도구를 고르고 문제 옆을 누르면 학생이 어려워한 정도를 적어 둘 수 있어요. 누를 때마다 조금(✓) → 어려움(✓✓) → 많이(✓✓✓) → 지움이에요. \'모아 보기\'를 누르면 어려워한 문제만 골라 볼 수 있어요. 학생 화면과 PDF에는 안 나와요.</p>'}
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
    <label class="check"><input type="checkbox" id="optScratch" ${S.opt.scratchOn === true ? 'checked' : ''}> 펜으로 여러 번 문지르면 지우기</label>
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
      S.opt.scratchOn = $('#optScratch', f).checked; S.opt.swap = $('#optSwap', f).checked; S.opt.swapSide = $('#optSwapR', f).checked ? 'right' : 'left';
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
  facing: 'user', camOn: true, micOn: true, sharing: null, ready: null, picking: false, opening: {},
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
  // 지금 이어진 통화마다 내 소리·영상을 보내는 곳 (선생님은 학생 기기 수만큼 있어요)
  senders(kind) {
    const calls = S.role === 't' ? Net.ready().map((c) => c._call) : [Net.call];
    return calls.map((call) => this.senderOf(call, kind)).filter(Boolean);
  },
  senderOf(call, kind) {
    const pc = call && call.peerConnection; if (!pc) return null;
    const ss = pc.getSenders();
    return ss.find((s) => s.track && s.track.kind === kind) || ss.find((s) => !s.track) || null;
  },
  // 필기만 하는 둘째 기기: 카메라·마이크를 끄고 빈 화면·무음을 보냄. 버튼을 누르면 그때 켜요
  async quiet() {
    this.camOn = false; this.micOn = false;
    for (const t of [this.camTrack, this.micTrack]) if (t) t.stop();
    this.camTrack = null; this.micTrack = null;
    const st = new MediaStream(); st.addTrack(this.dummyVideo());
    const a = this.dummyA || this.dummyAudio(); if (a) st.addTrack(a);
    this.stream = st; $('#localV').srcObject = st; this.ui();
    return st;
  },
  async replaceVideo(track) {
    if (!track) return;
    const old = this.stream.getVideoTracks()[0];
    if (old === track) return;
    if (old) this.stream.removeTrack(old);
    this.stream.addTrack(track);
    await Promise.all(this.senders('video').map((sd) => sd.replaceTrack(track).catch(() => {})));
    $('#localV').srcObject = this.stream;
  },
  // 켜지는 데 몇 초 걸리는 사이 또 누르면 둘이 켜져서, 하나는 꺼도 계속 켜져 있어요. 먼저 누른 것만 해요
  async once(kind, fn) { if (this.opening[kind]) return; this.opening[kind] = true; try { await fn(); } finally { this.opening[kind] = false; } },
  toggleMic() { return this.once('mic', () => this.switchMic()); },
  toggleCam() { return this.once('cam', () => this.switchCam()); },
  flip() { return this.once('cam', () => this.switchFacing()); },
  async switchMic() {
    if (!this.micTrack || this.micTrack.readyState === 'ended') {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        this.micTrack = this.watchTrack(s.getAudioTracks()[0]);
        await Promise.all(this.senders('audio').map((sd) => sd.replaceTrack(this.micTrack).catch(() => {})));
        const o = this.stream.getAudioTracks()[0]; if (o) this.stream.removeTrack(o);
        this.stream.addTrack(this.micTrack); this.micOn = true;
        if (S.second) toast('다른 기기가 가까이 있으면 소리가 울릴 수 있어요. 울리면 한쪽 마이크를 꺼 주세요', 5000);
      } catch { return toast('마이크 권한이 없어요'); }
    } else { this.micOn = !this.micOn; this.micTrack.enabled = this.micOn; }
    this.ui(); Net.send({ t: 'media', mic: this.micOn, cam: this.camOn }, true);
  },
  async switchCam() {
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
  async switchFacing() {
    const facing = this.facing === 'user' ? 'environment' : 'user';
    const old = this.camTrack;
    // 새 카메라를 먼저 켜 보고, 되면 예전 카메라를 끔 (일부 폰은 동시에 못 켜서 실패하면 끄고 다시 시도)
    const get = () => navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: facing }, width: { ideal: 1280 }, height: { ideal: 720 } } })
      .catch(() => navigator.mediaDevices.getUserMedia({ video: { facingMode: facing } }));
    let s = await get().catch(() => null);
    if (!s && old) { old.stop(); s = await get().catch(() => null); }
    if (!s) {
      toast('카메라를 바꾸지 못했어요');
      if (old && old.readyState === 'ended') { this.camTrack = null; this.camOn = false; await this.switchCam(); }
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
  // 소리까지 재생. 브라우저가 막으면 소리 없이 틀고 [소리 켜기]를 보여 줌
  playLoud(v) {
    const p = v.play();
    if (p && p.catch) p.catch((e) => {
      if (!e || e.name !== 'NotAllowedError') return;
      v.muted = true; v.play().catch(() => {}); $('#unmuteBtn').hidden = false;
    });
  },
  // 학생·보조 화면: 상대 영상 하나
  setRemote(stream) {
    const v = $('#remoteV');
    $('#remoteEmpty').hidden = true;
    // 보조 화면과 필기용 둘째 기기는 소리를 꺼 둬요 (옆 기기와 소리가 울리지 않게)
    if (S.role === 'v' || S.second) {
      if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
      v.muted = !S.vSound; $('#unmuteBtn').hidden = S.vSound;
      return;
    }
    // PeerJS는 소리·영상 트랙마다 같은 스트림으로 두 번 알려 줘요. 다시 넣으면 재생이 끊겨서 막아요
    if (v.srcObject === stream) return;
    v.srcObject = stream; v.muted = false;
    this.playLoud(v);
  },
  clearRemote(text = '상대를 기다리는 중') {
    $('#remoteV').srcObject = null; $('#unmuteBtn').hidden = true;
    $('#remoteEmpty').hidden = false; $('#remoteEmpty').textContent = text;
  },
  // 선생님: 고른 학생은 크게, 나머지 학생은 아래 작은 칸에. 소리는 모두 나요
  renderPeers() {
    const f = Net.conn, on = Net.ready(), v = $('#remoteV'), st = (f && f._stream) || null;
    if (v.srcObject !== st) {
      v.srcObject = st;
      if (st) { v.muted = false; this.playLoud(v); }
    }
    $('#remoteEmpty').hidden = !!st;
    if (!st) $('#remoteEmpty').textContent = f ? (f._hadCall ? '영상 다시 연결 중' : '영상 연결 중') : Net.met ? '학생 연결이 끊겼어요' : '상대를 기다리는 중';
    const off = (c) => `${c._media && !c._media.mic ? ' · 마이크 꺼짐' : ''}${c._media && !c._media.cam ? ' · 카메라 꺼짐' : ''}`;
    $('#vTitle').textContent = f ? f._name + off(f) : '학생 영상';
    const box = $('#vTiles'), want = on.filter((c) => c !== f && c._stream);
    for (const el of [...box.children]) if (!want.includes(el._c)) { $('video', el).srcObject = null; el._c._tile = null; el.remove(); }
    for (const c of want) {
      let el = c._tile;
      if (!el) {
        el = c._tile = document.createElement('button'); el.type = 'button'; el._c = c;
        el.innerHTML = '<video autoplay playsinline></video><span></span>';
        el.onclick = () => Net.pickFocus(c);
        box.appendChild(el);
      }
      const tv = $('video', el);
      if (tv.srcObject !== c._stream) { tv.srcObject = c._stream; this.playLoud(tv); }
      el.className = 'v-tile' + (Net.shows(c) ? '' : ' sound-only');   // 카메라를 끈 필기용 기기는 칸을 안 보여 줘요
      el.title = `${c._name} 크게 보기`;
      $('span', el).textContent = c._name + off(c);
    }
    box.className = want.some((c) => Net.shows(c)) ? '' : 'none';
    if (this.remote !== st) { this.remote = st; if (st) Net.relayAll(); else Net.unrelayAll(); }
    Net.fan(Net.focusInfo());
  },
};
function foldVideo(on) { $('#video').classList.toggle('fold', on); $('#vFold').textContent = on ? '+' : '–'; clampVideo(); }
function bindVideo() {
  $('#micBtn').onclick = () => V.toggleMic();
  $('#camBtn').onclick = () => V.toggleCam();
  $('#flipBtn').onclick = (e) => (CAM_LIST ? camPop(e.currentTarget) : V.flip());
  if (CAM_LIST) { $('#flipBtn').textContent = '전환 ▾'; $('#flipBtn').title = '카메라 고르기'; }
  $('#shareBtn').onclick = () => V.share();
  $('#unmuteBtn').onclick = () => {
    S.vSound = true; $('#unmuteBtn').hidden = true;
    for (const v of $$('#remoteV, #vTiles video')) if (v.srcObject) { v.muted = false; v.play().catch(() => {}); }
  };
  // 화면 공유처럼 옆으로 긴 영상은 양옆이 잘리지 않게 다 보여 줘요
  const rv = $('#remoteV'); rv.addEventListener('resize', () => { rv.style.objectFit = rv.videoWidth > rv.videoHeight * 1.5 ? 'contain' : ''; });
  $('#vFold').onclick = () => foldVideo(!$('#video').classList.contains('fold'));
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
// 선생님이 방장(고정 id)이고, 학생 기기들과 선생님의 보조 화면이 방장에게 이어져요. 방장의 노트가 기준이에요.
// 학생과 보조 화면은 보내는 필기에 번호를 붙여 두고, 방장이 받았다고 알려 줄 때까지 보관했다가
// 끊겼다 다시 이어지면 다시 보내요. 방장은 받은 필기를 보낸 기기만 빼고 모두에게 넘겨 줘요.
const FAN = new Set(['op', 'live', 'liveEnd', 'laser', 'asset']);
const MAX_STUDENTS = 8, MAX_VIEWERS = 3;
const Net = {
  peer: null, conn: null, call: null, q: [], closed: false, stopped: false,   // 선생님의 conn·call은 크게 보는 학생 것이에요
  log: [], seq: 0,                       // 학생·보조 화면: 아직 확인 못 받은 필기
  kept: {},                              // 선생님: 기기마다 이 기기에 저장까지 끝난 필기 번호
  base: 0,                               // 학생·보조 화면: 이 기기에 저장돼 있던 마지막 번호
  cands: new Map(), admitQ: [], admitting: null, // 선생님: 들여보낼지 묻는 중인 연결
  studs: new Set(), focusDev: '', met: false,    // 선생님: 들어온 학생 기기들, 크게 보기로 한 기기
  taken: 0, asked: false,                // 선생님: 수업 코드가 다른 기기에서 열려 있던 횟수, 보조 화면으로 들어갈지 물어봤는지
  donors: new Set(),                     // 선생님: 이번에 노트를 맞춘 학생 기기들
  viewers: new Set(),                    // 선생님: 보조 화면 연결들
  hb: 0, wd: 0, retryT: 0, openT: 0, lastReconnect: 0, calling: false, callAt: 0,
  opts() {
    const ice = (CFG.iceServers || []).slice();
    const turn = LS.get('turn', null);
    if (turn && turn.urls && /^turns?:/i.test(turn.urls)) ice.push({ urls: turn.urls, username: turn.username, credential: turn.credential });
    const sig = CFG.signal || {};
    return { host: sig.host, port: sig.port, path: sig.path || '/', secure: sig.secure !== false, key: sig.key || 'peerjs', debug: 1, config: { iceServers: ice, sdpSemantics: 'unified-plan' } };
  },
  hostId() { return CFG.prefix + S.room + '-t'; },
  status(text, cls) {
    if (S.hwMode) { if (S.connected || cls === 'ok') { text = '선생님과 이어졌어요'; cls = 'ok'; } else { text = '숙제 중 · 이 기기에 저장돼요'; cls = ''; } }
    $('#connText').textContent = text; $('#connDot').className = cls || ''; $('#connText').title = text;
    // 휴대폰에서는 위쪽 글자가 안 보여서(점만 보임), 학생에게는 영상 칸에도 상태를 보여 줘요
    if (S.role === 's' && !S.connected) $('#remoteEmpty').textContent = text;
  },
  // ----- 선생님: 들어온 학생 기기들 -----
  ready() { return [...this.studs].filter((c) => c._ready && c.open); },
  names() { return [...new Set(this.ready().map((c) => c._name || '학생'))]; },
  shows(c) { return !c._second || !!(c._media && c._media.cam); },
  focusInfo() { const f = this.conn, m = (f && f._media) || {}; return { t: 'media', who: 's', name: (f && f._name) || '', mic: m.mic !== false, cam: m.cam !== false }; },
  pickFocus(c) { this.focusDev = c._dev; this.syncStuds(); },
  // 학생이 들어오거나 나가거나 영상이 바뀔 때마다 화면과 상태 글을 맞춤
  syncStuds() {
    const on = this.ready(), names = this.names();
    S.connected = on.length > 0; S.peerName = names.join(', ');
    const f = on.find((c) => c._dev === this.focusDev && this.shows(c)) || on.find((c) => c === this.conn && this.shows(c)) || on.find((c) => this.shows(c)) || on[0] || null;
    if (f && !this.focusDev && this.shows(f)) this.focusDev = f._dev;
    this.conn = f; this.call = f ? f._call : null;
    if (on.length) this.status(`학생 연결됨 · ${names.join(', ')}${on.length > names.length ? ` (기기 ${on.length}대)` : ''}`, 'ok');
    else this.status(`학생 기다리는 중 · 코드 ${S.room}`, 'wait');
    V.renderPeers();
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
      if (S.role === 't') { const waited = this.taken; this.taken = 0; this.asked = false; if (waited) takeOver(); if ($('#takenDlg')) $('#dlg').close('x'); if (!this.ready().length) this.status(`학생 기다리는 중 · 코드 ${S.room}`, 'wait'); }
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
    else if (S.role === 't') { if (V.remote) this.relayAll(); }   // 보조 화면으로 가던 학생 영상이 끊겼으면 다시
    // 필기는 이어졌는데 영상 통화가 빠져 있으면(연결 서버가 잠깐 끊긴 사이 등) 학생 쪽에서 다시 걸어요
    else if (S.role === 's' && S.connected && (!this.call || (!this.call.open && Date.now() - this.callAt > 20000))) this.startCall();
  },
  onError(err, p) {
    if (this.peer !== p) return;
    const t = err && err.type;
    if (t === 'peer-unavailable') {
      if (S.role === 't') return;   // 막 나간 학생·보조 화면에 보내려던 것. 선생님 화면의 상태 글은 그대로 둬요
      if (this.liveConn()) return;   // 필기는 이어져 있고 영상 통화만 실패한 것. watch가 다시 걸어요
      if (this.conn && !this.conn.open) { const c = this.conn; this.conn = null; try { c.close(); } catch {} }
      this.status('선생님이 아직 수업방을 열지 않았어요. 기다리는 중', 'wait'); this.retry(3000);
    } else if (t === 'unavailable-id') {
      if (this.ready().length || this.viewers.size) return;   // 인터넷이 잠깐 끊긴 사이 기다리던 다른 기기가 코드를 가져감. 하던 수업은 그대로 이어가요
      this.peer = null;   // 먼저 비워 둬야 아래 안내가 '다시 연결하는 중'으로 바로 덮이지 않아요 (새 접속은 watch가 5초마다 시도)
      this.status('이 수업 코드가 다른 창이나 기기에서 열려 있어요. 그쪽을 닫거나, 이 기기는 선생님 보조 화면으로 들어와 주세요', 'bad');
      try { p.destroy(); } catch {}
      // 새로고침 직후에는 잠깐 이럴 수 있어서, 10초쯤 계속 그럴 때만 물어봐요
      if (++this.taken >= 3 && !this.asked && !$('#dlg').open) { this.asked = true; takenDialog(); }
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
      if (S.role === 't' ? !(this.cands.has(c) || this.viewers.has(c) || this.studs.has(c)) : c !== this.conn) return;
      c._last = Date.now();
      let m = null;
      try { m = c._reas.push(d); } catch (err) { console.warn('알 수 없는 메시지', err); }
      if (!m) return;
      if (this.cands.has(c)) return this.candMessage(c, m);
      try { if (this.viewers.has(c)) this.viewerMessage(c, m); else onMessage(m, c); } catch (err) { console.error('메시지 처리 오류', m.t, err); }
    });
    c.on('close', () => this.dropped(c));
    c.on('error', () => this.dropped(c));
  },
  opened(c) {
    c._last = Date.now();
    const dc = c.dataChannel;
    if (dc) { dc.bufferedAmountLowThreshold = 64 * 1024; dc.onbufferedamountlow = () => { if (S.role === 't') this.pumpV(c); else if (c === this.conn) this.pump(); }; }
    if (S.role === 's' && c === this.conn) {
      clearTimeout(this.openT);
      this.status('선생님이 확인하는 중', 'wait');
      haveImages().then((has) => { if (this.conn === c) this.raw({ t: 'hello', role: 's', ver: 2, sync: 1, second: S.second ? 1 : 0, pc: CAM_LIST ? 1 : 0, name: S.name, dev: S.dev, w: C.docWeight(S.doc), seq: this.seq, has }); });
    }
    if (S.role === 'v' && c === this.conn) {
      clearTimeout(this.openT);
      this.status('수업을 연 기기에서 허락하기를 기다리는 중', 'wait');
      haveImages().then((has) => { if (this.conn === c) this.raw({ t: 'hello', role: 'v', ver: 2, sync: 1, name: S.name, dev: S.dev, key: S.vkey || '', w: C.docWeight(S.doc), at: S.docAt, hist: S.doc.hist || [], has }); });
    }
  },
  beat() {
    const now = Date.now();
    const all = [...this.cands.keys(), ...this.viewers, ...this.studs];
    if (S.role !== 't' && this.conn) all.push(this.conn);
    for (const c of all) {
      if (!c.open) continue;
      // 들어온 기기에는 앞서 보낸 노트 뒤에 줄을 세워 보내요. 앞질러 가면 그 노트에 아직 없는 필기까지 지워 버려서 글씨가 예전으로 돌아가요.
      // 저장이 끝난 필기만 받았다고 알려요 (저장 전에 이 기기가 꺼져도 학생 기기가 다시 보낼 수 있게)
      if (this.studs.has(c) || this.viewers.has(c)) { if (!c._q.length) this.vsend(c, { t: 'ping', ack: this.kept[c._ack] || 0 }); }
      else this.sendTo(c, { t: 'ping' });
      if (now - (c._last || now) > 15000) this.dropped(c);
    }
  },
  dropped(c) {
    if (this.viewers.has(c)) {
      this.cutViewer(c);
      toast('보조 화면 연결이 끊겼어요');
      return;
    }
    if (this.studs.has(c)) { this.leave(c); return; }
    if (this.cands.has(c)) {
      this.cands.delete(c); this.admitQ = this.admitQ.filter((x) => x.c !== c);
      try { c.close(); } catch {}
      return;
    }
    if (this.conn !== c) return;
    this.conn = null; S.connected = false; this.q = [];
    try { c.close(); } catch {}
    if (this.call) { const call = this.call; this.call = null; try { call.close(); } catch {} }
    V.clearRemote('다시 연결하는 중');
    for (const b of S.boards) { b.live.clear(); b.dirty = true; }
    Sync.clear();
    if (!this.stopped) { this.status('연결이 끊겨 다시 연결하는 중', 'bad'); this.retry(2000); }
  },
  // 선생님: 학생 기기 하나가 나감. 다른 학생과의 수업은 그대로 이어져요
  leave(c, quiet = false) {
    const was = c._ready;
    this.studs.delete(c); c._ready = false;
    if (c._call) { const call = c._call; c._call = null; c._stream = null; try { call.close(); } catch {} }
    clearTimeout(c._resync);
    if (!quiet) { try { c.close(); } catch {} }
    this.syncStuds();
    if (!S.connected) for (const b of S.boards) { b.live.clear(); b.dirty = true; }
    if (c._ask) { c._ask = false; this.askChanged(); }
    if (quiet || !was) return;
    if (S.connected) toast(this.names().includes(c._name) ? `${c._name} 님의 기기 하나가 나갔어요` : `${c._name} 님이 나갔어요`);
    this.fan({ t: 'peer', on: S.connected, name: S.peerName, left: c._name });
  },
  // ----- 선생님: 들여보내기 -----
  candMessage(c, m) {
    if (m.t !== 'hello' || this.cands.get(c)) return;
    const name = String(m.name || '').trim().slice(0, 20) || (m.role === 'v' ? '보조 화면' : '학생');
    m.name = name;
    this.cands.set(c, m);
    if (m.role === 'v') {
      const key = LS.get('vkey:' + S.room, ''), devs = LS.get('vdev:' + S.room, []);
      if ((key && m.key === key) || devs.includes(m.dev)) {
        if (m.dev && !devs.includes(m.dev)) LS.set('vdev:' + S.room, [...devs, m.dev].slice(-10));   // 링크로 들어온 기기도 다음부터는 코드만 넣으면 돼요
        return this.admitViewer(c, m);
      }
      this.admitQ.push({ c, m }); return this.nextAdmit();
    }
    const allowed = LS.get('admit:' + S.room, []);
    if (allowed.includes(name)) return this.admit(c, m);
    this.admitQ.push({ c, m }); this.nextAdmit();
  },
  nextAdmit() {
    if (this.admitting) return;
    const it = this.admitQ.shift(); if (!it) return;
    if (it.up) { this.admitting = it; return this.pickNote(it); }
    if (!it.c.open || !this.cands.has(it.c)) return this.nextAdmit();
    // 숙제 정답을 적는 창은 닫으면 적던 것이 사라져요. 다 적고 닫을 때까지 기다려요
    if ($('#dlg').open && $('#dlg #hwK')) {
      this.admitQ.unshift(it); toast(`${it.m.name} 님이 들어오려고 해요. 이 창을 닫으면 물어볼게요`, 2500);
      clearTimeout(this.admitT); this.admitT = setTimeout(() => this.nextAdmit(), 2000); return;
    }
    this.admitting = it;
    const cur = this.names().join(', '), name = it.m.name;
    if (it.m.role === 'v') {
      dialog(`<h3>보조 화면이 연결하려고 해요</h3><p>${esc(name)} 이름으로 들어온 기기가 이 수업의 두 노트와 학생 영상을 보고, <b>선생님처럼 필기도</b> 하려고 해요. 선생님의 태블릿이나 PC가 맞을 때만 허락해 주세요.</p><div class="btns"><button value="ok" class="primary">허락</button><button value="no">거절</button></div>`, (f, d) => {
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
    const text = cur ? `지금 ${cur} 님과 수업 중이에요. 들이면 함께 수업하고, 선생님 노트와 학생 노트를 모두 같이 봐요.` : '이 수업 코드에 처음 들어오는 이름이에요. 아는 학생이면 들여보내 주세요.';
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
    // 같은 기기가 다시 들어온 것이면 예전 연결만 바꿔요
    const old = m.dev && [...this.studs].find((x) => x._dev === m.dev);
    if (!old && this.studs.size >= MAX_STUDENTS) { this.cands.set(c, m); this.reject(c, 'denied'); toast(`학생 기기는 ${MAX_STUDENTS}대까지 들어올 수 있어요`, 4000); return; }
    if (old) {
      this.leave(old, true);
      if (old.open) { this.sendTo(old, { t: 'replaced' }); setTimeout(() => { try { old.close(); } catch {} }, 400); }
    }
    // 같은 이름으로 다른 기기가 이미 들어와 있으면 필기용 둘째 기기로 봐요
    const mates = [...this.studs].filter((x) => x._name === m.name);
    // 태블릿이 먼저 들어와 있어도 PC가 들어오면 PC가 주 화면이 돼요 (카메라·마이크·소리)
    if (!m.second && m.pc) for (const x of mates) if (!x._second && x._hello && x._hello.pc === 0) { x._second = true; this.vsend(x, { t: 'second' }); }
    c._second = !!m.second || mates.some((x) => !x._second);
    this.studs.add(c); c._q = []; c._a = []; c._name = m.name; c._dev = m.dev || 'x'; c._ack = c._dev; c._hello = m; c._last = Date.now();
    onMessage(m, c);
  },
  // ----- 선생님: 보조 화면 -----
  admitViewer(c, m) {
    this.cands.delete(c);
    const same = m.dev && [...this.viewers].find((x) => x._dev === m.dev);
    if (same) this.cutViewer(same);
    if (this.viewers.size >= MAX_VIEWERS) this.dropped(this.viewers.values().next().value);
    c._viewer = true; c._name = m.name; c._dev = m.dev || 'x'; c._ack = 'v:' + c._dev; c._q = []; c._a = []; c._last = Date.now();
    this.viewers.add(c); c._hello = m;
    // 이 기기에는 노트가 없고 선생님의 다른 기기에 남아 있으면, 그 노트를 받아서 이어 감
    if (S.fresh && C.docWeight(S.doc) === 0 && m.ver >= 2 && m.w > 0) this.vsend(c, { t: 'needState' });
    else if (this.newer(m)) { c._wait = true; this.vsend(c, { t: 'needState' }); }
    else this.welcomeViewer(c);
    toast('보조 화면이 연결됐어요');
  },
  // 들어온 보조 화면에, 이 기기가 모르는 수업에서 쓴 노트가 있는지
  newer(m) {
    if (!(m.ver >= 2) || !(m.w > 0) || !Array.isArray(m.hist)) return false;
    const last = m.hist[m.hist.length - 1];
    return last ? !(S.doc.hist || []).includes(last) : m.at > S.openAt;
  },
  weigh(c, m) {
    const mine = C.marks(S.doc), theirs = C.marks(m.doc), inside = (a, b) => [...a].every((x) => b.has(x));
    const still = S.docAt === S.openAt, grew = !!S.baseHist && (m.doc.hist || []).includes(S.baseHist);
    if (still && (grew || (inside(mine, theirs) && mine.size < theirs.size))) return this.settle(c, m, true);
    if (inside(theirs, mine)) return this.settle(c, m, false);
    // 두 노트에 서로 없는 필기가 있으면 선생님이 골라요
    this.admitQ = this.admitQ.filter((x) => !(x.up && x.c._dev === c._dev));
    if (this.admitting && this.admitting.up && this.admitting.c._dev === c._dev) { this.admitting.c = c; this.admitting.up = m; return; }
    this.admitQ.push({ c, up: m }); this.nextAdmit();
  },
  async settle(c, m, take) {
    const mine = S.doc, at = S.docAt;
    if (take) {
      m.doc.hist = C.mergeHist(m.doc.hist, mine.hist);
      m.doc.acks = Object.assign({}, m.doc.acks, { [c._ack]: m.seq || 0 });
      S.born = false; adoptDoc(m.doc); keepOld(mine, at, '이 기기');   // 이제 노트가 있으니 학생 기기의 것으로 바꾸지 않아요
      fetchImages(); toast('보조 화면에 있던 더 새 노트로 이어서 해요', 4000);
    } else {
      if (![...C.marks(m.doc)].every((x) => C.marks(mine).has(x))) keepOld(m.doc, c._hello.at, '보조 화면');
      S.doc.hist = C.mergeHist(m.doc.hist, S.doc.hist); scheduleSave();
    }
    c._wait = false; this.welcomeViewer(c);
    if (take) for (const x of [...this.ready(), ...this.viewers]) if (x !== c && !x._wait) this.sendState(x);
  },
  pickNote(it) {
    const row = (doc, at) => `${esc(whenText(at))}까지 · 글씨 ${inkCount(doc)}획`;
    dialog(`<h3>두 기기의 노트가 달라요</h3><p>어느 노트로 수업할까요? 고르지 않은 노트도 지워지지 않아요. 메뉴(⋯)의 <b>바뀌기 전 노트</b>에서 되살릴 수 있어요.</p>
      <p><b>보조 화면 노트</b><br>${row(it.up.doc, it.c._hello.at)}</p><p><b>이 기기 노트</b><br>${row(S.doc, S.docAt)}</p>
      <div class="btns"><button value="take" class="primary">보조 화면 노트로</button><button value="keep">이 기기 노트로</button></div>`, (f, d) => {
      d.onclose = () => {
        d.onclose = null; this.admitting = null;
        const v = d.returnValue;
        if (v === 'take' || v === 'keep') this.settle(it.c, it.up, v === 'take');
        else { this.admitQ.unshift(it); setTimeout(() => this.nextAdmit(), 1500); return; }
        this.nextAdmit();
      };
    });
  },
  welcomeViewer(c) {
    stamp(); scheduleSave();
    const has = new Set((c._hello && c._hello.has) || []);
    this.vsend(c, { t: 'hello', role: 't', name: S.name, student: S.peerName, write: 1, sync: 1 });
    this.vsend(c, { t: 'state', doc: S.doc, ack: this.ackFor(c) });
    this.sendAssets(c, has);
    this.joinView(c);
    if (S.askOn) this.vsend(c, { t: 'ask', on: true, who: S.askWho });
    if (S.connected) this.vsend(c, this.focusInfo());
    this.relayTo(c);
  },
  cutViewer(c) {
    this.viewers.delete(c);
    if (c._call) { const call = c._call; c._call = null; try { call.close(); } catch {} }
    try { c.close(); } catch {}
  },
  sendAssets(c, has) {
    const used = new Set();
    for (const nb of ['t', 's']) for (const p of S.doc.nb[nb].pages) if (p.img && !p.img.startsWith(MAT)) used.add(p.img);
    for (const id of used) if (!has.has(id) && S.assets[id]) this.vsend(c, { t: 'asset', id, d: S.assets[id] });
  },
  viewerMessage(c, m) {
    if (m.t === 'bye') this.dropped(c);
    else if (['need', 'orig', 'stateUp', 'asset', 'op', 'live', 'liveEnd', 'laser', 'view', 'ask'].includes(m.t)) onMessage(m, c);
  },
  // 선생님 쪽 연결 하나(학생 기기나 보조 화면)에 차례대로 보냄
  vsend(c, obj) { if (c && c.open) this.many([c], obj); },
  many(list, obj) {
    list = list.filter((c) => c && c.open && c._q);
    if (obj.t === 'op' && C.teacherOnly(obj.op)) list = list.filter((c) => c._viewer);   // 어려움 체크는 선생님 기기끼리만
    if (!list.length) return;
    // 정답을 감춘 숙제는 학생 기기로 정답을 보내지 않아요
    const safe = obj.t === 'state' ? C.hideKeys(obj.doc) : null, lone = obj.t === 'op' && obj.op.k === 'hwSet' && obj.op.hw.key && !obj.op.hw.show;
    if ((safe && safe !== obj.doc) || lone) {
      const studs = list.filter((c) => !c._viewer); list = list.filter((c) => c._viewer);
      if (studs.length) this.many(studs, lone ? { ...obj, op: { k: 'hwSet', hw: { ...obj.op.hw, key: undefined } } } : { ...obj, doc: safe });
      if (!list.length) return;
    }
    const parts = C.splitMessage(JSON.stringify(obj));
    for (const c of list) { for (const part of parts) (obj.t === 'asset' ? c._a : c._q).push(part); this.pumpV(c); }
  },
  pumpV(c) {
    if (!c.open || !c._q) return;
    const dc = c.dataChannel;
    // 큰 그림(_a)은 필기(_q)를 다 보내고 남는 틈에 보내요. 한 줄로 세우면 PDF를 넣은 뒤 필기가 한참 늦게 가요
    while ((c._q.length || c._a.length) && (!dc || dc.bufferedAmount < 1024 * 1024)) {
      const q = c._q.length ? c._q : c._a;
      try { c.send(q[0]); q.shift(); } catch (e) { console.warn(e); break; }
    }
    if (!c._q.length && !c._a.length) this.pumpO(c);
  },
  // 원본 파일(_o)은 맨 나중에, 한 번에 조금만 쌓아 둬요. 많이 쌓으면 그 뒤에 쓴 필기가 늦게 가요
  pumpO(c) {
    const q = c._o, dc = c.dataChannel; if (!q) return;
    while (q.length && c.open && (!dc || dc.bufferedAmount < 160 * 1024)) {
      const e = q[0];
      try { c.send(JSON.stringify({ t: 'orig', id: e.id, k: e.k, i: e.i, n: e.n, d: b64(e.u.subarray(e.i * O_SZ, (e.i + 1) * O_SZ)) })); } catch (err) { console.warn(err); break; }
      if (++e.i >= e.n) q.shift();
    }
  },
  toOne(c, obj) { if (S.role === 't') this.vsend(c, obj); else this.raw(obj); },
  fan(obj) { if (S.role === 't') this.many([...this.viewers].filter((c) => !c._wait), obj); },                 // 보조 화면 모두에게
  toStudents(obj) { if (S.role === 't') this.many(this.ready(), obj); },               // 학생 기기 모두에게
  relay(from, obj) { this.many([...this.ready(), ...this.viewers].filter((c) => c !== from), obj); },   // 보낸 기기만 빼고
  // 화면 넘김을 모두에게 (보낸 기기에도 돌려줘요. ViewSync가 이걸로 차례를 맞춰요)
  fanView(v, from) {
    const m = { t: 'view', ...v, who: from && !from._viewer ? 's' : 't' };
    const all = [...this.ready(), ...[...this.viewers].filter((c) => !c._wait)];
    this.many(all.filter((c) => c._hello && c._hello.sync), m);
    for (const c of all) if (!(c._hello && c._hello.sync)) this.oldView(c, m);
  },
  // 옛 앱에는 쪽이 바뀔 때만, 쪽만 알려요
  oldView(c, m) {
    const key = m.nb + ':' + m.p; if (c._oldKey === key) return;
    c._oldKey = key; this.vsend(c, { t: 'view', nb: m.nb, p: m.p, i: m.i, who: m.who });
  },
  // 막 들어온 기기를 지금 보는 곳으로
  joinView(c) {
    Sync.flush();
    const nb = Sync.last || 't', other = nb === 't' ? 's' : 't', { [nb]: now, [other]: rest } = Sync.views;
    if (c._hello && c._hello.sync) { this.vsend(c, { t: 'view', ...rest, who: 't', bg: 1 }); this.vsend(c, { t: 'view', ...now, who: 't', sw: 1 }); return; }
    this.vsend(c, { t: 'lead', on: true });   // 옛 앱은 이걸 켜 둬야 따라와요
    this.oldView(c, { ...now, who: 't' });
  },
  // 같은 학생의 다른 기기 (옛 화면은 이 정보를 몰라서 빼요)
  mates(c) { return c._viewer ? [] : this.ready().filter((x) => x !== c && x._name === c._name && x._hello && x._hello.ver >= 2); },
  // ----- 질문하기 (같은 학생의 기기들은 함께 켜지고 꺼져요) -----
  hostAsk(c, on) {
    for (const x of this.ready()) if (x === c || x._name === c._name) {
      if (x !== c && !!x._ask !== on) this.vsend(x, { t: 'ask', on, own: 1 });
      x._ask = on;
    }
    this.askChanged();
  },
  endAsk() {
    if (S.role === 'v') { this.raw({ t: 'ask', on: false }); return; }
    for (const x of this.ready()) if (x._ask) { x._ask = false; this.vsend(x, { t: 'ask', on: false }); }
    this.askChanged();
  },
  askChanged() {
    const who = [...new Set(this.ready().filter((x) => x._ask).map((x) => x._name))].join(', ');
    if (who === S.askWho) return;
    const more = who.length > S.askWho.length;
    S.askWho = who; S.askOn = !!who;
    if (more) toast(`${who} 님이 선생님 노트에 질문을 쓰고 있어요`, 3500);
    this.fan({ t: 'ask', on: S.askOn, who });
    updateAsk(); renderTabs();
  },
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
  ackFor(c) { return (S.doc.acks && S.doc.acks[c && c._ack]) || 0; },
  // 선생님이 처음 쓰는 기기라 노트가 비어 있으면, 학생 기기에 남은 노트를 받아서 이어 감 (onMessage의 hello)
  welcome(c) {
    if (!this.studs.has(c) || c._ready) return;
    c._ready = true; this.met = true; this.donors.add(c._dev);
    this.vsend(c, { t: 'hello', role: 't', ver: 2, sync: 1, name: S.name, second: c._second ? 1 : 0 });
    this.vsend(c, { t: 'state', doc: S.doc, ack: this.ackFor(c) });
    this.sendAssets(c, new Set((c._hello && c._hello.has) || []));
    this.vsend(c, { t: 'media', mic: V.micOn, cam: V.camOn });
    this.joinView(c);
    this.syncStuds();
    const mates = this.mates(c);
    if (mates.some((x) => x._ask)) { c._ask = true; this.vsend(c, { t: 'ask', on: true, own: 1 }); }
    toast(c._second ? `${c._name} 님의 필기용 기기가 들어왔어요` : `${c._name || '학생'} 님이 들어왔어요`);
    this.fan({ t: 'peer', on: true, name: S.peerName, joined: c._name });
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
    if (!this.q.length) this.pumpO(c);
  },
  // ephemeral=true 이면 연결이 없을 때 버림
  send(obj, ephemeral = false) {
    if (S.role === 't') {
      if (obj.t === 'need') { this.many([...this.ready(), ...this.viewers], obj); return; }
      if (FAN.has(obj.t)) this.fan(obj);
      this.toStudents(obj);
      return;
    }
    if (S.role === 'v' && !S.vWrite && obj.t !== 'need') return;
    if (!ephemeral && (obj.t === 'op' || obj.t === 'asset')) {
      obj.q = ++this.seq; this.log.push(obj); scheduleSave();
      if (S.connected) this.raw(obj);
      return;
    }
    if (S.connected) this.raw(obj);
  },
  prune(ack) { if (ack > 0) this.log = this.log.filter((e) => e.q > ack); },
  // 선생님: 기준 노트를 다시 보냄 (한 기기에만, 또는 모두에게)
  sendState(only) { for (const c of only ? [only] : [...this.ready(), ...this.viewers]) this.vsend(c, { t: 'state', doc: S.doc, ack: this.ackFor(c) }); },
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
    const c = [...this.studs].find((x) => x.peer === call.peer);
    if (S.role !== 't' || !c || !c._ready) { try { call.close(); } catch {} return; }
    if (c._call && c._call !== call) { const old = c._call; c._call = null; try { old.close(); } catch {} }
    c._call = call; this.setupCall(call, c); if (this.conn === c) this.call = call;
    Promise.resolve(V.ready).then(() => { if (c._call === call) call.answer(V.stream); });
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
  // c: 선생님 쪽에서는 어느 학생 기기의 통화인지
  setupCall(call, c = null) {
    const mine = () => (c ? c._call === call : this.call === call);
    call.on('stream', (st) => {
      if (!mine()) return;
      if (!c) return V.setRemote(st);
      c._hadCall = true;
      if (c._stream !== st) { c._stream = st; this.syncStuds(); }
    });
    call.on('close', () => {
      if (!mine()) return;
      if (c) { c._call = null; c._stream = null; this.syncStuds(); return; }
      this.call = null;
      V.clearRemote(S.role === 'v' ? '학생 영상을 기다리는 중' : S.connected ? '영상 다시 연결 중' : '상대를 기다리는 중');
      if (S.role === 's' && S.connected) setTimeout(() => { if (!this.call && S.connected) this.startCall(); }, 2000);
    });
    call.on('error', (e) => console.warn('call', e));
    // 화면 공유/카메라 전환 중이었다면 새 연결에도 반영
    setTimeout(() => {
      if (!mine()) return;
      for (const kind of ['video', 'audio']) {
        const cur = kind === 'video' ? V.stream.getVideoTracks()[0] : V.stream.getAudioTracks()[0];
        const sd = V.senderOf(call, kind);
        if (sd && cur && sd.track !== cur) sd.replaceTrack(cur).catch(() => {});
      }
    }, 1500);
  },
  close() {
    this.closed = true;
    clearInterval(this.hb); clearInterval(this.wd); clearTimeout(this.retryT);
    for (const c of new Set([this.conn, ...this.studs, ...this.viewers])) { try { this.sendTo(c, { t: 'bye' }); } catch {} }
    const p = this.peer;
    setTimeout(() => { try { p && p.destroy(); } catch {} }, 150);
  },
};

// c: 선생님(방장) 쪽에서 이 메시지를 보낸 연결 (학생 기기나 보조 화면)
function onMessage(m, c = null) {
  switch (m.t) {
    case 'ping': if (S.role !== 't') Net.prune(m.ack || 0); break;
    case 'hello': {
      if (S.role !== 't') Sync.echo = !!m.sync;   // 방을 연 기기가 옛 화면이면 돌려주지 않으니 기다리지 않아요
      if (S.role === 'v') {
        S.peerName = m.student || '';
        setVWrite(!!m.write);
        Net.status(`보조 화면 · ${m.name || '선생님'} 수업${m.write ? '' : ' (보기만)'}`, 'ok');
        $('#vTitle').textContent = S.peerName ? `${S.peerName} 영상` : '학생 영상';
        break;
      }
      if (S.role === 't') {
        // 이 기기에 저장된 노트가 없었으면, 먼저 몇 획 썼더라도 학생 기기의 노트를 받아서 합쳐요
        if (m.w > 0 && ((S.fresh && C.docWeight(S.doc) === 0) || (S.born && !Net.donors.has(c._dev)))) {
          Net.status('학생 기기에 있던 노트를 받아오는 중', 'wait');
          Net.vsend(c, { t: 'needState' });
          return;
        }
        Net.welcome(c);
        break;
      }
      S.peerName = m.name || '';
      Net.status(`선생님 연결됨${S.peerName ? ' · ' + S.peerName : ''}${S.second || m.second ? ' (보조 화면)' : ''}`, 'ok');
      if (m.second && !S.second) {
        S.second = true; V.camOn = V.micOn = false; V.ui(); if (!CAM_LIST) foldVideo(true);
        V.ready = V.ready.then(() => V.quiet());
        toast('같은 이름의 다른 기기가 있어서 이 기기는 필기용으로 들어왔어요. 카메라·마이크·소리는 버튼을 누르면 켜져요', 6000);
      }
      break;
    }
    case 'second': {
      if (S.role !== 's' || S.second) break;
      S.second = true; V.camOn = V.micOn = false; V.ui(); if (!CAM_LIST) foldVideo(true);
      V.ready = V.ready.then(() => V.quiet());
      V.ready.then(() => { $('#remoteV').muted = !S.vSound; $('#unmuteBtn').hidden = S.vSound; Net.startCall(); Net.raw({ t: 'media', mic: V.micOn, cam: V.camOn }); });
      toast('PC로도 들어와서, 이 기기는 필기용 보조 화면이 됐어요', 5000);
      break;
    }
    case 'needState': {
      if (S.role === 't') break;
      for (const nb of ['t', 's']) for (const p of S.doc.nb[nb].pages) if (p.img && !p.img.startsWith(MAT) && S.assets[p.img]) Net.raw({ t: 'asset', id: p.img, d: S.assets[p.img] });
      Net.raw({ t: 'stateUp', doc: S.doc, seq: Net.seq });
      break;
    }
    case 'stateUp': {
      if (S.role !== 't' || !c) break;
      if (c._wait && !S.fresh) { if (C.validDoc(m.doc)) Net.weigh(c, m); else { c._wait = false; Net.welcomeViewer(c); } break; }
      c._wait = false;
      const took = (S.fresh || (S.born && !c._viewer)) && C.validDoc(m.doc);
      if (took) {
        const mine = S.doc, acks = Object.assign({}, m.doc.acks);
        for (const [k, v] of Object.entries(mine.acks || {})) acks[k] = Math.max(acks[k] || 0, v);
        S.doc = m.doc; S.docAt = Date.now(); graft(S.doc, mine);
        S.doc.acks = Object.assign(acks, { [c._ack]: m.seq || 0 });
        S.fresh = S.born = false; fetchImages(); S.openAt = S.docAt; S.baseHist = (S.doc.hist || []).slice(-1)[0] || ''; S.undo = []; S.redo = []; updateUndo(); clearSel();
        pathCache.clear(); boxCache.clear();
        for (const b of S.boards) b.relayout();
        Sync.docChanged(); saveNow(); updatePageBar(); renderHw();
        toast(`이 기기에 노트가 없어서 ${c._viewer ? '보조 화면' : '학생 기기'}의 노트로 이어서 해요`, 4000);
      }
      if (c._viewer) Net.welcomeViewer(c); else Net.welcome(c);
      if (took) for (const x of [...Net.ready(), ...Net.viewers]) if (x !== c) Net.sendState(x);
      break;
    }
    case 'state': {
      if (S.role === 't' || !C.validDoc(m.doc)) break;
      S.doc = m.doc; S.docAt = Date.now();
      if (!S.doc.acks) S.doc.acks = {};
      // 이 기기에 저장이 덜 된 채 다시 들어왔으면 번호가 선생님 기록보다 뒤처져요. 그대로 두면 새 필기가
      // 이미 받은 것으로 여겨져 버려지니까, 다시 들어온 뒤 쓴 필기의 번호를 선생님 기록 뒤로 밀어요
      const gap = (m.ack || 0) - Net.base;
      if (gap > 0) { for (const e of Net.log) if (e.q > Net.base) e.q += gap; Net.seq += gap; }
      Net.base = Infinity;
      // 질문으로 쓴 것이 남아 있으면 질문하기부터 알려야 선생님이 받아요
      const asked = S.role === 's' && !S.askOn && Net.log.some((e) => e.t === 'op' && e.nb === 't' && !(e.q <= (m.ack || 0)));
      if (S.role === 's' && (S.askOn || asked)) Net.raw({ t: 'ask', on: true });
      // 선생님이 아직 못 받은 내 필기를 다시 적용하고 보내기. 받았지만 아직 저장 전인 것은 ping이 올 때까지 갖고만 있어요
      for (const e of Net.log) if (!(e.q <= (m.ack || 0))) { if (e.t === 'op') C.applyOp(S.doc, e.nb, e.op); if (S.role === 's' || S.vWrite) Net.raw(e); }
      if (asked) Net.raw({ t: 'ask', on: false });
      S.connected = true;
      inflight.clear(); pathCache.clear(); boxCache.clear();
      for (const b of S.boards) { b.relayout(); b.checkSel(); }
      // 들어오거나 다시 이어진 기기는 자기 화면을 알리지 않고, 곧이어 오는 '지금 보는 곳'에 맞춰요
      Sync.docChanged(); scheduleSave(); updatePageBar(); renderHw(); fetchImages();
      if (S.role === 'v') break;
      Net.raw({ t: 'media', mic: V.micOn, cam: V.camOn });
      if (!Net.call || !Net.call.open) Net.startCall();   // 노트만 다시 받은 것이면 하던 통화는 그대로
      break;
    }
    case 'asset': {
      if (typeof m.id !== 'string' || typeof m.d !== 'string' || !m.d.startsWith('data:image/')) break;
      if (S.role === 't' && m.q) {
        const acks = S.doc.acks || (S.doc.acks = {});
        if (m.q > (acks[c._ack] || 0)) acks[c._ack] = m.q;
        scheduleSave();
      }
      inflight.delete(m.id);
      addAsset(m.id, m.d);
      if (S.role === 't') Net.relay(c, { t: 'asset', id: m.id, d: m.d });
      break;
    }
    case 'orig': Orig.take(m); break;
    case 'need': {
      if (typeof m.id !== 'string') break;
      if (Orig.ok(m.id)) { Orig.serve(S.role === 't' ? c : Net.conn, m.id, m.i); break; }
      loadAsset(m.id).then((d) => { if (!d) return; const a = { t: 'asset', id: m.id, d }; if (S.role === 't') Net.vsend(c, a); else Net.raw(a); });
      break;
    }
    case 'op': {
      if (m.nb !== 't' && m.nb !== 's') break;
      if (S.role === 't') {
        if (!c || !(c._ready || c._viewer)) break;
        const acks = S.doc.acks || (S.doc.acks = {});
        if (m.q) { if (m.q <= (acks[c._ack] || 0)) break; acks[c._ack] = m.q; }
        // 학생은 학생 노트만, 질문하기 중이면 선생님 노트의 학생 필기도 고칠 수 있어요. 보조 화면은 선생님이라 다 돼요
        if (!c._viewer && m.nb !== 's' && !askOpOk(m.op, c._ask)) {
          // 질문하기가 꺼진 뒤 도착한 필기: 받지 않고 그 학생 화면을 선생님 노트에 맞춤
          clearTimeout(c._resync); c._resync = setTimeout(() => Net.sendState(c), 300);
          break;
        }
        if (!c._viewer && !C.studentOpOk(m.op)) { clearTimeout(c._resync); c._resync = setTimeout(() => Net.sendState(c), 300); break; }
        S.fresh = false;
      }
      applyAny(m.nb, m.op, true);
      if (m.op.k === 'pageAdd' || m.op.k === 'batch') fetchOrigs();
      if (S.role === 't') Net.relay(c, { t: 'op', nb: m.nb, op: m.op });
      break;
    }
    case 'live': {
      for (const b of S.boards) {
        if (b.nb !== m.nb) continue;
        let lv = b.live.get(m.id);
        if (!lv) { if (!m.s) continue; lv = { pid: m.p, s: { ...m.s, pts: [] } }; b.live.set(m.id, lv); }
        else if (m.s && !m.from) lv.s = { ...m.s, pts: [] };   // 쓰던 획이 도형으로 바뀜
        lv.s.pts.length = Math.min(lv.s.pts.length, m.from);
        lv.s.pts.push(...m.a); lv.t = Date.now();
        b.dirty = true;
      }
      if (S.role === 't') {
        // 같은 학생의 다른 기기에는 '내 것'이라고 알려서 화면이 따라가게 해요
        const mates = Net.mates(c);
        Net.many([...Net.ready(), ...Net.viewers].filter((x) => x !== c && !mates.includes(x)), m);
        Net.many(mates, { ...m, own: 1 });
      }
      followLive(m);
      break;
    }
    case 'liveEnd': for (const b of S.boards) if (b.live.delete(m.id)) b.dirty = true; if (S.role === 't') Net.relay(c, m); break;
    case 'laser': for (const b of S.boards) if (b.nb === m.nb) { b.laser.push({ pid: m.p, x: m.x, y: m.y, t: performance.now(), remote: true }); b.dirty = true; } if (S.role === 't') Net.relay(c, m); break;
    case 'view': {
      const v = C.cleanView(m); if (!v || S.hwMode || m.f) break;
      if (S.role === 't') {
        if (!c || !(c._ready || c._viewer)) break;
        if (v.old) {
          // 옛 앱은 들어올 때와 따라온 뒤에도 자기 쪽을 알려요. 그건 넘긴 게 아니에요
          const first = !c._oldSeen; c._oldSeen = true; if (first) break;
        }
        if (v.focus) {
          const out = { t: 'view', ...v, who: c._viewer ? 't' : 's' };
          if (c._viewer) { Sync.focus(v.nb); Net.relay(c, out); } else Net.many(Net.mates(c), out);
          break;
        }
      }
      Sync.receive(v, c);
      break;
    }
    case 'peer':
      if (S.role !== 'v') break;
      S.peerName = m.on ? (m.name || '') : '';
      if (!m.on) { $('#vTitle').textContent = '학생 영상'; V.clearRemote('학생이 나갔어요'); }
      if (m.left) toast(m.on ? `${m.left} 님의 연결이 끊겼어요` : '학생 연결이 끊겼어요');
      else toast(m.on ? `${m.joined || S.peerName || '학생'} 님이 들어왔어요` : '학생 연결이 끊겼어요');
      break;
    case 'ask':
      if (S.role === 'v') { S.askOn = !!m.on; S.askWho = m.who || ''; updateAsk(); }
      else if (S.role === 's') setAsk(m.on, true, !!m.own);
      else if (c && c._viewer) { if (!m.on) Net.endAsk(); }
      else if (c) Net.hostAsk(c, !!m.on);
      break;
    case 'noVideo': if (S.role === 'v') V.clearRemote('학생 영상을 기다리는 중'); break;
    case 'media':
      if (S.role === 't') { if (c) { c._media = { mic: !!m.mic, cam: !!m.cam }; Net.syncStuds(); } break; }
      if (S.role === 'v' && m.who !== 's') break;
      $('#vTitle').textContent = `${m.name || S.peerName || (S.role === 'v' ? '학생' : '선생님')}${m.mic ? '' : ' · 마이크 꺼짐'}${m.cam ? '' : ' · 카메라 꺼짐'}`; break;
    case 'bye': if (S.role === 't') { if (c) Net.dropped(c); } else toast('선생님이 수업에서 나갔어요'); break;
    case 'denied':
    case 'replaced': {
      if (S.role === 't') break;
      Net.stopped = true; clearTimeout(Net.retryT);
      const msg = m.t === 'denied' ? (S.role === 'v' ? '수업을 연 기기에서 보조 화면을 허락하지 않았어요' : '선생님이 입장을 받지 않았어요') : '다른 기기에서 이 수업에 들어와서 여기 연결은 멈췄어요';
      const again = () => { if (Net.stopped) { Net.stopped = false; Net.connect(); } };
      Net.status(msg + '. 여기를 누르면 다시 연결해요', 'bad'); $('.conn').onclick = $('#remoteEmpty').onclick = again;
      confirmDlg(msg, m.t === 'denied' ? '이름이 맞는지 확인하고 다시 요청할 수 있어요.' : '이 기기에서 다시 이어서 하려면 다시 연결을 눌러요.', '다시 연결', again);
      break;
    }
  }
}
// 보조 화면: 수업을 연 기기가 쓰기를 받아 주면 선생님 도구를 모두 보여 줌
function setVWrite(on) {
  const first = on && !S.vWrite;
  S.vWrite = on; document.body.classList.toggle('view-only', S.role === 'v' && !on);
  updateSwap(); renderToolOptions(); renderTabs(); updateAsk();
  for (const b of S.boards) b.setLabel();
  if (first) toast(CAM_LIST ? '여기서도 쓸 수 있어요. 위에서 펜을 고르면 돼요' : '여기서도 선생님처럼 쓸 수 있어요', 3500);
}
// 오래된 실시간 획 정리
setInterval(() => { const now = Date.now(); for (const b of S.boards) for (const [id, lv] of b.live) if (now - lv.t > 6000) { b.live.delete(id); b.dirty = true; } }, 3000);

// ---------------- 키보드 ----------------
let spaceDown = false;
function bindKeys() {
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || $('#dlg').open) return;
    // 한글 자판이면 P를 눌러도 'ㅔ'로 와요. 이때는 자판의 자리로 알아봐요
    const at = /^Key([A-Z])$/.exec(e.code || ''), k = (at && !/^[a-z]$/i.test(e.key) ? at[1] : e.key).toLowerCase(), mod = e.ctrlKey || e.metaKey;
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
// 브라우저가 옛 index.html을 잠깐 갖고 있어도 앱이 멈추지 않게, 새로 생긴 칸이 없으면 만들어 둠
function ensureParts() {
  if (!$('.role[data-role="s2"]')) $('.role-row').insertAdjacentHTML('beforeend', '<button class="role role-v" data-role="s2"><b>학생 보조 화면</b><span>PC로 수업을 보면서, 이 태블릿으로는 필기만 해요</span></button>');
  if (!$('#hwEnter')) $('#enterBtn').insertAdjacentHTML('afterend', '<button type="button" id="hwEnter" class="big hw-enter" hidden>숙제 하기 (수업이 없을 때)</button>');
  if (!$('#vTiles')) $('.v-ctl').insertAdjacentHTML('beforebegin', '<div id="vTiles" class="none"></div>');
}
function lobby() {
  polyDialog($('#dlg')); bindDialog(); ensureParts();
  const qs = new URLSearchParams(location.search);
  const roomQ = cleanRoom(qs.get('room') || '');
  S.vkey = (qs.get('view') || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  let pen = null;   // 학생 PC의 '내 태블릿 연결' 링크로 열었을 때 (#pen=이름)
  { const h = /^#pen(?:=(.*))?$/.exec(location.hash); if (h) { try { pen = decodeURIComponent(h[1] || '').trim().slice(0, 20); } catch { pen = ''; } } }
  $('#nameIn').value = pen || S.name;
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
    const recent = LS.get('recent', []).filter((x) => x.role === (r === 's2' ? 's' : r)).slice(0, 6);
    if (r === 'v') {
      $('#roomIn').value = roomQ || recent[0]?.room || LS.get('recent', []).find((x) => x.role === 't')?.room || '';
      $('#roomHint').textContent = S.vkey ? '선생님의 다른 기기에서 받은 링크라 바로 이어져요.' : 'PC에서 연 수업 코드를 넣어요. 처음 한 번은 PC에서 허락하면 돼요.';
    } else if (r === 't') {
      $('#roomIn').value = roomQ || recent[0]?.room || ('class-' + C.uid(4));
      $('#roomHint').textContent = '영문 소문자·숫자로 정해요. 학생마다 코드를 하나씩 정해 두면 그 학생 노트가 계속 이어져요 (예: sunju, yejin).' + (CAM_LIST ? '' : ' PC로 수업을 열었다면 이 기기는 선생님 보조 화면으로 들어가요.');
    } else if (r === 's2') {
      $('#roomIn').value = roomQ || recent[0]?.room || '';
      $('#roomHint').textContent = 'PC에서 쓴 이름과 코드를 똑같이 넣어요. 카메라·마이크·소리는 PC 것을 써요.';
    } else {
      $('#roomIn').value = roomQ || recent[0]?.room || '';
      $('#roomHint').textContent = roomQ ? '선생님께 받은 링크라 코드가 이미 들어 있어요.' : '선생님께 받은 수업 코드를 넣어요.';
    }
    $('#recent').innerHTML = recent.length ? '<span>최근</span>' + recent.map((x) => `<button type="button" data-r="${esc(x.room)}">${esc(x.room)}</button>`).join('') : '';
    $('#hwEnter').hidden = r !== 's';
    $('#enterBtn').textContent = r === 't' ? '수업방 열기' : r === 'v' || r === 's2' ? '보조 화면 열기' : '수업 들어가기';
  };
  $$('.role').forEach((b) => (b.onclick = () => pick(b.dataset.role)));
  $('#recent').onclick = (e) => { if (e.target.dataset.r) $('#roomIn').value = e.target.dataset.r; };
  $('#roomIn').addEventListener('input', (e) => { const c = cleanRoom(e.target.value); if (/[ㄱ-ㅎㅏ-ㅣ가-힣]/.test(e.target.value)) toast('수업 코드는 영문과 숫자로만 넣을 수 있어요. 한/영 키를 눌러 주세요', 3500); if (c !== e.target.value) e.target.value = c; });
  for (const id of ['#nameIn', '#roomIn']) $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter' && role) { e.preventDefault(); $('#enterBtn').click(); } });
  let auto = ''; try { auto = sessionStorage.getItem('yj.auto') || ''; sessionStorage.removeItem('yj.auto'); } catch {}
  // 전에 '이 기기는 필기만 해요'를 켜 둔 기기는 학생 보조 화면으로
  const last = LS.get('lastRole', '') === 's' && LS.get('penOnly', false) ? 's2' : LS.get('lastRole', '');
  if (auto === 'v' || (roomQ && (S.vkey || location.hash === '#v'))) pick('v'); else if (roomQ) pick(pen !== null ? 's2' : 's'); else if (last) pick(last);
  let busy = false;
  $('#hwEnter').onclick = () => { S.hwMode = true; $('#enterBtn').onclick(); S.hwMode = busy; };
  $('#enterBtn').onclick = async () => {
    if (busy) return;
    const room = cleanRoom($('#roomIn').value).replace(/[-_]{2,}/g, '-').replace(/^[-_]+|[-_]+$/g, '');
    const name = $('#nameIn').value.trim().slice(0, 20) || (role === 'v' ? '선생님' : '');
    if (!name) { $('#nameIn').focus(); return toast('이름을 넣어 주세요'); }
    if (!room) { $('#roomIn').focus(); return toast('수업 코드를 넣어 주세요'); }
    busy = true;
    S.name = name; LS.set('name', name); LS.set('lastRole', role);
    const pad = role === 's2', as = pad ? 's' : role;
    const rec = LS.get('recent', []).filter((x) => !(x.room === room && x.role === as));
    rec.unshift({ room, role: as }); LS.set('recent', rec.slice(0, 20));
    LS.set('penOnly', false);
    if (as === 's') history.replaceState(null, '', '?room=' + encodeURIComponent(room) + (pad ? '#pen' : ''));
    if (role === 'v') history.replaceState(null, '', '?room=' + encodeURIComponent(room) + (S.vkey ? '&view=' + encodeURIComponent(S.vkey) : '#v'));   // 새로고침해도 보조 화면으로
    if (as === 's') S.second = pad || S.hwMode;
    await enter(as, room);
  };
  if (auto === 'v') $('#enterBtn').click();
}
// 태블릿에서도 '선생님으로 시작'을 눌렀을 때: 이미 PC로 열어 둔 수업이면 보조 화면으로 바꿔 들어가요
function takenDialog() {
  dialog(`<h3 id="takenDlg">이 수업은 다른 기기에서 이미 열려 있어요</h3><p>이 기기로는 필기만 하려면 <b>보조 화면으로 들어가기</b>를 눌러요. 먼저 연 기기에서 한 번 허락해 주면 돼요.</p><p>이 기기로 수업을 열려면 다른 기기에서 <b>수업 나가기</b>를 눌러 주세요. 잠시 뒤 저절로 열려요.</p>
    <div class="btns"><button value="v" class="primary">보조 화면으로 들어가기</button><button value="x">기다리기</button></div>`, (f, d) => {
    d.onclose = async () => {
      d.onclose = null; if (d.returnValue !== 'v') return;
      await saveNow(); Net.close();
      try { sessionStorage.setItem('yj.auto', 'v'); } catch {}
      location.href = location.pathname + '?room=' + encodeURIComponent(S.room);
    };
  });
}

// 수업 중에는 화면이 저절로 꺼지지 않게 (지원하지 않는 기기에서는 그냥 넘어가요)
async function keepAwake() {
  if (document.visibilityState === 'hidden' || !navigator.wakeLock) return;
  try { await navigator.wakeLock.request('screen'); } catch {}
}
async function enter(role, room) {
  S.role = role; S.room = room;
  document.body.classList.toggle('is-t', role === 't');
  document.body.classList.toggle('is-v', role === 'v');
  document.body.classList.toggle('view-only', role === 'v');
  $('#lobby').hidden = true; $('#app').hidden = false;
  $$('.t-only').forEach((x) => (x.hidden = role !== 't'));
  const saved = await DB.get('docs', role + ':' + room);
  S.doc = saved && C.validDoc(saved.doc) ? saved.doc : C.newDoc();
  S.docAt = (saved && saved.at) || 0;
  // 선생님이 어제는 방을 열고 오늘은 보조 화면으로 (또는 반대로) 썼을 수 있어서, 둘 중 더 새 노트로 이어 감
  const twin = role !== 's' && await DB.get('docs', (role === 't' ? 'v:' : 't:') + room);
  const useTwin = !!twin && C.validDoc(twin.doc) && C.docWeight(twin.doc) > 0 && (twin.at || 0) > S.docAt;
  if (useTwin) {
    const acks = S.doc.acks || {};
    S.doc = twin.doc; S.docAt = twin.at; S.doc.acks = S.doc.acks || {};
    for (const k of Object.keys(acks)) S.doc.acks[k] = Math.max(S.doc.acks[k] || 0, acks[k]);
  }
  if (!S.doc.acks) S.doc.acks = {};
  Net.kept = { ...((saved && saved.doc && saved.doc.acks) || {}) };
  S.fresh = S.born = !saved && !useTwin;
  S.openAt = S.docAt; S.sess = C.uid(8); S.baseHist = (S.doc.hist || []).slice(-1)[0] || '';
  if (role !== 't' && saved) { Net.log = Array.isArray(saved.log) ? saved.log : []; Net.seq = Net.base = saved.seq || 0; }
  S.showNb = role === 's' ? 's' : 't';
  // 나란히 보기: 이 기기에서 마지막에 고른 대로. 처음이면 태블릿·PC에서는 켜진 채로 (휴대폰은 좁아서 꺼 둬요)
  S.split = LS.get(splitKey(role), null) ?? Math.min(innerWidth, innerHeight) >= 560;
  if (S.hwMode) { S.split = false; document.body.classList.add('hw-mode'); }
  ensureHw(); bindToolbar(); bindTaps(); bindVideo(); bindKeys(); updateAsk();
  startSync(); buildBoards(); updateUndo();
  if (Sync.last && !S.hwMode && !S.split && role !== 's') goNb(Sync.last);
  // 보조 화면이 PC면 마우스로 끌다 잘못 써지지 않게 '이동'부터 시작해요
  setTool(role === 'v' && CAM_LIST ? 'hand' : 'pen');
  for (const ev of ['pointerdown', 'pointerup', 'pointercancel', 'wheel', 'keydown']) addEventListener(ev, () => { S.inputAt = performance.now(); }, { capture: true, passive: true });
  requestAnimationFrame(loop);
  if (S.hwMode) { hwToggle(true); requestAnimationFrame(() => hwGo()); } else renderHw();
  if (role === 'v') {
    // 보조 화면은 카메라·마이크를 쓰지 않아요 (소리 울림 방지)
    V.ready = Promise.resolve(V.stream); V.camOn = false; V.micOn = false;
    $('#vTitle').textContent = '학생 영상'; V.clearRemote('학생 영상을 기다리는 중');
  } else if (S.second) V.ready = V.quiet();   // 필기만 하기로 한 기기
  else V.ready = V.start().catch((err) => { console.warn(err); return V.stream; });
  // 필기만 하는 태블릿은 영상이 노트를 가리지 않게 접어 둬요 (얼굴은 PC로 봐요. +를 누르면 펴져요)
  if (!CAM_LIST && !S.hwMode && (role === 'v' || S.second)) foldVideo(true);
  Net.start();
  if (role === 't' && !saved) setTimeout(inviteDialog, 600);
  addEventListener('pagehide', () => { hwFlush(); saveNow(); saveViews(); });
  keepAwake(); document.addEventListener('visibilitychange', keepAwake);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { saveNow(); saveViews(); } });
  addEventListener('beforeunload', () => { saveNow(); });
  // 태블릿을 돌리면 좌우 ↔ 위아래로 바뀌어요 (style.css). 폭이 달라지니 다시 맞춰요
  const tall = matchMedia('(max-aspect-ratio: 1/1)'), turned = () => { closePop(); Split.drag = Split.at = null; Split.el?.classList.remove('on'); Split.apply(); if (S.split || Hw.open) requestAnimationFrame(() => S.boards.forEach((b) => b.refit())); };
  tall.addEventListener ? tall.addEventListener('change', turned) : tall.addListener(turned);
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
window.__yj = { S, Net, C, V, hires, Orig, sharpPdf, getPdfjs, pdfOpts, importFile, enter, doOp, addPages, get Sync() { return Sync; } };
