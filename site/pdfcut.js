// pdfcut.js — PDF에서 고른 쪽만 떼어 작은 PDF로 만들어요.
// 고르지 않은 쪽(답지 등)은 학생 기기로 가면 안 돼서, 고른 쪽을 그리는 데 쓰는 것만 옮겨 담아요.
// 읽지 못하는 PDF(잠긴 것, 깨진 것)는 오류를 내고, 부른 쪽에서 다른 방법을 써요.
const WS = new Set([0, 9, 10, 12, 13, 32]), DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);
const enc = new TextEncoder();
const text = (b, a = 0, z = b.length) => { let s = ''; for (let i = a; i < z; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, Math.min(z, i + 8192))); return s; };
class Ref { constructor(n) { this.n = n; } }
class Raw { constructor(b) { this.b = b; } get s() { return text(this.b); } }        // 이름·숫자·글자: 읽은 그대로
class Stream { constructor(d, b) { this.d = d; this.b = b; } }
const name = (v) => (v instanceof Raw && v.b[0] === 47 ? v.s.slice(1) : null);
const num = (v) => { const n = v instanceof Raw ? Number(v.s) : NaN; if (!Number.isFinite(n)) throw new Error('숫자가 아님'); return n; };

class Lexer {
  constructor(b, p = 0) { this.b = b; this.p = p; }
  ws() {
    const b = this.b;
    for (;;) {
      while (WS.has(b[this.p])) this.p++;
      if (b[this.p] !== 37) return;
      while (this.p < b.length && b[this.p] !== 10 && b[this.p] !== 13) this.p++;
    }
  }
  word() { const a = this.p; while (this.p < this.b.length && !WS.has(this.b[this.p]) && !DELIM.has(this.b[this.p])) this.p++; return text(this.b, a, this.p); }
  int() { this.ws(); const w = this.word(); if (!/^\d+$/.test(w)) throw new Error('숫자 자리가 아님'); return +w; }
  value(deep = 0) {
    if (deep > 200) throw new Error('너무 깊음');
    this.ws();
    const b = this.b, a = this.p, c = b[a];
    if (c === undefined) throw new Error('끝까지 읽음');
    if (c === 60 && b[a + 1] === 60) {
      this.p += 2; const d = new Map();
      for (;;) {
        this.ws();
        if (b[this.p] === 62 && b[this.p + 1] === 62) { this.p += 2; return d; }
        const k = name(this.value(deep + 1)); if (k === null) throw new Error('이름 자리가 아님');
        d.set(k, this.value(deep + 1));
      }
    }
    if (c === 91) { this.p++; const out = []; for (;;) { this.ws(); if (b[this.p] === 93) { this.p++; return out; } out.push(this.value(deep + 1)); } }
    if (c === 60) { while (b[this.p] !== 62) if (++this.p >= b.length) throw new Error('글자가 안 끝남'); this.p++; return new Raw(b.subarray(a, this.p)); }
    if (c === 40) {
      let n = 0;
      do { const x = b[this.p++]; if (x === undefined) throw new Error('글자가 안 끝남'); if (x === 92) this.p++; else if (x === 40) n++; else if (x === 41) n--; } while (n);
      return new Raw(b.subarray(a, this.p));
    }
    if (c === 47) { this.p++; this.word(); return new Raw(b.subarray(a, this.p)); }
    const w = this.word(); if (!w) throw new Error('모르는 글자');
    if (/^\d+$/.test(w)) {   // "12 0 R" 인지
      const back = this.p; this.ws(); const g = this.word();
      if (/^\d+$/.test(g)) { this.ws(); if (b[this.p] === 82 && (this.p + 1 >= b.length || WS.has(b[this.p + 1]) || DELIM.has(b[this.p + 1]))) { this.p++; return new Ref(+w); } }
      this.p = back;
    }
    return new Raw(b.subarray(a, this.p));
  }
}

async function inflate(b) {
  const ds = new DecompressionStream('deflate'), w = ds.writable.getWriter(), r = ds.readable.getReader(), out = [];
  w.write(b).catch(() => {}); w.close().catch(() => {});
  let n = 0;
  try { for (;;) { const { done, value } = await r.read(); if (done) break; out.push(value); n += value.length; if (n > 3e8) throw new Error('너무 큼'); } } catch (e) { if (!n) throw e; }
  const all = new Uint8Array(n); let at = 0; for (const x of out) { all.set(x, at); at += x.length; }
  return all;
}

