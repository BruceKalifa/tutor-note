// 필기·올가미·지우개·손바닥: npm test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Room, sleep } from './fake-room.mjs';

after(() => setTimeout(() => process.exit(), 50));
const close = (room) => { for (const d of [...room.devices]) room.close(d); };
const stroke = (id, pts, by = 't', size = 3) => ({ id, by, tool: 'pen', color: '#000000', size, style: 'ball', pts: pts.map((p) => [...p, 0.5]) });
const page = (d, nb, i = 0) => d.S.doc.nb[nb].pages[i];
const add = (d, nb, ...s) => d.doOp(nb, { k: 'add', p: page(d, nb).id, s }, null);
const key = (d, k, code, more = {}) => d.g.window.fire('keydown', { key: k, code, target: { tagName: 'BODY' }, ...more });
// 첫 쪽의 좌표로 넣는 입력
const ev = (b, type, id, x, y, o = {}) => b.cv.fire(type, { pointerId: id, pointerType: 'mouse', button: 0, buttons: 1, pressure: 0.5, width: 5, clientX: (x - b.cam.x) * b.cam.z, clientY: (y - b.cam.y) * b.cam.z, ...o });
const drag = (b, pts, o) => { ev(b, 'pointerdown', 1, ...pts[0], o); for (const p of pts.slice(1)) ev(b, 'pointermove', 1, ...p, o); ev(b, 'pointerup', 1, ...pts.at(-1), o); };
const around = [[80, 80], [250, 80], [250, 250], [80, 250], [80, 80]];
const box = [[100, 100], [150, 150], [200, 200]];

test('옆 노트에서 새로 고르면 앞 노트의 선택은 풀려서, 삭제가 방금 고른 것에 돼요', async () => {
  const room = new Room(), d = await room.add('PC', 't', { split: true });
  add(d, 't', stroke('left', box)); add(d, 's', stroke('right', box)); key(d, 'l', 'KeyL');
  drag(d.board('t'), around); assert.ok(d.board('t').sel);
  drag(d.board('s'), around); assert.ok(d.board('s').sel); assert.equal(d.board('t').sel, null);
  key(d, 'Delete', 'Delete');
  assert.deepEqual([page(d, 't').strokes.length, page(d, 's').strokes.length], [1, 0]);
  close(room);
});

test('손가락으로 옮기다 다른 손가락이 닿아도 옮긴 것이 남고 화면이 계속 같이 움직여요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), b = d.board('t'), T = { pointerType: 'touch' };
  d.S.penUpAt = d.S.penDownAt = d.S.penHoverAt = -1e9; d.S.opt.stylusOnly = false; add(d, 't', stroke('a', box)); key(d, 'l', 'KeyL'); drag(b, around);
  ev(b, 'pointerdown', 11, 150, 150, T); ev(b, 'pointermove', 11, 250, 180, T);
  ev(b, 'pointerdown', 12, 500, 500, T); ev(b, 'pointerup', 11, 250, 180, T); ev(b, 'pointerup', 12, 500, 500, T);
  assert.equal(b.drag, null); assert.equal(d.Sync.o.busy(), false);
  assert.ok(Math.abs(page(d, 't').strokes[0].pts[0][0] - 200) < 0.1 && Math.abs(page(d, 't').strokes[0].pts[0][1] - 130) < 0.1);
  close(room);
});

test('고른 필기를 쪽 밖으로 끌어도 사라지지 않고 끝에 남아요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), b = d.board('t'), pg = page(d, 't'); add(d, 't', stroke('a', box)); key(d, 'l', 'KeyL');
  for (const to of [[150, 2500], [-900, 150], [3000, 150], [150, -900]]) {
    page(d, 't').strokes[0].pts = box.map((p) => [...p, 0.5]); b.sel = { pid: pg.id, ids: new Set(['a']) };
    drag(b, [[150, 150], to]);
    const q = d.C.strokesBBox(page(d, 't').strokes);
    assert.ok(q.x1 >= 30 && q.x0 <= pg.w - 30 && q.y1 >= 30 && q.y0 <= pg.h - 30, JSON.stringify(q));
  }
  close(room);
});

