#!/usr/bin/env node
// divider.mjs — 두 노트 사이 경계선을 손가락·펜·마우스로 끌어 봐요.  node tests/e2e/divider.mjs [site 폴더]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';
import { launch, sleep } from './chrome.mjs';
import { Lesson } from './lesson.mjs';

const site = path.resolve(process.argv[2] || fileURLToPath(new URL('../../site', import.meta.url)));
const out = path.join(os.tmpdir(), 'tutor-note-divider-' + process.pid); fs.mkdirSync(out, { recursive: true });
let bad = 0, all = 0;
const check = (name, ok, info = '') => { all++; if (!ok) bad++; console.log(`  ${ok ? '통과' : '실패'}  ${name}${info !== '' ? '  — ' + info : ''}`); };
const server = await startServer(site), chrome = await launch(out);
const L = new Lesson(chrome, server.url, { split: true, marks: true });

const parts = (d) => d.run(() => { const r = window.__yj.S.boards.map((b) => b.el.getBoundingClientRect()), tall = matchMedia('(max-aspect-ratio: 1/1)').matches; const [a, b] = r.map((x) => tall ? x.height : x.width); return a / (a + b); });
const line = (d) => d.run(() => { const r = document.querySelector('#splitLine i').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; });
// 끄는 동안 매 순간 두 노트가 그려져 있는지, 한 장면에 얼마나 걸리는지 재요
const watch = (d) => d.run(() => {
  const w = window.__w = { blank: 0, n: 0, gaps: [], on: true }; let last = 0;
  const f = (t) => { if (!w.on) return; if (last) w.gaps.push(t - last); last = t; requestAnimationFrame(f); }; requestAnimationFrame(f);
  // 크기가 바뀐 장면마다, 앱이 할 일을 다 한 뒤 화면에 나가기 직전의 그림을 봐요 (앱보다 늦게 만든 ResizeObserver라 마지막에 불려요)
  w.ro = new ResizeObserver(() => { w.n++; for (const b of window.__yj.S.boards) { const c = b.cv; if (!b.ctx.getImageData(c.width / 2 | 0, c.height / 2 | 0, 1, 1).data[3]) w.blank++; } });
  for (const b of window.__yj.S.boards) w.ro.observe(b.el);
});
const watched = (d) => d.run(() => { const w = window.__w; w.on = false; w.ro.disconnect(); const g = w.gaps.sort((a, b) => a - b); return { blank: w.blank, n: w.n, mid: g[g.length >> 1], slow: g[Math.floor(g.length * 0.95)] }; });
async function drag(d, kind, dx, dy, { steps = 24, onMid } = {}) {
  const [x, y] = await line(d), at = (k) => [x + dx * k / steps, y + dy * k / steps];
  if (kind === '손가락') { await d.touch('touchStart', [[x, y]]); for (let k = 1; k <= steps; k++) { await d.touch('touchMove', [at(k)]); await sleep(12); if (onMid && k === steps >> 1) await onMid(); } await d.touch('touchEnd', []); }
  else await d.stroke(Array.from({ length: steps + 1 }, (_, k) => at(k)), { type: kind === '펜' ? 'pen' : 'mouse', gap: 12, onMid });
  await sleep(120);
}
const strokes = (d) => d.run(() => ['t', 's'].reduce((n, nb) => n + window.__yj.S.doc.nb[nb].pages.reduce((m, p) => m + p.strokes.length, 0), 0));
const near = (a, b, e = 0.02) => Math.abs(a - b) <= e;
const sameView = async (nb) => { const v = await L.look(); return ['v', 's'].every((k) => v[k].nb[nb].page === v.t.nb[nb].page && Math.abs(v[k].nb[nb].rel / v.t.nb[nb].rel - 1) < 0.02 && Math.abs(v[k].nb[nb].top - v.t.nb[nb].top) < 3); };

