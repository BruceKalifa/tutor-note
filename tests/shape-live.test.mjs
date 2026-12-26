// 도형이 다른 기기에도 바로 보이는지. 실행: node --test --test-force-exit tests/shape-live.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Room, sleep } from './fake-room.mjs';

const ev = (b, type, x, y) => b.cv.fire(type, { pointerId: 1, pointerType: 'pen', button: 0, buttons: 1, pressure: 0.5, clientX: x, clientY: y, width: 5 });
test('바뀐 도형과 끌어서 바꾼 모양이 펜을 떼기 전에도 모든 기기에 똑같이 보임', async () => {
  const room = new Room();
  const t = await room.add('PC', 't', { size: [1200, 800], split: true }), v = await room.add('보조', 'v', { size: [1200, 800], split: true }), s = await room.add('학생', 's', { size: [1200, 800], split: true });
  await room.ready();
  try {
    for (const [me, others] of [[s, [t, v]], [t, [v, s]]]) {
      const b = me.board('s'), k = b.cam.z, fire = (type, x, y) => ev(b, type, (x - b.cam.x) * k, (y - b.cam.y) * k);
      const seen = async (msg) => { const a = b.active.s, want = JSON.stringify(a.pts); for (let i = 0; i < 60 && !others.every((d) => { const l = d.board('s').live.get(a.id); return l && l.s.shape === a.shape && JSON.stringify(l.s.pts) === want; }); i++) await sleep(10); for (const d of others) { const l = d.board('s').live.get(a.id); assert.equal(l.s.shape, a.shape, msg + d.tag); assert.equal(JSON.stringify(l.s.pts), want, msg + d.tag); } };
      const pts = Array.from({ length: 63 }, (_, i) => [300 + 100 * Math.cos(i / 10), 300 + 100 * Math.sin(i / 10)]);
      fire('pointerdown', ...pts[0]); for (const p of pts.slice(1)) { fire('pointermove', ...p); if (Math.random() < 0.3) await sleep(4); }
      for (let i = 0; i < 100 && !b.active.s.shape; i++) await sleep(10);
      assert.equal(b.active.s.shape, 'circle'); await seen('바뀐 직후 ');
      for (let i = 1; i <= 9; i++) fire('pointermove', 400 + i * 9, 300);
      await seen('끌어서 바꾼 뒤 '); const a = b.active.s; fire('pointerup', 481, 300); await sleep(80);
      for (const d of [me, ...others]) { const x = d.board('s').pages[0].strokes.find((q) => q.id === a.id); assert.equal(x.shape, 'circle'); assert.equal(x.pts.length, a.pts.length); assert.equal(d.board('s').live.size, 0); }
    }
  } finally { for (const d of [...room.devices]) room.close(d); }
});
