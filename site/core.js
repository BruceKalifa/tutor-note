// core.js — 문서 모델, 동기화 연산, 도형 인식, 지우개 계산 (DOM 없이 동작)
export const PAGE_W = 1000;
export const PAGE_H = 1414; // A4 비율
export const PAGE_GAP = 36;

export function uid(n = 10) {
  const a = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  const r = (globalThis.crypto && crypto.getRandomValues) ? crypto.getRandomValues(new Uint8Array(n)) : null;
  for (let i = 0; i < n; i++) s += a[(r ? r[i] : Math.floor(Math.random() * 256)) % a.length];
  return s;
}

export function newPage(tpl = 'blank', img = null, h = PAGE_H) {
  return { id: uid(), tpl, img, w: PAGE_W, h, strokes: [] };
}

// 첫 페이지 id를 고정해 두면, 선생님과 연결되기 전에 학생이 쓴 필기도 같은 페이지에 그대로 들어가요
export function newDoc() {
  const t = newPage('blank'), s = newPage('grid');
  t.id = 't0'; s.id = 's0';
  return { v: 1, nb: { t: { pages: [t] }, s: { pages: [s] } }, acks: {} };
}

// 노트에 내용이 있는지 (필기 수 + 기본 페이지 외 추가 페이지 수)
export function docWeight(doc) {
  let n = 0;
  for (const nb of ['t', 's']) {
    const pages = (doc && doc.nb && doc.nb[nb] && doc.nb[nb].pages) || [];
    n += Math.max(0, pages.length - 1);
    for (const p of pages) n += p.strokes.length + (p.img ? 1 : 0);
  }
  return n + ((doc && Array.isArray(doc.hw) && doc.hw.length) || 0);
}

// 노트에 든 것들의 이름표 (필기·추가한 쪽·숙제). 두 노트에 서로 없는 것이 있는지 볼 때 써요
export function marks(doc) {
  const out = new Set();
  for (const nb of ['t', 's']) for (const p of doc.nb[nb].pages) { out.add('p' + p.id); for (const s of p.strokes) out.add(s.id); }
  for (const h of Array.isArray(doc.hw) ? doc.hw : []) out.add('h' + h.id);
  return out;
}
// 노트를 고친 수업 표시를 합침. b가 더 나중 것
export function mergeHist(a, b) {
  const ok = (x) => (Array.isArray(x) ? x.filter((v) => typeof v === 'string') : []), tail = ok(b), t = new Set(tail);
  return [...ok(a).filter((x) => !t.has(x)), ...tail].slice(-60);
}

// 받은 문서가 이 앱 형식인지 가볍게 확인
export function validDoc(doc) {
  if (!doc || typeof doc !== 'object' || !doc.nb) return false;
  for (const nb of ['t', 's']) {
    const b = doc.nb[nb];
    if (!b || !Array.isArray(b.pages) || !b.pages.length) return false;
    for (const p of b.pages) if (!p || typeof p.id !== 'string' || !Array.isArray(p.strokes) || !(p.w > 0) || !(p.h > 0)) return false;
  }
  return true;
}

export const clone = (o) => JSON.parse(JSON.stringify(o));

export function findPage(doc, nb, pid) {
  return doc.nb[nb].pages.find((p) => p.id === pid);
}

// ---------- 연산 적용 ----------
// op 종류
//  add   {k,p,s:[stroke]}         del {k,p,ids}
//  xf    {k,p,ids,m:[a,b,c,d,e,f]} set {k,p,map:{id:{color?,size?}}}
//  pageAdd {k,i,page}             pageDel {k,id}
//  bg    {k,id,tpl,img}           batch {k,ops}
export function applyOp(doc, nb, op) {
  const book = doc.nb[nb];
  if (!book) return;
  switch (op.k) {
    case 'batch': for (const o of op.ops) applyOp(doc, nb, o); break;
    case 'add': {
      const pg = findPage(doc, nb, op.p); if (!pg) return;
      for (const s of op.s) if (!pg.strokes.some((x) => x.id === s.id)) pg.strokes.push(clone(s));
      break;
    }
    case 'del': {
      const pg = findPage(doc, nb, op.p); if (!pg) return;
      const set = new Set(op.ids);
      pg.strokes = pg.strokes.filter((s) => !set.has(s.id));
      break;
    }
    case 'xf': {
      const pg = findPage(doc, nb, op.p); if (!pg) return;
      const set = new Set(op.ids);
      for (const s of pg.strokes) if (set.has(s.id)) transformStroke(s, op.m);
      break;
    }
    case 'set': {
      const pg = findPage(doc, nb, op.p); if (!pg) return;
      for (const s of pg.strokes) if (op.map[s.id]) Object.assign(s, op.map[s.id]);
      break;
    }
    case 'pageAdd': {
      if (book.pages.some((p) => p.id === op.page.id)) return;
      const i = Math.max(0, Math.min(op.i, book.pages.length));
      book.pages.splice(i, 0, clone(op.page));
      break;
    }
    case 'pageDel': {
      if (book.pages.length <= 1) return;
      book.pages = book.pages.filter((p) => p.id !== op.id);
      break;
    }
    case 'bg': {
      const pg = findPage(doc, nb, op.id); if (!pg) return;
      if ('tpl' in op) pg.tpl = op.tpl;
      if ('img' in op) pg.img = op.img;
      if ('h' in op) pg.h = op.h;
      break;
    }
    case 'lvSet': case 'lvDel': {
      const m = op.m || op, list = (Array.isArray(doc.hard) ? doc.hard : []).filter((x) => x.id !== m.id);
      if (op.k === 'lvSet' && typeof m.id === 'string') list.push({ id: m.id, nb, p: m.p, x: +m.x || 0, y: +m.y || 0, lv: Math.min(3, Math.max(1, m.lv | 0)), at: m.at || 0 });
      doc.hard = list;
      break;
    }
    default: if (String(op.k).startsWith('hw')) applyHw(doc, op);
  }
}

// ---------- 어려움 체크 ----------
// doc.hard = [{ id, nb, p:쪽 id, x, y, lv:1~3, at }]   lvSet {m}   lvDel {id}
// 학생이 어려워한 문제를 선생님이 적어 두는 것이라 학생 기기로는 보내지 않아요
export const teacherOnly = (op) => !!op && (op.k === 'lvSet' || op.k === 'lvDel');
// 그 자리(쪽 좌표)에 있는 체크. r은 닿은 걸로 볼 거리
export function hardAt(doc, nb, pid, x, y, r = 34) {
  let best = null, bd = r;
  for (const m of doc.hard || []) if (m.nb === nb && m.p === pid) { const d = Math.hypot(m.x - x, m.y - y); if (d <= bd) { bd = d; best = m; } }
  return best;
}
// 남아 있는 쪽의 체크만, 쪽 순서대로 [{...체크, i:쪽 번호}]
export function hardList(doc) {
  const out = [];
  for (const nb of ['t', 's']) doc.nb[nb].pages.forEach((p, i) => out.push(...(doc.hard || []).filter((m) => m.nb === nb && m.p === p.id).sort((a, b) => a.y - b.y).map((m) => ({ ...m, i }))));
  return out;
}

