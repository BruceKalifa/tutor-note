// 화면 함께 넘기기 시험: npm test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { Room, sleep } from './fake-room.mjs';
import * as C from '../site/core.js';

after(() => setTimeout(() => process.exit(), 50));
const near = (a, b, e, msg) => assert.ok(Math.abs(a - b) <= e, `${msg}: ${a} ≠ ${b}`);
// 그 노트에서 모든 기기가 같은 쪽·자리·확대를 보는지 (화면 크기가 달라도)
function same(devs, nb, msg = '') {
  const vs = devs.map((d) => [d.tag, d.board(nb)]).filter(([, b]) => b).map(([tag, b]) => ({ tag, ...C.camToView(b.cam, b.W, b.lay), n: b.currentIndex() }));
  for (const v of vs.slice(1)) {
    assert.equal(v.a, vs[0].a, `${msg} ${v.tag} 맨 위 쪽`); assert.equal(v.n, vs[0].n, `${msg} ${v.tag} 쪽 번호`);
    near(v.y, vs[0].y, 0.1, `${msg} ${v.tag} 세로`); near(v.x, vs[0].x, 0.1, `${msg} ${v.tag} 가로`); near(v.r, vs[0].r, 1e-3, `${msg} ${v.tag} 확대`);
  }
  return vs[0];
}
async function lesson(opts = {}, pages = 6) {
  const room = new Room();
  const t = await room.add('PC', 't', { size: [1900, 900], split: true, ...opts.t }); await sleep(15);
  for (const nb of ['t', 's']) t.addPages(t.board(nb) || { nb, lay: [], currentIndex: () => 0, goPage() {} }, Array.from({ length: pages - 1 }, () => C.newPage()));
  for (const nb of ['t', 's']) t.board(nb)?.goPage(0);
  const v = await room.add('보조', 'v', { size: [1280, 752], split: true, ...opts.v });
  const s = await room.add('학생', 's', { size: [1100, 700], split: true, ...opts.s });
  await room.ready(); await sleep(120);
  return { room, t, v, s, all: [t, v, s], done: () => { for (const d of [...room.devices]) room.close(d); } };
}

test('화면 크기가 달라도 자리와 확대가 그대로 오가요', () => {
  const lay = C.newDoc().nb.t.pages.concat(C.newPage(), C.newPage()).map((p, i) => ({ p, y: i * 1450 }));
  for (const W of [360, 640, 950, 1900, 2600]) for (const W2 of [390, 820, 2560]) for (const k of [0.6, 1, 2.5]) for (const y of [-12, 700, 1440, 2900]) {
    const cam = { x: 120, y, z: k * C.fitZoom(W) }, v = C.camToView(cam, W, lay);
    const v2 = C.camToView(C.viewToCam(v, W2, lay), W2, lay), back = C.viewToCam(v2, W, lay);
    near(back.z, cam.z, 1e-3, '확대'); near(back.y, cam.y, 0.05, '세로'); near(back.x, cam.x, 1, '가로');
  }
});

test('셋 중 누가 넘기고 움직이고 확대·축소해도 모두 같이 움직여요', async () => {
  const { room, t, v, s, all, done } = await lesson();
  let i = 0;
  for (const nb of ['t', 's']) for (const d of all) {
    i = (i + 2) % 6; d.board(nb).goPage(i); await sleep(130);
    assert.equal(same(all, nb, d.tag + ' 넘김').n, i);
    const z0 = d.board(nb).cam.z;
    for (let k = 0; k < 12; k++) { d.board(nb).zoomAt(200, 150, d.board(nb).cam.z * 1.08); await sleep(10); }
    await sleep(160); assert.ok(same(all, nb, d.tag + ' 확대').r > 2.2 && d.board(nb).cam.z > z0 * 2.4);
    for (let k = 0; k < 20; k++) { d.board(nb).zoomAt(200, 150, d.board(nb).cam.z / 1.08); await sleep(5); }
    await sleep(160); assert.ok(same(all, nb, d.tag + ' 축소').r < 0.6);
    d.board(nb).cv.fire('wheel', { deltaX: 0, deltaY: 300, deltaMode: 0, clientX: 5, clientY: 5 }); await sleep(120); same(all, nb, d.tag + ' 휠');
    d.board(nb).zoomAt(0, 0, C.fitZoom(d.board(nb).W)); await sleep(160);
  }
  const n = room.views().length; await sleep(500);
  assert.equal(room.views().length, n, '가만히 있을 때는 오가는 것이 없어야 해요'); done();
});

