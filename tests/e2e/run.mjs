#!/usr/bin/env node
// run.mjs — 세 화면 동시 시험.  node tests/e2e/run.mjs [site 폴더] [--only=1,2] [--mode=split|single] [--out=폴더]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startServer } from './server.mjs';
import { launch } from './chrome.mjs';
import { Lesson } from './lesson.mjs';
import { SCENARIOS } from './scenarios.mjs';

const args = process.argv.slice(2), opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => a.slice(2).split('=')));
const site = path.resolve(args.find((a) => !a.startsWith('--')) || fileURLToPath(new URL('../../site', import.meta.url)));
const out = path.resolve(opt.out || path.join(os.tmpdir(), 'tutor-note-e2e')); fs.mkdirSync(out, { recursive: true });
const only = opt.only ? opt.only.split(',') : Object.keys(SCENARIOS), modes = opt.mode ? [opt.mode] : ['split', 'single'];

const rows = [];
const server = await startServer(site);
let chrome = null;
try {
  chrome = await launch(out);
  for (const mode of modes) for (const n of only) {
    const sc = SCENARIOS[n], L = new Lesson(chrome, server.url, { split: mode === 'split', marks: !!sc.marks }), t0 = Date.now();
    console.log(`\n[${n}] ${sc.name} · ${mode === 'split' ? '나란히' : '한 노트'}`);
    const add = (name, ok, info = '') => { rows.push({ n, scenario: sc.name, mode, name, ok: !!ok, info }); console.log(`  ${ok ? '통과' : '실패'}  ${name}${info ? '  — ' + info : ''}`); };
    try { await sc.run(L, { check: add }, out); } catch (err) { add('시험이 끝까지 돌아감', false, err.message); }
    const errs = L.errors(); add('화면 오류 없음', !errs.length, errs.slice(0, 3).join(' | '));
    await L.close(); console.log(`  (${((Date.now() - t0) / 1000).toFixed(0)}초)`);
  }
} finally { if (chrome) await chrome.close(); server.close(); }
fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify(rows, null, 1));
const bad = rows.filter((r) => !r.ok);
console.log(`\n모두 ${rows.length}개 중 통과 ${rows.length - bad.length}, 실패 ${bad.length} · 결과 ${path.join(out, 'result.json')}`);
process.exitCode = bad.length ? 1 : 0;
