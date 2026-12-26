// 그리고 멈추면 도형으로 (삼성노트처럼). 실행: node --test --test-force-exit tests/shape.test.mjs
// 고치기 전과 비교: APP_DIR=예전/site 로 실행하면 인식률 표를 예전 코드로 찍어요
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadApp, clock, siteUrl } from './dom-stub.mjs';

const C = await import(siteUrl('core.js'));
const app = await loadApp({ 'yjnote.opt': JSON.stringify({ stylusOnly: true, autoStylus: true, snap: true }) });
const { S } = app;

// ---------- 사람 손처럼 삐뚤빼뚤한 획 ----------
let seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const R = (a, b) => a + (b - a) * rnd(), D = Math.PI / 180;
const seg = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1))); return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y); };
const near = (p, line) => { let m = Infinity; for (let i = 1; i < line.length; i++) m = Math.min(m, seg(p, line[i - 1], line[i])); return m; };
const size = (pts) => { const b = C.bbox(pts); return Math.hypot(b.x1 - b.x0, b.y1 - b.y0); };
const poly = (...v) => (v.push(v[0]), v);
const ngon = (n, a0 = -90) => poly(...Array.from({ length: n }, (_, i) => [Math.cos((a0 + i * 360 / n) * D) / 2, Math.sin((a0 + i * 360 / n) * D) / 2]));
const curve = (f, n = 60) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
const round = (rx, ry) => curve((t) => [rx * Math.cos(t * 2 * Math.PI), ry * Math.sin(t * 2 * Math.PI)]);
// 이름: [이상적인 모양(크기 1), 닫힘, 돌려도 되는 각, 인정할 이름]
const IDEAL = {
  직선: [() => [[-0.5, 0], [0.5, 0]], 0, 180, ['line']],
  화살표: [() => [[-0.5, 0], [0.5, 0], [0.33, -0.1], [0.5, 0], [0.33, 0.1]], 0, 180, ['arrow']],
  원: [() => round(0.5, 0.5), 1, 180, ['circle']],
  타원: [() => round(0.5, R(0.22, 0.34)), 1, 180, ['ellipse']],
  삼각형: [() => poly([-0.5, 0.35], [0.5, 0.35], [R(-0.4, 0.4), -0.4]), 1, 180, ['triangle']],
  직사각형: [() => { const h = R(0.22, 0.4); return poly([-0.5, -h], [0.5, -h], [0.5, h], [-0.5, h]); }, 1, 180, ['rect']],
  정사각형: [() => poly([-0.4, -0.4], [0.4, -0.4], [0.4, 0.4], [-0.4, 0.4]), 1, 45, ['square', 'rect']],
  마름모: [() => poly([0, -0.32], [0.5, 0], [0, 0.32], [-0.5, 0]), 1, 20, ['rhombus', 'parallelogram']],
  평행사변형: [() => poly([-0.25, -0.25], [0.55, -0.25], [0.25, 0.25], [-0.55, 0.25]), 1, 20, ['parallelogram']],
  사다리꼴: [() => poly([-0.25, -0.28], [0.25, -0.28], [0.5, 0.28], [-0.5, 0.28]), 1, 20, ['trapezoid']],
  오각형: [() => ngon(5), 1, 180, ['pentagon']],
  육각형: [() => ngon(6), 1, 180, ['hexagon']],
  꺾은선: [() => [[0.4, -0.4], [-0.3, 0.3], [0.5, 0.3]], 0, 180, ['poly']],
  포물선: [() => curve((t) => [t - 0.5, 1.6 * (2 * t - 1) ** 2 * 0.5 - 0.4]), 0, 4, ['parabola', 'arc']],
  물결선: [() => curve((t) => [t - 0.5, 0.14 * Math.sin(t * 4 * Math.PI)]), 0, 180, ['curve']],
};
function hand(name, px, o = {}) {
  const [make, closed, rot] = IDEAL[name];
  let v = make(); const th = R(-rot, rot) * D * (rnd() < 0.5 ? 0.08 : 1), c = Math.cos(th), s = Math.sin(th);
  v = v.map(([x, y]) => [400 + px * (x * c - y * s), 400 + px * (x * s + y * c)]);
  if (closed) { v = v.slice(0, -1); const k = Math.floor(rnd() * v.length); v = v.slice(k).concat(v.slice(0, k)); v.push(v[0]); }
  if (name !== '화살표' && rnd() < 0.5) v.reverse();
  const ideal = v.map((p) => p.slice()), L = v.slice(1).reduce((t, p, i) => t + Math.hypot(p[0] - v[i][0], p[1] - v[i][1]), 0);
  // 닫을 때 못 미치거나 지나침, 천천히 흔들리는 손, 자잘한 떨림, 모서리에서 느려짐
  const from = closed ? R(0, 0.02) * L : 0, end = closed ? L * R(0.95, 1.04) : L, wob = px * (o.wobble ?? 0.012) + 0.6, f1 = R(1, 3), f2 = R(3, 6), h = [R(0, 6), R(0, 6), R(0, 6), R(0, 6)], out = [];
  for (let d = from; d < end; d += R(1.5, 7)) {
    let q = d % L, i = 1; for (; i < v.length - 1; i++) { const e = Math.hypot(v[i][0] - v[i - 1][0], v[i][1] - v[i - 1][1]); if (q <= e) break; q -= e; }
    const a = v[i - 1], b = v[i], e = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, t = Math.min(1, q / e), u = d / L * 6.28;
    out.push([a[0] + (b[0] - a[0]) * t + wob * (Math.sin(u * f1 + h[0]) + 0.5 * Math.sin(u * f2 + h[1])) + R(-0.4, 0.4), a[1] + (b[1] - a[1]) * t + wob * (Math.sin(u * f1 + h[2]) + 0.5 * Math.sin(u * f2 + h[3])) + R(-0.4, 0.4), R(0.3, 0.7)]);
  }
  // 앱은 멈춘 동안의 떨림을 한 점으로 모아서 넘겨요
  if (process.env.APP_DIR) { const z = out[out.length - 1]; for (let i = 0; i < 12; i++) out.push([z[0] + R(-1.5, 1.5), z[1] + R(-1.5, 1.5), 0.6]); }
  return { pts: out, ideal };
}
// ---------- 앱에 펜 입력 넣기. 시간은 여기서 직접 흘려보내요 ----------
let timers = [], tid = 1e6; const realSet = setTimeout, realClear = clearTimeout;
const fake = () => { timers = []; globalThis.setTimeout = (f, ms = 0) => { timers.push({ id: ++tid, at: clock.t + ms, f }); return tid; }; globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); if (typeof id === 'object') realClear(id); }; };
const real = () => { globalThis.setTimeout = realSet; globalThis.clearTimeout = realClear; };
function pass(ms) { const end = clock.t + ms; for (;;) { const t = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!t) break; timers = timers.filter((x) => x !== t); clock.t = Math.max(clock.t, t.at); t.f(); } clock.t = end; }
function fresh(z = 1) {
  S.split = false; S.showNb = 't'; S.doc = C.newDoc(); S.undo = []; S.redo = []; S.tool = 'pen'; S.cut = null;
  S.stylusSeen = false; S.penDownAt = S.penUpAt = 0; S.penHoverAt = S.penBtnAt = -1e9; S.opt = { ...S.opt, stylusOnly: true, snap: true };
  clock.t += 5000; const b = S.boards.find((x) => x.nb === 't'); S.boards = [b]; S.active = b;
  Object.assign(b, { active: null, erase: null, gesture: null, pan: null, lasso: null, sel: null, drag: null, live: new Map(), hover: null });
  b.touches.clear(); b.layout(); b.resize(); b.cam = { x: 0, y: 0, z }; return b;
}
const ev = (b, type, x, y, o = {}) => b.cv.fire(type, { pointerId: 1, pointerType: 'pen', button: 0, buttons: 1, pressure: 0.5, clientX: x, clientY: y, width: 5, ...o });
function draw(b, pts) { ev(b, 'pointerdown', ...pts[0]); for (const p of pts.slice(1)) { clock.t += 8; pass(0); ev(b, 'pointermove', ...p); } }
// S펜은 멈춰 있어도 조금씩 떨려요
function hold(b, [x, y], ms, jit = 2) { for (let t = 0; t < ms; t += 16) { pass(16); ev(b, 'pointermove', x + R(-jit, jit), y + R(-jit, jit)); } }
const strokes = (b) => b.pages[0].strokes;
const app_ = (name, f) => test(name, () => { fake(); try { f(); } finally { real(); } });
const LINE = Array.from({ length: 40 }, (_, i) => [100 + i * 6, 200 + (i % 3)]);
const CIRC = Array.from({ length: 63 }, (_, i) => [400 + 100 * Math.cos(i / 10), 300 + 100 * Math.sin(i / 10)]);

