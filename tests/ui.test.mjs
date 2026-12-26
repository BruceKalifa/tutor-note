// 색 고르기, 쪽 지우고 되돌리기, 올가미, 백업: npm test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Room, sleep } from './fake-room.mjs';

after(() => setTimeout(() => process.exit(), 50));
const ev = (b, type, id, x, y, o = {}) => b.cv.fire(type, { pointerId: id, pointerType: 'mouse', button: 0, buttons: 1, pressure: 0.5, clientX: x, clientY: y, width: 5, ...o });
const drag = (b, pts, o) => { ev(b, 'pointerdown', 1, ...pts[0], o); for (const p of pts.slice(1)) ev(b, 'pointermove', 1, ...p, o); ev(b, 'pointerup', 1, ...pts.at(-1), o); };
const pickColor = (d, c) => d.g.document.querySelector('#colors').fire('click', { target: { id: '', closest: (s) => (s === '[data-c]' ? { dataset: { c } } : null) } });
const colorOf = (d, nb) => d.S.doc.nb[nb].pages[0].strokes.at(-1).color;
const stroke = (id, pts, by = 't') => ({ id, by, tool: 'pen', color: '#000000', size: 3, style: 'ball', pts: pts.map((p) => [...p, 0.5]) });
const close = (room) => { for (const d of [...room.devices]) room.close(d); };

test('나란히 볼 때 한 번 고른 색이 두 노트에 모두 적용돼요', async () => {
  for (const [role, mine, other, first] of [['t', 't', 's', '#e5484d'], ['s', 's', 't', '#7a5af0']]) {
    const room = new Room(), d = await room.add('기기', role, { split: true }); d.S.askOn = true;
    const write = (nb) => { drag(d.board(nb), [[200, 200], [240, 210], [280, 200]]); return colorOf(d, nb); };
    assert.equal(write(mine), '#1b2a33'); assert.equal(write(other), first, '고르기 전에는 첨삭 빨강, 질문 보라');
    write(mine); pickColor(d, '#2a6fdb');
    assert.equal(write(other), '#2a6fdb'); assert.equal(write(mine), '#2a6fdb');
    assert.match(d.g.document.querySelector('#colors').innerHTML, /class="sw on" data-c="#2a6fdb"/);
    d.g.document.querySelector('#colors').fire('input', { target: { type: 'color', value: '#123456' } });   // 색판이 아직 열려 있을 때
    assert.equal(write(other), '#123456');
    close(room);
  }
});

test('다른 노트로 옮겨 가면 막대에 그 노트의 색이 보여요', async () => {
  const room = new Room(), d = await room.add('기기', 't', { split: true });
  drag(d.board('s'), [[200, 200], [240, 210], [280, 200]]);
  assert.match(d.g.document.querySelector('#colors').innerHTML, /class="sw on" data-c="#e5484d"/);
  close(room);
});

test('쪽 추가를 취소했다가 다시 실행하면 그사이 상대가 쓴 필기도 돌아와요', async () => {
  const room = new Room(), t = await room.add('PC', 't'); await sleep(15);
  const s = await room.add('학생', 's'); await room.ready();
  t.S.showNb = 's'; const page = t.C.newPage('blank'), b = { nb: 's', lay: t.S.doc.nb.s.pages, currentIndex: () => 0, goPage() {} };
  t.addPages(b, [page]); await sleep(40);
  s.doOp('s', { k: 'add', p: page.id, s: [stroke('x1', [[10, 10], [50, 50]], 's')] }, null); await sleep(40);
  t.g.document.querySelector('#undoBtn').onclick(); await sleep(40); assert.equal(s.S.doc.nb.s.pages.length, 1);
  t.g.document.querySelector('#redoBtn').onclick(); await sleep(40);
  for (const d of [t, s]) assert.deepEqual(d.S.doc.nb.s.pages[1].strokes.map((x) => x.id), ['x1'], d.tag);
  close(room);
});

test('올가미로 키우고 손을 떼도 필기가 튀지 않고, 취소하면 제자리', async () => {
  const room = new Room(), d = await room.add('PC', 't'), b = d.board('t'), pid = b.lay[0].p.id;
  d.doOp('t', { k: 'add', p: pid, s: [stroke('a', [[600, 200], [700, 300], [900, 700]])] }, null);
  const st = () => d.S.doc.nb.t.pages[0].strokes[0], was = structuredClone(st().pts);
  d.S.tool = 'lasso'; b.sel = { pid, ids: new Set(['a']) };
  const box = b.selBox([st()]), scr = (x, y) => [(x - b.cam.x) * b.cam.z, (y - b.cam.y) * b.cam.z];
  ev(b, 'pointerdown', 1, ...scr(box.x1, box.y1)); ev(b, 'pointermove', 1, ...scr(box.x0 + (box.x1 - box.x0) * 1.2347, box.y1));
  const m = [...b.drag.m], want = [m[0] * 900 + m[4], m[3] * 700 + m[5]];
  ev(b, 'pointerup', 1, ...scr(box.x0 + (box.x1 - box.x0) * 1.2347, box.y1));
  assert.ok(Math.abs(st().pts[2][0] - want[0]) < 0.05 && Math.abs(st().pts[2][1] - want[1]) < 0.05, `${st().pts[2]} ≠ ${want}`);
  d.g.document.querySelector('#undoBtn').onclick();
  st().pts.forEach((p, i) => assert.ok(Math.hypot(p[0] - was[i][0], p[1] - was[i][1]) < 0.05));
  close(room);
});

