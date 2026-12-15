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
  return n;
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
  }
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

export function strokeHit(s, x, y, r) {
  const pts = s.pts, rr = r + s.size / 2;
  if (pts.length === 1) return Math.hypot(pts[0][0] - x, pts[0][1] - y) <= rr;
  for (let i = 1; i < pts.length; i++) {
    if (distSeg(x, y, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]) <= rr) return true;
  }
  return false;
}

// 부분 지우개: 반경 안의 부분을 잘라 남은 조각들을 반환. 안 닿으면 null
export function splitStroke(s, x, y, r) {
  const rr = r + s.size * 0.35;
  // 점 간격이 넓으면 촘촘하게 채워서 판정
  const dense = [];
  const step = Math.max(1, r / 2);
  for (let i = 0; i < s.pts.length; i++) {
    const p = s.pts[i];
    if (i > 0) {
      const q = s.pts[i - 1];
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      const n = Math.floor(d / step);
      for (let k = 1; k < n; k++) {
        const t = k / n;
        dense.push([round2(q[0] + (p[0] - q[0]) * t), round2(q[1] + (p[1] - q[1]) * t), q[2] + (p[2] - q[2]) * t]);
      }
    }
    dense.push(p.slice());
  }
  let hit = false;
  const runs = [];
  let cur = [];
  for (const p of dense) {
    if (Math.hypot(p[0] - x, p[1] - y) <= rr) {
      hit = true;
      if (cur.length) { runs.push(cur); cur = []; }
    } else cur.push(p);
  }
  if (cur.length) runs.push(cur);
  if (!hit) return null;
  return runs.filter((r2) => r2.length >= 2 || (r2.length === 1 && s.pts.length === 1))
    .map((pts) => ({ ...s, id: uid(), pts, shape: undefined }));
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

// ---------- 도형 인식 (그리고 잠깐 멈추면 반듯하게) ----------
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

export function lineShape(a, b) { return densify([a, b]); }

export function recognizeShape(raw) {
  if (raw.length < 4) return null;
  const pts = raw.map((p) => [p[0], p[1]]);
  const b = bbox(pts);
  const w = b.x1 - b.x0, h = b.y1 - b.y0, diag = Math.hypot(w, h);
  if (diag < 12) return null;
  const a = pts[0], z = pts[pts.length - 1];
  const len = Math.hypot(z[0] - a[0], z[1] - a[1]);
  let maxDev = 0;
  for (const p of pts) maxDev = Math.max(maxDev, distSeg(p[0], p[1], a[0], a[1], z[0], z[1]));
  if (len > diag * 0.85 && maxDev < Math.max(6, len * 0.08)) {
    return { type: 'line', pts: densify([a, z]), a, b: z };
  }
  let path = 0;
  for (let i = 1; i < pts.length; i++) path += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  const closed = len < diag * 0.3 && path > diag * 1.6;
  if (closed) {
    const ring = pts.concat([pts[0]]);
    let v = rdp(ring, diag * 0.085);
    v = v.slice(0, -1);
    // 시작점 근처 중복 꼭짓점 정리
    const merged = [];
    for (const p of v) if (!merged.some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < diag * 0.12)) merged.push(p);
    const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
    let rx = w / 2, ry = h / 2;
    // 타원과 다각형 중 실제 필기에 더 가까운 쪽을 고름
    let ellErr = 0;
    for (const p of pts) ellErr += Math.abs(Math.hypot((p[0] - cx) / Math.max(rx, 1), (p[1] - cy) / Math.max(ry, 1)) - 1) * (rx + ry) / 2;
    ellErr /= pts.length;
    if (merged.length === 3 || merged.length === 4) {
      let polyErr = 0;
      for (const p of pts) {
        let m = Infinity;
        for (let i = 0; i < merged.length; i++) { const a2 = merged[i], b2 = merged[(i + 1) % merged.length]; m = Math.min(m, distSeg(p[0], p[1], a2[0], a2[1], b2[0], b2[1])); }
        polyErr += m;
      }
      polyErr /= pts.length;
      if (polyErr < ellErr * 0.8) {
        if (merged.length === 3) return { type: 'triangle', pts: densify(merged, 4, true) };
        let axis = true;
        for (let i = 0; i < 4; i++) {
          const p = merged[i], q = merged[(i + 1) % 4];
          const ang = Math.abs(Math.atan2(q[1] - p[1], q[0] - p[0])) % (Math.PI / 2);
          if (Math.min(ang, Math.PI / 2 - ang) > 0.2) axis = false;
        }
        const poly = axis ? [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]] : merged;
        return { type: 'rect', pts: densify(poly, 4, true) };
      }
    }
    // 타원/원 (너무 삐뚤면 보정하지 않음)
    if (ellErr > 0.16 * (rx + ry) / 2) return null;
    if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.18) { rx = ry = (rx + ry) / 2; }
    const n = Math.max(40, Math.round((rx + ry) * 0.6));
    const e = [];
    for (let i = 0; i <= n; i++) {
      const t = (i / n) * Math.PI * 2;
      e.push([round2(cx + rx * Math.cos(t)), round2(cy + ry * Math.sin(t)), 0.5]);
    }
    return { type: rx === ry ? 'circle' : 'ellipse', pts: e };
  }
  // 열린 꺾은선 (화살표 꺾임, 각 등)
  const v = rdp(pts, diag * 0.07);
  if (v.length <= 5) return { type: 'poly', pts: densify(v) };
  return null;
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
