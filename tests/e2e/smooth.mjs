#!/usr/bin/env node
// smooth.mjs — 화면을 밀고 넘기고 확대할 때 부드러운지, 띠만 그린 판이 통째로 그린 판과 같은지.
//   node tests/e2e/smooth.mjs [site 폴더] [--only=same,speed,feel]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';
import { launch, openDevice, sleep } from './chrome.mjs';

const arg = process.argv.slice(2), site = path.resolve(arg.find((a) => !a.startsWith('--')) || fileURLToPath(new URL('../../site', import.meta.url)));
const only = (arg.find((a) => a.startsWith('--only=')) || '--only=same,speed,feel').slice(7).split(',');
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-note-smooth-'));
let bad = 0, all = 0;
const check = (name, ok, info = '') => { all++; if (!ok) bad++; console.log(`  ${ok ? '통과' : '실패'}  ${name}${info !== '' ? '  — ' + info : ''}`); };
const server = await startServer(site), chrome = await launch(out);
const enter = async (n, dpr = 2) => {
  const d = await openDevice(chrome, { name: '태블릿', width: 1280, height: 800, tablet: true, dpr });
  await d.goto(server.url); await sleep(300);
  await d.run(() => { localStorage.setItem('yjnote.split2.t', 'false'); document.querySelector('.role[data-role="t"]').click(); document.querySelector('#nameIn').value = '선생님'; document.querySelector('#roomIn').value = 'smooth'; document.querySelector('#enterBtn').click(); });
  await d.until(() => window.__yj.S.boards.length && window.__yj.S.boards[0].W, 8000, '수업 열기'); await sleep(300);
  await d.run((n) => {
    const x = document.querySelector('#dlg'); if (x.open) x.close('x'); const y = window.__yj, b = y.S.active; y.S.opt.stylusOnly = true;
    y.addPages(b, Array.from({ length: 5 }, (_, i) => y.C.newPage(['grid', 'lined', 'blank'][i % 3])));
    for (const p of b.pages) for (let i = 0; i < n; i++) { const x0 = 40 + (i * 97) % 880, y0 = 40 + (i * 53) % 1320; p.strokes.push({ id: p.id + i, by: 't', tool: i % 9 ? 'pen' : 'hl', color: ['#1b2a33', '#e5484d', '#ffe066'][i % 9 ? i % 2 : 2], size: i % 9 ? 2.6 : 14, style: 'fountain', pts: Array.from({ length: 24 }, (_, k) => [x0 + k * 3, y0 + Math.sin(k / 2 + i) * 14, 0.5]) }); }
    b.goPage(1);
  }, n); await sleep(900); await d.run(() => { const x = document.querySelector('#dlg'); if (x.open) x.close('x'); }); await sleep(200); return d;
};
try {
  if (only.includes('same')) for (const dpr of [1, 1.25, 2]) {
    const d = await enter(60, dpr);
    const r = await d.run(async () => {
      const b = window.__yj.S.active, W = b.base.width, H = b.base.height, px = () => b.bctx.getImageData(0, 0, W, H).data; let worst = 0, n = 0, blits = 0;
      const mb = b.moveBase; b.moveBase = function () { const rb = b.renderBase; let full = 0; b.renderBase = function () { full = 1; return rb.call(b); }; mb.call(b); delete b.renderBase; if (!full) blits++; };
      let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (const z of [0.7, 1.3, 2.9]) {
        b.cam.z = z; b.cam.x = 100; b.cam.y = b.lay[1].y + 300; b.camChanged(); b.step(performance.now()); b.renderBase();
        for (let k = 0; k < 12; k++) { b.cam.x += (rnd() - 0.5) * 160 / z; b.cam.y += (rnd() - 0.5) * 500 / z; b.camChanged(); b.step(performance.now()); if (b.moved()) b.moveBase(); }
        const a = px(); b.renderBase(); const c = px(); for (let i = 0; i < a.length; i++) { const e = Math.abs(a[i] - c[i]); if (e > 24) n++; if (e > worst) worst = e; }
      }
      return { worst, n, blits };
    });
    check(`띠만 그린 판 = 통째로 그린 판 (dpr ${dpr})`, r.n < 60 && r.blits >= 20, `눈에 띄게 다른 점 ${r.n}개 (가장자리 색 반올림), 민 횟수 ${r.blits}/36`); await d.close();
  }
  if (only.includes('speed')) {
    const d = await enter(500); await d.cmd('Emulation.setCPUThrottlingRate', { rate: 4 });
    const go = (kind) => d.run(async (kind) => {   // 한 칸 그리는 데 걸린 시간과, 화면이 바뀐 간격
      const b = window.__yj.S.active, raf = () => new Promise((r) => requestAnimationFrame(r)), cost = [], gap = []; const names = ['step', 'renderBase', 'moveBase', 'renderOverlay'].filter((k) => b[k]); let t = 0;
      for (const k of names) { const f = b[k]; let deep = 0; b[k] = function (...a) { const s = performance.now(); try { return f.apply(b, a); } finally { if (!names.some((x) => x !== k && b['_' + x])) t += performance.now() - s; } }; }
      if (names.includes('moveBase')) { const f = b.renderBase; }
      let last = await raf();
      for (let i = 0; i < 45; i++) { t = 0; if (kind === 'pan') { b.cam.y += 9 / b.cam.z; b.camChanged(); } else { b.gesture = b.gesture || { log: [] }; b.zoomAt(500, 300, b.cam.z * (i < 25 ? 1.03 : 1 / 1.03)); } const n = await raf(); gap.push(n - last); cost.push(t); last = n; }
      b.gesture = null; for (const k of names) delete b[k]; b.dirtyBase = true;
      const p = (a, q) => +a.sort((x, y) => x - y)[Math.floor(a.length * q)].toFixed(1); return { cost: p(cost, 0.5), cost90: p(cost, 0.9), gap: p(gap, 0.5), gap90: p(gap, 0.9) };
    }, kind);
    for (const k of ['pan', 'zoom']) { const r = await go(k); check(`필기 500획, 4배 느린 기기에서 ${k === 'pan' ? '밀기' : '확대'}`, r.gap <= 34, `화면 간격 보통 ${r.gap}ms, 느릴 때 ${r.gap90}ms · 그리기 ${r.cost}/${r.cost90}ms`); await sleep(400); }
    await d.close();
  }
  if (only.includes('feel')) {
    const d = await enter(40);
    const watch = (ms) => d.run((ms) => new Promise((r) => { const b = window.__yj.S.active, t0 = performance.now(), log = []; const f = () => { const v = b.vis || b.cam; log.push([Math.round(performance.now() - t0), +v.y.toFixed(1), +v.z.toFixed(4), +b.cam.y.toFixed(1)]); performance.now() - t0 < ms ? requestAnimationFrame(f) : r(log); }; f(); }), ms);
    const steps = (l, k = 1) => new Set(l.map((x) => x[k])).size, mono = (l) => { const s = Math.sign(l[l.length - 1][1] - l[0][1]); return l.every((x, i) => !i || (x[1] - l[i - 1][1]) * s >= -0.2); };
    let w = watch(1200); await d.tap('#nextPage'); let l = await w;
    check('쪽 넘기기: 미끄러져 가서 정확히 멈춤', steps(l) >= 6 && mono(l) && l.at(-1)[1] === l.at(-1)[3], `${steps(l)}칸`);
    const [x, y] = [640, 520], t = (type, pts, o) => d.touch(type, pts, o);   // o.timestamp: 시험하는 PC가 바빠도 손가락은 12ms마다 움직인 것으로
    // 손가락 튕기기: 뗀 뒤에도 더 가다가 멈춤
    const flick = async (hold) => { const s0 = await d.run(() => window.__yj.S.active.cam.y), z = await d.run(() => window.__yj.S.active.cam.z); const T = Date.now() / 1000, at = (ms) => ({ timestamp: T + ms / 1000 }); await t('touchStart', [[x, y]], at(0)); for (let i = 1; i <= 8; i++) { await t('touchMove', [[x, y - i * 22]], at(i * 12)); await sleep(12); } if (hold) await sleep(200); const y0 = s0 + 176 / z; await t('touchEnd', [], at(hold ? 300 : 105)); await sleep(1500); const a = await d.run(() => window.__yj.S.active.cam.y); await sleep(200); return [a - y0, await d.run(() => window.__yj.S.active.cam.y) - a]; };
    let f = await flick(false); check('튕기면 이어서 미끄러짐', f[0] > 40, `뗀 뒤 ${Math.round(f[0])}`); await sleep(600);
    f = await flick(true); check('멈췄다 떼면 그 자리', Math.abs(f[0]) < 1, f[0].toFixed(1));
    // 미끄러지는 중에 펜을 대면 멈추고, 댄 자리에 써짐
    const T = Date.now() / 1000; await t('touchStart', [[x, y]], { timestamp: T }); for (let i = 1; i <= 8; i++) { await t('touchMove', [[x, y + i * 22]], { timestamp: T + i * 0.012 }); await sleep(12); } await t('touchEnd', [], { timestamp: T + 0.105 }); await sleep(60);
    const n0 = await d.run(() => window.__yj.S.active.pages.reduce((n, p) => n + p.strokes.length, 0)), moving = await d.run(() => !!window.__yj.S.active.fling);
    await d.stroke([[600, 400], [640, 420], [680, 400]], { type: 'pen' }); await sleep(300);
    const r = await d.run(() => { const b = window.__yj.S.active, [p, s] = b.pages.flatMap((p) => p.strokes.map((s) => [p, s])).at(-1) && b.pages.map((p) => [p, p.strokes.at(-1)]).find(([, s]) => s && s.pts.length < 24 && s.by === 't' && !/\d{2,}$/.test(s.id.slice(-2)) || s && s.pts.length < 20) || []; if (!s) return null; const l = b.layOf(p.id), q = b.cv.getBoundingClientRect(); return [(s.pts[0][0] - b.vis.x) * b.vis.z + q.x, (s.pts[0][1] + l.y - b.vis.y) * b.vis.z + q.y, !!b.fling]; });
    check('미끄러지는 중에 펜을 대면 멈추고 그 자리에 써짐', moving && r && Math.abs(r[0] - 600) < 1.5 && Math.abs(r[1] - 400) < 1.5 && !r[2] && await d.run(() => window.__yj.S.active.pages.reduce((n, p) => n + p.strokes.length, 0)) === n0 + 1, `${moving} ${r}`);
    // 마우스 바퀴: 한 칸씩 뚝뚝 끊어 와도 미끄러짐. 확대는 가리킨 곳이 제자리
    w = watch(1000); await d.mouse('mouseWheel', x, y, { deltaX: 0, deltaY: 240 }); l = await w; check('마우스 바퀴', steps(l) >= 5 && mono(l), `${steps(l)}칸`);
    const pt = await d.run(async (x, y) => { const b = window.__yj.S.active, q = b.cv.getBoundingClientRect(), sx = x - q.x, sy = y - q.y, w = b.toWorld(sx, sy); let off = 0, zs = new Set(); b.zoomAt(sx, sy, b.cam.z * 2, true); for (let i = 0; i < 120; i++) { await new Promise(requestAnimationFrame); const v = b.vis; zs.add(v.z.toFixed(3)); off = Math.max(off, Math.abs((w.x - v.x) * v.z - sx), Math.abs((w.y - v.y) * v.z - sy)); } return [off, zs.size, b.vis.z === b.cam.z]; }, x, y);
    check('확대해도 가리킨 곳이 제자리', pt[0] < 1 && pt[1] >= 5 && pt[2], pt.map((v) => (typeof v === 'number' ? +v.toFixed(2) : v)).join());
    check('화면 오류 없음', !d.errors.length, d.errors.slice(0, 2).join('|')); await d.close();
  }
} finally { await chrome.close(); server.close(); }
console.log(`\n모두 ${all}개 중 통과 ${all - bad}, 실패 ${bad}`); process.exit(bad ? 1 : 0);