class Pdf {
  constructor(b) { this.b = b; this.at = new Map(); this.objs = new Map(); this.packs = new Map(); this.trailer = null; }
  async open() {
    const tail = text(this.b, Math.max(0, this.b.length - 2048)), k = tail.lastIndexOf('startxref'); if (k < 0) throw new Error('목차가 없음');
    const todo = [parseInt(tail.slice(k + 9).trim(), 10)], seen = new Set();
    while (todo.length) {
      const p = todo.shift(); if (seen.has(p)) continue; seen.add(p);
      if (!(p >= 0 && p < this.b.length)) throw new Error('목차 자리가 틀림');
      const L = new Lexer(this.b, p); L.ws();
      let d;
      if (text(this.b, L.p, L.p + 4) === 'xref') {
        L.p += 4;
        for (;;) {
          L.ws(); if (this.b[L.p] === 116) break;
          const from = L.int(), n = L.int();
          for (let i = 0; i < n; i++) { const off = L.int(); L.int(); L.ws(); if (L.word() === 'n') this.mark(from + i, { off }); else this.mark(from + i, null); }
        }
        L.p += 7; d = L.value();
        if (d.has('XRefStm')) todo.push(num(d.get('XRefStm')));
      } else {
        const s = this.body(p, null); if (!(s instanceof Stream)) throw new Error('목차를 못 읽음');
        d = s.d; const raw = await this.decode(s), W = d.get('W').map(num), size = W[0] + W[1] + W[2], ix = d.has('Index') ? d.get('Index').map(num) : [0, num(d.get('Size'))];
        const rd = (q, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + raw[q + i]; return v; };
        let q = 0;
        for (let i = 0; i < ix.length; i += 2) for (let j = 0; j < ix[i + 1] && q + size <= raw.length; j++, q += size) {
          const t = W[0] ? rd(q, W[0]) : 1, x = rd(q + W[0], W[1]), y = rd(q + W[0] + W[1], W[2]);
          this.mark(ix[i] + j, t === 1 ? { off: x } : t === 2 ? { pack: x, i: y } : null);
        }
      }
      if (d.has('Encrypt')) throw new Error('잠긴 PDF');
      if (!this.trailer) this.trailer = d;
      if (d.has('Prev')) todo.push(num(d.get('Prev')));
    }
  }
  mark(n, e) { if (!this.at.has(n)) this.at.set(n, e); }
  // 파일의 p 자리에 있는 "n g obj …"
  body(p, want) {
    const L = new Lexer(this.b, p), n = L.int(); L.int(); L.ws(); if (L.word() !== 'obj') throw new Error('물건이 없음');
    if (want !== null && n !== want) throw new Error('번호가 다름');
    const v = L.value(); if (!(v instanceof Map)) return v;
    L.ws(); if (text(this.b, L.p, L.p + 6) !== 'stream') return v;
    let a = L.p + 6; if (this.b[a] === 13) a++; if (this.b[a] === 10) a++;
    const len = v.get('Length'), n1 = len instanceof Ref ? num(this.plain(len.n)) : num(len);
    const E = new Lexer(this.b, a + n1); E.ws(); if (text(this.b, E.p, E.p + 9) !== 'endstream') throw new Error('길이가 틀림');
    return new Stream(v, this.b.subarray(a, a + n1));
  }
  plain(n) { const e = this.at.get(n); if (!e || e.off === undefined) throw new Error('길이를 못 찾음'); return this.body(e.off, n); }
  async get(v) {
    for (let k = 0; v instanceof Ref; k++) {
      if (k > 20) throw new Error('돌고 돎');
      if (!this.objs.has(v.n)) this.objs.set(v.n, await this.load(v.n));
      v = this.objs.get(v.n);
    }
    return v === undefined ? null : v;
  }
  async load(n) {
    const e = this.at.get(n); if (!e) return null;
    if (e.off !== undefined) return this.body(e.off, n);
    if (!this.packs.has(e.pack)) {
      const s = this.plain(e.pack); if (!(s instanceof Stream)) throw new Error('묶음이 아님');
      const raw = await this.decode(s), L = new Lexer(raw), first = num(await this.get(s.d.get('First'))), N = num(await this.get(s.d.get('N'))), m = new Map();
      for (let i = 0; i < N; i++) { const id = L.int(); m.set(id, first + L.int()); }
      this.packs.set(e.pack, { raw, m });
    }
    const { raw, m } = this.packs.get(e.pack); if (!m.has(n)) return null;
    return new Lexer(raw, m.get(n)).value();
  }
  async decode(s) {
    let f = await this.get(s.d.get('Filter')), dp = await this.get(s.d.get('DecodeParms'));
    if (Array.isArray(f)) { if (f.length > 1) throw new Error('모르는 압축'); f = await this.get(f[0]); if (Array.isArray(dp)) dp = await this.get(dp[0]); }
    if (!f) return s.b;
    if (name(f) !== 'FlateDecode') throw new Error('모르는 압축');
    const raw = await inflate(s.b), o = async (k, d) => (dp instanceof Map && dp.has(k) ? num(await this.get(dp.get(k))) : d), pr = await o('Predictor', 1);
    if (pr < 2) return raw;
    if (pr < 10) throw new Error('모르는 압축');
    const bpp = Math.max(1, (await o('Colors', 1)) * (await o('BitsPerComponent', 8)) >> 3), w = Math.ceil((await o('Columns', 1)) * (await o('Colors', 1)) * (await o('BitsPerComponent', 8)) / 8);
    const rows = Math.floor(raw.length / (w + 1)), out = new Uint8Array(rows * w);
    for (let y = 0; y < rows; y++) {
      const t = raw[y * (w + 1)];
      for (let x = 0; x < w; x++) {
        const i = y * w + x, l = x >= bpp ? out[i - bpp] : 0, u = y ? out[i - w] : 0, c = y && x >= bpp ? out[i - w - bpp] : 0;
        let add = 0;
        if (t === 1) add = l; else if (t === 2) add = u; else if (t === 3) add = (l + u) >> 1;
        else if (t === 4) { const p = l + u - c, a = Math.abs(p - l), b = Math.abs(p - u), d = Math.abs(p - c); add = a <= b && a <= d ? l : b <= d ? u : c; }
        out[i] = raw[y * (w + 1) + 1 + x] + add;
      }
    }
    return out;
  }
  async pages() {
    const root = await this.get(this.trailer.get('Root')); if (!(root instanceof Map)) throw new Error('쪽 목록이 없음');
    const out = [], seen = new Set();
    const walk = async (v, up) => {
      if (v instanceof Ref) { if (seen.has(v.n)) throw new Error('쪽이 돌고 돎'); seen.add(v.n); }
      const d = await this.get(v); if (!(d instanceof Map)) return;
      const own = { ...up }; for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (d.has(k)) own[k] = d.get(k);
      const kids = await this.get(d.get('Kids'));
      if (Array.isArray(kids)) for (const x of kids) await walk(x, own); else out.push({ d, own });
    };
    await walk(root.get('Pages'), {});
    return { root, list: out };
  }
  // 쪽 내용에 나오는 이름들. 못 읽으면 null
  async words(contents) {
    let v = await this.get(contents); v = Array.isArray(v) ? v : [v];
    const used = new Set();
    try { for (const x of v) { const s = await this.get(x); if (!(s instanceof Stream)) continue; for (const m of text(await this.decode(s)).matchAll(/\/([^\s()<>[\]{}/%]+)/g)) used.add(m[1]); } } catch { return null; }
    return used;
  }
}

