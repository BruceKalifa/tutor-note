// 쓴 필기가 예전 상태로 돌아가지 않는지 (선생님 PC와 학생 기기 사이): npm test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Room, sleep } from './fake-room.mjs';

after(() => setTimeout(() => process.exit(), 50));
const write = (d, id) => d.doOp('s', { k: 'add', p: d.S.doc.nb.s.pages[0].id, s: [{ id, by: 's', tool: 'pen', color: '#000000', size: 3, pts: [[10, 10, 0.5], [50, 50, 0.5]] }] }, null);
const has = (d, id) => d.S.doc.nb.s.pages[0].strokes.filter((x) => x.id === id).length;

test('노트를 다시 받는 사이에 쓴 필기가 사라지지 않아요', async () => {
  const room = new Room(), t = await room.add('PC', 't'); await sleep(15);
  const s = await room.add('학생', 's'); await room.ready();
  const c = [...t.Net.studs][0];
  // 보낼 것이 밀려 있을 때(큰 노트, 느린 인터넷) 노트를 다시 보내면 줄을 서서 기다려요
  c.dataChannel.bufferedAmount = 2e6; t.Net.sendState(c);
  write(s, 'a1'); await sleep(40); assert.equal(has(t, 'a1'), 1);
  if (t.Net.kept) t.Net.kept[c._ack] = s.Net.seq;
  t.Net.beat(); await sleep(40);
  c.dataChannel.bufferedAmount = 0; t.Net.pumpV(c); await sleep(60);
  assert.equal(has(s, 'a1'), 1); assert.equal(has(t, 'a1'), 1);
  for (const d of [...room.devices]) room.close(d);
});

test('선생님 PC가 저장하기 전에 꺼져도, 다시 켜면 학생 필기가 돌아와요', async () => {
  const room = new Room(), store = {}, db = {}, t = await room.add('PC', 't', { store, db }); await sleep(15);
  const s = await room.add('학생', 's'); await room.ready();
  write(s, 'b1'); await sleep(900); t.Net.beat(); await sleep(30);
  assert.equal(s.Net.log.length, 0, '저장된 필기는 받았다고 알려 줘요');
  write(s, 'b2'); await sleep(40); assert.equal(has(t, 'b2'), 1); t.Net.beat(); await sleep(30);
  assert.equal(s.Net.log.length, 1, '아직 저장 전인데 받았다고 알려 줌');
  t.S.doc = null; room.close(t);   // 저장하기 전에 꺼짐
  const t2 = await room.add('PC', 't', { store, db });
  for (let i = 0; i < 100 && !(s.S.connected && has(t2, 'b2')); i++) await sleep(50);
  await sleep(60);
  for (const d of [t2, s]) for (const id of ['b1', 'b2']) assert.equal(has(d, id), 1, d.tag + ' ' + id);
  for (const d of [...room.devices]) room.close(d);
});
