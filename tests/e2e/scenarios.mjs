// scenarios.mjs — 세 화면을 함께 띄우고 확인하는 것들. 앱 안쪽 구조 대신 화면에 보이는 쪽·크기·필기로 판정해요
import { sleep } from './chrome.mjs';
import { NAMES } from './lesson.mjs';

const FAST = 1500;                      // '동시에'로 볼 시간 (ms)
const KEYS = ['t', 'v', 's'];
const zz = (x, y, w = 24, h = 12) => [[x, y], [x + w * .2, y + h], [x + w * .4, y + 2], [x + w * .6, y + h], [x + w * .8, y + 3], [x + w, y + h * .7]];
const fmt = (lag) => Object.entries(lag).map(([k, v]) => `${NAMES[k]} ${v === null ? '안 따라옴' : v === 'luck' ? '안 따라옴(원래 그 쪽)' : v + 'ms'}`).join(', ');
const good = (r) => r.moved && Object.values(r.lag).every((v) => typeof v === 'number' && v <= FAST);

async function flipFrom(L, T, k, nb, dir, label) {
  await L.pick(k, nb);
  const before = (await L.look())[k].nb[nb];
  await L.flip(k, dir);
  const r = await L.follow(k, nb, { before });
  T.check(label || `${NAMES[k]}에서 넘기기 (${nb === 't' ? '선생님' : '학생'} 노트)`, good(r), r.moved ? fmt(r.lag) : `넘긴 화면이 ${before.page + 1}쪽에서 안 움직였거나 되돌아왔어요`);
  return r;
}
async function zoomFrom(L, T, k, nb, ratio) {
  await L.pick(k, nb);
  const before = (await L.look())[k].nb[nb];
  await L.zoom(k, nb, ratio);
  const r = await L.follow(k, nb, { before, zoom: true }), word = ratio > 1 ? '확대' : '축소', src = r.src;
  T.check(`${NAMES[k]}에서 ${word}`, good(r), src ? `${before.rel.toFixed(2)}→${src.rel.toFixed(2)}배; ${fmt(r.lag)}` : '보던 노트가 바뀜');
  if (!src) return;
  // 보는 자리: 위쪽이나 가운데 중 하나, 그리고 가로 가운데가 비슷한지
  const off = L.others(k).map(([x]) => { const o = r.state[x].nb[nb]; return o ? [x, Math.min(Math.abs(o.top - src.top), Math.abs(o.midY - src.midY)), Math.abs(o.cx - src.cx)] : [x, 9999, 9999]; });
  T.check(`${NAMES[k]}에서 ${word}: 같은 자리`, off.every(([, y, x]) => y < 90 && x < 90), off.map(([x, y, c]) => `${NAMES[x]} 세로차 ${y | 0} 가로차 ${c | 0}`).join(', '));
}
const strokes = (L, k, nb, p) => L.dev[k].run((nb, p) => window.__yj.S.doc.nb[nb].pages[p].strokes.map((s) => s.id), nb, p);
async function counts(L, nb, p, want, ms = 5000) {
  const end = Date.now() + ms; let c;
  do { c = {}; for (const k of Object.keys(L.dev)) c[k] = (await strokes(L, k, nb, p)).length; if (Object.values(c).every((n) => n === want)) break; await sleep(100); } while (Date.now() < end);
  return { c, ok: Object.values(c).every((n) => n === want), text: Object.entries(c).map(([k, n]) => `${NAMES[k]} ${n}`).join(', ') + ` (기대 ${want})` };
}
// 다른 단추에 가리지 않고 쪽 안에 드는 획 자리들
const cells = (L, k, nb, w, h) => L.dev[k].run((nb, w, h) => {
  const b = window.__yj.S.boards.find((x) => x.nb === nb), r = b.cv.getBoundingClientRect(), out = [];
  const on = (x, y) => document.elementFromPoint(x, y) === b.cv;
  for (let y = r.y + 50; y + h < r.bottom - 10; y += h) for (let x = r.x + 40; x + w < r.right - 40; x += w) if (on(x, y) && on(x + w - 6, y) && on(x + w - 6, y + h - 4) && on(x, y + h - 4)) out.push([x, y]);
  return out;
}, nb, w, h);

