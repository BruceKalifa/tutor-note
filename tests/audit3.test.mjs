// 숙제 칸, 대화상자, 파일 가져오기: npm test
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { Room, sleep } from './fake-room.mjs';

after(() => setTimeout(() => process.exit(), 50));
const $ = (d, s) => d.g.document.querySelector(s);
const menu = (d, m) => { $(d, '#menuBtn').onclick({ currentTarget: $(d, '#menuBtn') }); $(d, '#pop').onclick({ target: { dataset: { m } } }); };
const close = (room) => { for (const d of [...room.devices]) room.close(d); };
const hw = (id, more = {}) => ({ k: 'hwSet', hw: { id, title: '숙제 ' + id, due: '', at: 1, pages: ['s0'], q: ['1', '2'], key: { 1: '2' }, show: true, ...more } });
const lesson = async () => { const room = new Room(), t = await room.add('PC', 't'); await sleep(15); const s = await room.add('학생', 's'); await room.ready(); return { room, t, s }; };

test('숙제 답을 쓸 때 칸을 새로 만들지 않아요 (치던 한글과 누르던 단추가 그대로)', async () => {
  const { room, t, s } = await lesson(), p = $(s, '#hwPanel');
  t.doOp('s', hw('h1'), null); await sleep(40); $(s, '#hwBtn').onclick(); assert.match(p.innerHTML, /숙제 h1/);
  p.innerHTML = '그대로';
  p.fire('change', { target: { dataset: { q: '1' }, value: '2√3' } }); await sleep(40);
  assert.equal(p.innerHTML, '그대로'); assert.match(p.querySelector('.hw-foot .pri').textContent, /1\/2/);
  assert.equal(t.S.doc.hw[0].ans[1].v, '2√3');
  close(room);
});

test('선생님이 다른 숙제를 고쳐도 학생이 풀던 숙제에서 넘어가지 않아요', async () => {
  const { room, t, s } = await lesson(), p = $(s, '#hwPanel'), now = () => /value="(h\d)" selected/.exec(p.innerHTML)[1];
  t.doOp('s', hw('h1'), null); t.doOp('s', hw('h2'), null); await sleep(40); $(s, '#hwBtn').onclick(); assert.equal(now(), 'h2', '새로 온 숙제가 먼저 보여요');
  p.fire('change', { target: { dataset: {}, id: 'hwPick', value: 'h1' } }); assert.equal(now(), 'h1');
  t.doOp('s', hw('h2', { show: false }), null); await sleep(40); assert.equal(now(), 'h1');
  t.doOp('s', hw('h3'), null); await sleep(40); assert.equal(now(), 'h3');
  close(room);
});

test('수업 파일을 불러오면 쓰던 노트를 따로 남겨 둬요', async () => {
  const room = new Room(), d = await room.add('PC', 't', { db: {} }), inp = $(d, '#jsonIn');
  d.doOp('t', { k: 'pageAdd', i: 1, page: d.C.newPage('grid') }, null);
  menu(d, 'load'); inp.files = [{ text: async () => '{' }]; await inp.onchange();
  assert.match($(d, '#toast').textContent, /깨진 파일/); assert.equal(d.S.doc.nb.t.pages.length, 2);
  inp.files = [{ text: async () => JSON.stringify({ app: 'yjnote', v: 1, doc: d.C.newDoc() }) }]; await inp.onchange();
  assert.equal(d.S.doc.nb.t.pages.length, 1);
  assert.equal(JSON.parse(d.store['yjnote.old:' + room.name] || '[]').length, 1);
  close(room);
});

test('못 여는 PDF는 우리말로 알려 줘요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), inp = $(d, '#fileIn'), log = console.error; console.error = () => {}; let kind = '';
  d.g.window.pdfjsLib = { getDocument: () => ({ promise: Promise.reject(Object.assign(new Error('Invalid PDF structure.'), { name: kind })) }) };
  try {
    for (const [name, want] of [['PasswordException', /암호가 걸린/], ['InvalidPDFException', /깨졌거나/]]) {
      kind = name;
      $(d, '#addPage').onclick({ currentTarget: $(d, '#addPage') }); $(d, '#pop').onclick({ target: { dataset: { imp: '1' } } });
      inp.files = [{ type: 'application/pdf', name: 'a.pdf', arrayBuffer: async () => new ArrayBuffer(4) }]; await inp.onchange();
      assert.match($(d, '#toast').textContent, want); assert.doesNotMatch($(d, '#toast').textContent, /structure/);
    }
  } finally { console.error = log; }
  close(room);
});

test('엔터로 취소가 눌리지 않고, 늦게 온 닫힘 알림이 새 창을 취소하지 않아요', async () => {
  const room = new Room(), d = await room.add('PC', 't'), dlg = $(d, '#dlg'), f = $(d, '#dlgForm');
  const enter = (primary) => { let n = 0; f.querySelectorAll = () => [{ type: 'button' }, { type: 'submit', classList: { contains: () => primary } }]; f.fire('keydown', { key: 'Enter', target: { tagName: 'INPUT', blur() {} }, preventDefault: () => n++ }); return n; };
  assert.equal(enter(false), 1, '첫 단추가 취소뿐이면 막음'); assert.equal(enter(true), 0, '저장·넣기는 그대로 눌림');
  const late = (open) => { let n = 0; dlg.open = open; dlg.fire('close', { stopImmediatePropagation: () => n++ }); return n; };
  assert.equal(late(true), 1); assert.equal(late(false), 0);
  close(room);
});