// ---------- 숙제 ----------
// doc.hw = [{ id, title, due, at, pages:[쪽 id], q:['1','2',…], show, key:{번호:정답}, ans:{번호:{v,p,y}}, subs:[{at,v:{번호:답}}], marks:{번호:{ok,v}} }]
//  hwSet {hw} 내기·고치기(선생님)   hwDel {id}   hwMark {id,q,ok,v} 직접 채점(선생님)
//  hwAns {id,q,v,p,y} 답 쓰기       hwSub {id,at} 제출
function applyHw(doc, op) {
  const list = Array.isArray(doc.hw) ? doc.hw : (doc.hw = []);
  if (op.k === 'hwSet') {
    if (!op.hw || typeof op.hw.id !== 'string') return;
    const old = list.find((h) => h.id === op.hw.id), { id, title, due, at, pages, q, show, key } = op.hw;
    const now = { id, title: String(title || '숙제'), due: due || '', at: at || 0, pages: Array.isArray(pages) ? pages : [], q: (Array.isArray(q) ? q : []).map(String), show: !!show };
    if (key) now.key = clone(key);
    if (old) { delete old.key; Object.assign(old, now); } else list.push({ ...now, ans: {}, subs: [], marks: {} });
    return;
  }
  const h = list.find((x) => x.id === op.id); if (!h) return;
  if (op.k === 'hwDel') doc.hw = list.filter((x) => x !== h);
  else if (op.k === 'hwAns') { if (h.q.includes(String(op.q))) h.ans[op.q] = { v: String(op.v ?? '').slice(0, 200), p: op.p, y: op.y }; }
  else if (op.k === 'hwSub') { if (!h.subs.some((x) => x.at === op.at)) h.subs.push({ at: op.at, v: Object.fromEntries(Object.entries(h.ans).map(([k, a]) => [k, a.v])) }); }
  else if (op.k === 'hwMark') { if (op.ok == null) delete h.marks[op.q]; else h.marks[op.q] = { ok: !!op.ok, v: String(op.v ?? '') }; }
}
// 학생이 보내도 되는 연산인지 (숙제 내기·채점은 선생님만)
export function studentOpOk(op) {
  if (!op) return false;
  if (op.k === 'batch') return Array.isArray(op.ops) && op.ops.every(studentOpOk);
  return !['hwSet', 'hwDel', 'hwMark'].includes(op.k) && !teacherOnly(op);
}
// 정답을 아직 안 보여 주기로 한 숙제의 정답과 어려움 체크는 학생에게 빼고 보냄
export function hideKeys(doc) {
  if (doc && doc.hard) { const { hard, ...rest } = doc; doc = rest; }
  if (!doc || !Array.isArray(doc.hw) || !doc.hw.some((h) => h.key && !h.show)) return doc;
  return { ...doc, hw: doc.hw.map((h) => { if (h.show) return h; const { key, ...rest } = h; return rest; }) };
}
// 정답 글 → [{n:'1', a:'3'}]. 한 줄에 하나씩, 또는 "1) 3  2) 5", 또는 쉼표·띄어쓰기로 이어 쓰기
export function parseKey(text) {
  const t = String(text || '').replace(/\r/g, '').trim(); if (!t) return [];
  const numbered = /(?:^|[\s,])(\d{1,3})\s*(?:[):번]|\.(?=\s))\s*/g;
  let parts;
  if (/^\d{1,3}\s*(?:[):번]|\.\s)/.test(t)) {
    const at = [...t.matchAll(numbered)];
    parts = at.map((m, i) => ({ n: m[1], a: t.slice(m.index + m[0].length, i + 1 < at.length ? at[i + 1].index : t.length).trim().replace(/,$/, '').trim() }));
  } else {
    const list = t.includes('\n') ? t.split('\n') : t.split(/[,\s]+/);
    parts = list.map((a) => a.trim()).filter(Boolean).map((a, i) => ({ n: String(i + 1), a }));
  }
  const seen = new Set();
  return parts.filter((x) => !seen.has(x.n) && seen.add(x.n)).slice(0, 200).map((x) => ({ n: x.n, a: x.a === '?' ? '' : x.a }));
}
// 답 글자 다듬기 (전각 → 반각, 여러 빼기·곱하기 기호 → 하나로, ① → 1, 3번 → 3)
function tidy(v) {
  let s = String(v ?? '').normalize('NFKC').replace(/[\s\u200b]+/g, '');
  s = s.replace(/[−–—‐‑]/g, '-').replace(/[×·⋅∙]/g, '*').replace(/÷/g, '/').replace(/<=|≦/g, '≤').replace(/>=|≧/g, '≥').replace(/π/g, 'pi').replace(/또는|or|그리고/g, ',');
  const c = String(v ?? '').trim().match(/^[\(]?([①-⑨1-9])[\)]?번?$/); if (c) return c[1].normalize('NFKC');
  return s.replace(/\^\{([^}]*)\}/g, '^($1)');
}
// 위첨자는 NFKC에서 보통 숫자가 돼 버리므로 먼저 ^로
const SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const unsup = (v) => String(v ?? '').replace(/[⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => '^(' + [...m].map((c) => (c === '⁻' ? '-' : SUP.indexOf(c))).join('') + ')');
// 숫자 식 계산: 1/2, 2√3, -3^2, (1+√5)/2, 2pi. 못 읽으면 null
function calc(src) {
  const s = src.replace(/√/g, 'r').replace(/sqrt/gi, 'r'); let i = 0;
  const bad = () => { throw 0; };
  const add = () => { let v = mul(); while (s[i] === '+' || s[i] === '-') { const o = s[i++], w = mul(); v = o === '+' ? v + w : v - w; } return v; };
  const mul = () => {
    let v = un();
    for (;;) {
      if (s[i] === '*') { i++; v *= un(); } else if (s[i] === '/') { i++; v /= un(); }
      else if (i < s.length && (/[r(]/.test(s[i]) || s.startsWith('pi', i))) v *= pow();   // 곱하기 생략: 2√3, 3(2+1), 2pi
      else return v;
    }
  };
  const un = () => { if (s[i] === '-') { i++; return -un(); } if (s[i] === '+') { i++; return un(); } return pow(); };
  const pow = () => { const b = atom(); if (s[i] === '^') { i++; return Math.pow(b, un()); } return b; };
  const atom = () => {
    if (s[i] === '(') { i++; const v = add(); if (s[i++] !== ')') bad(); return v; }
    if (s[i] === 'r') { i++; return Math.sqrt(atom()); }
    if (s.startsWith('pi', i)) { i += 2; return Math.PI; }
    const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i)); if (!m) bad(); i += m[0].length; return parseFloat(m[0]);
  };
  try { if (!s) return null; const v = add(); return i === s.length && Number.isFinite(v) ? v : null; } catch { return null; }
}
const UNIT = /(?:cm|mm|km|kg|ml)?(?:\^\(?[23]\)?)?$|[가-힣°%]+$/i;
function numOf(s) { const v = calc(s); return v != null ? v : calc(s.replace(UNIT, '')); }
function splitTop(s) {
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return [s.replace(/,/g, '')];
  const out = []; let d = 0, a = 0;
  for (let i = 0; i < s.length; i++) { if ('([{'.includes(s[i])) d++; else if (')]}'.includes(s[i])) d--; else if (s[i] === ',' && d <= 0) { out.push(s.slice(a, i)); a = i + 1; } }
  out.push(s.slice(a));
  return out.filter(Boolean).flatMap((x) => { const k = x.indexOf('±'); return k < 0 ? [x] : [x.slice(0, k) + (k ? '+' : '') + x.slice(k + 1), x.slice(0, k) + '-' + (k ? x.slice(k + 1) : `(${x.slice(1)})`)]; });
}
function sameOne(a, b) {
  const strip = (x) => x.replace(/^[a-zA-Zα-ωΑ-Ω]=/, '');
  const pa = /^[a-zA-Zα-ω]=/.exec(a), pb = /^[a-zA-Zα-ω]=/.exec(b);
  if (pa && pb && pa[0].toLowerCase() !== pb[0].toLowerCase()) return false;
  a = strip(a); b = strip(b);
  // 좌표: 자리마다 비교
  if (/^\(.*\)$/.test(a) && /^\(.*\)$/.test(b) && a.includes(',') && b.includes(',')) {
    const x = splitTop(a.slice(1, -1)), y = splitTop(b.slice(1, -1));
    return x.length === y.length && x.every((v, i) => sameOne(v, y[i]));
  }
  const x = numOf(a), y = numOf(b);
  if (x != null && y != null) return Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x));
  const flat = (v) => v.replace(/\*/g, '').replace(/\^\((-?\w+)\)/g, '^$1').toLowerCase();
  return flat(a) === flat(b);
}
/** 학생 답이 정답과 같은지. 여러 값이면 순서는 상관없어요 (1, 3 = 3, 1) */
export function sameAnswer(key, given) {
  const a = splitTop(tidy(unsup(key))), b = splitTop(tidy(unsup(given)));
  if (!a.length || !b.length) return false;
  return a.every((x) => b.some((y) => sameOne(x, y))) && b.every((y) => a.some((x) => sameOne(x, y)));
}
/** 한 문제의 결과: 'ok' 맞음, 'no' 틀림, 'none' 답 없음, 'wait' 선생님이 봐야 함 */
export function gradeOne(h, n, v) {
  const given = v === undefined ? (h.ans[n] ? h.ans[n].v : '') : v;
  const mk = h.marks && h.marks[n]; if (mk && mk.v === given) return mk.ok ? 'ok' : 'no';
  if (!String(given || '').trim()) return 'none';
  if (!h.key || !h.key[n]) return 'wait';
  return sameAnswer(h.key[n], given) ? 'ok' : 'no';
}