test('한 번 넘기면 기기마다 한 번씩만 전해져요 (되받아 넘기기 없음)', async () => {
  const { room, t, v, s, done } = await lesson();
  for (const d of [t, v, s]) { room.sent = []; d.board('s').goPage(d === t ? 1 : d === v ? 2 : 3); await sleep(400); assert.equal(room.views().length, d === t ? 2 : 3, d.tag); }
  done();
});

test('동시에 넘겨도 도착 차례와 상관없이 모두 같은 쪽에서 멈춰요', async () => {
  const { room, t, v, s, all, done } = await lesson();
  const ways = [];
  for (const a of [3, 60]) for (const b of [3, 60]) for (const c of [3, 60]) for (const d of [3, 60]) ways.push({ '보조>PC': a, '학생>PC': b, 'PC>보조': c, 'PC>학생': d });
  for (const w of ways) for (const nbs of [['s', 's', 's'], ['t', 's', 't']]) {
    room.delay = (x, y) => w[x + '>' + y]; const list = [t, v, s].sort(() => Math.random() - 0.5), log = all.map(() => []);
    for (const [k, d] of list.entries()) { d.board(nbs[k]).goPage((d.board(nbs[k]).currentIndex() + k + 1) % 6); await sleep(Math.random() * 40); }
    const poll = setInterval(() => all.forEach((d, k) => { const at = d.board('s').currentIndex(); if (log[k].at(-1) !== at) log[k].push(at); }), 2);
    await sleep(230); clearInterval(poll);
    same(all, 't', JSON.stringify(w)); same(all, 's', JSON.stringify(w)); for (const l of log) assert.ok(new Set(l).size === l.length || l.length < 4, '왔다 갔다: ' + l);
  }
  done();
});

test('여럿이 계속 확대·이동해도 끝나면 같은 자리예요', async () => {
  const { room, t, v, s, all, done } = await lesson(); room.delay = () => 5 + Math.random() * 40;
  for (let k = 0; k < 60; k++) { const d = all[Math.floor(Math.random() * 3)], b = d.board('s'); if (k % 3) b.zoomAt(Math.random() * 400, 100, b.cam.z * (0.8 + Math.random() * 0.4)); else b.goPage(Math.floor(Math.random() * 6)); await sleep(Math.random() * 25); }
  await sleep(500); same(all, 's'); done();
});

test('늦게 들어온 기기와 다시 이어진 기기는 지금 보는 곳으로 와요', async () => {
  const { room, t, v, s, all, done } = await lesson();
  t.board('t').goPage(4); s.board('s').goPage(3); s.board('s').zoomAt(0, 0, s.board('s').cam.z * 1.7); await sleep(150);
  const s2 = await room.add('학생2', 's', { size: [390, 700] }); await room.ready(); await sleep(150);
  same([...all, s2], 's', '늦게'); assert.equal(s2.S.showNb, 's');
  // 끊긴 사이 학생이 혼자 넘긴 것은 수업을 끌고 가지 않아요
  room.cut(s); await sleep(20); s.board('s').goPage(0); t.board('s').goPage(5); await sleep(2700); await room.ready(); await sleep(150);
  assert.equal(same(all, 's', '다시 이어짐').n, 5); assert.equal(same(all, 't').n, 4); done();
});

test('수업을 연 기기를 새로고침해도 첫 쪽으로 가지 않아요', async () => {
  const { room, t, v, s, done } = await lesson();
  s.board('s').goPage(3); await sleep(700);
  const doc = t.S.doc, store = t.store; room.close(t); await sleep(20);
  const t2 = await room.add('PC', 't', { size: [1900, 900], split: true, store, src: (x) => x.replace('S.doc = saved &&', 'if (window.__doc) S.doc = window.__doc; else S.doc = saved &&').replace("S.role = role; S.room = room;", "S.role = role; S.room = room; window.__doc = globalThis.__doc;") }, globalThis.__doc = doc);
  delete globalThis.__doc; for (const d of [v, s]) { clearTimeout(d.Net.retryT); d.Net.retry(20); } await room.ready(); await sleep(200);
  assert.equal(same([t2, v, s], 's').n, 3); done();
});

