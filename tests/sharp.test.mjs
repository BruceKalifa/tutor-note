// 확대해도 또렷하게: 고른 쪽만 떼어 내기, 원본을 기기끼리 주고받기
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { cutPdf } from '../site/pdfcut.js';
import { Room, sleep } from './fake-room.mjs';

after(() => setTimeout(() => process.exit(), 50));

// 쪽마다 글 하나씩인 작은 PDF. 모든 쪽이 그림 목록 하나를 같이 써요
function pdf(n, { encrypt = false } = {}) {
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/MediaBox[0 0 300 400]/Resources 3 0 R/Count ${n}/Kids[${Array.from({ length: n }, (_, i) => `${4 + i * 3} 0 R`).join(' ')}]>>`,
    `<</XObject<<${Array.from({ length: n }, (_, i) => `/Im${i + 1} ${6 + i * 3} 0 R`).join('')}>>>>`];
  for (let i = 1; i <= n; i++) { const c = `/Im${i} Do (TEXT${i} \\) x) Tj`, im = `PICTURE${i}!`; objs.push(`<</Type/Page/Parent 2 0 R/Contents ${2 + i * 3} 0 R/Annots[<</Subtype/Link/Dest[4 0 R/Fit]>>]>>`, `<</Length ${c.length}>>\nstream\n${c}\nendstream`, `<</Type/XObject/Subtype/Image/Width 1/Height 1/Length ${im.length}>>\nstream\n${im}\nendstream`); }
  let s = '%PDF-1.4\n'; const at = objs.map((o, i) => { const p = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return p; }), x = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Root 1 0 R/Size ${objs.length + 1}${encrypt ? '/Encrypt 1 0 R' : ''}>>\nstartxref\n${x}\n%%EOF`;
  return new TextEncoder().encode(s);
}
const str = (u) => Buffer.from(u).toString('latin1');

test('고른 쪽만 떼어 내고, 고르지 않은 쪽의 글과 그림은 남지 않아요', async () => {
  const s = str(await cutPdf(pdf(6), [2, 5]));
  for (const i of [2, 5]) { assert.ok(s.includes(`TEXT${i} `)); assert.ok(s.includes(`PICTURE${i}!`)); }
  for (const i of [1, 3, 4, 6]) { assert.ok(!s.includes(`TEXT${i} `), '글 ' + i); assert.ok(!s.includes(`PICTURE${i}!`), '그림 ' + i); }
  assert.match(s, /\/Count 2 /); assert.equal((s.match(/\/MediaBox/g) || []).length, 2, '물려받은 쪽 크기도 옮겨요');
  // 떼어 낸 것을 또 떼어 내도 돼요 (목차가 맞아요)
  const again = str(await cutPdf(await cutPdf(pdf(6), [2, 5]), [2])); assert.ok(again.includes('TEXT5 ') && !again.includes('TEXT2 '));
});
test('잠기거나 깨진 PDF는 떼어 내지 않고 오류를 내요', async () => {
  await assert.rejects(cutPdf(pdf(2, { encrypt: true }), [1])); await assert.rejects(cutPdf(pdf(2).slice(0, 300), [1])); await assert.rejects(cutPdf(pdf(2), [3]));
});

const until = async (f, ms = 6000) => { for (const end = Date.now() + ms; Date.now() < end;) { if (await f()) return true; await sleep(20); } return false; };
const same = async (d, id, u) => { const b = d.Orig.mem.get(id); return !!b && Buffer.compare(Buffer.from(await b.arrayBuffer()), Buffer.from(u)) === 0; };
const bytes = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + (i >> 8)) & 255);

test('학생이 올린 원본이 선생님을 거쳐 보조 화면까지 그대로 가요', async () => {
  const room = new Room(), t = await room.add('PC', 't'), s = await room.add('학생', 's'), v = await room.add('보조', 'v'); await room.ready();
  const u = bytes(100000), id = s.Orig.add(new Blob([u], { type: 'image/jpeg' })), pg = s.C.newPage('blank', null); pg.src = { id, w: 3000 };
  v.Orig.need(id, true); await sleep(60);   // 선생님도 아직 없을 때 먼저 물어봄
  s.doOp('s', { k: 'pageAdd', i: 1, page: pg }, null); t.Orig.need(id, true);
  assert.ok(await until(() => same(t, id, u)), '선생님'); assert.ok(await until(() => same(v, id, u)), '보조 화면');
  assert.deepEqual(v.S.doc.nb.s.pages[1].src, { id, w: 3000 }); room.close(t); room.close(s); room.close(v);
});
test('원본을 보내는 중에 쓴 필기가 먼저 가고, 끊겨도 받던 데부터 이어 받아요', async () => {
  const room = new Room(), t = await room.add('PC', 't'), s = await room.add('학생', 's'); await room.ready();
  const u = bytes(300000), id = t.Orig.add(new Blob([u], { type: 'application/pdf' })), c = [...t.Net.studs][0];
  let n = 0; const send = c.send; c.send = function (x) { if (JSON.parse(x).t === 'orig') { n++; this.dataChannel.bufferedAmount = n % 5 ? 0 : 2e5; } return send.call(this, x); };
  s.Orig.need(id, true); await until(() => n === 5); await sleep(40); room.sent = [];
  assert.equal(s.Orig.cur.got, 5); c.dataChannel.bufferedAmount = 0;
  t.doOp('t', { k: 'add', p: 't0', s: [{ id: 'a', pts: [[1, 1, 0.5]], size: 2, color: '#000', tool: 'pen' }] }, null);
  assert.equal(room.sent.filter((x) => x.from === 'PC')[0].m.t, 'op');
  c._o = []; s.Orig.ask(); await until(() => n >= 10); c.dataChannel.bufferedAmount = 0; const asks = room.sent.filter((x) => x.m.t === 'need'); assert.ok(asks[0].m.i >= 5, '받던 데부터 ' + asks[0].m.i);
  assert.ok(await until(() => { c.dataChannel.bufferedAmount = 0; t.Net.pumpV(c); return same(s, id, u); })); room.close(t); room.close(s);
});
test('묻지 않은 원본이나 이상한 형식은 받지 않아요', async () => {
  const room = new Room(), t = await room.add('PC', 't'), s = await room.add('학생', 's'); await room.ready();
  const id = 'o' + 'a'.repeat(14); s.Net.raw({ t: 'orig', id, k: 'application/pdf', i: 0, n: 1, d: btoa('x') }); await sleep(40); assert.ok(!t.Orig.mem.has(id));
  t.Orig.cur = { id, parts: [], got: 0, k: 0, at: Date.now() }; s.Net.raw({ t: 'orig', id, k: 'text/html', i: 0, n: 1, d: btoa('x') }); await sleep(40); assert.ok(!t.Orig.mem.has(id));
  t.Orig.cur = null; room.close(t); room.close(s);
});
