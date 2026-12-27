// 시험용 가짜 수업방: 진짜 site/app.js를 기기 수만큼 따로 띄우고, 화면(DOM)과 연결(PeerJS)만 흉내 내요. 설치할 것은 없어요.
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const site = new URL('../site/', import.meta.url);
const dir = mkdtempSync(join(tmpdir(), 'tutor-note-'));
process.on('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch {} });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Target {
  constructor() { this.on_ = {}; }
  addEventListener(t, f) { (this.on_[t] ||= []).push(f); }
  removeEventListener(t, f) { this.on_[t] = (this.on_[t] || []).filter((x) => x !== f); }
  fire(t, e = {}) { for (const f of [...(this.on_[t] || [])]) f({ type: t, preventDefault() {}, stopPropagation() {}, target: this, currentTarget: this, ...e }); }
}
const nothing = () => {};
const drawing = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 10 }) : nothing), set: (o, k, v) => { o[k] = v; return true; } });
class El extends Target {
  constructor(env, tag = 'div') {
    super(); this.env = env; this.tagName = tag.toUpperCase(); this.style = {}; this.dataset = {}; this.kids = new Map();
    this.hidden = false; this.value = ''; this.textContent = ''; this.innerHTML = ''; this.open = false; this.offsetWidth = 100; this.offsetHeight = 50;
    const set = new Set(); this.classList = { add: (...a) => a.forEach((x) => set.add(x)), remove: (...a) => a.forEach((x) => set.delete(x)), contains: (x) => set.has(x), toggle: (x, on = !set.has(x)) => { on ? set.add(x) : set.delete(x); return on; } };
  }
  querySelector(s) { if (!this.kids.has(s)) this.kids.set(s, new El(this.env, /In$/.test(s) ? 'input' : 'div')); return this.kids.get(s); }
  querySelectorAll() { return []; }
  getContext() { return drawing(); }
  getBoundingClientRect() { const [width, height] = this.className === 'board' ? this.env.boardSize() : [1000, 700]; return { left: 0, top: 0, width, height, right: width, bottom: height }; }
  appendChild(x) { return x; }
  insertAdjacentHTML() {} remove() {} setPointerCapture() {} focus() {} blur() {} click() { this.onclick && this.onclick({ target: this, currentTarget: this }); }
  setAttribute() {} showModal() { this.open = true; } close(v) { this.open = false; this.returnValue = v; this.onclose && this.onclose(); }
  play() { return Promise.resolve(); } closest() { return null; } contains() { return false; }
}
class Track extends Target { constructor(kind) { super(); this.kind = kind; this.enabled = true; this.readyState = 'live'; } stop() {} getSettings() { return {}; } }
class MediaStream { constructor(t = []) { this.t = [...t]; } addTrack(x) { this.t.push(x); } removeTrack(x) { this.t = this.t.filter((y) => y !== x); } getTracks() { return this.t; } getVideoTracks() { return this.t.filter((x) => x.kind === 'video'); } getAudioTracks() { return this.t.filter((x) => x.kind === 'audio'); } }

// 기기에 저장되는 노트 (IndexedDB 흉내). data에 남아서 기기를 껐다 켠 것도 시험할 수 있어요
const fakeDB = (data) => ({ open() {
  const req = {}, db = { transaction(name) {
    const t = {}, box = (data[name] ||= {}), run = (f) => { const r = {}; setTimeout(() => { r.result = f(); t.oncomplete && t.oncomplete(); }, 1); return r; };
    t.objectStore = () => ({ get: (k) => run(() => (box[k] === undefined ? undefined : structuredClone(box[k]))), getKey: (k) => run(() => (box[k] === undefined ? undefined : k)), put: (v, k) => { if (data.full) { setTimeout(() => t.onabort && t.onabort(), 1); return {}; } const c = structuredClone(v); return run(() => { box[k] = c; return k; }); }, delete: (k) => run(() => { delete box[k]; }) });
    return t;
  } };
  setTimeout(() => { req.result = db; req.onsuccess(); }, 1); return req;
} });