const pen = (b, t, x, y, more = {}) => b.cv.fire(t, { pointerType: 'pen', pointerId: 7, button: 0, buttons: 1, pressure: 0.5, clientX: x, clientY: y, ...more });
test('쓰는 중에는 화면이 안 움직이고, 펜을 떼면 따라가요', async () => {
  const { t, v, s, all, done } = await lesson(); const b = s.board('s'), cam = JSON.stringify(b.cam);
  pen(b, 'pointerdown', 100, 100); pen(b, 'pointermove', 140, 120);
  t.board('s').goPage(3); await sleep(120); assert.equal(JSON.stringify(b.cam), cam); assert.equal(v.board('s').currentIndex(), 3);
  pen(b, 'pointermove', 180, 140); pen(b, 'pointerup', 180, 140); await sleep(100); assert.equal(JSON.stringify(b.cam), cam, '획과 획 사이');
  assert.equal(t.S.doc.nb.s.pages[0].strokes.length, 1);
  await sleep(450); assert.equal(same(all, 's').n, 3);
  // 쉬지 않고 이어 쓰면 1.5초 뒤 펜을 뗄 때 옮겨 가요
  t.board('s').goPage(1); let moved = -1; const t0 = performance.now();
  for (let k = 0; k < 14 && moved < 0; k++) { pen(b, 'pointerdown', 100, 100); await sleep(100); assert.equal(b.currentIndex(), 3); pen(b, 'pointerup', 100, 100); await sleep(50); if (b.currentIndex() !== 3) moved = performance.now() - t0; }
  assert.ok(moved >= 1250, '옮긴 때 ' + moved);   // 횟수로 세면 바쁜 PC에서 어긋나서 실제 시간으로 재요 done();
});

test('화면이 낮은 기기는 상대가 아래쪽에 쓰면 보일 만큼만 따라 내려가요 (다른 기기는 안 움직여요)', async () => {
  const { room, t, v, s, done } = await lesson({ s: { split: false, size: [800, 1300] } });
  await sleep(650); t.g.document.querySelector('#dlg').open = false;   // 처음 연 방에 저절로 뜨는 초대 창이 떠 있으면 따라가지 않아요
  const b = s.board('s'), cam = JSON.stringify(b.cam);
  const y = 1200, W = t.board('s'); assert.ok(b.toWorld(0, y).y > W.cam.y + W.H / W.cam.z);
  room.sent = []; pen(b, 'pointerdown', 300, y); await sleep(40); pen(b, 'pointermove', 340, y); await sleep(40); pen(b, 'pointermove', 380, y);
  const seen = () => b.toWorld(0, y).y < W.cam.y + W.H / W.cam.z; for (let i = 0; i < 60 && !seen(); i++) await sleep(30);
  assert.ok(seen()); pen(b, 'pointerup', 380, y); await sleep(150); assert.ok(seen());
  assert.equal(JSON.stringify(b.cam), cam); assert.equal(room.views().length, 0); done();
});

test('두 손가락으로 움직이는 중에 온 것보다 내 움직임이 먼저예요', async () => {
  const { t, s, all, done } = await lesson(); const b = s.board('s');
  const f = (type, id, x, y) => b.cv.fire(type, { pointerType: 'touch', pointerId: id, clientX: x, clientY: y, width: 10 });
  s.S.opt.stylusOnly = true; f('pointerdown', 1, 100, 100); f('pointerdown', 2, 200, 200); f('pointermove', 2, 260, 260);
  t.board('s').goPage(4); await sleep(100); assert.equal(b.currentIndex(), 0);
  f('pointermove', 2, 300, 300); f('pointerup', 1, 100, 100); f('pointerup', 2, 300, 300); await sleep(200);
  assert.equal(same(all, 's').n, 0); assert.ok(b.cam.z > C.fitZoom(b.W) * 1.5); done();
});