test('올가미를 그리는 중에 상대가 그 쪽을 지워도 멈추지 않아요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), b = d.board('t');
  d.addPages(b, [d.C.newPage('blank')]); b.goPage(0); d.S.tool = 'lasso';
  ev(b, 'pointerdown', 1, 600, 300); d.doOp('t', { k: 'pageDel', id: b.lasso.pid }, null);
  ev(b, 'pointermove', 1, 640, 320); ev(b, 'pointerup', 1, 640, 320); assert.equal(b.lasso, null);
  close(room);
});

test('손가락 지우개의 동그라미가 손가락을 따라와요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), b = d.board('t'), touch = { pointerType: 'touch' };
  d.S.tool = 'eraser'; d.S.opt.stylusOnly = false;
  ev(b, 'pointerdown', 5, 500, 300, touch); ev(b, 'pointermove', 5, 560, 340, touch);
  assert.deepEqual([b.hover.sx, b.hover.sy], [560, 340]);
  ev(b, 'pointerdown', 6, 700, 300, touch); assert.equal(b.hover, null, '두 손가락으로 바뀌면 사라져요');
  close(room);
});

test('안 펼쳐 본 쪽의 그림도 학생 기기에 저장돼서, 수업이 끝나도 숙제할 때 보여요', async () => {
  const img = 'data:image/jpeg;base64,AAAA', store = {}, tdb = { assets: { apic: img } }, sdb = {};
  const room = new Room(), t = await room.add('PC', 't', { store, db: tdb }); await sleep(15);
  const p = t.C.newPage('blank', 'apic'); t.S.doc.nb.s.pages.push(p); t.S.fresh = false;
  const s = await room.add('학생', 's', { db: sdb }); await room.ready();
  assert.ok(!t.S.assets.apic, '선생님도 이번에는 안 펼쳐 봤어요');
  for (let i = 0; i < 80 && !(sdb.assets && sdb.assets.apic); i++) await sleep(50);
  assert.equal(sdb.assets && sdb.assets.apic, img);
  close(room);
});

const menu = (d, m) => { d.g.document.querySelector('#menuBtn').onclick({ currentTarget: d.g.document.querySelector('#menuBtn') }); d.g.document.querySelector('#pop').onclick({ target: { dataset: { m } } }); };

test('쪽을 지울지 묻는 사이 상대가 쓴 필기도 되돌리면 돌아와요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), b = d.board('t');
  d.addPages(b, [d.C.newPage('blank')]); b.goPage(1); const id = b.lay[1].p.id;
  menu(d, 'delpage'); d.doOp('t', { k: 'add', p: id, s: [stroke('late', [[10, 10], [50, 50]])] }, null);
  d.g.document.querySelector('#dlg').close('ok'); assert.equal(d.S.doc.nb.t.pages.length, 1);
  d.g.document.querySelector('#undoBtn').onclick();
  assert.deepEqual(d.S.doc.nb.t.pages[1].strokes.map((s) => s.id), ['late']);
  close(room);
});

test('수업 파일 백업에 안 펼쳐 본 쪽의 그림도 들어가요', async () => {
  const img = 'data:image/jpeg;base64,BBBB', room = new Room(), d = await room.add('PC', 't', { db: { assets: { bpic: img } } });
  d.S.doc.nb.t.pages.push(d.C.newPage('blank', 'bpic'));
  const was = URL.createObjectURL; let blob = null; URL.createObjectURL = (x) => { blob = x; return 'blob:x'; };
  try { menu(d, 'json'); for (let i = 0; i < 40 && !blob; i++) await sleep(10); } finally { URL.createObjectURL = was; }
  assert.equal(JSON.parse(await blob.text()).assets.bpic, img);
  close(room);
});

test('숙제 정답을 적는 창은 학생이 들어와도 닫히지 않아요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), dlg = d.g.document.querySelector('#dlg'), form = d.g.document.querySelector('#dlgForm');
  const c = { open: true, send() {}, close() {} }, m = { role: 's', name: '새학생' };
  await sleep(700);   // 처음 연 방은 초대 창이 저절로 떠요. 그 뒤에 시험
  dlg.open = true; form.innerHTML = '적던 정답'; d.Net.cands.set(c, m); d.Net.admitQ.push({ c, m }); d.Net.nextAdmit();
  assert.equal(form.innerHTML, '적던 정답'); assert.equal(d.Net.admitQ.length, 1);
  dlg.open = false; await sleep(2100); assert.match(form.innerHTML, /새학생 님이 들어오려고/);
  close(room);
});

test('한글 자판에서도 단축키가 돼요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), key = (k, code, more = {}) => d.g.window.fire('keydown', { key: k, code, target: { tagName: 'BODY' }, ...more });
  key('ㄷ', 'KeyE'); assert.equal(d.S.tool, 'eraser'); key('ㅔ', 'KeyP'); assert.equal(d.S.tool, 'pen'); key('h', 'KeyH'); assert.equal(d.S.tool, 'hl');
  d.doOp('t', { k: 'add', p: d.S.doc.nb.t.pages[0].id, s: [stroke('z', [[10, 10], [50, 50]])] }, { k: 'del', p: d.S.doc.nb.t.pages[0].id, ids: ['z'] });
  key('ㅋ', 'KeyZ', { ctrlKey: true }); assert.equal(d.S.doc.nb.t.pages[0].strokes.length, 0);
  close(room);
});