export function transformStroke(s, m) {
  const [a, b, c, d, e, f] = m;
  for (const p of s.pts) {
    const x = p[0], y = p[1];
    p[0] = round2(a * x + c * y + e);
    p[1] = round2(b * x + d * y + f);
  }
  const sc = Math.sqrt(Math.abs(a * d - b * c));
  if (sc > 0 && Math.abs(sc - 1) > 1e-6) s.size = round2(s.size * sc);
}

export function invertMatrix(m) {
  const [a, b, c, d, e, f] = m;
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

export const round2 = (v) => Math.round(v * 100) / 100;

// ---------- 기하 ----------
export function bbox(pts) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1]; }
  return { x0, y0, x1, y1 };
}

export function strokesBBox(strokes) {
  let b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const s of strokes) {
    const q = bbox(s.pts), r = s.size / 2;
    b = { x0: Math.min(b.x0, q.x0 - r), y0: Math.min(b.y0, q.y0 - r), x1: Math.max(b.x1, q.x1 + r), y1: Math.max(b.y1, q.y1 + r) };
  }
  return b;
}

function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const L = dx * dx + dy * dy;
  let t = L ? ((px - ax) * dx + (py - ay) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px, y = ay + t * dy - py;
  return Math.sqrt(x * x + y * y);
}

// 두 선분 사이의 거리 (엇갈리면 0)
function segGap(ax, ay, bx, by, cx, cy, dx, dy) {
  const side = (px, py, qx, qy, x, y) => (qx - px) * (y - py) - (qy - py) * (x - px);
  if (side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0) return 0;
  return Math.min(distSeg(ax, ay, cx, cy, dx, dy), distSeg(bx, by, cx, cy, dx, dy), distSeg(cx, cy, ax, ay, bx, by), distSeg(dx, dy, ax, ay, bx, by));
}

// px, py: 지우개가 바로 전에 있던 자리. 빨리 움직여도 그 사이를 빠뜨리지 않게 지나온 길 전체로 판정해요
export function strokeHit(s, x, y, r, px = x, py = y) {
  const pts = s.pts, rr = r + s.size / 2;
  if (pts.length === 1) return distSeg(pts[0][0], pts[0][1], px, py, x, y) <= rr;
  for (let i = 1; i < pts.length; i++) {
    if (segGap(px, py, x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= rr) return true;
  }
  return false;
}

// 부분 지우개: 반경 안의 부분을 잘라 남은 조각들을 반환. 안 닿으면 null
export function splitStroke(s, x, y, r, px = x, py = y) {
  const rr = r + s.size * 0.35;
  const inside = (p) => distSeg(p[0], p[1], px, py, x, y) <= rr;
  // 지우개가 닿은 구간만 촘촘하게 채워서 판정하고, 채운 점은 잘린 자리의 것만 남겨요
  const dense = [];
  const step = Math.max(0.25, rr / 4);
  for (let i = 0; i < s.pts.length; i++) {
    const p = s.pts[i];
    if (i > 0) {
      const q = s.pts[i - 1];
      const n = segGap(px, py, x, y, q[0], q[1], p[0], p[1]) <= rr ? Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1]) / step)) : 1;
      const fill = [];
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        fill.push([round2(q[0] + (p[0] - q[0]) * t), round2(q[1] + (p[1] - q[1]) * t), q[2] + (p[2] - q[2]) * t]);
      }
      const cut = fill.map(inside);
      for (let k = 1; k < n; k++) if (cut[k] || cut[k - 1] || cut[k + 1]) dense.push(fill[k]);
    }
    dense.push(p.slice());
  }
  let hit = false;
  const runs = [];
  let cur = [];
  for (const p of dense) {
    if (inside(p)) {
      hit = true;
      if (cur.length) { runs.push(cur); cur = []; }
    } else cur.push(p);
  }
  if (cur.length) runs.push(cur);
  if (!hit) return null;
  return runs.filter((r2) => r2.length >= 2 || (r2.length === 1 && s.pts.length === 1))
    .map((pts) => ({ ...s, id: uid(), pts }));
}

export function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function strokeInLasso(s, poly) {
  let n = 0;
  for (const p of s.pts) if (pointInPoly(p[0], p[1], poly)) n++;
  return n / s.pts.length >= 0.6;
}

// ---------- 도형 인식 (그린 뒤 펜을 떼지 않고 멈추면 반듯하게, 삼성노트처럼) ----------
const TAU = Math.PI * 2, rad = (d) => d * Math.PI / 180;
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const edges = (v) => v.map((p, i) => { const q = v[(i + 1) % v.length]; return { a: Math.atan2(q[1] - p[1], q[0] - p[0]), l: dist(p, q) }; });
// 두 각의 차이를 period 안에서 가장 작은 값(±)으로
function turn(a, period = TAU) { return a - Math.round(a / period) * period; }
function pathLen(pts) { let l = 0; for (let i = 1; i < pts.length; i++) l += dist(pts[i - 1], pts[i]); return l; }
// 같은 간격의 점으로 다시 찍음. 천천히 그린 곳에 점이 몰려도 판정이 쏠리지 않아요
function resample(pts, n) {
  const step = pathLen(pts) / n, out = [pts[0]];
  if (!(step > 0)) return out;
  let need = step;
  for (let i = 1; i < pts.length; i++) {
    let p = pts[i - 1]; const q = pts[i]; let d = dist(p, q);
    while (d >= need) { const t = need / d; p = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]; out.push(p); d -= need; need = step; }
    need -= d;
  }
  const z = pts[pts.length - 1];
  if (dist(out[out.length - 1], z) > step * 0.5) out.push(z); else out[out.length - 1] = z;
  return out;
}

function rdp(pts, eps) {
  if (pts.length < 3) return pts.slice();
  let dmax = 0, idx = 0;
  const a = pts[0], b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distSeg(pts[i][0], pts[i][1], a[0], a[1], b[0], b[1]);
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax > eps) {
    const l = rdp(pts.slice(0, idx + 1), eps), r = rdp(pts.slice(idx), eps);
    return l.slice(0, -1).concat(r);
  }
  return [a, b];
}

function densify(poly, step = 4, closed = false) {
  const out = [];
  const P = closed ? poly.concat([poly[0]]) : poly;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(d / step));
    for (let k = 0; k < n; k++) out.push([round2(a[0] + (b[0] - a[0]) * k / n), round2(a[1] + (b[1] - a[1]) * k / n), 0.5]);
  }
  const last = P[P.length - 1];
  out.push([round2(last[0]), round2(last[1]), 0.5]);
  return out;
}

// 가로·세로에 아주 가까운 선은 딱 맞춤
export function lineShape(a, b) {
  const an = Math.atan2(b[1] - a[1], b[0] - a[0]), off = turn(an, Math.PI / 2);
  if (Math.abs(off) < rad(2.5)) b = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? [b[0], a[1]] : [a[0], b[1]];
  return densify([a, b]);
}
// 화살표: 몸통 → 끝 → 양쪽 날개를 한 번에 이어 그린 모양
function arrowShape(a, tip, head) {
  const l = lineShape(a, tip), t = l[l.length - 1], an = Math.atan2(t[1] - a[1], t[0] - a[0]);
  const h = Math.min(head, Math.max(4, dist(a, t) * 0.45));
  const w = [1, -1].map((s) => [t[0] - h * Math.cos(an + s * rad(28)), t[1] - h * Math.sin(an + s * rad(28))]);
  return l.concat(densify([t, w[0], t, w[1]]).slice(1));
}
function ellipseShape(cx, cy, rx, ry, th) {
  const n = Math.max(72, Math.round((rx + ry) * 0.6)), c = Math.cos(th), s = Math.sin(th), e = [];
  for (let i = 0; i <= n; i++) { const t = (i / n) * TAU, x = rx * Math.cos(t), y = ry * Math.sin(t); e.push([round2(cx + x * c - y * s), round2(cy + x * s + y * c), 0.5]); }
  return e;
}