test('한 노트만 보는 기기도 노트를 바꾸거나 넘기면 따라와요. 만지기만 한 것은 쉴 때만', async () => {
  const { t, v, s, all, done } = await lesson({ s: { split: false, size: [390, 700] }, v: { split: false } });
  const busy = () => { s.S.inputAt = v.S.inputAt = performance.now(); };
  s.S.showNb = 's'; v.g.document.querySelector('#tabs').fire('click', { target: { closest: () => ({ dataset: { nb: 's' } }) } }); await sleep(100);
  assert.equal(s.S.boards[0].nb, 's'); assert.equal(v.S.boards[0].nb, 's');
  busy(); t.board('t').down({ pointerType: 'mouse', button: 1, pointerId: 1, clientX: 1, clientY: 1 }); t.board('t').pan = null; await sleep(200);
  assert.equal(s.S.boards[0].nb, 's', '만지기만 했는데 끌려감');
  busy(); t.board('t').goPage(2); await sleep(150); assert.equal(s.S.boards[0].nb, 's'); await sleep(2700);
  assert.equal(s.S.boards[0].nb, 't'); assert.equal(v.S.boards[0].nb, 't'); assert.equal(same(all, 't').n, 2); done();
});

test('쪽을 끼워 넣거나 지워도, 화면 크기가 바뀌어도 함께 보는 곳이 같아요', async () => {
  const { room, t, v, s, all, done } = await lesson();
  t.board('s').goPage(3); await sleep(100); const id = s.board('s').lay[3].p.id;
  t.doOp('s', { k: 'pageAdd', i: 0, page: C.newPage() }, null); await sleep(100); assert.equal(same(all, 's', '끼움').n, 4); assert.equal(s.board('s').lay[4].p.id, id);
  t.addPages(t.board('s'), [C.newPage('grid')]); await sleep(150); assert.equal(same(all, 's', '새 쪽').n, 5);
  s.doOp('s', { k: 'pageDel', id: s.board('s').lay[5].p.id }, null); await sleep(600); same(all, 's', '지움');
  room.sent = []; s.resize(800, 1200); v.resize(700, 400); await sleep(150); same(all, 's', '돌림'); same(all, 't', '돌림'); assert.equal(room.views().length, 0); done();
});

test('혼자 숙제하는 학생 화면은 따로 움직여요', async () => {
  const { room, t, v, s, done } = await lesson(); const h = await room.add('숙제', 's', { hw: true }); await room.ready();
  h.board('s').goPage(4); t.board('s').goPage(2); await sleep(150); assert.equal(h.board('s').currentIndex(), 4); assert.equal(s.board('s').currentIndex(), 2); done();
});

