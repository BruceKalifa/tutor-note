// lesson.mjs — 수업 하나: 선생님 PC(t), 선생님 보조 화면(v), 학생 태블릿(s)
import fs from 'node:fs';
import path from 'node:path';
import { openDevice, sleep } from './chrome.mjs';

export const NAMES = { t: '선생님PC', v: '보조화면', s: '학생' };
const SPEC = { t: { width: 1600, height: 900, tablet: false }, v: { width: 1200, height: 800, tablet: true }, s: { width: 800, height: 1280, tablet: true } };

// 앱보다 먼저 실행: 보낸 메시지를 종류별로 세고, 화면이 보는 쪽이 바뀐 때를 적어 둠
const INIT = `(() => {
  window.__sent = [];
  const send = RTCDataChannel.prototype.send;
  RTCDataChannel.prototype.send = function (d) { let t = '?'; try { t = JSON.parse(d).t; } catch {} if (t !== 'ping') window.__sent.push([Date.now(), t]); return send.call(this, d); };
  window.__look = () => {
    const y = window.__yj; if (!y || !y.S.boards || !y.S.doc) return null;
    const out = { active: y.S.active && y.S.active.nb, split: y.S.split, nb: {} };
    for (const b of y.S.boards) {
      if (!b.W || !b.lay) continue;
      const pad = b.W < 600 ? 8 : 28, fit = Math.min(2, (b.W - pad * 2) / y.C.PAGE_W), i = b.currentIndex(), top = b.cam.y - b.lay[i].y;
      out.nb[b.nb] = { page: i, rel: b.cam.z / fit, z: b.cam.z, top, midY: top + b.H / b.cam.z / 2, cx: b.cam.x + b.W / b.cam.z / 2, W: b.W, H: b.H };
    }
    return out;
  };
  window.__hist = [];
  let last = '';
  setInterval(() => { const v = window.__look(); if (!v) return; const k = JSON.stringify([v.active, Object.entries(v.nb).map(([n, b]) => [n, b.page, +b.rel.toFixed(3)])]); if (k !== last) { last = k; window.__hist.push({ at: Date.now(), ...v }); } }, 8);
})();`;