export function recognizeShape(raw) {
  if (raw.length < 4) return null;
  const all = raw.map((p) => [p[0], p[1]]);
  const b = bbox(all), diag = Math.hypot(b.x1 - b.x0, b.y1 - b.y0);
  if (diag < 12) return null;
  const pts = resample(all, 96);
  const a = pts[0], z = pts[pts.length - 1], len = dist(a, z), path = pathLen(pts);
  let maxDev = 0;
  for (const p of pts) maxDev = Math.max(maxDev, distSeg(p[0], p[1], a[0], a[1], z[0], z[1]));
  if (len > diag * 0.85 && path < len * 1.35 && maxDev < Math.max(4, len * 0.07)) return { type: 'line', pts: lineShape(a, z), a, b: z };
  if (path > diag * 1.6) { const ring = closeRing(pts, diag); if (ring) return closedShape(ring, diag); }
  return openShape(pts, diag, path);
}

// 끝이 시작점과 만났는지 보고, 지나쳐 겹치거나 삐져나온 끝은 잘라 냄
function closeRing(pts, diag) {
  const n = pts.length, k = Math.floor(n * 0.15);
  let best = null;
  for (let i = 0; i <= k; i++) for (let j = n - 1 - k; j < n; j++) {
    const d = dist(pts[i], pts[j]), score = d + (i + n - 1 - j) * diag * 0.004;
    if (!best || score < best.score) best = { score, d, i, j };
  }
  if (best.d > diag * 0.22) return null;
  return resample(pts.slice(best.i, best.j + 1).concat([pts[best.i]]), 96).slice(0, -1);
}

// 닫힌 선을 n각형으로 봤을 때의 꼭짓점. 변마다 직선을 맞춰 만나는 곳을 꼭짓점으로 삼아서, 모서리를 둥글게 그려도 반듯해요
function ringCorners(ring, diag, eps) {
  const n = ring.length;
  let cx = 0, cy = 0; for (const p of ring) { cx += p[0] / n; cy += p[1] / n; }
  let s = 0; ring.forEach((p, i) => { if (dist(p, [cx, cy]) > dist(ring[s], [cx, cy])) s = i; });
  const r = ring.slice(s).concat(ring.slice(0, s + 1));
  let idx = rdp(r.map((p, i) => [p[0], p[1], i]), eps).map((p) => p[2]).slice(0, -1);
  for (let again = true; again && idx.length > 3;) {
    again = false;
    for (let i = 0; i < idx.length; i++) {
      const p = r[idx[(i + idx.length - 1) % idx.length]], q = r[idx[i]], u = r[idx[(i + 1) % idx.length]];
      const bend = Math.abs(turn(Math.atan2(u[1] - q[1], u[0] - q[0]) - Math.atan2(q[1] - p[1], q[0] - p[0])));
      if (bend < rad(24) || dist(q, u) < diag * 0.1) { idx.splice(dist(q, u) < diag * 0.1 && bend >= rad(24) ? (i + 1) % idx.length : i, 1); again = true; break; }
    }
  }
  if (idx.length < 3 || idx.length > 6) return null;
  if (idx.length > 4 && idx.reduce((t, k, i) => t + Math.min(1, sharp(r.slice(0, n), k, r[idx[(i + idx.length - 1) % idx.length]], r[idx[(i + 1) % idx.length]], true)), 0) / idx.length < 0.72) return null;
  const lines = idx.map((from, i) => {
    const to = i + 1 < idx.length ? idx[i + 1] : idx[0] + n, c = Math.round((to - from) * 0.15), seg = [];
    for (let k = from + c; k <= to - c; k++) seg.push(r[k % n]);
    let mx = 0, my = 0, xx = 0, xy = 0, yy = 0;
    for (const p of seg) { mx += p[0] / seg.length; my += p[1] / seg.length; }
    for (const p of seg) { xx += (p[0] - mx) ** 2; xy += (p[0] - mx) * (p[1] - my); yy += (p[1] - my) ** 2; }
    return { x: mx, y: my, a: Math.atan2(2 * xy, xx - yy) / 2 };
  });
  return idx.map((k, i) => {
    const p = lines[(i + idx.length - 1) % idx.length], q = lines[i], den = Math.sin(q.a - p.a);
    if (Math.abs(den) < 0.15) return r[k];
    const t = ((q.x - p.x) * Math.sin(q.a) - (q.y - p.y) * Math.cos(q.a)) / den, v = [p.x + t * Math.cos(p.a), p.y + t * Math.sin(p.a)];
    return dist(v, r[k]) < diag * 0.12 ? v : r[k];
  });
}

// 기울어진 타원까지: Ax²+Bxy+Cy²+Dx+Ey=1 최소제곱 맞춤
function fitEllipse(pts) {
  const n = pts.length, b = bbox(pts), mx = (b.x0 + b.x1) / 2, my = (b.y0 + b.y1) / 2, k = Math.max(b.x1 - b.x0, b.y1 - b.y0) / 2;
  const M = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]), v = [0, 0, 0, 0, 0];
  for (const p of pts) { const x = (p[0] - mx) / k, y = (p[1] - my) / k, r = [x * x, x * y, y * y, x, y]; for (let i = 0; i < 5; i++) { v[i] += r[i]; for (let j = 0; j < 5; j++) M[i][j] += r[i] * r[j]; } }
  const s = solve(M, v); if (!s) return null;
  const [A, B, C, D, E] = s, den = 4 * A * C - B * B; if (den <= 0) return null;
  const x = (B * E - 2 * C * D) / den, y = (B * D - 2 * A * E) / den, g = 1 + A * x * x + B * x * y + C * y * y, th = Math.atan2(B, A - C) / 2;
  const c = Math.cos(th), q = Math.sin(th), l1 = A * c * c + B * c * q + C * q * q, l2 = A * q * q - B * c * q + C * c * c;
  if (!(g / l1 > 0) || !(g / l2 > 0)) return null;
  const rx = Math.sqrt(g / l1), ry = Math.sqrt(g / l2); let err = 0;
  for (const p of pts) { const u = (p[0] - mx) / k - x, w = (p[1] - my) / k - y; const r = Math.hypot(u, w), f = Math.hypot((u * c + w * q) / rx, (-u * q + w * c) / ry); err += Math.abs(r - r / f) / n; }
  return { err: err * k, cx: mx + x * k, cy: my + y * k, rx: rx * k, ry: ry * k, th };
}

// 꼭짓점에서 정말 꺾였는지. 둥근 선을 꺾은선으로 잘못 보지 않게, 앞뒤 짧은 구간의 방향 차이를 변끼리의 각과 견줘요 (1이면 뾰족한 모서리)
function sharp(pts, i, prev, next, closed) {
  const n = pts.length, at = (k) => pts[closed ? (k + n) % n : Math.max(0, Math.min(n - 1, k))], ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
  const full = Math.abs(turn(ang(pts[i], next) - ang(prev, pts[i])));
  return Math.abs(turn(ang(at(i + 2), at(i + 7)) - ang(at(i - 7), at(i - 2)))) / Math.max(0.2, full);
}

// i에서 j까지가 곧은 변인지 (모서리 바로 옆의 둥글림은 빼고)
function straight(pts, i, j) {
  const a = pts[i], b = pts[j], lim = Math.max(1.5, dist(a, b) * 0.063);
  for (let k = i + 2; k <= j - 2; k++) if (distSeg(pts[k][0], pts[k][1], a[0], a[1], b[0], b[1]) > lim) return false;
  return true;
}

function closedShape(ring, diag) {
  let poly = null;
  for (const eps of [0.05, 0.075, 0.1]) {
    const v = ringCorners(ring, diag, diag * eps); if (!v) continue;
    const err = polyErr(ring, v.concat([v[0]])), score = err * [1, 1.05, 1.5, 1.6][v.length - 3];
    if (!poly || score < poly.score) poly = { v, err, score };
  }
  const ell = fitEllipse(ring); if (!ell && !poly) return null;
  if (poly && (!ell || poly.score < ell.err) && poly.err < diag * 0.03) { const [type, v] = tidyPoly(poly.v); return { type, pts: densify(v, 4, true) }; }
  if (!ell) return null;
  let { cx, cy, rx, ry, th } = ell;
  if (ell.err > 0.1 * (rx + ry) / 2 || Math.min(rx, ry) < Math.max(rx, ry) * 0.12) return null;
  if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.18) return { type: 'circle', pts: ellipseShape(cx, cy, (rx + ry) / 2, (rx + ry) / 2, 0) };
  if (Math.min(rx, ry) > Math.max(rx, ry) * 0.7 && Math.abs(turn(th, Math.PI / 2)) < rad(20)) th = Math.round(th / (Math.PI / 2)) * Math.PI / 2;
  return { type: 'ellipse', pts: ellipseShape(cx, cy, rx, ry, th) };
}

