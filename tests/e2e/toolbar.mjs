#!/usr/bin/env node
// toolbar.mjs — 색·굵기·도구 단추가 한 번에 눌리는지 진짜 크롬에서 손가락·펜·마우스로 눌러 봐요.  node tests/e2e/toolbar.mjs [site 폴더]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';
import { launch, openDevice, sleep } from './chrome.mjs';

const site = path.resolve(process.argv[2] || fileURLToPath(new URL('../../site', import.meta.url)));
const out = path.join(os.tmpdir(), 'tutor-note-toolbar'); fs.mkdirSync(out, { recursive: true });
const COLORS = ['#e5484d', '#2a6fdb', '#12957a', '#e8830c', '#7a5af0', '#1b2a33'];
let bad = 0, all = 0;
const check = (name, ok, info = '') => { all++; if (!ok) bad++; console.log(`  ${ok ? '통과' : '실패'}  ${name}${info ? '  — ' + info : ''}`); };
const server = await startServer(site), chrome = await launch(out);

async function one([label, width, height, split, tablet]) {
  const d = await openDevice(chrome, { name: label, width, height, tablet });
  const lines = [], add = (n, ok, i) => lines.push([n, ok, i]);
  await d.goto(server.url);
  await d.run((split) => localStorage.setItem('yjnote.split2.t', JSON.stringify(split)), split);
  await d.run(() => { document.querySelector('.role[data-role="t"]').click(); document.querySelector('#nameIn').value = ''; document.querySelector('#roomIn').value = 'bar-' + Array.from({ length: 6 }, () => 'abcdefgh'[Math.random() * 8 | 0]).join(''); document.querySelector('#enterBtn').click(); });
  add('이름을 안 넣으면 안내 글이 보임', await d.run(() => { const t = document.querySelector('#toast'); return t.textContent.includes('이름') && t.offsetWidth > 0; }));
  await d.run(() => { document.querySelector('#nameIn').value = '시험'; document.querySelector('#enterBtn').click(); });
  await d.until(() => !!(window.__yj.S.boards.length && window.__yj.S.boards[0].W), 8000, '수업 화면');
  await d.until(() => document.querySelector('#dlg').open, 5000, '초대 창'); await d.run(() => document.querySelector('#dlg').close('x')); await sleep(80);
  const at = (sel) => d.run((sel) => { const e = document.querySelector(sel); e.scrollIntoView({ inline: 'nearest', block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel);
  const shown = () => d.run(() => document.querySelector('#colors .on')?.dataset.c);
  const reset = () => d.run(() => { document.querySelector('#colors [data-c="#1b2a33"]').click(); });
  const pen = (o = {}) => ({ pointerType: 'pen', button: 'left', buttons: 1, force: 0.5, clickCount: 1, ...o });
  const press = async (kind, [x, y], [dx, dy], mid) => {
    if (kind === '손가락') { await d.touch('touchStart', [[x, y]]); if (mid) await mid(); for (let k = 1; k <= 3; k++) await d.touch('touchMove', [[x + dx * k / 3, y + dy * k / 3]]); await d.touch('touchEnd', []); return; }
    const o = pen(kind === '펜' ? {} : { pointerType: 'mouse' });
    await d.mouse('mousePressed', x, y, o); if (mid) await mid(); for (let k = 1; k <= 3; k++) await d.mouse('mouseMoved', x + dx * k / 3, y + dy * k / 3, o); await d.mouse('mouseReleased', x + dx, y + dy, { ...o, buttons: 0 });
  };
  const kinds = tablet ? ['손가락', '펜'] : ['마우스'], drifts = tablet ? [[0, 0], [18, 0], [0, 18]] : [[0, 0], [6, 0]];
  for (const kind of kinds) for (const drift of drifts) {
    let ok = 0; await reset();
    for (const c of COLORS) { const p = await at(`#colors [data-c="${c}"]`); await sleep(30); await press(kind, p, drift); await sleep(50); if (await shown() === c) ok++; }
    add(`${kind}: 여섯 색이 한 번에 바뀜 (미끄러짐 ${drift})`, ok === 6, `${ok}/6`);
  }
  for (const kind of kinds) {   // 누르고 있는 사이 다른 기기 때문에 막대가 다시 그려짐
    await reset(); const p = await at('#colors [data-c="#2a6fdb"]');
    await press(kind, p, [0, 0], () => d.run(() => { const c = document.querySelector('#colors'); c.innerHTML = c.innerHTML; })); await sleep(60);
    add(`${kind}: 누르는 사이 막대가 다시 그려져도 바뀜`, await shown() === '#2a6fdb');
  }
  // 한 번 누르면 정확히 한 번만
  await d.run(() => { window.__n = 0; document.querySelector('#undoBtn').disabled = false; document.querySelector('#undoBtn').addEventListener('click', () => { window.__n++; }); });
  await press(kinds[0], await at('#undoBtn'), [0, 0]); await sleep(80); const n1 = await d.run(() => window.__n); add('단추가 두 번 눌리지 않음', n1 === 1, `${n1}번`);
  const was = await d.run(() => window.__yj.S.eraser.size); await press(kinds[0], await at('#tools [data-tool="eraser"]'), [0, 0]); await sleep(40); await press(kinds[0], await at(`#sizes [data-s="${was === 36 ? 8 : 36}"]`), [0, 0]); await sleep(40);
  add('도구와 굵기', await d.run(() => [window.__yj.S.tool, window.__yj.S.eraser.size].join()) === `eraser,${was === 36 ? 8 : 36}`); await d.run(() => document.querySelector('#tools [data-tool="pen"]').click());
  const spot = (nb) => d.run((nb) => { const r = window.__yj.S.boards.find((b) => b.nb === nb).cv.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, nb);
  if (tablet) {
    // 손바닥이 노트에 닿은 채 색을 고름
    await reset(); const [bx, by] = await spot('t'), p = await at('#colors [data-c="#e5484d"]');
    await d.touch('touchStart', [[bx, by, 20]]); await d.touch('touchStart', [[bx, by, 20], p]); await d.touch('touchEnd', [[bx, by, 20]]); await d.touch('touchEnd', []); await sleep(60);
    add('다른 손이 노트에 닿아 있어도 색이 바뀜', await shown() === '#e5484d');
    // 펜으로 쓰는 동안 손바닥이 쪽 넘김 막대에 닿음
    await d.run(() => { const y = window.__yj; y.addPages(y.S.active, [y.C.newPage('blank')]); y.S.active.goPage(0); });
    const next = await at('#nextPage');
    await d.mouse('mousePressed', bx, by - 60, pen()); await d.mouse('mouseMoved', bx + 40, by - 60, pen());
    const page0 = await d.run(() => window.__yj.S.active.currentIndex());
    // 쓰는 동안에는 막대가 비켜나서 손은 노트에 닿아요. 단추로 바로 오는 신호도 함께 봐요
    const ink = () => d.run(() => ['t', 's'].reduce((n, nb) => n + window.__yj.S.doc.nb[nb].pages.reduce((m, p) => m + p.strokes.length, 0), 0)), ink0 = await ink();
    await d.run(([x, y]) => { for (const t of [document.elementFromPoint(x, y), document.querySelector('#nextPage')]) for (const k of ['pointerdown', 'pointerup']) t.dispatchEvent(new PointerEvent(k, { bubbles: true, pointerId: 77, pointerType: 'touch', clientX: x, clientY: y, width: 20 })); }, next);
    await d.touch('touchStart', [next]); await sleep(30); await d.touch('touchEnd', []); await sleep(60);   // 브라우저가 스스로 눌러 주는 것도
    await d.mouse('mouseReleased', bx + 40, by - 60, pen({ buttons: 0 }));
    add('쓰는 중 손바닥이 닿아도 쪽이 안 넘어감', await d.run(() => window.__yj.S.active.currentIndex()) === page0);
    add('손바닥 자리에 필기가 안 생김', await ink() === ink0 + 1, `펜 획 ${await ink() - ink0}개`);
    await sleep(450);   // 펜을 막 뗀 뒤의 손은 손바닥으로 봐요
    if (await d.run(() => { const t = document.querySelector('#tools'); return t.scrollWidth > t.clientWidth + 60; })) {
      await d.run(() => { document.querySelector('#tools').scrollLeft = 0; }); const tool = await d.run(() => window.__yj.S.tool);
      await press('손가락', [250, 75], [-150, 0]); await sleep(60);
      const [left, now] = await d.run(() => [document.querySelector('#tools').scrollLeft, window.__yj.S.tool]);
      add('좁은 화면: 막대를 옆으로 넘길 수 있고 그때 단추는 안 눌림', left > 80 && now === tool, `${Math.round(left)}점`);
    }
  }
  if (split) {
    const [tx, ty] = await spot('t'), [sx, sy] = await spot('s'), type = tablet ? 'pen' : 'mouse', line = (x, y) => [[x, y], [x + 30, y], [x + 60, y + 5]];
    await d.stroke(line(tx, ty), { type }); await press(kinds[0], await at('#colors [data-c="#2a6fdb"]'), [0, 0]); await sleep(tablet ? 450 : 60);
    await press(kinds[0], await at('#colors [data-c="#2a6fdb"]'), [0, 0]); await d.stroke(line(sx, sy), { type });
    const c = await d.run(() => window.__yj.S.doc.nb.s.pages[0].strokes.at(-1)?.color); add('왼쪽 노트에서 고른 색이 오른쪽 노트에도 바로', c === '#2a6fdb' && await shown() === c, c);
  }
  // 화면 공유처럼 긴 영상
  await d.run(async () => { const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d'); const t = setInterval(() => g.fillRect(0, 0, 9, 9), 50); const v = document.querySelector('#remoteV'); v.srcObject = c.captureStream(20); v.muted = true; await v.play(); await new Promise((r) => setTimeout(r, 300)); clearInterval(t); });
  add('화면 공유가 양옆이 안 잘림', await d.run(() => getComputedStyle(document.querySelector('#remoteV')).objectFit) === 'contain');
  add('도구 막대가 위아래로는 안 밀림', await d.run(() => { const t = document.querySelector('#tools'); return t.scrollHeight <= t.clientHeight; }));
  add('화면 오류 없음', !d.errors.length, d.errors.slice(0, 2).join(' | '));
  fs.writeFileSync(path.join(out, label + '.png'), Buffer.from(await d.shot(), 'base64'));
  await d.close(); console.log(`\n${label}`); for (const l of lines) check(...l);
}
try {
  for (const x of [['태블릿 나란히', 1200, 800, true, true], ['태블릿 한 노트', 800, 1280, false, true], ['휴대폰', 390, 800, false, true], ['PC 나란히', 1500, 850, true, false]]) await one(x).catch((err) => check(`${x[0]}: 시험이 끝까지 돌아감`, false, err.message));
} finally { await chrome.close(); server.close(); }
console.log(`\n모두 ${all}개 중 통과 ${all - bad}, 실패 ${bad} · 사진 ${out}`);
process.exit(bad ? 1 : 0);