export const SCENARIOS = {
  1: { name: '쪽 넘기기', marks: true, async run(L, T, out) {
    await L.open();
    for (const k of KEYS) { await flipFrom(L, T, k, 't', 1); await sleep(250); }
    for (const k of KEYS) { await flipFrom(L, T, k, 's', 1); await sleep(250); }
    // PC 키보드로 연달아 넘기기
    await L.pick('t', 't'); const before = (await L.look()).t.nb.t;
    for (let i = 0; i < 3; i++) { await L.dev.t.key('PageDown', 'PageDown', 34); await sleep(120); }
    const r = await L.follow('t', 't', { before }); T.check('선생님PC에서 PageDown 세 번 연달아', good(r), fmt(r.lag));
    await L.shot(out, `flip-${L.split ? 'split' : 'single'}`);
  } },
  2: { name: '확대·축소', marks: true, async run(L, T, out) {
    await L.open();
    for (const k of KEYS) { await zoomFrom(L, T, k, 't', 2.2); if (k === 'v') await L.shot(out, `zoom-${L.split ? 'split' : 'single'}`); await sleep(250); await zoomFrom(L, T, k, 't', 0.4); await sleep(250); }
  } },
  3: { name: '거의 동시에 넘기기 20번', async run(L, T) {
    await L.open(); for (const k of KEYS) await L.pick(k, 't');
    let bad = 0, shaky = 0, noisy = 0, slow = 0; const notes = [];
    for (let n = 0; n < 20; n++) {
      const v = await L.look(), who = n % 4 === 3 ? KEYS : KEYS.filter((_, i) => i !== n % 3);
      const go = who.map((k, i) => { const p = v[k].nb.t ? v[k].nb.t.page : 3, dir = p <= 1 ? 1 : p >= 6 ? -1 : (i + n) % 2 ? 1 : -1; return sleep(i * (n % 5) * 25).then(() => L.flip(k, dir)); });
      await Promise.all(go); const t0 = Date.now(); let p, same = false;
      do { await sleep(50); p = await L.look(); const s = Object.values(p).map((x) => x.nb.t && x.nb.t.page); same = s.every((x) => x === s[0] && x !== null && x !== undefined); } while (!same && Date.now() - t0 < 2500);
      if (!same) { bad++; notes.push(`${n + 1}번째 ` + Object.entries(p).map(([k, x]) => `${NAMES[k]} ${x.nb.t ? x.nb.t.page + 1 : '-'}쪽`).join('/')); continue; }
      const at = Date.now(); if (at - t0 > FAST) slow++;
      await sleep(2000);
      const more = await Promise.all(L.all.map((d) => d.run((at) => [window.__hist.filter((h) => h.at > at + 150).length, window.__sent.filter((x) => x[0] > at + 1000 && !['media'].includes(x[1])).map((x) => x[1])], at)));
      if (more.some((m) => m[0])) shaky++;
      if (more.some((m) => m[1].length)) { noisy++; notes.push('계속 보낸 것 ' + [...new Set(more.flatMap((m) => m[1]))]); }
    }
    T.check('모두 같은 쪽으로 모임', bad === 0, `20번 중 ${bad}번 어긋남${notes.length ? ' · ' + notes.slice(0, 3).join(' · ') : ''}`);
    T.check('모인 뒤 2초 동안 흔들리지 않음', bad < 20 && shaky === 0, bad === 20 ? '모인 적이 없어 확인 못 함' : `모인 ${20 - bad}번 중 ${shaky}번 흔들림, ${slow}번 늦음`);
    T.check('모인 뒤 서로 되받아 보내지 않음', bad < 20 && noisy === 0, bad === 20 ? '모인 적이 없어 확인 못 함' : `모인 ${20 - bad}번 중 ${noisy}번`);
  } },
  4: { name: '늦게 들어오기·새로고침', async run(L, T) {
    await L.open(['t', 's']);
    await L.pick('t', 't'); for (let i = 0; i < 3; i++) { await L.flip('t', 1); await sleep(150); }
    await sleep(3500); const want = (await L.look()).t.nb.t.page;
    const settled = async (label) => {
      const end = Date.now() + 6000; let v, ok;
      do { await sleep(100); v = await L.look(); ok = Object.values(v).every((x) => x && x.nb.t && x.nb.t.page === want); } while (!ok && Date.now() < end);
      await sleep(1200); v = await L.look(); ok = Object.values(v).every((x) => x && x.nb.t && x.nb.t.page === want);
      T.check(label, ok, Object.entries(v).map(([k, x]) => `${NAMES[k]} ${x && x.nb.t ? x.nb.t.page + 1 + '쪽' : '다른 노트'}`).join(', ') + ` (기대 ${want + 1}쪽)`);
    };
    await L.join('v'); await settled('보조화면이 늦게 들어옴');
    await L.dev.s.reload(); await L.enter('s'); await settled('학생이 새로고침');
    await L.dev.v.reload(); await sleep(300); await L.enter('v'); await settled('보조화면이 새로고침');
    await sleep(1200); await L.dev.t.reload(); await L.enter('t'); await L.linked('s'); await L.linked('v'); await settled('선생님PC가 새로고침');
  } },
  5: { name: '보조화면에서 쓴 뒤에도 같이 넘기기', async run(L, T) {
    await L.open(); await L.pick('v', 't');
    await L.dev.v.tap('#tools [data-tool="pen"]');
    for (const [x, y] of (await cells(L, 'v', 't', 60, 30)).slice(20, 23)) await L.dev.v.stroke(zz(x, y));
    const n = await counts(L, 't', 0, 3); T.check('보조화면 필기 3획이 모두에게', n.ok, n.text);
    await flipFrom(L, T, 't', 't', 1); await sleep(300); await flipFrom(L, T, 's', 't', 1); await sleep(300); await flipFrom(L, T, 'v', 't', 1);
    await zoomFrom(L, T, 't', 't', 2);
  } },
  6: { name: '학생이 쓰는 도중 선생님이 넘기기', async run(L, T) {
    await L.open(); await L.pick('s', 's'); await L.pick('t', 's'); await sleep(2800);
    const [x, y] = (await cells(L, 's', 's', 300, 60))[2], pts = []; for (let i = 0; i <= 60; i++) pts.push([x + i * 4.5, y + 25 + 15 * Math.sin(i / 4)]);
    let mid; const start = (await L.look()).s.nb.s;
    await L.dev.s.stroke(pts, { gap: 25, onMid: async () => { await L.flip('t', 1); await sleep(700); mid = await L.look(); } });
    const last = await L.look();
    T.check('쓰는 동안 학생 화면이 안 움직임', !!mid.s.nb.s && mid.s.nb.s.page === start.page && Math.abs(mid.s.nb.s.top - start.top) < 1, `선생님 ${mid.t.nb.s.page + 1}쪽, 학생 ${mid.s.nb.s ? mid.s.nb.s.page + 1 : '-'}쪽`);
    const n = await counts(L, 's', 0, 1), w = await L.dev.t.run(() => { const s = window.__yj.S.doc.nb.s.pages[0].strokes[0]; if (!s) return 0; const xs = s.pts.map((p) => p[0]); return Math.max(...xs) - Math.min(...xs); });
    const full = 270 / last.s.nb.s.z; T.check('쓰던 획이 세 화면에 온전히 남음', n.ok && Math.abs(w - full) < full * .06, `${n.text}, 길이 ${w | 0}/${full | 0}`);
    const up = Date.now(); let v; do { await sleep(50); v = await L.look(); } while (!(v.s.nb.s && v.s.nb.s.page === 1 && v.t.nb.s && v.t.nb.s.page === 1) && Date.now() - up < 6000);
    const lag = Date.now() - up; await sleep(500); v = await L.look();
    T.check('펜을 떼면 모두 선생님 쪽으로 모임', lag < 3500 && KEYS.every((k) => v[k].nb.s && v[k].nb.s.page === 1), `${lag}ms, ` + KEYS.map((k) => `${NAMES[k]} ${v[k].nb.s ? v[k].nb.s.page + 1 : '-'}쪽`).join(', '));
  } },
  7: { name: '빠른 필기 200획과 손바닥', async run(L, T) {
    await L.open(); await L.pick('s', 's'); await sleep(300);
    const d = L.dev.s, at = await cells(L, 's', 's', 32, 22); if (at.length < 200) throw new Error('획 자리가 모자라요 ' + at.length);
    const [px, py] = at[Math.floor(at.length / 2)], lost = {}; let n = 0;
    const palm = async (r = 8, end = 'touchEnd', f = 2) => { const p = [[px, py, r], [px + 70, py + 20, r], [px + 130, py, r]].slice(0, f); await d.touch('touchStart', p); await sleep(40); await d.touch(end, []); };
    const tally = async (kind, had) => { const now = (await strokes(L, 's', 's', 0)).length; if (now < had) lost[kind] = (lost[kind] || 0) + had - now; return now; };
    let have = 0;
    for (; n < 200; n++) {
      const pts = zz(at[n][0], at[n][1], 24, 12);
      if (n % 20 === 9) await d.stroke(pts, { onMid: () => palm(8) }); else if (n % 20 === 14) await d.stroke(pts, { onMid: () => palm(40, 'touchCancel') }); else await d.stroke(pts);
      if (n % 10 !== 9 && n % 10 !== 4) continue;
      have = await tally('쓰는 중', have + 5);
      const wait = [100, 450, 700, 1000][(n / 5 | 0) % 4], turn = n / 5 | 0, big = turn % 7 === 6;
      await sleep(wait); await palm(big ? 40 : 8, 'touchEnd', turn % 8 === 5 ? 3 : 2); await sleep(60);
      have = await tally(`펜 뗀 뒤 ${wait}ms 두세 손가락 닿음`, have);
    }
    const c = await counts(L, 's', 0, 200); T.check('200획이 세 화면에 모두 남음', c.ok, c.text + (Object.keys(lost).length ? ' · 사라진 때: ' + Object.entries(lost).map(([k, v]) => `${k} ${v}획`).join(', ') : ''));
    // 시스템이 펜 입력을 끊은 경우 (제스처 막대·손바닥 판정). CDP로는 못 만들어 화면 안에서 취소 신호를 보내요
    const base = (await strokes(L, 's', 's', 0)).length;
    for (let i = 0; i < 5; i++) {
      const pts = zz(at[199 - i * 2][0] - 20, at[199 - i * 2][1], 24, 12);   // 위에서 센 200획과 같은 쪽에
      await d.stroke(pts, { gap: 70, onMid: () => d.run(() => { for (const b of window.__yj.S.boards) if (b.active) b.cv.dispatchEvent(new PointerEvent('pointercancel', { pointerId: b.active.ptr, pointerType: 'pen', bubbles: true })); }) });
      await sleep(80);
    }
    const e = await counts(L, 's', 0, base + 5, 2500); T.check('쓰다가 신호가 끊긴 획 5개도 남음 (흉내)', e.ok, e.text);
    // 직접 누르는 되돌리기 단추
    const m = (await strokes(L, 's', 's', 0)).length; await d.tap('#undoBtn'); const u = await counts(L, 's', 0, m - 1); T.check('되돌리기 단추', u.ok, u.text);
    await d.tap('#redoBtn'); const r = await counts(L, 's', 0, m); T.check('다시 실행 단추', r.ok, r.text);
  } },
  8: { name: '확대한 상태의 지우개', async run(L, T) {
    await L.open();
    for (const [k, nb, type] of [['t', 't', 'mouse'], ['s', 's', 'pen']]) {
      const d = L.dev[k]; await L.pick(k, nb); await d.tap('#tools [data-tool="eraser"]');
      const [x, y] = await L.spot(k, nb, 0.5, 0.55), fitR = {};
      for (const lv of [1, 3, 8]) {
        await d.run((nb, lv, x, y) => { const b = window.__yj.S.boards.find((q) => q.nb === nb), v = window.__look().nb[nb], r = b.cv.getBoundingClientRect(); b.zoomAt(x - r.x, y - r.y, Math.min(8, v.z / v.rel * lv)); }, nb, lv, x, y);
        await sleep(900);
        for (const [mode, size] of [['stroke', 0], ['stroke', 1], ['stroke', 2], ['part', 1]]) {
          await d.tap(`#colors [data-em="${mode}"]`); await d.tap(`#sizes .sz:nth-of-type(${size + 1})`);
          await d.mouse('mouseMoved', x - 4, y, { pointerType: type }); await d.mouse('mouseMoved', x, y, { pointerType: type }); await sleep(120);
          // 화면에 실제로 그려진 원의 반지름을 그림에서 잼 (빈 흰 쪽 위)
          const ring = await d.run((nb, x, y) => {
            const b = window.__yj.S.boards.find((q) => q.nb === nb), r = b.cv.getBoundingClientRect(), k = b.cv.width / r.width, c = b.cv.getContext('2d'), cx = Math.round((x - r.x) * k), cy = Math.round((y - r.y) * k), out = [];
            for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { let hit = null; for (let i = 3; i < 700; i++) { const px = cx + dx * i, py = cy + dy * i; if (px < 0 || py < 0 || px >= b.cv.width || py >= b.cv.height) break; const p = c.getImageData(px, py, 1, 1).data; if (p[0] + p[1] + p[2] < 660) { hit = i / k; break; } } if (hit) out.push(hit); }
            out.sort((a, b) => a - b); return { r: out.length ? Math.round(out[out.length >> 1]) : null, z: b.cam.z };
          }, nb, x, y);
          // 가운데에서 점점 먼 세로줄들을 놓고 한 번 눌러, 실제로 지워진 가장 먼 거리를 잼
          const far = await d.run((nb, x, y) => {
            const y0 = window.__yj, b = y0.S.boards.find((q) => q.nb === nb), r = b.cv.getBoundingClientRect(), z = b.cam.z, l = b.lay[b.currentIndex()], wx = (x - r.x) / z + b.cam.x, wy = (y - r.y) / z + b.cam.y - l.y;
            window.__probe = {}; window.__run = (window.__run || 0) + 1;
            for (let px = 2, i = 0; px < 420; px += 2, i++) { const sx = wx + (i % 2 ? -1 : 1) * px / z; if (sx < 2 || sx > 998) continue; const id = `zz${window.__run}_${px}`; window.__probe[id] = px; l.p.strokes.push({ id, by: nb, tool: 'pen', color: '#1b2a33', size: 0.4 / z, style: 'ball', pts: [-450, -150, 0, 150, 450].map((dy) => [sx, wy + dy / z, 0.5]) }); }
            window.__pg = l.p; return true;
          }, nb, x, y);
          await d.stroke([[x, y], [x, y]], { type }); await sleep(80);
          const hit = await d.run(() => { const left = new Set(window.__pg.strokes.map((s) => s.id)); const g = Object.entries(window.__probe).filter(([id]) => !left.has(id)).map((e) => e[1]); return g.length ? Math.max(...g) : 0; });
          await d.run(() => { window.__pg.strokes = window.__pg.strokes.filter((s) => s.id.startsWith('keep')); for (const b of window.__yj.S.boards) b.dirtyBase = true; });
          const key = mode + size; if (lv === 1) fitR[key] = ring.r;
          const label = `${NAMES[k]} ${mode === 'part' ? '부분' : '획'}지우개 ${['작게', '보통', '크게'][size]} ${lv === 1 ? '맞춤' : lv + '배'}(실제 ${ring.z.toFixed(2)})`;
          T.check(label + ': 원과 지워지는 범위가 맞음', ring.r !== null && Math.abs(hit - ring.r) <= 3.5, `원 반지름 ${ring.r}px, 지워진 거리 ${hit}px`);
          if (lv > 1) T.check(label + ': 확대해도 안 커짐', ring.r !== null && ring.r <= fitR[key] * 1.5 && hit <= fitR[key] * 1.5 + 3.5, `맞춤 ${fitR[key]}px → ${ring.r}px`);
          await sleep(30);
        }
      }
    }
    // 거리를 잰 줄들은 한 기기에만 넣었던 것이라, 부분 지우개가 남긴 조각까지 세 기기에서 모두 치움
    await sleep(500); for (const d of L.all) await d.run(() => { for (const nb of ['t', 's']) for (const p of window.__yj.S.doc.nb[nb].pages) p.strokes = []; for (const b of window.__yj.S.boards) b.dirtyBase = true; });
    // 쓰고 → 지우고 → 되돌리기 단추. 세 화면이 모두 같아야 해요
    await L.pick('s', 's'); await L.dev.s.tap('#tools [data-tool="pen"]');
    const page = (await L.look()).s.nb.s.page, base = (await strokes(L, 't', 's', page)).length, [x, y] = (await cells(L, 's', 's', 60, 30))[25];
    await L.dev.s.stroke(zz(x, y)); let c = await counts(L, 's', page, base + 1); T.check('확대한 채로 쓴 획', c.ok, c.text);
    await L.dev.s.tap('#tools [data-tool="eraser"]'); await L.dev.s.stroke([[x, y], [x + 12, y + 6], [x + 24, y + 9]]); c = await counts(L, 's', page, base); T.check('지우개로 지움', c.ok, c.text);
    await L.dev.s.tap('#undoBtn'); c = await counts(L, 's', page, base + 1); T.check('되돌리기 단추로 지운 획이 돌아옴', c.ok, c.text);
  } },
};