// 가로·세로에 가까우면 도형 전체를 살짝 돌려 맞춤
function level(v, a, lim = 8) {
  const off = turn(a, Math.PI / 2); if (Math.abs(off) > rad(lim)) return v;
  let cx = 0, cy = 0; for (const p of v) { cx += p[0] / v.length; cy += p[1] / v.length; }
  const c = Math.cos(-off), s = Math.sin(-off);
  return v.map((p) => [cx + (p[0] - cx) * c - (p[1] - cy) * s, cy + (p[0] - cx) * s + (p[1] - cy) * c]);
}
function regular(v) {
  const n = v.length; let cx = 0, cy = 0; for (const p of v) { cx += p[0] / n; cy += p[1] / n; }
  let r = 0, off = 0; const a0 = Math.atan2(v[0][1] - cy, v[0][0] - cx), dir = Math.sign(turn(Math.atan2(v[1][1] - cy, v[1][0] - cx) - a0)) || 1;
  v.forEach((p, i) => { r += dist(p, [cx, cy]) / n; off += turn(Math.atan2(p[1] - cy, p[0] - cx) - a0 - dir * i * TAU / n) / n; });
  const out = v.map((_, i) => { const t = a0 + off + dir * i * TAU / n; return [cx + r * Math.cos(t), cy + r * Math.sin(t)]; });
  const near = edges(out).sort((p, q) => Math.abs(turn(p.a, Math.PI)) - Math.abs(turn(q.a, Math.PI)))[0];
  return Math.abs(turn(near.a, Math.PI)) < rad(9) ? level(out, near.a, 9) : out;
}
function tidyPoly(v) {
  const n = v.length, e = edges(v), mean = e.reduce((t, x) => t + x.l, 0) / n;
  const angle = (i) => Math.PI - Math.abs(turn(e[i].a - e[(i + n - 1) % n].a));
  const even = e.every((x) => Math.abs(x.l - mean) < mean * 0.18), same = v.every((_, i) => Math.abs(angle(i) - Math.PI * (n - 2) / n) < rad(n === 3 ? 8 : 14));
  const longest = e.reduce((p, q) => (q.l > p.l ? q : p));
  const lift = () => { const f = e.filter((x) => Math.abs(turn(x.a, Math.PI / 2)) < rad(7)).sort((p, q) => q.l - p.l)[0]; return f ? level(v, f.a, 7) : v; };
  if (n === 3) {
    if (even && same) return ['triangle', regular(v)];
    const i = v.findIndex((_, k) => Math.abs(angle(k) - Math.PI / 2) < rad(8));
    if (i < 0) return ['triangle', lift()];
    // 직각삼각형: 긴 변은 두고 다른 변을 직각으로
    const p = v[i], nx = v[(i + 1) % 3], pv = v[(i + 2) % 3], [u, w] = dist(p, nx) > dist(p, pv) ? [nx, pv] : [pv, nx], d = dist(p, u);
    const ux = (u[0] - p[0]) / d, uy = (u[1] - p[1]) / d, h = -(w[0] - p[0]) * uy + (w[1] - p[1]) * ux;
    return ['triangle', level([p, u, [p[0] - uy * h, p[1] + ux * h]], Math.atan2(uy, ux))];
  }
  if (n > 4) return [n === 5 ? 'pentagon' : 'hexagon', even && same ? regular(v) : lift()];
  let c = [0, 0]; for (const p of v) c = [c[0] + p[0] / 4, c[1] + p[1] / 4];
  if (v.every((_, i) => Math.abs(angle(i) - Math.PI / 2) < rad(13))) {
    let w = (e[0].l + e[2].l) / 2, h = (e[1].l + e[3].l) / 2; const sq = Math.abs(w - h) < Math.max(w, h) * 0.08; if (sq) w = h = (w + h) / 2;
    const a0 = e[0].a, s = Math.sign(turn(e[1].a - a0)) || 1;
    let a = a0 + e.reduce((t, x) => t + turn(x.a - a0, Math.PI / 2) * x.l, 0) / (mean * 4);
    if (Math.abs(turn(a, Math.PI / 2)) < rad(8)) a = Math.round(a / (Math.PI / 2)) * Math.PI / 2;
    const ux = Math.cos(a) * w / 2, uy = Math.sin(a) * w / 2, vx = -Math.sin(a) * s * h / 2, vy = Math.cos(a) * s * h / 2;
    return [sq ? 'square' : 'rect', [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [c[0] + i * ux + j * vx, c[1] + i * uy + j * vy])];
  }
  const par = (i) => Math.abs(turn(e[i].a - e[i + 2].a, Math.PI)), like = (i) => Math.abs(e[i].l - e[i + 2].l) < Math.max(e[i].l, e[i + 2].l) * 0.24;
  if (par(0) < rad(14) && par(1) < rad(14) && like(0) && like(1)) {
    // 마주 보는 꼭짓점을 가운데에 대해 대칭으로 → 평행사변형. 네 변이 비슷하면 마름모
    let p = [(v[0][0] - v[2][0]) / 2, (v[0][1] - v[2][1]) / 2], q = [(v[1][0] - v[3][0]) / 2, (v[1][1] - v[3][1]) / 2];
    const put = () => [[c[0] + p[0], c[1] + p[1]], [c[0] + q[0], c[1] + q[1]], [c[0] - p[0], c[1] - p[1]], [c[0] - q[0], c[1] - q[1]]];
    if (Math.abs(e[0].l + e[2].l - e[1].l - e[3].l) < mean * 0.3) {
      const t = Math.atan2(p[1], p[0]), m = Math.hypot(...q), s = Math.sign(p[0] * q[1] - p[1] * q[0]);
      q = [-Math.sin(t) * m * s, Math.cos(t) * m * s];
      const o = put(), f = edges(o).find((x) => Math.abs(turn(x.a, Math.PI / 2)) < rad(7)); return ['rhombus', level(o, f ? f.a : t)];
    }
    const o = put(), oe = edges(o); return ['parallelogram', level(o, (oe[0].l > oe[1].l ? oe[0] : oe[1]).a)];
  }
  const k = par(0) < par(1) ? 0 : 1;
  if (par(k) < rad(9)) {
    // 사다리꼴: 두 밑변을 똑같은 방향으로
    const base = e[k].l > e[k + 2].l ? e[k].a : e[k + 2].a, o = v.slice();
    for (const i of [k, k + 2]) {
      const m = mid(v[i], v[(i + 1) % 4]), h = e[i].l / 2, t = Math.abs(turn(e[i].a - base)) < 1 ? base : base + Math.PI;
      o[i] = [m[0] - h * Math.cos(t), m[1] - h * Math.sin(t)]; o[(i + 1) % 4] = [m[0] + h * Math.cos(t), m[1] + h * Math.sin(t)];
    }
    return ['trapezoid', level(o, base)];
  }
  return ['quad', lift()];
}

// 한 번에 그린 화살표인지: 곧은 몸통 끝에서 되돌아와 양쪽으로 짧게 꺾인 모양
function fitArrow(pts, diag) {
  const a = pts[0], most = Math.max(...pts.map((p) => dist(a, p)));
  let far = pts.findIndex((p) => dist(a, p) > most * 0.96);   // 날개를 그리며 끝을 두 번 지나므로 처음 닿은 때를 봐요
  while (far + 1 < pts.length && dist(a, pts[far + 1]) > dist(a, pts[far])) far++;
  const tip = pts[far], L = dist(a, tip);
  if (far < pts.length * 0.4 || far > pts.length - 5 || L < diag * 0.8) return null;
  for (let i = 0; i <= far; i++) if (distSeg(pts[i][0], pts[i][1], a[0], a[1], tip[0], tip[1]) > L * 0.06) return null;
  const ux = (tip[0] - a[0]) / L, uy = (tip[1] - a[1]) / L; let up = 0, down = 0, head = 0;
  for (let i = far; i < pts.length; i++) {
    const x = pts[i][0] - tip[0], y = pts[i][1] - tip[1], back = -(x * ux + y * uy), side = -x * uy + y * ux;
    if (back > L * 0.5 || Math.abs(side) > L * 0.4) return null;
    up = Math.max(up, side); down = Math.max(down, -side); head = Math.max(head, Math.hypot(x, y));
  }
  if (Math.min(up, down) < Math.max(3, L * 0.03) || Math.min(up, down) < Math.max(up, down) * 0.3) return null;
  return { type: 'arrow', pts: arrowShape(a, tip, head), a, b: tip, head };
}

