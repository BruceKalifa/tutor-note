// 브라우저 없이 진짜 site/app.js를 불러와 펜·손가락 입력을 넣어 보기 위한 아주 작은 가짜 화면.
// 앱의 동작은 여기에 옮겨 적지 않아요. APP_DIR로 다른 판의 site 폴더를 시험할 수 있어요
import { pathToFileURL } from 'node:url';
import path from 'node:path';

export const siteDir = process.env.APP_DIR || path.join(import.meta.dirname, '..', 'site');
export const siteUrl = (f) => pathToFileURL(path.join(siteDir, f)).href;
export const clock = { t: 10000 };
const g = globalThis, noop = () => {};
const setG = (k, v) => Object.defineProperty(g, k, { value: v, configurable: true, writable: true });
const ctx = () => new Proxy({ arcs: [] }, { get: (o, k) => k === 'arc' ? (...a) => o.arcs.push(a) : k in o ? o[k] : noop, set: (o, k, v) => { o[k] = v; return true; } });
export const size = { w: 1000, h: 800 };

class El {
  constructor(tag = 'div') { this.tagName = tag.toUpperCase(); this.found = new Map(); this.on = {}; this.style = {}; this.dataset = {}; this.value = ''; this.hidden = false; this.innerHTML = ''; this.textContent = ''; const set = new Set(); this.classList = { add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)), contains: (c) => set.has(c), toggle: (c, on = !set.has(c)) => { if (on) set.add(c); else set.delete(c); return on; } }; }
  querySelector(s) { if (!this.found.has(s)) this.found.set(s, new El()); return this.found.get(s); }
  querySelectorAll() { return []; }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  removeEventListener(t, f) { this.on[t] = (this.on[t] || []).filter((x) => x !== f); }
  fire(t, e = {}) { for (const f of this.on[t] || []) f({ preventDefault: noop, target: this, ...e }); }
  getBoundingClientRect() { return { left: 0, top: 0, width: size.w, height: size.h }; }
  getContext() { return (this.ctx ||= ctx()); }
  appendChild(c) { return c; } remove() {} insertAdjacentHTML() {} setAttribute() {} removeAttribute() {} setPointerCapture() {} focus() {} click() {} closest() { return null; }
  showModal() {} close() {} play() { return Promise.resolve(); } pause() {} append() {} replaceChildren() {}
}
export async function loadApp(store = {}) {
  const doc = new El('document');
  Object.assign(doc, { body: new El('body'), head: new El('head'), documentElement: new El('html'), createElement: (t) => new El(t), baseURI: 'http://localhost/', visibilityState: 'visible' });
  const mem = new Map(Object.entries({ 'yjnote.lastRole': '"t"', 'yjnote.name': '"시험"', ...store }));
  setG('document', doc); setG('window', g);
  setG('localStorage', { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) });
  setG('sessionStorage', { getItem: () => null, setItem: noop, removeItem: noop });
  setG('location', { search: '?', hash: '', href: 'http://localhost/', protocol: 'http:', pathname: '/' });
  setG('history', { replaceState: noop }); setG('navigator', { userAgent: 'Android', maxTouchPoints: 5 });
  setG('performance', { now: () => clock.t });
  setG('ResizeObserver', class { observe() {} disconnect() {} });
  setG('MediaStream', class { getTracks() { return []; } getVideoTracks() { return []; } getAudioTracks() { return []; } addTrack() {} removeTrack() {} });
  setG('matchMedia', () => ({ matches: false, addEventListener: noop })); setG('requestAnimationFrame', noop);
  setG('innerWidth', 1000); setG('innerHeight', 800); setG('devicePixelRatio', 1); setG('addEventListener', noop);
  await import(siteUrl('app.js'));
  await doc.querySelector('#enterBtn').onclick();
  return { ...g.__yj, doc, $: (s) => doc.querySelector(s) };
}
