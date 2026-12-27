// 곡선·그래프를 그리고 멈추면 예쁘게. 실행: node --test --test-force-exit tests/curve.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { recognizeShape, bbox } from '../site/core.js';

let seed = 3; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, R = (a, b) => a + (b - a) * rnd(), D = Math.PI / 180;
const curve = (f, n = 400) => Array.from({ length: n + 1 }, (_, i) => f(i / n));
// 이름이 조금 달라도(지수를 반비례로) 모양이 거의 같으면 괜찮아요. 모양은 '가까움'으로 따로 봐요
// 이름: [크기 1 안팎의 그래프(아래로 갈수록 y가 커짐), 기울여도 되는 각, 나와야 할 이름들]
export const IDEAL = {
  사인: [() => { const c = R(1, 3), h = R(0, 6); return curve((t) => [t, 0.16 * Math.sin(t * c * 2 * Math.PI + h)]); }, 2, ['sine']],
  '높은 사인': [() => curve((t) => [t, 0.4 * Math.sin(t * 4 * Math.PI)]), 2, ['sine']],
  '비스듬한 물결': [() => curve((t) => [t, 0.13 * Math.sin(t * 5 * Math.PI)]), 40, ['sine']],
  삼차: [() => curve((t) => { const x = 2.5 * t - 1.25; return [t, -0.75 * (x ** 3 - x)]; }), 1.5, ['cubic', 'quartic', 'sine']],
  사차: [() => curve((t) => { const x = 2.8 * t - 1.4; return [t, 0.6 * (x ** 4 - 2 * x * x)]; }), 1, ['quartic', 'sine', 'bell']],
  지수: [() => curve((t) => [t, -0.9 * Math.exp(4 * (t - 1))]), 1, ['exp', 'recip', 'parabola', 'arc', 'cubic']],
  로그: [() => curve((t) => [t, -0.2 * Math.log(0.01 + t)]), 1, ['exp', 'recip', 'arc', 'cubic']],
  반비례: [() => curve((t) => [t, -0.06 / (t + 0.07)]), 1, ['recip', 'exp']],
  종모양: [() => curve((t) => [t, -0.5 * Math.exp(-((t - 0.5) ** 2) / (2 * 0.12 ** 2))]), 1, ['bell']],
  제곱근: [() => curve((t) => [t * t, -0.7 * t]), 1, ['parabola', 'exp', 'recip', 'arc']],
  'S자': [() => curve((t) => [t, -0.8 / (1 + Math.exp(-11 * (t - 0.5)))]), 20, ['step', 'curve', 'sine', 'cubic']],
  자유곡선: [() => curve((t) => [0.8 * t + 0.16 * Math.sin(9 * t), 0.5 * Math.sin(5 * t * t)]), 60, null],
  원호: [() => { const a = R(1.4, 3.4); return curve((t) => [0.5 * Math.cos(a * t), -0.5 * Math.sin(a * t)]); }, 90, ['arc', 'parabola']],
  포물선: [() => curve((t) => [t, 3.2 * (t - 0.5) ** 2]), 2, ['parabola', 'arc']],
  '좁은 포물선': [() => curve((t) => [0.3 * t, 4 * (t - 0.5) ** 2]), 2, ['parabola']],
  절댓값: [() => curve((t) => [t, -0.9 * Math.abs(t - 0.5)]), 3, ['poly']],
  '꺾인 곡선': [() => curve((t) => [t, -0.45 * Math.abs(Math.sin(t * 2 * Math.PI))]), 10, null],
};
export function hand(name, px, wobble = 0.007) {
  const [make, rot] = IDEAL[name], th = R(-rot, rot) * D, c = Math.cos(th), s = Math.sin(th);
  let v = make().map(([x, y]) => [300 + px * (x * c - y * s), 400 + px * (x * s + y * c)]); if (rnd() < 0.5) v.reverse();
  const h = [0, 0, 0, 0].map(() => R(0, 6)), f1 = R(1, 3), f2 = R(4, 9), wob = px * wobble + 0.4, pts = []; let L = 0; const at = [0]; for (let i = 1; i < v.length; i++) at.push(L += Math.hypot(v[i][0] - v[i - 1][0], v[i][1] - v[i - 1][1]));
  for (let d = 0, i = 1; d < L; d += R(1.5, 6)) { while (at[i] < d) i++; const t = (d - at[i - 1]) / (at[i] - at[i - 1] || 1), u = d / L * 6.28; pts.push([v[i - 1][0] + (v[i][0] - v[i - 1][0]) * t + wob * (Math.sin(u * f1 + h[0]) + 0.5 * Math.sin(u * f2 + h[1])) + R(-0.4, 0.4), v[i - 1][1] + (v[i][1] - v[i - 1][1]) * t + wob * (Math.sin(u * f1 + h[2]) + 0.5 * Math.sin(u * f2 + h[3])) + R(-0.4, 0.4), 0.5]); }
  return { pts, ideal: v };
}
const seg = (p, a, b) => { const x = b[0] - a[0], y = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1))); return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y); };
const near = (p, line) => { let m = Infinity; for (let i = 1; i < line.length; i++) m = Math.min(m, seg(p, line[i - 1], line[i])); return m; };
const thin = (q) => q.filter((_, i) => i % 4 === 0 || i === q.length - 1);
const size = (q) => { const b = bbox(q); return Math.hypot(b.x1 - b.x0, b.y1 - b.y0); };
// 방향이 바뀌는 정도가 얼마나 들쭉날쭉한지 (떨림이 남으면 커요). 길이를 똑같이 나눠서 봐요
export function rough(q) {
  let L = 0; for (let i = 1; i < q.length; i++) L += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
  const o = [q[0]]; let need = L / 80, acc = 0; for (let i = 1; i < q.length; i++) { acc += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]); if (acc >= need) { o.push(q[i]); acc -= need; } }
  const a = []; for (let i = 1; i < o.length; i++) a.push(Math.atan2(o[i][1] - o[i - 1][1], o[i][0] - o[i - 1][0])); const t = []; for (let i = 1; i < a.length; i++) t.push(Math.atan2(Math.sin(a[i] - a[i - 1]), Math.cos(a[i] - a[i - 1])));
  let r = 0; for (let i = 1; i < t.length; i++) r += Math.abs(t[i] - t[i - 1]); return r;
}

