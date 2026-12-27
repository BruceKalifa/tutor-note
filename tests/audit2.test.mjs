// 연결이 끊기거나, 기기를 바꾸거나, 저장이 안 될 때도 노트가 사라지지 않는지: npm test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Room, sleep } from './fake-room.mjs';

after(() => setTimeout(() => process.exit(), 50));
const stroke = (id, by = 's') => ({ id, by, tool: 'pen', color: '#000000', size: 3, pts: [[10, 10, 0.5], [50, 50, 0.5]] });
const write = (d, id, nb = 's') => d.doOp(nb, { k: 'add', p: d.S.doc.nb[nb].pages[0].id, s: [stroke(id, d.S.role === 's' ? 's' : 't')] }, null);
const has = (d, id, nb = 's') => d.S.doc.nb[nb].pages.some((p) => p.strokes.some((x) => x.id === id));
const until = async (f, ms = 4000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (f()) return true; return false; };
const close = (room) => { for (const d of [...room.devices]) room.close(d); };
const $ = (d, s) => d.g.document.querySelector(s);

test('질문하기 중에 연결이 끊겨도 그때 쓴 질문이 선생님께 가요', async () => {
  const room = new Room(), t = await room.add('PC', 't'); await sleep(15);
  const s = await room.add('학생', 's'); await room.ready();
  $(s, '#askBtn').onclick(); await sleep(40); write(s, 'q0', 't'); await sleep(30); assert.ok(has(t, 'q0', 't'));
  room.cut(s); await sleep(30); write(s, 'q1', 't');
  await until(() => s.S.connected); await sleep(500);
  assert.ok(has(t, 'q1', 't')); assert.ok(has(s, 'q1', 't')); assert.equal(s.S.askOn, true);
  // 끊긴 사이 질문하기를 끝냈어도 쓴 것은 남아요
  room.cut(s); await sleep(30); write(s, 'q2', 't'); $(s, '#askBtn').onclick();
  await until(() => s.S.connected); await sleep(500);
  assert.ok(has(t, 'q2', 't')); assert.ok(has(s, 'q2', 't')); assert.equal(t.S.askOn, false);
  close(room);
});

test('처음 쓰는 선생님 기기에서 한 획 먼저 써도 학생 기기에 있던 노트가 사라지지 않아요', async () => {
  const room = new Room(), store = {}, db = {}, t = await room.add('PC', 't'); await sleep(15);
  const s = await room.add('학생', 's', { store, db }); await room.ready();
  write(t, 'old1', 't'); write(s, 'old2'); await sleep(900); close(room); await sleep(20);
  const t2 = await room.add('새PC', 't'); write(t2, 'new1', 't'); await sleep(15);
  const s2 = await room.add('학생', 's', { store, db }); await room.ready();
  for (const d of [t2, s2]) { assert.ok(has(d, 'old1', 't'), d.tag); assert.ok(has(d, 'old2'), d.tag); assert.ok(has(d, 'new1', 't'), d.tag); }
  // 그 뒤에 지운 것은 다시 이어져도 되살아나지 않아요
  room.cut(s2); await sleep(20); t2.doOp('t', { k: 'del', p: t2.S.doc.nb.t.pages[0].id, ids: ['old1'] }, null);
  await until(() => s2.S.connected); await sleep(100);
  assert.ok(!has(t2, 'old1', 't')); assert.ok(!has(s2, 'old1', 't'));
  close(room);
});

test('같은 컴퓨터에 수업 창이 두 개여도 예전 노트로 되돌아가지 않아요', async () => {
  const room = new Room(), store = {}, db = {}, a = await room.add('창1', 't', { store, db }); write(a, 'n1', 't'); await sleep(900);
  const b = await room.add('창2', 't', { store, db }); await sleep(30); assert.ok(b.Net.taken > 0);
  write(a, 'n2', 't'); await sleep(900);
  b.g.window.fire('pagehide'); await sleep(30);
  const saved = db.docs['t:' + room.name].doc; assert.ok(saved.nb.t.pages[0].strokes.some((x) => x.id === 'n2'), '기다리던 창이 예전 노트로 덮어 씀');
  room.close(a); await sleep(20); b.Net.watch();
  assert.ok(await until(() => has(b, 'n2', 't'), 1500), '이어받은 창에 예전 노트가 보임');
  close(room);
});

test('수업 중에 다른 기기가 수업 코드를 가져가도 하던 수업은 안 끊겨요', async () => {
  const room = new Room(), t = await room.add('PC', 't'); await sleep(15);
  const s = await room.add('학생', 's'); await room.ready();
  const p = t.Net.peer; p.disconnected = true; p.emit('error', { type: 'unavailable-id' }); await sleep(30);
  assert.equal(t.Net.peer, p); assert.equal(p.destroyed, false); assert.equal(s.S.connected, true);
  close(room);
});

test('선생님 쪽이 잠깐 끊겨 영상 통화만 실패해도 연결 상태 글은 그대로예요', async () => {
  const room = new Room(); await room.add('PC', 't'); await sleep(15);
  const s = await room.add('학생', 's'); await room.ready(); const said = []; s.Net.status = (x) => said.push(x);
  s.Net.peer.emit('error', { type: 'peer-unavailable' }); assert.deepEqual(said, []); assert.equal(s.S.connected, true);
  close(room);
});