// 고치기 전 앱(설치해 둔 옛 APK)과 섞여 있을 때. git에 옛 코드가 있을 때만 시험해요
let old = ''; try { old = execFileSync('git', ['show', '444937a:site/app.js'], { cwd: new URL('..', import.meta.url), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).replace('window.__yj = {', 'window.__yj = { enter,'); } catch {}
test('옛 앱을 쓰는 학생도 쪽은 함께 넘어가요', { skip: !old && '옛 코드 없음' }, async () => {
  const { t, v, s, all, done } = await lesson({ s: { src: () => old } });
  assert.equal(t.board('s').currentIndex(), 0);
  t.board('s').goPage(3); await sleep(500); assert.equal(s.board('s').currentIndex(), 3);
  s.board('s').goPage(1); await sleep(500); assert.equal(same([t, v], 's').n, 1); assert.equal(s.board('s').currentIndex(), 1);
  v.board('s').goPage(5); await sleep(700); assert.deepEqual(all.map((d) => d.board('s').currentIndex()), [5, 5, 5]); done();
});
test('방을 연 기기가 옛 화면이어도 새 기기가 멈추지 않아요', { skip: !old && '옛 코드 없음' }, async () => {
  const room = new Room(), t = await room.add('PC', 't', { split: true, src: () => old }); await sleep(15);
  const s = await room.add('학생', 's', { split: true }); await room.ready();
  s.doOp('s', { k: 'pageAdd', i: 1, page: C.newPage() }, null); await sleep(60); t.board('s').goPage(1); t.S.active = t.board('s'); t.board('s').camChanged(); await sleep(600);
  assert.equal(s.board('s').currentIndex(), 1); assert.equal(Object.keys(s.Sync.wait).length, 0); for (const d of [t, s]) room.close(d);
});

const at = (devs, nb) => devs.map((d) => d.board(nb).currentIndex());
const finger = (b, type, id, x, y) => b.cv.fire(type, { pointerType: 'touch', pointerId: id, button: 0, buttons: 1, clientX: x, clientY: y, width: 10 });
test('넘기는 사이 그 쪽이 지워져도 멈추지 않고 모두 같은 쪽으로 와요', async () => {
  { const { t, s, all, done } = await lesson(); const b = s.board('s');
    pen(b, 'pointerdown', 100, 100); pen(b, 'pointermove', 140, 120); t.board('s').goPage(3); await sleep(100);
    t.doOp('s', { k: 'pageDel', id: t.board('s').lay[3].p.id }, null); await sleep(100); pen(b, 'pointerup', 140, 120); await sleep(1900);
    same(all, 's'); assert.deepEqual(Object.keys(s.Sync.held), []); done(); }
  { const { room, t, s, all, done } = await lesson(); room.delay = () => 40;
    s.doOp('s', { k: 'pageDel', id: s.board('s').lay[4].p.id }, null); t.board('s').goPage(4); await sleep(1200);
    same(all, 's'); assert.deepEqual(Object.keys(s.Sync.held), []); done(); }
});
test('쓰는 중에 앞에 쪽이 끼어들거나 화면이 돌아가도 펜 밑의 종이가 안 움직여요', async () => {
  const { t, s, all, done } = await lesson(); const b = s.board('s');
  b.cam.y = b.lay[1].y - 200; b.camChanged(); await sleep(250);
  const y = (b.lay[1].y + 100 - b.cam.y) * b.cam.z; pen(b, 'pointerdown', 200, y); pen(b, 'pointermove', 210, y + 1);
  const y0 = b.active.s.pts.at(-1)[1]; t.doOp('s', { k: 'pageAdd', i: 1, page: C.newPage() }, null); await sleep(80);
  pen(b, 'pointermove', 220, y + 2); near(b.active.s.pts.at(-1)[1], y0, 5, '쓰던 자리');
  const cam = JSON.stringify(b.cam); b.refit(); assert.equal(JSON.stringify(b.cam), cam);
  pen(b, 'pointerup', 220, y + 2); await sleep(700);
  // 다른 기기는 쓰는 글씨가 보이게 조금 내려가 있을 수 있어서, 쓰던 기기가 함께 보는 자리로 왔는지만 봐요
  const v = t.Sync.views.s, w = b.view(); assert.equal(w.a, v.a); near(w.y, v.y, 0.1, '세로'); near(w.r, v.r, 1e-3, '확대'); done();
});
test('손가락으로 쓰는 중에 옆 노트에 손바닥이 닿아도 획이 끊기지 않아요', async () => {
  const { s, done } = await lesson(); s.S.opt.stylusOnly = false; const b = s.board('s');
  finger(b, 'pointerdown', 1, 100, 100); for (let i = 1; i < 20; i++) finger(b, 'pointermove', 1, 100 + i * 5, 100);
  finger(s.board('t'), 'pointerdown', 2, 300, 400); for (let i = 20; i < 40; i++) finger(b, 'pointermove', 1, 100 + i * 5, 100);
  finger(b, 'pointerup', 1, 300, 100); assert.deepEqual(s.S.doc.nb.s.pages[0].strokes.map((x) => x.pts.length), [40]); done();
});
test('질문하기를 켜고 끌 때도 모두 같은 노트를 봐요', async () => {
  const one = { split: false }, { s, all, done } = await lesson({ t: one, v: one, s: { split: false, size: [390, 700] } });
  const ask = s.g.document.querySelector('#askBtn'), on = () => all.map((d) => d.S.boards[0].nb).join('');
  ask.onclick(); await sleep(300); assert.equal(on(), 'ttt'); ask.onclick(); await sleep(700); assert.equal(on(), 'sss'); done();
});
test('옛 앱 학생이 다른 쪽에 갔다가도 선생님이 다시 넘긴 쪽으로 와요', { skip: !old && '옛 코드 없음' }, async () => {
  const { t, s, all, room, done } = await lesson({ s: { src: () => old } });
  t.board('s').goPage(3); await sleep(700); s.board('s').goPage(1); await sleep(700); t.board('s').goPage(3); await sleep(3400);
  assert.deepEqual(at(all, 's'), [3, 3, 3]); const n = room.views().length; await sleep(400); assert.equal(room.views().length, n); done();
});