function openShape(pts, diag, path) {
  const arrow = fitArrow(pts, diag); if (arrow) return arrow;
  // 꺾은선(각), 원호, 포물선 중 실제 필기에 가장 가까운 것
  const cands = [];
  const v = rdp(pts.map((p, i) => [p[0], p[1], i]), diag * 0.06);
  if (v.length >= 3 && v.length <= 6 && v.slice(1, -1).every((p, i) => sharp(pts, p[2], v[i], v[i + 2]) > 0.7) && v.slice(1).every((q, i) => straight(pts, v[i][2], q[2]))) cands.push({ type: 'poly', err: polyErr(pts, v), make: () => densify(v) });
  if (diag >= 30) {
    const arc = fitArc(pts, diag); if (arc) cands.push(arc);
    const par = fitParabola(pts, diag); if (par) cands.push(par);
  }
  cands.sort((p, q) => p.err - q.err);
  // 꺾은선은 각 변이 곧을 때만 (물결처럼 휜 선은 아래에서 곡선으로 다듬음)
  const best = cands.find((c) => (c.type === 'poly' ? c.err < Math.max(1.5, diag * 0.02) : c.err < diag * 0.045));
  if (best) return { type: best.type, pts: best.make() };
  // 길게 그린 물결·S자 곡선은 떨림만 다듬어서 매끈하게
  if (diag >= 60 && path < diag * 4) { const c = smoothCurve(pts, diag); if (c) return { type: 'curve', pts: c }; }
  return null;
}

// 멈춘 채 얼마나 기다려야 도형으로 바꿀지(ms). size는 화면에서 보이는 크기(대각선).
// 글씨 크기는 오래 멈춰야 하고, 더 작으면 바꾸지 않아서 'ㅇ', 'ㅡ', '1' 같은 글자가 도형이 되지 않아요
export function snapWait(type, size) {
  const open = ['poly', 'arc', 'parabola', 'curve'].includes(type);
  const [min, big] = open ? [90, 150] : type === 'line' ? [60, 110] : [50, 100];
  return size < min ? Infinity : size < big ? 1000 : 500;
}

// 도형으로 바뀐 뒤 펜을 떼지 않고 from에서 to로 끌 때의 새 점들.
// 직선·화살표는 끝이 펜을 따라오고, 닫힌 도형은 가운데를 두고, 열린 곡선은 시작점을 두고 크기와 방향이 바뀌어요
export function dragShape(sh, from, to) {
  if (sh.type === 'line' || sh.type === 'arrow') {
    const e = [sh.b[0] + to[0] - from[0], sh.b[1] + to[1] - from[1]];
    return sh.type === 'line' ? lineShape(sh.a, e) : arrowShape(sh.a, e, sh.head);
  }
  const b = bbox(sh.pts), P = sh.pts, open = dist(P[0], P[P.length - 1]) > Math.hypot(b.x1 - b.x0, b.y1 - b.y0) * 0.3;
  const c = open ? P[0] : [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const r0 = Math.max(6, dist(c, from)), k = Math.min(20, Math.max(0.15, dist(c, to) / r0));
  // 조금 비뚤게 끌면 방향은 그대로 두고, 90도 단위에 가까우면 딱 맞춤
  let t = turn(Math.atan2(to[1] - c[1], to[0] - c[0]) - Math.atan2(from[1] - c[1], from[0] - c[0]));
  if (sh.type === 'circle' || Math.abs(turn(t, Math.PI / 2)) < rad(7)) t = sh.type === 'circle' ? 0 : Math.round(t / (Math.PI / 2)) * Math.PI / 2;
  const x = k * Math.cos(t), y = k * Math.sin(t);
  return P.map((p) => [round2(c[0] + (p[0] - c[0]) * x - (p[1] - c[1]) * y), round2(c[1] + (p[0] - c[0]) * y + (p[1] - c[1]) * x), 0.5]);
}

function polyErr(pts, v) {
  let e = 0;
  for (const p of pts) {
    let m = Infinity;
    for (let i = 1; i < v.length; i++) m = Math.min(m, distSeg(p[0], p[1], v[i - 1][0], v[i - 1][1], v[i][0], v[i][1]));
    e += m;
  }
  return e / pts.length;
}

// 연립방정식 (가우스 소거)
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-12) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

// 원호: 원 방정식 x²+y²+Dx+Ey+F=0 최소제곱 맞춤
export function fitArc(pts, diag) {
  const n = pts.length;
  let mx = 0, my = 0;
  for (const p of pts) { mx += p[0] / n; my += p[1] / n; }
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const p of pts) {
    const x = p[0] - mx, y = p[1] - my, z = -(x * x + y * y), row = [x, y, 1];
    for (let i = 0; i < 3; i++) { b[i] += row[i] * z; for (let j = 0; j < 3; j++) A[i][j] += row[i] * row[j]; }
  }
  const sol = solve(A, b); if (!sol) return null;
  const cx = -sol[0] / 2, cy = -sol[1] / 2, r2 = cx * cx + cy * cy - sol[2];
  if (!(r2 > 0)) return null;
  const r = Math.sqrt(r2);
  if (r > diag * 3 || r < 8) return null;
  let err = 0, maxE = 0;
  for (const p of pts) { const e = Math.abs(Math.hypot(p[0] - mx - cx, p[1] - my - cy) - r); err += e; maxE = Math.max(maxE, e); }
  err /= n;
  if (err > Math.max(1.5, r * 0.04) || maxE > r * 0.14) return null;
  // 그린 방향대로 각도를 이어 붙여 얼마나 돌았는지 계산
  const a0 = Math.atan2(pts[0][1] - my - cy, pts[0][0] - mx - cx);
  let prev = a0, total = 0, back = 0;
  for (let i = 1; i < n; i++) {
    const a = Math.atan2(pts[i][1] - my - cy, pts[i][0] - mx - cx);
    let d = a - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    total += d; prev = a;
  }
  prev = a0;
  for (let i = 1; i < n; i++) {
    const a = Math.atan2(pts[i][1] - my - cy, pts[i][0] - mx - cx);
    let d = a - prev; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.sign(d) !== Math.sign(total)) back += Math.abs(d);
    prev = a;
  }
  const span = Math.abs(total);
  if (span < 0.35 || span > Math.PI * 1.9 || back > span * 0.12) return null;
  return {
    type: 'arc', err,
    make: () => {
      const m = Math.max(16, Math.round(span * r / 4));
      const out = [];
      for (let i = 0; i <= m; i++) { const t = a0 + total * i / m; out.push([round2(mx + cx + r * Math.cos(t)), round2(my + cy + r * Math.sin(t)), 0.5]); }
      return out;
    },
  };
}

// 포물선: 가로축·세로축·양 끝을 이은 방향 중 하나를 축으로 y = ax² + bx + c 맞춤
export function fitParabola(pts, diag) {
  const n = pts.length, a = pts[0], z = pts[n - 1];
  const frames = [0, Math.PI / 2];
  const chord = Math.atan2(z[1] - a[1], z[0] - a[0]);
  if (Math.hypot(z[0] - a[0], z[1] - a[1]) > diag * 0.4) frames.push(chord);
  let best = null;
  frames.forEach((th, fi) => {
    const c = Math.cos(th), s = Math.sin(th);
    const q = pts.map((p) => [p[0] * c + p[1] * s, -p[0] * s + p[1] * c]);
    // 이 축 방향으로 한쪽으로만 가야 함 (되돌아간 거리 6% 이하)
    let fwd = 0, bwd = 0;
    for (let i = 1; i < n; i++) { const d = q[i][0] - q[i - 1][0]; if (d > 0) fwd += d; else bwd -= d; }
    const dir = fwd >= bwd ? 1 : -1, run = Math.max(fwd, bwd), back = Math.min(fwd, bwd);
    if (run < diag * 0.3 || back > run * 0.06) return;
    let ux = 0; for (const p of q) ux += p[0] / n;
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    for (const p of q) {
      const x = p[0] - ux, row = [x * x, x, 1];
      for (let i = 0; i < 3; i++) { b[i] += row[i] * p[1]; for (let j = 0; j < 3; j++) A[i][j] += row[i] * row[j]; }
    }
    const k = solve(A, b); if (!k) return;
    let err = 0, maxE = 0;
    for (const p of q) { const x = p[0] - ux, e = Math.abs(k[0] * x * x + k[1] * x + k[2] - p[1]); err += e; maxE = Math.max(maxE, e); }
    err /= n;
    let x0 = q[0][0], x1 = q[n - 1][0];
    if ((x1 - x0) * dir < 0) return;
    const half = Math.abs(x1 - x0) / 2;
    if (Math.abs(k[0]) * half * half < diag * 0.06) return; // 거의 직선
    if (err > Math.max(1.5, diag * 0.03) || maxE > diag * 0.1) return;
    const score = fi < 2 ? err : err * 1.25; // 가로·세로축(그래프)을 조금 더 선호
    if (!best || score < best.score) {
      best = {
        type: 'parabola', err, score,
        make: () => {
          const m = Math.max(24, Math.round(Math.abs(x1 - x0) / 4));
          const out = [];
          for (let i = 0; i <= m; i++) {
            const x = x0 + (x1 - x0) * i / m, y = k[0] * (x - ux) * (x - ux) + k[1] * (x - ux) + k[2];
            out.push([round2(x * c - y * s), round2(x * s + y * c), 0.5]);
          }
          return out;
        },
      };
    }
  });
  if (best) delete best.score;
  return best;
}