test('초대 창이 떠 있었어도 이미 열린 수업이면 보조 화면으로 들어갈지 물어봐요', async () => {
  const room = new Room(), a = await room.add('PC', 't'); await sleep(15);
  const b = await room.add('태블릿', 't'), dlg = $(b, '#dlg'), form = $(b, '#dlgForm'), fail = () => { b.Net.peer = { destroy() {} }; b.Net.onError({ type: 'unavailable-id' }, b.Net.peer); };
  await sleep(20); dlg.open = true; fail(); fail(); fail(); dlg.open = false; form.innerHTML = '';
  fail(); assert.match(form.innerHTML, /이미 열려 있어요/);
  dlg.close('x'); form.innerHTML = ''; fail(); assert.equal(form.innerHTML, '', '기다리기를 골랐으면 다시 묻지 않아요');
  close(room); a.gone = true;
});

test('입장이 거절된 뒤 취소를 눌러도 새로고침 없이 다시 연결할 수 있어요', async () => {
  const room = new Room(), t = await room.add('PC', 't'); await sleep(15);
  const s = await room.add('학생', 's'); await room.ready();
  const c = [...t.Net.studs][0]; t.Net.sendTo(c, { t: 'denied' }); await sleep(20); c.close(); await sleep(30);
  $(s, '#dlg').close('no'); await sleep(50); assert.equal(s.S.connected, false);
  $(s, '.conn').onclick(); assert.ok(await until(() => s.S.connected));
  $(s, '.conn').onclick(); assert.equal(s.S.connected, true);
  close(room);
});

test('큰 그림을 보내는 중에도 필기가 먼저 가요', async () => {
  const room = new Room(), t = await room.add('PC', 't'); await sleep(15);
  await room.add('학생', 's'); await room.ready();
  const c = [...t.Net.studs][0], got = []; c.send = (d) => { got.push(JSON.parse(d).t); c.dataChannel.bufferedAmount = 2e6; };
  c.dataChannel.bufferedAmount = 2e6; t.Net.send({ t: 'asset', id: 'pic', d: 'data:image/jpeg;base64,' + 'A'.repeat(3e5) }); write(t, 'w1', 't');
  for (let i = 0; i < 60; i++) { c.dataChannel.bufferedAmount = 0; t.Net.pumpV(c); }
  assert.equal(got[0], 'op'); assert.ok(got.filter((x) => x === '~' || x === 'asset').length > 0);
  close(room);
});

test('이미 저장해 둔 그림은 다시 들어올 때 또 받지 않아요', async () => {
  const room = new Room(), store = {}, db = {}, img = 'data:image/jpeg;base64,CCCC', t = await room.add('PC', 't'); await sleep(15);
  let s = await room.add('학생', 's', { store, db }); await room.ready();
  t.S.assets.pic = img; const page = t.C.newPage('blank', 'pic'); t.doOp('t', { k: 'pageAdd', i: 1, page }, null); t.Net.send({ t: 'asset', id: 'pic', d: img });
  await until(() => db.assets && db.assets.pic); await sleep(900); room.close(s); await sleep(20); room.sent = [];
  s = await room.add('학생', 's', { store, db }); await room.ready(); await sleep(60);
  assert.equal(room.sent.filter((x) => x.m.t === 'asset').length, 0);
  close(room);
});

test('저장이 안 되면 알려 줘요', async () => {
  const room = new Room(), db = {}, t = await room.add('PC', 't', { db }); await sleep(800);
  db.full = 1; write(t, 'z', 't'); assert.ok(await until(() => /저장하지 못했어요/.test($(t, '#toast').textContent), 6500));
  close(room);
});

test('저장소가 늦게 열려도 빈 노트로 시작하지 않아요', async () => {
  const room = new Room(), store = {}, db = {}, a = await room.add('PC', 't', { store, db }); write(a, 'k1', 't'); await sleep(900); close(room); await sleep(20);
  const b = await room.add('PC', 't', { store, db, src: (x) => x.replace("indexedDB.open('yjnote', 1)", "slowOpen(indexedDB, 3200)") + "\nfunction slowOpen(d, ms) { if (window.slow) return { }; window.slow = 1; const r = {}; setTimeout(() => { const q = d.open(); q.onsuccess = () => { r.result = q.result; r.onsuccess(); }; }, ms); return r; }" });
  assert.ok(has(b, 'k1', 't')); close(room);
});

