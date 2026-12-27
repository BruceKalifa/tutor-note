#!/usr/bin/env node
// fullscreen.mjs — 전체화면, 쓰는 중에 아래 단추가 안 눌리는지, 두 노트 자리 바꾸기.  node tests/e2e/fullscreen.mjs [site 폴더] [사진 폴더] [기기 이름]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';
import { launch, openDevice, sleep } from './chrome.mjs';

const site = path.resolve(process.argv[2] || fileURLToPath(new URL('../../site', import.meta.url)));
const out = process.argv[3] || path.join(os.tmpdir(), 'tutor-note-full-' + process.pid); fs.mkdirSync(out, { recursive: true });
let bad = 0, all = 0;
const check = (name, ok, info = '') => { all++; if (!ok) bad++; console.log(`  ${ok ? '통과' : '실패'}  ${name}${info !== '' ? '  — ' + info : ''}`); };
const server = await startServer(site), chrome = await launch(out);
const enter = async (d) => {
  await d.goto(server.url); await sleep(400);
  await d.run(() => { document.querySelector('.role[data-role="t"]').click(); document.querySelector('#nameIn').value = '선생님'; document.querySelector('#roomIn').value = 'full-test'; document.querySelector('#enterBtn').click(); });
  await sleep(1500); await d.run(() => { const x = document.querySelector('#dlg'); if (x.open) x.close('x'); }); await sleep(300);
};
const mid = (d, sel) => d.run((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel);
const strokes = (d) => d.run(() => ['t', 's'].reduce((n, nb) => n + window.__yj.S.doc.nb[nb].pages.reduce((m, p) => m + p.strokes.length, 0), 0));
const pages = (d) => d.run(() => window.__yj.S.active.lay.length);
const order = (d) => d.run(() => window.__yj.S.boards.map((b) => b.nb).join());
const shown = (d, sel) => d.run((sel) => { const e = document.querySelector(sel), r = e.getBoundingClientRect(); if (!r.width) return false; const p = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!p && (e.contains(p) || p.contains(e)); }, sel);
try {
  for (const [name, width, height] of [['가로 태블릿', 1280, 800], ['세로 태블릿', 800, 1280], ['휴대폰', 390, 844]].filter((x) => !process.argv[4] || x[0] === process.argv[4])) {
    const d = await openDevice(chrome, { name, width, height, tablet: true }); await enter(d);
    // 휴대폰은 영상 창이 막대 가까이 있고 종이가 짧아서, 접고 키워 놓고 봐요
    if (width < 700) { await d.run(() => { document.querySelector('#vFold').click(); const b = window.__yj.S.active; b.cam.z *= 2; b.camChanged(); }); await sleep(300); }
    // 쓰는 중: 쪽 넘김 막대 위를 지나가며 이어 써도 눌리지 않고 글씨가 돼요
    const [px, py] = await mid(d, '#addPage'), n0 = await strokes(d), p0 = await pages(d);
    await d.stroke([[px - 60, py - 120], [px - 40, py - 118], [px - 20, py - 120]], { type: 'pen' }); await sleep(150);
    await d.stroke([[px, py], [px + 8, py + 3], [px + 16, py]], { type: 'pen' }); await sleep(150);
    check(`${name}: 이어 쓰면 막대 자리에도 써짐`, await strokes(d) === n0 + 2 && await d.run(() => document.querySelector('#pop').hidden));
    await sleep(1100); await d.tap('#addPage'); await sleep(200);
    check(`${name}: 잠시 뒤에는 막대가 다시 눌림`, await d.run(() => !document.querySelector('#pop').hidden) && await pages(d) === p0);
    await d.run(() => document.querySelector('#menuBtn').click()); await sleep(100); await d.run(() => window.dispatchEvent(new Event('x')));
    await d.tap('#fullBtn'); await sleep(700);
    check(`${name}: 전체화면으로 바뀜`, await d.run(() => !!document.fullscreenElement && document.body.classList.contains('full') && !document.querySelector('#top').offsetHeight));
    check(`${name}: 끝내기 단추가 보임`, await shown(d, '#fullOut'));
    check(`${name}: 노트 위에 단추가 없음`, await d.run(() => { const b = document.querySelector('#boards').getBoundingClientRect(); return ['#pageBar', '#swapBtn'].every((s) => { const r = document.querySelector(s).getBoundingClientRect(); return !r.width || r.bottom <= b.top + 1; }); }));
    check(`${name}: 영상 창이 늘어나지 않음`, await d.run(() => { const v = document.querySelector('#video'), f = document.querySelector('#vFold'), was = v.classList.contains('fold'); if (was) f.click(); const h = v.offsetHeight, w = v.offsetWidth; if (was) f.click(); return h < w * 1.5; }));
    if (width < 700) { await d.run(() => { const b = window.__yj.S.active; b.cam.z *= 2.5; b.camChanged(); }); await sleep(300); }   // 화면 끝까지 종이가 오게
    const n1 = await strokes(d), H = await d.run(() => innerHeight);
    await d.stroke([[px, H - 30], [px + 10, H - 26], [px + 20, H - 30]], { type: 'pen' }); await sleep(200);
    check(`${name}: 화면 맨 아래에 써짐`, await strokes(d) === n1 + 1);
    fs.writeFileSync(path.join(out, `full-${width}.png`), Buffer.from(await d.shot(), 'base64'));
    await sleep(1000); await d.tap('#fullOut'); await sleep(600);
    check(`${name}: 원래 화면으로 돌아옴`, await d.run(() => !document.fullscreenElement && !document.body.classList.contains('full') && document.querySelector('#top').offsetHeight > 0 && document.querySelector('#pageBar').parentElement.id === 'app' && document.querySelector('#top').firstElementChild.className === 'conn'));
    // 브라우저가 스스로 전체화면을 끝낸 경우 (Esc, 뒤로)
    await d.tap('#fullBtn'); await sleep(600); await d.run(() => document.exitFullscreen()); await sleep(500);
    check(`${name}: 뒤로 나와도 화면이 맞음`, await d.run(() => !document.body.classList.contains('full')));
    // 자리 바꾸기
    if (!(await d.run(() => window.__yj.S.split))) { await d.run(() => document.querySelector('#splitBtn').click()); await sleep(300); }
    await d.run(() => { for (const k of ['splitAt.row', 'splitAt.col']) localStorage.setItem('yjnote.' + k, '0.7'); }); await d.run(() => document.querySelector('#splitBtn').click()); await d.run(() => document.querySelector('#splitBtn').click()); await sleep(300);
    const size = () => d.run(() => { const e = window.__yj.S.boards.find((b) => b.nb === 't').el.getBoundingClientRect(); return e.width * e.height; });
    const o0 = await order(d), s0 = await size(), n2 = await strokes(d);
    if (width > 700) await d.tap('#orderBtn'); else { await d.run(() => document.querySelector('#menuBtn').click()); await sleep(100); await d.run(() => document.querySelector('[data-m="order"]').click()); }
    await sleep(400);
    const at = await d.run(() => window.__yj.S.boards.map((b) => { const r = b.el.getBoundingClientRect(); return r.left + r.top; }));
    check(`${name}: 두 노트 자리가 바뀜`, o0 === 't,s' && await order(d) === 's,t' && at[0] < at[1], o0 + ' → ' + await order(d));
    check(`${name}: 노트 크기와 필기는 그대로`, Math.abs(await size() / s0 - 1) < 0.02 && await strokes(d) === n2);
    await d.run(() => new Promise((r) => setTimeout(r, 600))); await enter(d);
    check(`${name}: 다시 들어와도 바꾼 자리`, await d.run(() => window.__yj.S.split) ? await order(d) === 's,t' : await d.run(() => document.querySelector('#tabs button').dataset.nb === 's'));
    await d.run(() => localStorage.removeItem('yjnote.nbFlip')); await d.close();
  }
} catch (e) { bad++; console.error(e); } finally { await chrome.close(); server.close(); }
console.log(`\n${all - bad}/${all} 통과`); process.exit(bad ? 1 : 0);