// 떨림을 걸러낸 뒤 카트멀-롬 곡선으로 매끈하게
function smoothCurve(pts, diag) {
  const v = rdp(pts, Math.max(2, diag * 0.025));
  if (v.length < 3 || v.length > 24) return null;
  const P = [v[0]].concat(v, [v[v.length - 1]]);
  const out = [];
  for (let i = 1; i < P.length - 2; i++) {
    const p0 = P[i - 1], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2];
    const m = Math.max(4, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 4));
    for (let k = 0; k < m; k++) {
      const t = k / m, t2 = t * t, t3 = t2 * t;
      const f = (a0, a1, a2, a3) => 0.5 * (2 * a1 + (-a0 + a2) * t + (2 * a0 - 5 * a1 + 4 * a2 - a3) * t2 + (-a0 + 3 * a1 - 3 * a2 + a3) * t3);
      out.push([round2(f(p0[0], p1[0], p2[0], p3[0])), round2(f(p0[1], p1[1], p2[1], p3[1])), 0.5]);
    }
  }
  const last = v[v.length - 1];
  out.push([round2(last[0]), round2(last[1]), 0.5]);
  return out;
}

// ---------- 펜으로 문질러 지우기 ----------
// 한 방향으로 여러 번 왔다 갔다 한 획인지 (주축에 투영해서 방향이 3번 넘게 크게 바뀌면)
export function isScratch(raw) {
  const n = raw.length;
  if (n < 10) return false;
  let mx = 0, my = 0;
  for (const p of raw) { mx += p[0] / n; my += p[1] / n; }
  let sxx = 0, syy = 0, sxy = 0;
  for (const p of raw) { const x = p[0] - mx, y = p[1] - my; sxx += x * x; syy += y * y; sxy += x * y; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
  const proj = raw.map((p) => (p[0] - mx) * ux + (p[1] - my) * uy);
  const ext = Math.max(...proj) - Math.min(...proj);
  if (ext < 10) return false;
  let path = 0;
  for (let i = 1; i < n; i++) path += Math.hypot(raw[i][0] - raw[i - 1][0], raw[i][1] - raw[i - 1][1]);
  if (path < ext * 2.8) return false;
  const hy = Math.max(4, ext * 0.3);
  let dir = 0, peak = proj[0], rev = 0;
  for (const v of proj) {
    if (dir === 0) { if (Math.abs(v - proj[0]) > hy) { dir = Math.sign(v - proj[0]); peak = v; } continue; }
    if ((v - peak) * dir > 0) peak = v;
    else if ((peak - v) * dir > hy) { rev++; dir = -dir; peak = v; }
  }
  return rev >= 3;
}

function hull(pts) {
  const P = pts.map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return P;
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}

// 문지른 자리에 덮인 획 id들 (획의 절반 이상이 문지른 범위 안에 있고, 문지른 선이 실제로 닿은 획)
export function scratchTargets(strokes, raw, size = 3) {
  const H = hull(raw);
  if (H.length < 3) return [];
  const margin = Math.max(4, size * 2), r = Math.max(4, size * 1.2);
  const near = (x, y) => {
    if (pointInPoly(x, y, H)) return true;
    for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length]; if (distSeg(x, y, a[0], a[1], b[0], b[1]) <= margin) return true; }
    return false;
  };
  const step = Math.max(1, Math.floor(raw.length / 120));
  const out = [];
  for (const s of strokes) {
    if (!s.pts || !s.pts.length) continue;
    let inside = 0;
    for (const p of s.pts) if (near(p[0], p[1])) inside++;
    if (inside / s.pts.length < 0.5) continue;
    let hit = false;
    for (let i = 0; i < raw.length && !hit; i += step) hit = strokeHit(s, raw[i][0], raw[i][1], r);
    if (hit) out.push(s.id);
  }
  return out;
}

// ---------- 메시지 분할 전송 ----------
export const CHUNK = 15000;
export function splitMessage(str) {
  if (str.length <= CHUNK) return [str];
  const id = uid(8), n = Math.ceil(str.length / CHUNK), out = [];
  for (let i = 0; i < n; i++) out.push(JSON.stringify({ t: '~', id, i, n, d: str.slice(i * CHUNK, (i + 1) * CHUNK) }));
  return out;
}
export class Reassembler {
  constructor() { this.parts = new Map(); }
  reset() { this.parts.clear(); }
  // 문자열 메시지를 받아 완성된 객체를 돌려줌 (아직이면 null)
  push(raw) {
    const m = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (m.t !== '~') return m;
    let e = this.parts.get(m.id);
    if (!e) { e = { n: m.n, got: 0, arr: new Array(m.n) }; this.parts.set(m.id, e); }
    if (e.arr[m.i] === undefined) { e.arr[m.i] = m.d; e.got++; }
    if (e.got === e.n) { this.parts.delete(m.id); return JSON.parse(e.arr.join('')); }
    return null;
  }
}

// "3-10, 15" 같은 쪽 범위를 [3,4,...,10,15]로. 비어 있으면 1..max 전체. 잘못되면 []
export function parseRange(text, max) {
  const t = String(text || '').replace(/\s+/g, '').replace(/[~–—]/g, '-');
  if (!t) return Array.from({ length: max }, (_, i) => i + 1);
  const out = [], seen = new Set();
  for (const part of t.split(/[,，、]/)) {
    if (!part) continue;
    const m = /^(\d+)(?:-(\d*))?$/.exec(part);
    if (!m) return [];
    let a = +m[1], b = m[2] === undefined ? a : m[2] === '' ? max : +m[2];
    if (a > b) [a, b] = [b, a];
    a = Math.max(1, a); b = Math.min(max, b);
    for (let i = a; i <= b; i++) if (!seen.has(i)) { seen.add(i); out.push(i); }
  }
  return out;
}

// ---------- 모든 기기의 화면(노트·쪽·위치·확대) 맞추기 ----------
// 화면 크기가 달라도 같은 곳을 보도록, 폭에 맞춘 크기를 1로 친 배율(r)과 쪽 안의 자리로 주고받아요.
//  view { nb, p, i(지금 쪽), a(화면 맨 위에 걸친 쪽), y(그 쪽에서 화면 맨 위 자리), x(화면 가운데의 가로 자리), r, id }
export const ZOOM_MIN = 0.12, ZOOM_MAX = 8;
const TOP = -14;   // 쪽을 넘겼을 때 쪽 위에 남기는 틈
// 여백은 폭에 따라 천천히 바뀌어요 (경계선을 끌 때 종이 크기가 한 번에 튀지 않게)
export function fitZoom(W) { const pad = 8 + 20 * Math.min(1, Math.max(0, (W - 500) / 100)); return Math.max(ZOOM_MIN, Math.min(2, (W - pad * 2) / PAGE_W)); }
export function camToView(cam, W, lay) {
  let k = lay.findIndex((l) => l.y + l.p.h > cam.y); if (k < 0) k = lay.length - 1;
  return { a: lay[k].p.id, y: round2(cam.y - lay[k].y), x: round2(cam.x + W / cam.z / 2), r: Math.round(cam.z / fitZoom(W) * 1e5) / 1e5 };
}
// 그 쪽이 아직 없으면 null
export function viewToCam(v, W, lay) {
  const l = lay.find((q) => q.p.id === v.a); if (!l) return null;
  const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.r * fitZoom(W)));
  return { x: v.x - W / z / 2, y: l.y + v.y, z };
}
export function pageView(nb, pages, i, prev) {
  i = Math.max(0, Math.min(pages.length - 1, i | 0));
  return { nb, p: pages[i].id, i, a: pages[i].id, y: TOP, x: prev ? prev.x : PAGE_W / 2, r: prev ? prev.r : 1 };
}
// 받은 메시지를 확인하고 필요한 것만 남김. 옛 앱은 쪽만 보내요(a가 없음)
export function cleanView(m) {
  if (!m || (m.nb !== 't' && m.nb !== 's') || typeof m.p !== 'string') return null;
  const v = { nb: m.nb, p: m.p, i: Math.max(0, m.i | 0) };
  if (typeof m.id === 'string') v.id = m.id.slice(0, 40);
  for (const k of ['sw', 'bg', 'fix', 'focus']) if (m[k]) v[k] = 1;
  if (m.a === undefined) return { ...v, old: 1 };
  if (typeof m.a !== 'string' || ![m.x, m.y, m.r].every(Number.isFinite) || !(m.r > 0)) return null;
  return { ...v, a: m.a, x: Math.min(1e5, Math.max(-1e5, m.x)), y: Math.min(1e6, Math.max(-1e6, m.y)), r: Math.min(100, Math.max(0.01, m.r)) };
}