const ANNOT_DROP = new Set(['P', 'Parent', 'Popup', 'IRT', 'A', 'AA', 'Dest', 'StructParent', 'Metadata']);
const STREAM_DROP = new Set(['Length', 'StructParent', 'StructParents', 'Metadata', 'PieceInfo']);

/** bytes에서 list(1부터 센 쪽 번호)만 담은 새 PDF */
export async function cutPdf(bytes, list) {
  const pdf = new Pdf(bytes); await pdf.open();
  const { root, list: all } = await pdf.pages();
  const out = [], where = []; let size = 0;
  const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; out.push(b); size += b.length; };
  put('%PDF-1.7\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
  const ids = new Map(), todo = []; let next = 3;   // 1: 뿌리, 2: 쪽 목록
  const ref = (n) => { if (!ids.has(n)) { ids.set(n, next++); todo.push(n); } return `${ids.get(n)} 0 R`; };
  const write = (v, drop) => {
    if (v instanceof Ref) put(ref(v.n));
    else if (v instanceof Raw) put(v.b);
    else if (Array.isArray(v)) { put('['); v.forEach((x) => { write(x); put(' '); }); put(']'); }
    else if (v instanceof Map) { put('<<'); for (const [k, x] of v) if (!drop || !drop.has(k)) { put(`/${k} `); write(x); put('\n'); } put('>>'); }
    else put('null');
  };
  const begin = (id) => { where[id] = size; put(`${id} 0 obj\n`); }, end = () => put('\nendobj\n');
  const kids = [];
  for (const n of list) {
    const pg = all[n - 1]; if (!pg) throw new Error('그 쪽이 없음');
    const d = new Map([['Type', new Raw(enc.encode('/Page'))]]);
    for (const k of ['Contents', 'Group', 'UserUnit']) if (pg.d.has(k)) d.set(k, pg.d.get(k));
    for (const k of ['MediaBox', 'CropBox', 'Rotate']) if (pg.own[k] !== undefined) d.set(k, await pdf.get(pg.own[k]));
    let res = await pdf.get(pg.own.Resources);
    if (res instanceof Map) {   // 모든 쪽이 그림 목록 하나를 같이 쓰는 PDF가 있어요. 이 쪽에서 안 쓰는 그림은 빼요
      const x = await pdf.get(res.get('XObject')), used = x instanceof Map ? await pdf.words(pg.d.get('Contents')) : null;
      if (used) { res = new Map(res); res.set('XObject', new Map([...x].filter(([k]) => used.has(k)))); }
      d.set('Resources', res);
    }
    const notes = [];
    for (const a of (await pdf.get(pg.d.get('Annots'))) || []) {
      const x = await pdf.get(a); if (!(x instanceof Map) || ['Link', 'Popup'].includes(name(await pdf.get(x.get('Subtype'))))) continue;
      const id = next++; begin(id); write(x, ANNOT_DROP); end(); notes.push(`${id} 0 R`);
    }
    const id = next++; kids.push(`${id} 0 R`); begin(id); put('<</Parent 2 0 R\n'); if (notes.length) put(`/Annots [${notes.join(' ')}]\n`);
    for (const [k, v] of d) { put(`/${k} `); write(v); put('\n'); }
    put('>>'); end();
  }
  begin(1); put('<</Type /Catalog /Pages 2 0 R'); if (root.has('OCProperties')) { put(' /OCProperties '); write(root.get('OCProperties')); } put('>>'); end();
  begin(2); put(`<</Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}]>>`); end();
  while (todo.length) {
    const n = todo.pop(); let v = await pdf.get(new Ref(n));
    if (v instanceof Map && ['Page', 'Pages', 'Catalog'].includes(name(v.get('Type')))) v = null;   // 다른 쪽으로 가는 길은 끊어요
    begin(ids.get(n));
    if (v instanceof Stream) { const d = new Map(v.d); d.set('Length', null); put('<<'); for (const [k, x] of d) if (!STREAM_DROP.has(k)) { put(`/${k} `); write(x); put('\n'); } put(`/Length ${v.b.length}>>\nstream\n`); put(v.b); put('\nendstream'); } else write(v);
    end();
  }
  const at = size; let x = `xref\n0 ${next}\n0000000000 65535 f \n`;
  for (let i = 1; i < next; i++) x += `${String(where[i] || 0).padStart(10, '0')} 00000 ${where[i] ? 'n' : 'f'} \n`;
  put(x + `trailer\n<</Size ${next} /Root 1 0 R>>\nstartxref\n${at}\n%%EOF\n`);
  const all8 = new Uint8Array(size); let p = 0; for (const b of out) { all8.set(b, p); p += b.length; }
  return all8;
}