try {
  await L.open(); const { t, v, s } = L.dev, n0 = await strokes(t);
  await L.flip('t', 1); await L.zoom('t', 't', 1.6); await sleep(700);
  check('시작할 때는 반반', near(await parts(t), 0.5) && near(await parts(v), 0.5) && near(await parts(s), 0.5));
  for (const [d, kind, dx, dy, want] of [[t, '마우스', 320, 0, 0.7], [v, '손가락', -240, 0, 0.3], [v, '펜', 120, 0, 0.4], [s, '손가락', 0, 200, null], [s, '펜', 0, -300, null]]) {
    await sleep(450); const other = await Promise.all(L.all.filter((x) => x !== d).map(parts)), r0 = await parts(d);
    await L.all.reduce((p, x) => p.then(() => x.run(() => { window.__sent.length = 0; })), Promise.resolve());
    await watch(d); await drag(d, kind, dx, dy); const w = await watched(d), r = await parts(d);
    check(`${d.name} ${kind}: 끈 만큼 움직임`, want ? near(r, want) : (dy > 0 ? r > r0 + 0.1 : r < r0 - 0.1), `${r0.toFixed(2)} → ${r.toFixed(2)}`);
    check(`${d.name} ${kind}: 끄는 동안 빈 화면이 안 보임`, w.blank === 0 && w.n > 10, `${w.n}장면 중 ${w.blank}, 보통 ${w.mid.toFixed(0)}ms`);
    const now = await Promise.all(L.all.filter((x) => x !== d).map(parts)); check(`${d.name} ${kind}: 다른 기기의 크기는 그대로`, now.every((x, i) => near(x, other[i], 0.001)));
    check(`${d.name} ${kind}: 넘김 메시지를 보내지 않음`, await d.run(() => !window.__sent.some((m) => m[1] === 'view')));
    check(`${d.name} ${kind}: 세 화면이 같은 쪽·자리·확대`, await sameView('t') && await sameView('s'));
  }
  check('끌면서 필기가 생기지 않음', await strokes(t) === n0);
  // 크기가 다른 채로 넘기기·확대·쓰기
  await L.flip('s', 1); await sleep(700); check('크기를 바꾼 뒤에도 함께 넘어감', await sameView('t') && await sameView('s'));
  await L.zoom('v', 't', 0.6); await sleep(700); check('크기를 바꾼 뒤에도 함께 축소됨', await sameView('t'));
  const [px, py] = await L.spot('v', 't', 0.5, 0.6), n1 = await strokes(t);
  await v.stroke([[px, py], [px + 30, py + 4], [px + 60, py]], { type: 'pen', onMid: async () => {
    const r = await parts(v), [x, y] = await line(v);   // 쓰는 중 손바닥이 경계선에 닿음
    await v.run((x, y) => { const e = document.querySelector('#splitLine'); for (const [k, dx] of [['pointerdown', 0], ['pointermove', 80], ['pointerup', 80]]) e.dispatchEvent(new PointerEvent(k, { bubbles: true, pointerId: 88, pointerType: 'touch', clientX: x + dx, clientY: y, width: 20 })); }, x, y); await sleep(60);
    check('쓰는 중 손바닥이 닿아도 안 움직임', near(await parts(v), r, 0.001));
  } }); await sleep(500);
  check('크기를 바꾼 뒤 쓴 필기가 모두에게', await strokes(t) === n1 + 1 && await strokes(s) === n1 + 1);
  // 끝까지 끌기
  await drag(t, '마우스', 900, 0); const far = await parts(t); await drag(t, '마우스', -1500, 0); const low = await parts(t);
  check('끝까지 끌어도 노트가 사라지지 않음', near(far, 0.8) && near(low, 0.2), `${far.toFixed(2)} / ${low.toFixed(2)}`);
  await L.shot(out, 'sizes');
  // 다시 들어와도 기억
  const keep = await parts(v); await v.reload(); await L.enter('v'); await sleep(500); check('다시 들어와도 크기를 기억', near(await parts(v), keep, 0.01), keep.toFixed(2));
  // 돌리기: 세로는 세로대로
  const turn = (w, h) => v.cmd('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false, screenWidth: w, screenHeight: h }).then(() => sleep(500));
  await turn(800, 1200); check('세로로 돌리면 세로 크기로', near(await parts(v), 0.5)); check('돌린 뒤에도 같은 자리', await sameView('t'));
  await turn(1200, 800); check('다시 가로로 돌리면 가로 크기로', near(await parts(v), keep, 0.01));
  // 두 번 누르기
  const [x, y] = await line(v); for (let i = 0; i < 2; i++) { await v.touch('touchStart', [[x, y]]); await v.touch('touchEnd', []); await sleep(80); } await sleep(100);
  check('두 번 누르면 반반', near(await parts(v), 0.5, 0.002));
  await v.tap('#splitBtn'); await sleep(200); check('한 노트만 볼 때는 경계선이 없음', await v.run(() => document.querySelector('#splitLine').offsetWidth === 0 && window.__yj.S.boards.length === 1 && Math.abs(window.__yj.S.boards[0].W - document.querySelector('#boards').clientWidth) < 1));
  await v.tap('#splitBtn'); await sleep(300); check('다시 나란히', near(await parts(v), 0.5, 0.002));
  // 필기가 많은 쪽을 느린 태블릿에서 (4배 느리게)
  await t.run(() => { const y = window.__yj, b = y.S.boards[0], p = b.lay[b.currentIndex()].p; const s = Array.from({ length: 500 }, (_, i) => ({ id: y.C.uid(), by: 't', tool: 'pen', color: '#1b2a33', size: 3, style: 'ball', pts: Array.from({ length: 30 }, (_, k) => [40 + (i % 20) * 36 + k, 60 + (i / 20 | 0) * 36 + Math.sin(k / 3) * 9, .5]) })); y.doOp('t', { k: 'add', p: p.id, s }, null); }); await sleep(900);
  await v.cmd('Emulation.setCPUThrottlingRate', { rate: 4 }); await watch(v); await drag(v, '손가락', 200, 0, { steps: 40 }); const w = await watched(v); await v.cmd('Emulation.setCPUThrottlingRate', { rate: 1 });
  check('필기 500획, 4배 느린 기기에서도 부드러움', w.blank === 0 && w.mid < 40, `보통 ${w.mid.toFixed(0)}ms, 느릴 때 ${w.slow.toFixed(0)}ms`);
  check('화면 오류 없음', !L.errors().length, L.errors().slice(0, 2).join(' | '));
} catch (err) { check('시험이 끝까지 돌아감', false, err.stack); } finally { await L.close(); await chrome.close(); server.close(); }
console.log(`\n모두 ${all}개 중 통과 ${all - bad}, 실패 ${bad} · 사진 ${out}`);
process.exit(bad ? 1 : 0);