// 방을 연 기기(host)가 순서를 정해요. 다른 기기는 넘긴 것을 host에 보내고, host는 받은 차례대로 보낸 기기까지 포함해
// 모두에게 돌려줘요. 내가 넘긴 것이 돌아오기 전에 온 것은 내 것보다 앞선 것이라 건너뛰어요.
// 그래서 동시에 넘겨도 모든 기기가 같은 곳에서 멈추고, 따라 움직인 것은 다시 보내지 않아서 돌고 돌지 않아요.
// o: { host, now, later(fn,ms), linked(), send(v, from), reply(from, v), pages(nb), show(nb, v), goNb(nb), busy(), idle(), save() }
export class ViewSync {
  constructor(o) {
    this.o = o; this.me = uid(8); this.n = 0; this.echo = true;
    this.views = { t: null, s: null }; this.last = null;
    this.out = new Set(); this.outAt = -1e9; this.outT = 0; this.tab = null;   // 아직 안 보낸 내 넘김
    this.wait = {}; this.skip = {};                                           // 돌아오길 기다리는 내 넘김 / 그동안 건너뛴 것
    this.held = {}; this.want = null; this.penAt = -1e9; this.tickT = 0;      // 쓰는 중이라 미뤄 둔 것 / 옮겨 갈 노트
  }
  load(d) {
    for (const nb of ['t', 's']) { const v = cleanView(d && d[nb]); if (v && !v.old) this.views[nb] = v; }
    if (d && this.views[d.last]) this.last = d.last;
    this.fixPages();
  }
  dump() { return { t: this.views.t, s: this.views.s, last: this.last }; }
  known(v) { return this.o.pages(v.nb).some((p) => p.id === v.a); }
  // host는 두 노트의 자리를 늘 갖고 있어요. 보던 쪽이 지워졌으면 그 차례의 쪽으로
  fixPages() {
    for (const nb of ['t', 's']) {
      const v = this.views[nb];
      if (v ? !this.known(v) : this.o.host) {
        this.views[nb] = pageView(nb, this.o.pages(nb), v ? v.i : 0, v);
        if (v) this.hold(nb);
      }
    }
  }
  docChanged() { this.fixPages(); this.settle(); }
  // 이 기기에서 넘기거나 움직이거나 확대·축소함. tab: 노트를 바꿈
  local(v, tab = false) {
    const nb = v.nb;
    this.views[nb] = v; this.last = nb; delete this.held[nb]; delete this.skip[nb]; this.want = null; this.o.save();
    if (!this.o.linked()) return;
    this.out.delete(nb); this.out.add(nb); if (tab) this.tab = nb;
    const left = this.outAt + 70 - this.o.now();
    if (left <= 0) this.flush(); else if (!this.outT) this.outT = this.o.later(() => { this.outT = 0; this.flush(); }, left);
  }
  flush() {
    const list = [...this.out], tab = this.tab; this.out.clear(); this.tab = null;
    if (!list.length || !this.o.linked()) return;
    this.outAt = this.o.now();
    for (const nb of list) {
      const v = { ...this.views[nb], id: this.me + ':' + (++this.n) }; delete v.sw; if (tab === nb) v.sw = 1;
      this.views[nb] = v;
      if (!this.o.host && this.echo) this.wait[nb] = { id: v.id, at: this.o.now() };
      this.o.send(v, null);
    }
    this.tick();
  }
  // from: host에서 이 메시지를 보낸 연결
  receive(v, from = null) {
    if (!v) return;
    const nb = v.nb;
    if (v.focus) { this.focus(nb); return; }
    if (v.old) {   // 옛 앱: 쪽이 바뀌었을 때만 넘긴 것으로 봐요
      const cur = this.views[nb], i = this.o.pages(nb).findIndex((p) => p.id === v.p);
      if (i < 0 || (cur && cur.p === v.p)) return;
      v = { ...pageView(nb, this.o.pages(nb), i, cur), id: v.id };
    }
    if (this.o.host) {
      this.flush();   // 내가 먼저 넘긴 것부터
      if (!this.known(v)) { this.o.reply(from, { ...this.views[nb], id: v.id, fix: 1 }); return; }
      delete v.bg; delete v.fix;
      this.o.send(v, from); this.take(v, true); return;
    }
    const w = this.wait[nb], mine = !!v.id && v.id.startsWith(this.me + ':');
    if (w && v.id === w.id) { delete this.wait[nb]; delete this.skip[nb]; if (!v.fix) return; }
    else if (w || this.out.has(nb)) { if (!mine) this.skip[nb] = v; return; }
    // 다른 노트에서 내가 넘긴 것이 아직 안 돌아왔으면 내 것이 나중이라, 보던 노트는 바꾸지 않아요
    this.take(v, !v.bg && !v.fix && !this.out.size && !Object.keys(this.wait).length);
  }
  take(v, sw) {
    const nb = v.nb, now = v.sw;
    v = { ...v }; for (const k of ['sw', 'bg', 'fix']) delete v[k];
    this.views[nb] = v; this.fixPages();   // 넘기는 사이 지워진 쪽이면 그 차례의 쪽으로
    if (sw) { this.last = nb; this.want = { nb, now: !!now, at: this.o.now() }; }
    this.o.save(); this.hold(nb); this.settle();
  }
  hold(nb) { if (this.views[nb] && this.held[nb] === undefined) this.held[nb] = this.o.now(); }
  // 상대가 나란히 보기에서 다른 노트를 만지기 시작함: 이 기기가 쉬고 있을 때만 그 노트로
  focus(nb) { if (this.out.size || Object.keys(this.wait).length || (this.want && this.want.now)) return; this.want = { nb, now: false, at: this.o.now() }; this.settle(); }
  released(wrote) { if (wrote) this.penAt = this.o.now(); this.settle(); }
  // 미뤄 둔 것을 보여 줌. 쓰는 중에는 절대 움직이지 않고, 획과 획 사이에는 조금 기다려요 (오래 미뤘으면 펜을 떼자마자)
  settle() {
    const now = this.o.now(), ready = (at) => now - this.penAt >= 350 || now - at >= 1500;
    if (!this.o.busy()) {
      const w = this.want;
      if (w && (w.now ? ready(w.at) : this.o.idle()) && this.o.goNb(w.nb) !== false && this.want === w) this.want = null;
      for (const nb of Object.keys(this.held)) if (ready(this.held[nb]) && this.o.show(nb, this.views[nb])) delete this.held[nb];
    }
    this.tick();
  }
  tick() {
    if (this.tickT || !(this.want || Object.keys(this.held).length || Object.keys(this.wait).length)) return;
    this.tickT = this.o.later(() => {
      this.tickT = 0;
      for (const nb of Object.keys(this.wait)) if (this.o.now() - this.wait[nb].at > 3000) {
        const v = this.skip[nb]; delete this.wait[nb]; delete this.skip[nb]; if (v) this.take(v, false);
      }
      this.settle();
    }, 80);
  }
  // 연결이 끊김: 내가 보낸 것은 더 기다리지 않고, 다시 이어지면 host의 화면에 맞춰요
  clear() { this.wait = {}; this.skip = {}; this.out.clear(); this.tab = null; }
}
