// 실행: node --test --test-force-exit tests/pen.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, clock, siteUrl } from './dom-stub.mjs';

const core = await import(siteUrl('core.js'));
// 예전 설정을 저장한 적이 있는 기기 (문질러 지우기 칸이 처음부터 켜져 있어서 scratch:true가 남아 있음)
const app = await loadApp({ 'yjnote.opt': JSON.stringify({ stylusOnly: true, autoStylus: true, snap: true, scratch: true }) });
const { S } = app;
const line = (id, pts, size = 2.6) => ({ id, by: 't', tool: 'pen', color: '#000', size, style: 'ball', pts });

function fresh(z = 1) {
  S.split = false; S.showNb = 't';
  S.doc = core.newDoc(); S.undo = []; S.redo = []; S.tool = 'pen'; S.cut = null;
  S.stylusSeen = false; S.penDownAt = S.penUpAt = 0; S.penHoverAt = S.penBtnAt = -1e9;
  S.opt = { ...S.opt, stylusOnly: true }; S.eraser = { mode: 'part', size: 18 };
  clock.t += 5000;
  const b = S.boards.find((x) => x.nb === 't');
  S.boards = [b]; S.active = b;
  Object.assign(b, { active: null, erase: null, gesture: null, pan: null, lasso: null, sel: null, drag: null, live: new Map(), hover: null });
  b.touches.clear(); b.layout(); b.resize(); b.cam = { x: 0, y: 0, z };
  return b;
}
const ev = (b, type, id, x, y, o = {}) => b.cv.fire(type, { pointerId: id, pointerType: 'pen', button: 0, buttons: 1, pressure: 0.5, clientX: x, clientY: y, width: 5, ...o });
const pen = (b, pts, end = 'pointerup', o = {}) => {
  ev(b, 'pointerdown', 1, ...pts[0], o);
  for (const p of pts.slice(1)) { clock.t += 8; ev(b, 'pointermove', 1, ...p, o); }
  if (end) ev(b, end, 1, ...pts.at(-1), o);
};
const strokes = (b) => b.pages[0].strokes;
const TOUCH = { pointerType: 'touch' };
const run = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('펜을 뗀 뒤 손바닥이 두세 군데 닿았다 떨어져도 필기가 되돌아가지 않음', () => {
  for (const n of [2, 3]) {
    const b = fresh();
    pen(b, [[100, 100], [140, 120], [180, 100]]);
    assert.equal(strokes(b).length, 1);
    clock.t += 900;
    for (let i = 0; i < n; i++) ev(b, 'pointerdown', 10 + i, 300 + i * 80, 400, TOUCH);
    clock.t += 80;
    for (let i = 0; i < n; i++) ev(b, 'pointerup', 10 + i, 300 + i * 80, 400, TOUCH);
    assert.equal(strokes(b).length, 1); assert.equal(S.undo.length, 1);
  }
});
test('실행 취소·다시 실행 버튼은 그대로 동작', () => {
  const b = fresh(); pen(b, [[100, 100], [160, 100]]);
  app.$('#undoBtn').onclick(); assert.equal(strokes(b).length, 0);
  app.$('#redoBtn').onclick(); assert.equal(strokes(b).length, 1);
});
test('펜 획이 도중에 끊겨도(pointercancel) 남음', () => {
  const b = fresh(); pen(b, run(100, (i) => [100 + i * 3, 100]), 'pointercancel');
  assert.equal(strokes(b).length, 1); assert.equal(strokes(b)[0].pts.length, 100); assert.equal(S.undo.length, 1);
});
test('신호가 끊긴 뒤 펜이 닿은 채 움직여도 다음 획이 지우개로 바뀌지 않고, 떠 있을 때 누른 버튼은 지우개', () => {
  const b = fresh(); pen(b, [[100, 100], [160, 100]], 'pointercancel');
  clock.t += 20; ev(b, 'pointermove', 1, 170, 100); clock.t += 60; pen(b, [[100, 100], [160, 102]]);
  assert.equal(strokes(b).length, 2);
  ev(b, 'pointermove', 1, 130, 100, { buttons: 2, pressure: 0 }); clock.t += 60; ev(b, 'pointerdown', 1, 130, 100);
  assert.ok(b.erase && !b.active); ev(b, 'pointerup', 1, 130, 100);
});
test('쓰자마자 S펜 버튼을 누르면 막 쓴 획은 남지 않고 되돌리기 기록도 그대로', () => {
  const b = fresh(); pen(b, [[100, 300], [200, 300]]); pen(b, [[100, 340], [200, 340]]); app.$('#undoBtn').onclick();
  pen(b, [[500, 100], [506, 104]], 'pointercancel');
  clock.t += 5; ev(b, 'pointerdown', 1, 506, 104, { button: 5, buttons: 32 }); ev(b, 'pointerup', 1, 506, 104, { button: 5, buttons: 0 });
  assert.equal(strokes(b).length, 1); assert.equal(S.undo.length, 1); assert.equal(S.redo.length, 1);
});
test('끊긴 획 뒤에 한참 있다 지우개를 써도 그 획은 거두지 않음', () => {
  const b = fresh(); pen(b, [[500, 100], [540, 104]], 'pointercancel');
  clock.t += 600; ev(b, 'pointerdown', 1, 100, 500, { button: 5, buttons: 32 }); ev(b, 'pointerup', 1, 100, 500, { button: 5, buttons: 0 });
  assert.equal(strokes(b).length, 1);
});
test('손가락 필기 중 다른 손가락이 닿으면: 길게 쓴 획은 남고, 막 시작한 것만 버림', () => {
  for (const [n, keep] of [[60, 1], [3, 0]]) {
    const b = fresh(); S.opt.stylusOnly = false;
    ev(b, 'pointerdown', 10, 100, 100, TOUCH);
    for (let i = 1; i < n; i++) { clock.t += 8; ev(b, 'pointermove', 10, 100 + i * 4, 100, TOUCH); }
    ev(b, 'pointerdown', 11, 500, 500, TOUCH);
    assert.equal(strokes(b).length, keep); assert.equal(b.active, null); assert.ok(b.gesture);
  }
});
test('펜을 뗀 신호를 놓치고 새로 쓰기 시작해도 앞 획이 남음', () => {
  const b = fresh(); pen(b, [[100, 100], [160, 100]], null); pen(b, [[100, 200], [160, 200]]);
  assert.equal(strokes(b).length, 2);
});
test('쓰는 중에 보드가 닫혀도 획이 남음', () => {
  const b = fresh(); pen(b, [[100, 100], [160, 100]], null);
  const real = b.ro; b.ro = { disconnect() {} }; b.destroy(); b.ro = real;
  assert.equal(S.doc.nb.t.pages[0].strokes.length, 1);
});
const shapes = {
  덧긋기: run(41, (i) => [200 + (20 - Math.abs((i % 20) - 10) * 2) * 4, 131 + i * 0.05]),   // 줄을 진하게 하려고 여러 번 왕복
  색칠: run(80, (i) => [200 + Math.abs((i % 16) - 8) * 12, 100 + i]),
};
test('선 덧긋기·색칠은 문질러 지우기로 잘못 잡힐 수 있어서, 직접 켜지 않았으면(예전 scratch:true 포함) 아래 글씨를 지우지 않음', () => {
  for (const [name, pts] of Object.entries(shapes)) {
    const b = fresh(); assert.equal(S.opt.scratch, true);
    assert.ok(core.isScratch(pts), name);
    strokes(b).push(line('old', [[215, 130, 0.5], [230, 132, 0.5], [245, 131, 0.5]]));
    pen(b, pts); assert.ok(strokes(b).some((s) => s.id === 'old'), name); assert.equal(strokes(b).length, 2, name);
  }
});
test('문질러 지우기를 직접 켜면 동작', () => {
  const b = fresh(); S.opt.scratchOn = true;
  strokes(b).push(line('old', [[215, 130, 0.5], [230, 132, 0.5], [245, 131, 0.5]]));
  pen(b, shapes.색칠); S.opt.scratchOn = false;
  assert.equal(strokes(b).length, 0);
});