test('상대가 옮긴 획을 지웠다 되살려도 진짜 자리에 그려요', async () => {
  const room = new Room(), d = await room.add('PC', 't', { src: (x) => x.replace('window.__yj = {', 'window.__yj = { pathCache, boxCache,') });
  const p = page(d, 't').id, s = stroke('a', box), draw = () => { d.board('t').dirtyBase = true; return sleep(50); };
  d.doOp('t', { k: 'add', p, s: [s] }, { k: 'del', p, ids: ['a'] }); await draw();
  d.doOp('t', { k: 'xf', p, ids: ['a'], m: [1, 0, 0, 1, 500, 0] }, null); await draw();   // 상대가 옮긴 것처럼 (실행 취소 기록 없이)
  const moved = d.pathCache.get('a'); assert.ok(d.boxCache.get('a').b.x0 > 500);
  d.g.document.querySelector('#undoBtn').onclick(); await draw(); d.g.document.querySelector('#redoBtn').onclick(); await draw();
  assert.equal(page(d, 't').strokes[0].pts[0][0], 100);
  assert.ok(d.boxCache.get('a').b.x0 < 100); assert.notEqual(d.pathCache.get('a'), moved);
  close(room);
});

test('첨삭을 숨긴 채 첨삭을 쓰면 다시 보여 줘요', async () => {
  const room = new Room(), d = await room.add('PC', 't', { split: true }); d.S.tool = 'pen'; d.S.hideCorr = true;
  drag(d.board('t'), box); assert.equal(d.S.hideCorr, true, '내 노트에 쓴 것은 상관없음');
  drag(d.board('s'), box); assert.equal(d.S.hideCorr, false); assert.equal(page(d, 's').strokes.length, 1);
  close(room);
});

test('쓰는 중에 손바닥이 옆 노트에 닿아도 지금 노트가 안 바뀌어요', async () => {
  const room = new Room(), d = await room.add('PC', 't', { split: true }), P = { pointerType: 'pen' }, T = { pointerType: 'touch', width: 30 };
  ev(d.board('t'), 'pointerdown', 1, ...box[0], P); ev(d.board('t'), 'pointermove', 1, ...box[1], P);
  ev(d.board('s'), 'pointerdown', 21, 300, 300, T); assert.equal(d.S.active.nb, 't');
  ev(d.board('s'), 'pointerup', 21, 300, 300, T); ev(d.board('t'), 'pointerup', 1, ...box[1], P);
  ev(d.board('s'), 'pointerdown', 22, 300, 300, T); ev(d.board('s'), 'pointerup', 22, 300, 300, T); assert.equal(d.S.active.nb, 't', '막 뗀 뒤에도');
  await sleep(520);
  ev(d.board('s'), 'pointerdown', 23, 300, 300, T); ev(d.board('s'), 'pointerup', 23, 300, 300, T); assert.equal(d.S.active.nb, 's', '쉬고 나서 만지면 바뀜');
  close(room);
});

test('지우개는 가까운 획만 재면서도, 닿은 획은 하나도 빠뜨리지 않아요', async () => {
  const room = new Room(), d = await room.add('PC', 't', { src: (x) => x.replaceAll('C.strokeHit(', '(globalThis.__hits = (globalThis.__hits || 0) + 1, C.strokeHit)(') });
  const b = d.board('t'), rnd = (a, z) => a + Math.random() * (z - a), many = [];
  for (let i = 0; i < 500; i++) { const x = rnd(40, 900), y = rnd(40, 1300); many.push(stroke('q' + i, Array.from({ length: 12 }, (_, k) => [x + 12 * Math.cos(k / 2), y + 12 * Math.sin(k / 2)]), 't', rnd(1, 40))); }
  add(d, 't', ...many); d.S.tool = 'eraser'; d.S.eraser = { mode: 'stroke', size: 18 };
  const path = [[200, 200], [260, 420], [700, 430], [690, 900]], r = b.eraserScreenR() / b.cam.z;
  const want = many.filter((s) => !path.some((p, i) => d.C.strokeHit(s, ...p, r, ...(path[i - 1] || p)))).map((s) => s.id);
  globalThis.__hits = 0; drag(b, path);
  assert.deepEqual(page(d, 't').strokes.map((s) => s.id), want); assert.ok(want.length < 480);
  assert.ok(globalThis.__hits < 600, `${globalThis.__hits}번 잼 (모두 재면 ${500 * path.length}번쯤)`);
  close(room);
});

test('기기가 그림판을 비웠다 돌려주면 노트를 다시 그려요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), b = d.board('t'); await sleep(60);
  for (const c of [b.cv, b.base]) { b.dirtyBase = false; c.fire('contextrestored'); assert.equal(b.dirtyBase, true); }
  close(room);
});
