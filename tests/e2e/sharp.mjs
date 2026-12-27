#!/usr/bin/env node
// sharp.mjs — 올린 PDF·사진이 확대해도 또렷한지, 고르지 않은 쪽이 안 가는지, 상대 기기에서도 또렷한지.
//   node tests/e2e/sharp.mjs <시험 파일 폴더> [site 폴더] [사진 폴더] [--only=cut,zoom,lesson]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';
import { launch, openDevice, sleep } from './chrome.mjs';
import { Lesson } from './lesson.mjs';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--')), only = (process.argv.find((a) => a.startsWith('--only=')) || '--only=cut,zoom,lesson').slice(7).split(',');
const files = path.resolve(args[0]), site = path.resolve(args[1] || fileURLToPath(new URL('../../site', import.meta.url)));
const out = args[2] ? path.resolve(args[2]) : path.join(os.tmpdir(), 'tutor-note-sharp-' + process.pid); fs.mkdirSync(out, { recursive: true });
let bad = 0, all = 0;
const check = (name, ok, info = '') => { all++; if (!ok) bad++; console.log(`  ${ok ? '통과' : '실패'}  ${name}${info !== '' ? '  — ' + info : ''}`); };
const server = await startServer(site), chrome = await launch(out);
const b64 = (f) => fs.readFileSync(path.join(files, f)).toString('base64');
// 화면 속 도우미: 파일 올리기(고르는 창에 쪽 범위를 넣어 줌), 지금 보이는 판과 원본을 바로 그린 것의 차이
const HELP = () => {
  const y = window.__yj, wait = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__put = async (nb, name, type, d, range) => {
    const u = Uint8Array.from(atob(d), (c) => c.charCodeAt(0)), b = y.S.boards.find((x) => x.nb === nb), n = b.lay.length, t0 = performance.now();
    document.querySelector('#rgIn')?.remove(); y.importFile(b); const inp = document.querySelector('#fileIn'), f = new File([u], name, { type }); Object.defineProperty(inp, 'files', { value: [f], configurable: true });
    const p = inp.onchange();
    if (range != null) { for (let i = 0; i < 200 && !document.querySelector('#rgIn'); i++) await wait(20); document.querySelector('#rgIn').value = range; document.querySelector('#dlg').close('ok'); }
    await p; return { n: b.lay.length - n, ms: Math.round(performance.now() - t0) };
  };
  window.__settle = async (nb, ms = 8000) => { const b = y.S.boards.find((x) => x.nb === nb), end = performance.now() + ms; await wait(250); while (b.jobs.size && performance.now() < end) await wait(20); await wait(80); };
  // 보이는 판에서 흑백이 갈리는 정도: 이웃한 점 사이의 가장 큰 밝기 차이들의 평균 (또렷하면 크고 번지면 작아요)
  window.__edge = (nb) => {
    const b = y.S.boards.find((x) => x.nb === nb), w = Math.min(500, b.base.width), h = Math.min(300, b.base.height), x0 = (b.base.width - w) >> 1, y0 = (b.base.height - h) >> 1, d = b.bctx.getImageData(x0, y0, w, h).data, top = [];
    for (let j = 0; j < h; j++) { let m = 0; for (let i = 0; i < w - 1; i++) { const p = (j * w + i) * 4; m = Math.max(m, Math.abs(d[p + 1] - d[p + 5])); } if (m > 20) top.push(m); }
    return top.length ? Math.round(top.reduce((a, c) => a + c, 0) / top.length) : 0;
  };
  window.__go = (nb, z, fx, fy) => { const b = y.S.boards.find((x) => x.nb === nb), l = b.lay[b.currentIndex()]; b.cam.z = z; b.cam.x = fx * 1000 - b.W / z / 2; b.cam.y = l.y + fy * l.p.h - b.H / z / 2; b.camChanged(); };
};
const enter = async (d) => {
  await d.goto(server.url); await sleep(300);
  await d.run(() => { document.querySelector('.role[data-role="t"]').click(); document.querySelector('#nameIn').value = '선생님'; document.querySelector('#roomIn').value = 'sharp-test'; document.querySelector('#enterBtn').click(); });
  await d.until(() => window.__yj.S.boards.length && window.__yj.S.boards[0].W, 8000, '수업 열기'); await sleep(300); await d.run(() => { const x = document.querySelector('#dlg'); if (x.open) x.close('x'); });
};
try {
  if (only.includes('cut')) {
    console.log('\n[떼어 내기]');
    const d = await openDevice(chrome, { name: 'PC', width: 1600, height: 900, tablet: false }); await enter(d); await d.run(HELP);
    for (const [f, range, n, kind] of [['plain.pdf', '2-4,9', 4, 'pdf'], ['objstm.pdf', '3,5', 2, 'pdf'], ['annot.pdf', undefined, 3, 'pdf'], ['inc.pdf', undefined, 3, 'pdf'], ['wide.pdf', undefined, 2, 'pdf'], ['enc.pdf', '1-2', 2, 'img'], ['enc.pdf', '', 14, 'pdf']]) {
      const r = await d.run(async (f, d, range) => {
        const r = await window.__put('t', f, 'application/pdf', d, range), y = window.__yj, b = y.S.boards.find((x) => x.nb === 't'), i = b.currentIndex(), ps = b.lay.slice(i, i + r.n).map((l) => l.p), s = ps[0].src;
        r.kind = s ? (s.n ? 'pdf' : 'img') : 'none'; if (!s) return r;
        const blob = await y.Orig.load(s.id); r.size = blob.size;
        if (s.n) { const doc = await (await y.getPdfjs()).getDocument(y.pdfOpts({ data: await blob.arrayBuffer() })).promise; r.pages = []; for (let k = 1; k <= doc.numPages; k++) r.pages.push((/SECRET(\d+)/.exec((await (await doc.getPage(k)).getTextContent()).items.map((t) => t.str).join(' ')) || [])[1]); }
        return r;
      }, f, b64(f), range);
      check(`${f} ${range === undefined ? '전부' : range || '전부'}`, r.n === n && r.kind === kind, `${r.kind} ${Math.round(r.size / 1000)}KB ${r.ms}ms 담긴 쪽 ${r.pages || '-'}`);
      if (f === 'plain.pdf') check('고르지 않은 쪽은 파일에 없음', String(r.pages) === '2,3,4,9' && r.size < 137034);
    }
    check('화면 오류 없음', !d.errors.length, d.errors.slice(0, 2).join('|')); await d.close();
  }
  if (only.includes('zoom')) for (const [name, width, height, tablet] of [['PC', 1600, 900, false], ['태블릿', 1480, 924, true]]) {
    console.log(`\n[확대 · ${name}]`);
    const d = await openDevice(chrome, { name, width, height, tablet, dpr: tablet ? 2 : 1 }); await enter(d); await d.run(HELP);
    for (const [f, type, floor] of [['plain.pdf', 'application/pdf', 150], ['photo.png', 'image/png', 120]]) {
      await d.run((f, t, d, r) => window.__put('t', f, t, d, r), f, type, b64(f), f === 'plain.pdf' ? '1-2' : undefined);
      for (const z of [1, 2, 4, 8]) {
        const r = await d.run(async (z, photo) => {
          window.__go('t', z, photo ? 0.5 : 0.2, photo ? 0.5 : 0.3); const t0 = performance.now(); await window.__settle('t');
          const y = window.__yj, b = y.S.boards.find((x) => x.nb === 't'), l = b.lay[b.currentIndex()], h = y.hires.get('t:' + l.p.id);
          const sharp = window.__edge('t'); let soft = 0;
          if (h) { y.hires.delete('t:' + l.p.id); b.renderBase(); soft = window.__edge('t'); y.hires.set('t:' + l.p.id, h); b.renderBase(); }
          return { sharp, soft, ms: Math.round(performance.now() - t0), s: h && +(h.s / (z * b.dpr)).toFixed(3), mp: h && +(h.cv.width * h.cv.height / 1e6).toFixed(1), dpr: b.dpr };
        }, z, f === 'photo.png');
        check(`${f} ${z}배`, r.s ? r.sharp >= r.soft - 3 && (f === 'photo.png' || (r.s === 1 && r.sharp >= floor)) : z === 1, `또렷함 ${r.sharp} (예전 ${r.soft}) ${r.ms}ms ${r.mp}MP 배율 ${r.s} dpr ${r.dpr}`);
        if (z === 4) fs.writeFileSync(path.join(out, `${name}-${f}-${z}.png`), Buffer.from(await d.shot(), 'base64'));
      }
    }
    // 민 뒤에도 점에 맞고, 필기는 그대로 써지는지
    const px = await d.run(async () => { const b = window.__yj.S.boards.find((x) => x.nb === 't'), r = b.cv.getBoundingClientRect(); return [b.cv.width / r.width / b.dpr, b.cv.height / r.height / b.dpr]; });
    check('그림판 점 = 화면 점', px.every((v) => Math.abs(v - 1) < 1e-3), px.join()); check('화면 오류 없음', !d.errors.length, d.errors.slice(0, 2).join('|')); await d.close();
  }
  if (only.includes('lesson')) {
    console.log('\n[수업]');
    const L = new Lesson(chrome, server.url, { split: false, pages: 1 }); await L.open(); for (const d of L.all) await d.run(HELP);
    const got = (k, id) => L.dev[k].until((id) => window.__yj.Orig.mem.has(id), 12000, '원본 받기', id).then(() => true, () => false);
    for (const [who, nb, f, type, range] of [['t', 't', 'plain.pdf', 'application/pdf', '2-3'], ['s', 's', 'photo.png', 'image/png', undefined]]) {
      await L.dev[who].run((nb) => document.querySelector(`#tabs [data-nb="${nb}"]`).click(), nb); await sleep(400);
      const id = await L.dev[who].run(async (nb, f, t, d, r) => { await window.__put(nb, f, t, d, r); const b = window.__yj.S.boards.find((x) => x.nb === nb); return b.lay[b.currentIndex()].p.src.id; }, nb, f, type, b64(f), range).catch((e) => e.message);
      const t0 = Date.now(), ok = await Promise.all(['t', 's', 'v'].map((k) => got(k, id))); check(`${f}: 세 기기 모두 원본을 가짐`, ok.every(Boolean), `${ok} ${Date.now() - t0}ms`);
    }
    await L.dev.t.run(() => { const y = window.__yj; document.querySelector('#tabs [data-nb="t"]').click(); }); await sleep(500);
    await L.dev.t.run(() => window.__go('t', window.__yj.S.active.cam.z * 3, 0.3, 0.3)); await sleep(1800);
    for (const [k, d] of Object.entries(L.dev)) { const r = await d.run(async () => { await window.__settle('t'); const y = window.__yj, b = y.S.boards.find((x) => x.nb === 't'), h = b && y.hires.get('t:' + b.lay[b.currentIndex()].p.id); return h && [h.s / (b.cam.z * b.dpr), window.__edge('t')]; }); check(`${k}: 확대한 화면이 또렷함`, r && Math.abs(r[0] - 1) < 0.01 && r[1] > 140, r); }
    check('화면 오류 없음', !L.errors().length, L.errors().slice(0, 3).join('|')); await L.close();
  }
} finally { await chrome.close(); server.close(); }
console.log(`\n모두 ${all}개 중 통과 ${all - bad}, 실패 ${bad}`); process.exit(bad ? 1 : 0);