test('확대해도 지우개 원은 커지지 않고, 원과 실제로 지워지는 범위가 같음', () => {
  for (const mode of ['stroke', 'part']) for (const size of [8, 18, 36]) for (const z of [0.4, 0.944, 2, 4, 8]) {
    const b = fresh(z); S.eraser = { mode, size }; S.tool = 'eraser';
    // 원의 반지름: 화면에 실제로 그린 값
    b.hover = { sx: 200, sy: 200 }; b.ctx.arcs.length = 0; b.renderOverlay();
    const r = b.ctx.arcs.at(-1)[2];
    assert.ok(r <= size && r <= size * z + 1e-9, `${size} z${z} 원 ${r}`);
    if (z >= 1) assert.ok(Math.abs(r - size * 0.944) < 1e-6);
    // 가는 세로선을 원 바로 안쪽·바깥쪽에 두고 지워 봄 (선 굵기 0)
    for (const [k, gone] of [[0.9, true], [1.15, false]]) {
      const x = (200 + r * k) / z; strokes(b).length = 0;
      strokes(b).push(line('v', run(41, (i) => [x, (200 + (i - 20) * 4) / z, 0.5]), 0));
      ev(b, 'pointerdown', 1, 200, 200); ev(b, 'pointerup', 1, 200, 200);
      assert.equal(!strokes(b).some((s) => s.id === 'v'), gone, `${mode} ${size} z${z} ${k}`);
    }
  }
});
test('확대한 채 빨리 문질러도 지나온 길에 빠진 곳이 없음', () => {
  for (const mode of ['stroke', 'part']) {
    const b = fresh(4); S.eraser = { mode, size: 8 }; S.tool = 'eraser';
    for (let i = 0; i < 20; i++) strokes(b).push(line('s' + i, [[20 + i * 10, 40, 0.5], [20 + i * 10, 60, 0.5]]));
    strokes(b).push(line('dot', [[105, 50, 0.5]]));
    ev(b, 'pointerdown', 1, 40, 200); ev(b, 'pointermove', 1, 440, 200); ev(b, 'pointermove', 1, 900, 200); ev(b, 'pointerup', 1, 900, 200);
    if (mode === 'stroke') assert.equal(strokes(b).length, 0);
    else { assert.ok(!strokes(b).some((s) => /^(s\d|dot)/.test(s.id) && s.id.length < 5)); assert.equal(strokes(b).length, 40); }
    app.$('#undoBtn').onclick(); assert.equal(strokes(b).length, 21);
  }
});
test('splitStroke: 아주 작은 지우개도 잘리고, 긴 선을 잘라도 점이 불어나지 않음', () => {
  const s = line('L', [[0, 0, 0.5], [1000, 0, 0.5]], 1.6);
  for (const x of [333.3, 500.7, 999]) {
    const out = core.splitStroke(s, x, 0, 0.33);
    assert.ok(out, String(x)); assert.ok(out.reduce((n, p) => n + p.pts.length, 0) < 12);
    for (const p of out) for (const q of p.pts) assert.ok(Math.abs(q[0] - x) > 0.33);
  }
  assert.equal(core.splitStroke(s, 500, 5, 0.33), null);
  assert.deepEqual(core.splitStroke(line('d', [[5, 5, 0.5]]), 5, 5, 1), []);
  assert.equal(core.splitStroke(line('d', [[5, 5, 0.5]]), 50, 5, 1), null);
  assert.ok(core.splitStroke(line('same', [[5, 5, 0.5], [5, 5, 0.5]]), 50, 5, 1) === null);
});