test('카메라 버튼을 빠르게 두 번 눌러도 카메라가 하나만 켜져요', async () => {
  const room = new Room(), t = await room.add('PC', 't'); let opened = 0;
  const track = () => ({ kind: 'video', readyState: 'live', enabled: true, addEventListener() {}, stop() {}, getSettings: () => ({}) });
  t.g.navigator.mediaDevices = { getUserMedia: async () => { opened++; await sleep(40); const x = track(); return { getVideoTracks: () => [x], getAudioTracks: () => [x] }; } };
  t.V.stream = new t.g.MediaStream(); t.V.camTrack = t.V.micTrack = null; t.V.camOn = t.V.micOn = false;
  await Promise.all([t.V.toggleCam(), t.V.toggleCam()]); assert.equal(opened, 1); assert.equal(t.V.camOn, true);
  await Promise.all([t.V.toggleMic(), t.V.toggleMic()]); assert.equal(opened, 2); assert.equal(t.V.micOn, true);
  close(room);
});

test('보조 화면의 학생 영상이 끊기면 다시 보내요', async () => {
  const room = new Room(), t = await room.add('PC', 't'); await sleep(15);
  await room.add('보조', 'v'); await room.ready(); const c = [...t.Net.viewers][0];
  t.V.remote = new t.g.MediaStream(); t.Net.relayAll(); assert.ok(c._call); c._call = null; t.Net.watch(); assert.ok(c._call);
  close(room);
});

// ---- sw.js ----
class Cache {
  constructor() { this.m = []; }
  async match(r, o = {}) { const k = (u) => { const x = new URL(u.url || u, 'https://a.test/n/'); if (o.ignoreSearch) x.search = ''; return x.href; }; const e = this.m.find(([u]) => k(u) === k(r)); return e && e[1]; }
  async put(r, v) { const u = new URL(r.url || r, 'https://a.test/n/').href; this.m = this.m.filter(([x]) => x !== u); this.m.push([u, v]); }
  async addAll(l) { for (const x of l) await this.put(x, { body: 'old:' + x }); }
}
test('새로 배포하면 새로고침만으로 새 파일을 받고, 인터넷이 없을 때도 가장 새 화면이 떠요', async () => {
  const on = {}, stores = new Map(), asked = []; let online = true;
  const caches = { open: async (n) => stores.get(n) || (stores.set(n, new Cache()), stores.get(n)), keys: async () => [...stores.keys()], delete: async (n) => stores.delete(n), match: async (r, o) => { for (const c of stores.values()) { const h = await c.match(r, o); if (h) return h; } } };
  const fetch = async (r, init) => { if (!online) throw new Error('끊김'); asked.push([r.url, init && init.cache]); const x = { ok: true, status: 200, type: 'basic', headers: {}, body: 'new:' + r.url }; x.clone = () => x; return x; };
  new Function('self', 'caches', 'fetch', 'location', 'Response', readFileSync(new URL('../site/sw.js', import.meta.url), 'utf8'))({ addEventListener: (k, f) => { on[k] = f; }, skipWaiting() {}, clients: { claim() {} } }, caches, fetch, { origin: 'https://a.test' }, class { constructor(body) { this.body = body; } });
  const go = async (k, req) => { let p; on[k]({ request: req, waitUntil: (x) => { p = x; }, respondWith: (x) => { p = x; } }); const r = await p; await sleep(5); return r; };
  const req = (u, mode = 'no-cors') => ({ method: 'GET', url: 'https://a.test/n/' + u, mode, headers: { has: () => false } });
  await go('install'); await go('activate'); await go('fetch', req('app.js')); await go('fetch', req('?room=abc', 'navigate'));
  assert.equal(asked[0][1], 'no-cache');
  online = false; assert.match((await go('fetch', req('?room=zzz', 'navigate'))).body, /^new:/); assert.match((await go('fetch', req('app.js'))).body, /^new:/);
});

test('새 기기에서 보조 화면 노트를 고른 뒤 학생이 들어와도 학생 기기의 예전 노트로 바뀌지 않아요', async () => {
  const room = new Room(), vs = {}, vd = {}, ss = {}, sd = {};
  const t = await room.add('PC', 't'), v = await room.add('보조', 'v', { store: vs, db: vd }), s = await room.add('학생', 's', { store: ss, db: sd }); await room.ready();
  write(t, 'old', 't'); write(t, 'gone', 't'); await sleep(900); room.close(s); await sleep(30);
  // 학생이 나간 뒤에 지우고 더 씀
  t.doOp('t', { k: 'del', p: t.S.doc.nb.t.pages[0].id, ids: ['gone'] }, null); write(t, 'late', 't'); await sleep(900); close(room); await sleep(30);
  const t2 = await room.add('새PC', 't'); write(t2, 'new1', 't'); await sleep(15);
  await room.add('보조', 'v', { store: vs, db: vd });
  await until(() => t2.Net.admitting && t2.Net.admitting.up, 3000); const d = $(t2, '#dlg');
  assert.ok(t2.Net.admitting, '어느 노트로 할지 물어봄'); d.returnValue = 'take'; d.onclose(); await sleep(60);
  assert.ok(has(t2, 'late', 't')); assert.ok(!has(t2, 'gone', 't'));
  const s2 = await room.add('학생', 's', { store: ss, db: sd }); await until(() => s2.S.connected); await sleep(100);
  for (const x of [t2, s2]) { assert.ok(has(x, 'late', 't'), x.tag); assert.ok(!has(x, 'gone', 't'), x.tag + ' 지운 것이 되살아나지 않음'); }
  close(room);
});