test('그래프마다 알맞은 모양으로 다듬고, 그리려던 그래프에 가까움', () => {
  const rows = [], bad = []; let slow = 0;
  for (const [name, [, , want]] of Object.entries(IDEAL)) {
    let ok = 0, fit = 0, n = 0, d0 = 0, d1 = 0, r0 = 0, r1 = 0, ri = 0; const got = {};
    for (const px of [110, 200, 350, 600]) for (let i = 0; i < 25; i++) {
      const { pts, ideal: full } = hand(name, px), ideal = full.filter((_, i) => i % 3 === 0 || i === 400), t0 = performance.now(), sh = recognizeShape(pts); slow = Math.max(slow, performance.now() - t0); n++;
      const t = sh ? sh.fn || sh.type : '없음'; got[t] = (got[t] || 0) + 1; if (!want ? ['curve'].includes(sh && sh.type) : want.includes(t)) ok++; if (!sh) continue;
      const S = thin(sh.pts), Q = thin(pts), D1 = S.reduce((s, p) => s + near(p, ideal), 0) / S.length / size(ideal), gap = Math.max(...Q.map((p) => near(p, sh.pts))); d1 += D1; d0 += Q.reduce((s, p) => s + near(p, ideal), 0) / Q.length / size(ideal); if (D1 < 0.018 && gap < size(ideal) * 0.06 + 3) fit++; else if (process.env.WHY) console.log(name, px, t, 'D', (D1 * 100).toFixed(1), '최대', (gap / size(ideal) * 100).toFixed(1), '처음', near(pts[0], sh.pts).toFixed(0), '끝', near(pts.at(-1), sh.pts).toFixed(0));
      r0 += rough(pts); r1 += rough(sh.pts); ri += rough(full);
    }
    rows.push({ 그래프: name, '이름%': ok / n * 100, '가까움%': fit / n * 100, '어긋남 그린 것': +(d0 / n * 100).toFixed(2), '다듬은 것': +(d1 / n * 100).toFixed(2), '울퉁불퉁 전': +(r0 / n).toFixed(1), 후: +(r1 / n).toFixed(1), 원래: +(ri / n).toFixed(1), 결과: JSON.stringify(got) });
    if (ok / n < 0.9 || fit / n < 0.95 || r1 > ri * 1.25 + n * 1.5) bad.push(name);
  }
  console.table(rows); console.log('가장 오래 걸린 때', slow.toFixed(0) + 'ms'); assert.deepEqual(bad, []);
});

test('일부러 꺾은 모서리는 뾰족하게 남고, 둥근 봉우리는 뾰족해지지 않음', () => {
  const most = (q) => { let m = 0; for (let i = 2; i < q.length - 2; i++) m = Math.max(m, Math.abs(Math.atan2(Math.sin(Math.atan2(q[i + 2][1] - q[i][1], q[i + 2][0] - q[i][0]) - Math.atan2(q[i][1] - q[i - 2][1], q[i][0] - q[i - 2][0])), Math.cos(Math.atan2(q[i + 2][1] - q[i][1], q[i + 2][0] - q[i][0]) - Math.atan2(q[i][1] - q[i - 2][1], q[i][0] - q[i - 2][0]))))); return m / D; };
  let keep = 0, round = 0; for (let i = 0; i < 30; i++) { if (most(recognizeShape(hand('꺾인 곡선', 400).pts).pts) > 60) keep++; if (most(recognizeShape(hand('높은 사인', 400).pts).pts) < 50) round++; }
  assert.ok(keep >= 28 && round >= 28, `모서리 ${keep}/30, 둥근 봉우리 ${round}/30`);
});
test('멈춘 뒤 점은 예전 앱도 그릴 수 있는 꼴이고, 너무 많지 않음', () => {
  for (const name of Object.keys(IDEAL)) for (const px of [150, 900]) { const sh = recognizeShape(hand(name, px).pts); assert.ok(sh && sh.pts.length <= 1200 && sh.pts.every((p) => p.length === 3 && p.every(Number.isFinite) && p[2] === 0.5), name); }
});