// 기기 사이의 연결. delay(보내는 기기, 받는 기기)로 늦게 도착하게 할 수 있어요 (한 방향 안에서는 순서가 지켜져요)
export class Room {
  constructor() { this.peers = new Map(); this.delay = () => 2; this.sent = []; this.name = 'r' + Math.random().toString(36).slice(2, 9); this.count = 0; this.devices = []; }
  Peer() {
    const room = this;
    class Bus { constructor() { this.h = {}; } on(k, f) { (this.h[k] ||= []).push(f); } emit(k, ...a) { for (const f of this.h[k] || []) f(...a); } }
    class Conn extends Bus {
      constructor(own, other) { super(); this.own = own; this.peer = other; this.open = false; this.at = 0; this.dataChannel = { bufferedAmount: 0 }; }
      send(s) {
        const d = JSON.parse(s); room.sent.push({ from: this.own.tag, to: this.far.own.tag, m: d });
        this.at = Math.max(performance.now() + room.delay(this.own.tag, this.far.own.tag, d), this.at + 0.01);
        const at = this.at, prev = this.chain || Promise.resolve();
        this.chain = prev.then(() => new Promise((r) => { const w = () => (performance.now() >= at ? r() : setTimeout(w, 1)); w(); })).then(() => { if (this.far.open) this.far.emit('data', s); });
      }
      close() { if (!this.open) return; this.open = false; const f = this.far; setTimeout(() => { if (f.open) { f.open = false; f.emit('close'); } }, 1); this.emit('close'); }
    }
    return class Peer extends Bus {
      constructor(id, opts) {
        super(); if (typeof id !== 'string') { opts = id; id = 'p' + (++room.count); }
        this.tag = room.booting; this.destroyed = this.disconnected = false;
        setTimeout(() => { if (room.peers.has(id)) return this.emit('error', { type: 'unavailable-id' }); this.id = id; room.peers.set(id, this); this.emit('open', id); }, 1);
      }
      connect(id) {
        const far = room.peers.get(id), a = new Conn(this, id);
        if (!far) { setTimeout(() => this.emit('error', { type: 'peer-unavailable' }), 1); return a; }
        const b = new Conn(far, this.id); a.far = b; b.far = a; far.emit('connection', b);
        setTimeout(() => { a.open = b.open = true; b.emit('open'); a.emit('open'); }, 2); return a;
      }
      call() { const c = new Bus(); c.open = true; c.close = c.answer = nothing; return c; }
      reconnect() {}
      destroy() { this.destroyed = true; room.peers.delete(this.id); }
    };
  }
  // role: t 선생님 PC, v 보조 화면, s 학생. size: 노트 칸 하나의 [폭, 높이] (나란히면 폭을 반으로)
  async add(tag, role, { size = [1200, 800], split = false, store = {}, db = null, src = (x) => x, hw = false } = {}) {
    const room = this, env = { tag, size: [...size], boardSize: () => (dev.S && dev.S.split ? [env.size[0] / 2, env.size[1]] : env.size) };
    const root = new El(env); const doc = Object.assign(root, { createElement: (t) => new El(env, t), body: new El(env), head: new El(env), activeElement: null, visibilityState: 'visible', baseURI: 'http://localhost/' });
    const win = new Target(), Peer = this.Peer();
    const st = (o) => ({ getItem: (k) => (k in o ? o[k] : null), setItem: (k, v) => { o[k] = String(v); }, removeItem: (k) => { delete o[k]; } });
    store['yjnote.split' + (role === 't' ? '2.t' : '.' + role)] = String(split);
    store['yjnote.vdev:' + room.name] ||= JSON.stringify([]);
    const g = {
      document: doc, window: Object.assign(win, { Peer, TUTOR_CONFIG: { iceServers: [] }, devicePixelRatio: 1 }),
      localStorage: st(store), sessionStorage: st({}), navigator: { userAgent: 'Windows', maxTouchPoints: 0 },
      location: { search: '', hash: '', href: 'http://localhost/', origin: 'http://localhost', pathname: '/', protocol: 'http:' }, history: { replaceState() {} },
      innerWidth: size[0], innerHeight: size[1], addEventListener: win.addEventListener.bind(win), matchMedia: () => new Target(),
      indexedDB: db ? fakeDB(db) : { open() { throw new Error('없음'); } }, Image: class {}, Path2D: class { constructor() { return drawing(); } }, ResizeObserver: class { observe() {} disconnect() {} }, MediaStream, Peer,
      requestAnimationFrame: (f) => setTimeout(f, 16), getSelection: nothing,
    };
    (globalThis.__env ||= {})[tag + room.name] = g;
    const at = (f) => new URL(f, site).href;
    let code = src(readFileSync(new URL('app.js', site), 'utf8'))
      .replace("'./vendor/perfect-freehand.js'", `'${at('vendor/perfect-freehand.js')}'`).replace("'./core.js'", `'${at('core.js')}'`);
    code = `const { ${Object.keys(g).join(', ')} } = globalThis.__env['${tag + room.name}'];\n` + code;
    const file = join(dir, `${room.name}-${tag}-${++room.count}.mjs`); writeFileSync(file, code);
    const dev = { tag, env, store, g };
    await import(pathToFileURL(file).href);
    Object.defineProperties(dev, Object.getOwnPropertyDescriptors(g.window.__yj));
    const { S, Net } = dev;
    S.name = tag; S.hwMode = hw; Net.status = nothing; dev.V.start = async () => new MediaStream(); dev.V.quiet = async () => new MediaStream(); dev.V.renderPeers = nothing; dev.V.setRemote = nothing; dev.V.clearRemote = nothing; dev.V.ui = nothing;
    const make = Net.makePeer; Net.makePeer = function () { room.booting = tag; return make.call(this); };
    const host = this.devices.find((d) => d.S.role === 't');
    // 처음 들어오는 사람을 허락한 것으로
    if (host) { const L = (k, x) => { const key = 'yjnote.' + k + room.name, a = JSON.parse(host.store[key] || '[]'); if (!a.includes(x)) a.push(x); host.store[key] = JSON.stringify(a); }; L('admit:', tag); L('vdev:', S.dev); }
    await dev.enter(role, room.name);
    this.devices.push(dev);
    dev.board = (nb) => S.boards.find((b) => b.nb === nb);
    dev.resize = (w, h) => { env.size = [w, h]; for (const b of S.boards) b.resize(); };
    return dev;
  }
  // 모두 이어질 때까지
  async ready() { for (let i = 0; i < 300; i++) { await sleep(5); if (this.devices.every((d) => d.gone || (d.S.role === 't' ? true : d.S.connected && d.Net.log.length === 0))) return sleep(30); } throw new Error('이어지지 않았어요'); }
  cut(dev) { dev.Net.conn.close(); }
  close(dev) { dev.gone = true; const n = dev.Net; n.closed = true; clearInterval(n.hb); clearInterval(n.wd); clearTimeout(n.retryT); for (const c of [n.conn, ...n.studs, ...n.viewers]) if (c) c.close(); n.peer && n.peer.destroy(); this.devices = this.devices.filter((d) => d !== dev); }
  views() { return this.sent.filter((x) => x.m.t === 'view'); }
}