export class Lesson {
  constructor(chrome, url, { split, pages = 8, marks = false }) { this.marks = marks; this.chrome = chrome; this.url = url; this.split = split; this.pages = pages; this.room = 'e2e-' + Math.random().toString(36).slice(2, 8).replace(/[^a-z0-9]/g, 'a'); this.dev = {}; }
  get all() { return Object.values(this.dev); }
  others(k) { return Object.entries(this.dev).filter(([x]) => x !== k); }
  async open(roles = ['t', 's', 'v']) { for (const r of roles) await this.join(r); await sleep(700); }
  async join(role) {
    const d = await openDevice(this.chrome, { name: NAMES[role], ...SPEC[role], initScript: INIT });
    this.dev[role] = d; d.role = role;
    await d.goto(this.url);
    // 이 기기에 저장된 값처럼 넣어 둠: 나란히 보기, 선생님 노트 여덟 쪽
    await d.run(async (role, room, split, pages, marks) => {
      localStorage.setItem('yjnote.' + (role === 't' ? 'split2.t' : 'split.' + role), JSON.stringify(split));
      if (role !== 't') return;
      const C = window.__yj.C, doc = C.newDoc();
      for (const nb of ['t', 's']) { doc.nb[nb].pages[0].tpl = 'blank'; while (doc.nb[nb].pages.length < pages) { const p = C.newPage('blank'); p.id = nb + doc.nb[nb].pages.length; doc.nb[nb].pages.push(p); } }
      // 사진에서 쪽과 자리를 알아보게: 쪽 번호만큼 세로줄 + 자리 눈금
      if (marks) for (const nb of ['t', 's']) doc.nb[nb].pages.forEach((p, i) => { const add = (pts, color, size) => p.strokes.push({ id: C.uid(), by: 't', tool: 'pen', color, size, style: 'ball', pts: pts.map((q) => [...q, .5]) }); for (let k = 0; k <= i; k++) add([[430 + k * 40, 120], [430 + k * 40, 170], [430 + k * 40, 220]], '#e5484d', 9); for (let y = 300; y < 1400; y += 200) for (let x = 100; x < 1000; x += 200) { add([[x - 20, y], [x, y], [x + 20, y]], '#2a6fdb', 4); add([[x, y - 20], [x, y], [x, y + 20]], '#2a6fdb', 4); } });
      await new Promise((ok, no) => {
        const r = indexedDB.open('yjnote', 1);
        r.onupgradeneeded = () => { r.result.createObjectStore('docs'); r.result.createObjectStore('assets'); };
        r.onerror = no; r.onsuccess = () => { const t = r.result.transaction('docs', 'readwrite'); t.objectStore('docs').put({ doc, at: Date.now() }, 't:' + room); t.oncomplete = () => { r.result.close(); ok(); }; };
      });
    }, role, this.room, this.split, this.pages, this.marks);
    await this.enter(role);
  }
  async enter(role) {
    const d = this.dev[role];
    await d.run((role, room, name) => { document.querySelector(`.role[data-role="${role}"]`).click(); document.querySelector('#nameIn').value = name; document.querySelector('#roomIn').value = room; document.querySelector('#enterBtn').click(); }, role, this.room, role === 's' ? '학생하나' : '선생님');
    await d.until(() => !!window.__look(), 8000, '수업 화면 열기');
    if (role === 't') await d.until(() => !!(window.__yj.Net.peer && window.__yj.Net.peer.open), 15000, '중계 서버 접속');
    else await this.linked(role);
    if (role !== 'v') await d.run(() => { const v = document.querySelector('#video'); if (!v.classList.contains('fold')) document.querySelector('#vFold').click(); });
  }
  // 선생님 PC에 뜨는 '들이기/허락' 창을 눌러 주면서 이어질 때까지 기다림
  async linked(role, ms = 45000) {
    const end = Date.now() + ms;
    for (;;) {
      await this.dev.t.run(() => { const d = document.querySelector('#dlg'), b = d.open && d.querySelector('button[value="ok"]'); if (b) b.click(); });
      if (await this.dev[role].run(() => window.__yj.S.connected && (window.__yj.S.role !== 'v' || window.__yj.S.vWrite))) return;
      if (Date.now() > end) throw new Error(`${NAMES[role]}: 수업에 이어지지 않았어요`);
      await sleep(150);
    }
  }
  async look() { const out = {}; await Promise.all(Object.entries(this.dev).map(async ([k, d]) => { out[k] = await d.run(() => window.__look()); })); return out; }
  // 화면을 보드 가운데 근처의 빈 자리(다른 단추에 안 가린 곳) 좌표로
  spot(k, nb, fx = 0.5, fy = 0.5) {
    return this.dev[k].run((nb, fx, fy) => { const b = window.__yj.S.boards.find((x) => x.nb === nb), r = b.cv.getBoundingClientRect(); return [r.x + r.width * fx, r.y + r.height * fy]; }, nb, fx, fy);
  }
  // 어느 노트를 다룰지 고름 (위쪽 탭)
  async pick(k, nb) { if (await this.dev[k].run(() => window.__yj.S.active.nb) !== nb) { await this.dev[k].tap(`#tabs [data-nb="${nb}"]`); await sleep(60); } }
  flip(k, dir) { return this.dev[k].tap(dir > 0 ? '#nextPage' : '#prevPage'); }
  // 확대·축소: PC는 Ctrl+휠, 태블릿은 두 손가락
  async zoom(k, nb, ratio) {
    const d = this.dev[k], [x, y] = await this.spot(k, nb);
    if (!d.tablet) { const n = 6; for (let i = 0; i < n; i++) { await d.mouse('mouseWheel', x, y, { deltaX: 0, deltaY: -Math.log(ratio) * 100 / n, modifiers: 2 }); await sleep(16); } }
    else if (ratio > 1) await d.pinch(x, y, 60, 60 * ratio); else await d.pinch(x, y, 60 / ratio, 60);
  }
  /** k가 보는 화면과 나머지 화면이 같아졌는지. 같아진 때는 화면마다 적어 둔 기록으로 재요 */
  async follow(k, nb, { zoom = false, ms = 7000, before } = {}) {
    const end = Date.now() + ms; let v, same;
    const eq = (a, b) => a && b && a.page === b.page && (!zoom || Math.abs(a.rel / b.rel - 1) < 0.06);
    do { await sleep(40); v = await this.look(); same = this.others(k).filter(([x]) => eq(v[x].nb[nb], v[k].nb[nb])); } while (same.length < this.others(k).length && Date.now() < end);
    await sleep(500); v = await this.look();
    const src = v[k].nb[nb], out = { src, lag: {}, state: v, moved: !before || !src || src.page !== before.page || Math.abs(src.rel / before.rel - 1) > 0.06 };
    if (!src) { out.moved = false; for (const [x] of this.others(k)) out.lag[x] = null; return out; }
    const since = (d) => d.run((nb, page, rel, zoom) => { const h = window.__hist, ok = (e) => e.nb[nb] && e.nb[nb].page === page && (!zoom || Math.abs(e.nb[nb].rel / rel - 1) < 0.06); if (!h.length || !ok(h[h.length - 1])) return null; let i = h.length - 1; while (i > 0 && ok(h[i - 1])) i--; return h[i].at; }, nb, src.page, src.rel, zoom);
    const from = await since(this.dev[k]);
    for (const [x, d] of this.others(k)) { const at = await since(d); out.lag[x] = at === null || from === null ? null : at < from - 60 ? 'luck' : Math.max(0, at - from); }   // luck: 따라온 게 아니라 전부터 그 쪽에 있었음
    return out;
  }
  async shot(outDir, name) {   // 세 화면을 한 장으로
    const imgs = []; for (const [k, d] of Object.entries(this.dev)) imgs.push([NAMES[k], await d.shot(), d.width, d.height]);
    const page = await openDevice(this.chrome, { name: '합치기', width: 1980, height: 640, tablet: false });
    await page.run(async (imgs) => { document.body.style.cssText = 'margin:0;display:flex;gap:16px;padding:12px;background:#334;color:#fff;font:600 18px sans-serif'; for (const [n, d, w, h] of imgs) { const b = document.createElement('div'); b.textContent = n; const i = new Image(); i.src = 'data:image/png;base64,' + d; i.style.cssText = `display:block;margin-top:8px;height:${Math.min(560, 780 * h / w)}px`; b.append(i); document.body.append(b); await i.decode(); } }, imgs);
    fs.writeFileSync(path.join(outDir, name + '.png'), Buffer.from(await page.shot(), 'base64')); await page.close();
  }
  errors() { return this.all.flatMap((d) => d.errors.map((e) => `${d.name}: ${String(e).slice(0, 200)}`)); }
  async close() { for (const d of this.all) await d.close(); }
}