test('도형마다 95% 넘게 알아보고, 결과가 그리려던 모양에 가까움', () => {
  const rows = [], bad = []; seed = +(process.env.SEED || 7);
  for (const name of Object.keys(IDEAL)) {
    let ok = 0, fit = 0, n = 0; const other = {};
    for (const px of [90, 160, 300, 550]) for (let i = 0; i < 100; i++) {
      n++; const { pts, ideal } = hand(name, px), sh = C.recognizeShape(pts), t = sh ? sh.type : '없음';
      if (IDEAL[name][3].includes(t)) ok++; else other[t] = (other[t] || 0) + 1;
      if (sh && sh.pts.reduce((s, p) => s + near(p, ideal), 0) / sh.pts.length < size(ideal) * 0.025) fit++;
    }
    rows.push({ 도형: name, '이름 맞음%': +(ok / n * 100).toFixed(1), '모양 가까움%': +(fit / n * 100).toFixed(1), '다르게 봄': JSON.stringify(other) });
    if (ok / n < 0.95 || fit / n < 0.95) bad.push(name);
  }
  console.table(rows); assert.deepEqual(bad, []);
});

// 글자 한 획 (크기 1인 네모 안)
const LETTER = {
  ㅇ: round(0.45, 0.48), 0: round(0.3, 0.5), ㅡ: [[-0.5, 0], [0, 0.02], [0.5, 0]], ㅣ: [[0, -0.5], [0.02, 0.5]], 1: [[0.05, -0.5], [0, 0.5]], ㄱ: [[-0.4, -0.35], [0.4, -0.35], [0.25, 0.45]], ㄴ: [[-0.4, -0.45], [-0.4, 0.35], [0.45, 0.33]],
  ㄷ: [[0.4, -0.4], [-0.4, -0.4], [-0.4, 0.4], [0.45, 0.4]], ㅅ: [[0, -0.5], [-0.4, 0.4]], c: curve((t) => [0.4 * Math.cos((50 + 260 * t) * D), -0.45 * Math.sin((50 + 260 * t) * D)]), 7: [[-0.35, -0.45], [0.35, -0.45], [-0.05, 0.5]],
  2: curve((t) => (t < 0.6 ? [0.3 * Math.sin(-1.4 + t * 5.2), -0.2 - 0.28 * Math.cos(-1.4 + t * 5.2)] : [-0.35 + (t - 0.6) * 1.9, 0.48])), s: curve((t) => [0.3 * Math.sin(-1.2 - t * 5.5) * -1, -0.5 + t]), 델타: poly([0, -0.5], [0.45, 0.4], [-0.45, 0.4]), ㅁ: poly([-0.4, -0.4], [0.4, -0.4], [0.4, 0.4], [-0.4, 0.4]),
};
app_('글씨를 쓰다가 획 끝에서 잠깐 쉬어도 도형으로 바뀌지 않음', () => {
  let bad = 0, n = 0; const by = {}; seed = 11;
  for (const [ch, v] of Object.entries(LETTER)) for (const px of [16, 24, 32, 44]) for (const rest of [250, 450, 650, 850]) for (const z of [1, 2.2]) {
    const b = fresh(z), pts = [];
    for (let i = 1; i < v.length; i++) { const d = Math.hypot(v[i][0] - v[i - 1][0], v[i][1] - v[i - 1][1]) * px, k = Math.max(1, Math.ceil(d / 2.5)); for (let j = 0; j < k; j++) pts.push([300 + px * (v[i - 1][0] + (v[i][0] - v[i - 1][0]) * j / k) + R(-0.4, 0.4), 300 + px * (v[i - 1][1] + (v[i][1] - v[i - 1][1]) * j / k) + R(-0.4, 0.4)]); }
    draw(b, pts); hold(b, pts.at(-1), rest, 0.7); ev(b, 'pointerup', ...pts.at(-1));
    n++; if (strokes(b)[0].shape) { bad++; by[ch] = (by[ch] || 0) + 1; }
  }
  console.log(`글씨가 도형으로 바뀐 비율: ${bad}/${n} (${(bad / n * 100).toFixed(1)}%)`, by); assert.equal(bad, 0);
});
app_('크게 그리고 멈추면 S펜이 2~4px 떨려도 도형으로 바뀜', () => {
  const rate = {}; seed = 5;
  for (const jit of [1, 2, 3, 4]) { let ok = 0; for (let i = 0; i < 40; i++) { const b = fresh(), pts = i % 2 ? LINE : CIRC; draw(b, pts); hold(b, pts.at(-1), 1000, jit / 1.42); ev(b, 'pointerup', ...pts.at(-1)); if (strokes(b)[0].shape) ok++; } rate[`±${jit}px`] = ok / 40 * 100 + '%'; }
  console.log('떨면서 멈췄을 때 바뀐 비율', rate); assert.ok(Object.values(rate).every((x) => x === '100%'));
});
app_('직선은 바뀐 뒤에도 끝이 펜을 따라오고, 가로세로에 맞고, 떼면서 밀려도 그대로', () => {
  let b = fresh(); draw(b, LINE); hold(b, LINE.at(-1), 700, 1); assert.equal(b.active.s.shape, 'line');
  assert.equal(b.active.s.pts[0][1], b.active.s.pts.at(-1)[1]);
  for (let i = 1; i <= 20; i++) { clock.t += 16; ev(b, 'pointermove', 334 + i * 5, 201 - i * 8); }
  ev(b, 'pointerup', 434, 41); const s = strokes(b)[0];
  assert.ok(Math.hypot(s.pts.at(-1)[0] - 434, s.pts.at(-1)[1] - 41) < 3); assert.deepEqual(s.pts[0].slice(0, 2), [100, 200]);
  assert.ok(s.pts.every((p) => p[2] === 0.5) && !s.sim);
  b = fresh(); draw(b, LINE); hold(b, LINE.at(-1), 700, 1); const was = JSON.stringify(b.active.s.pts);
  ev(b, 'pointermove', 338, 205); ev(b, 'pointerup', 339, 206); assert.equal(JSON.stringify(strokes(b)[0].pts), was);
});
app_('원·사각형은 바뀐 뒤 끌면 필기로 돌아가지 않고 크기와 방향이 바뀜', () => {
  let b = fresh(); draw(b, CIRC); hold(b, CIRC.at(-1), 700, 1); assert.equal(b.active.s.shape, 'circle');
  for (let i = 1; i <= 20; i++) { clock.t += 16; ev(b, 'pointermove', 500 + i * 5, 300); }
  ev(b, 'pointerup', 600, 300); let q = C.bbox(strokes(b)[0].pts);
  assert.equal(strokes(b)[0].shape, 'circle'); assert.ok(Math.abs(q.x1 - q.x0 - 400) < 12 && Math.abs(q.y1 - q.y0 - 400) < 12);
  const box = []; for (const [x, y, u, v] of [[200, 200, 1, 0], [400, 200, 0, 1], [400, 300, -1, 0], [200, 300, 0, -1]]) for (let i = 0; i < (u ? 200 : 100); i += 5) box.push([x + u * i, y + v * i]);
  b = fresh(); draw(b, box); hold(b, box.at(-1), 700, 1); assert.equal(b.active.s.shape, 'rect');
  const c = [300, 250], a0 = Math.atan2(-45, -100); for (let i = 1; i <= 30; i++) { const a = a0 + i * D; clock.t += 16; ev(b, 'pointermove', c[0] + 110 * Math.cos(a), c[1] + 110 * Math.sin(a)); }
  ev(b, 'pointerup', 0, 0); const p = strokes(b)[0].pts, an = Math.atan2(p[10][1] - p[0][1], p[10][0] - p[0][0]) / D; assert.ok(Math.abs(an - 30) < 4, '기울기 ' + an);
});
app_('도형은 되돌리기 한 번에 지워지고, 신호가 끊겨도 도형 그대로 남음, 형광펜도 됨', () => {
  for (const [tool, end] of [['pen', 'pointerup'], ['pen', 'pointercancel'], ['hl', 'pointerup']]) {
    const b = fresh(); S.tool = tool; draw(b, CIRC); hold(b, CIRC.at(-1), 700, 1); ev(b, end, ...CIRC.at(-1));
    assert.equal(strokes(b).length, 1); assert.equal(strokes(b)[0].shape, 'circle'); assert.equal(S.undo.length, 1);
    app.$('#undoBtn').onclick(); assert.equal(strokes(b).length, 0);
  }
});
app_('도형을 끄면 멈춰도 필기 그대로', () => { const b = fresh(); S.opt.snap = false; draw(b, CIRC); hold(b, CIRC.at(-1), 2000, 1); ev(b, 'pointerup', ...CIRC.at(-1)); assert.ok(!strokes(b)[0].shape); });
