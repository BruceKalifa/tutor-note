// chrome.mjs — 설치된 크롬을 화면 없이 띄우고 CDP로 진짜 펜·손가락·마우스 입력을 보내요
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROMES = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];

export async function launch(outDir) {
  const exe = CHROMES.find((p) => p && fs.existsSync(p)); if (!exe) throw new Error('크롬을 찾지 못했어요. CHROME 환경 변수에 경로를 넣어 주세요');
  const profile = fs.mkdtempSync(path.join(outDir, 'profile-'));
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-default-apps', '--disable-extensions',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
    '--allow-loopback-in-peer-connection', '--disable-features=WebRtcHideLocalIpsWithMdns,CalculateNativeWinOcclusion,Translate,MediaRouter,OptimizationHints',
    '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  let lines = [];
  for (let i = 0; i < 200 && lines.length < 2; i++) { await sleep(100); try { lines = fs.readFileSync(portFile, 'utf8').trim().split('\n'); } catch {} }
  if (lines.length < 2) { proc.kill(); throw new Error('크롬이 열리지 않았어요'); }
  const ws = new WebSocket(`ws://127.0.0.1:${lines[0].trim()}${lines[1].trim()}`);
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('크롬에 이어지지 않아요')); });
  let seq = 0; const wait = new Map(), subs = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id) { const w = wait.get(m.id); wait.delete(m.id); if (w) m.error ? w.no(new Error(`${w.method}: ${m.error.message}`)) : w.ok(m.result); return; }
    const f = subs.get(m.sessionId); if (f) f(m);
  };
  const cmd = (method, params = {}, sessionId) => new Promise((ok, no) => { const id = ++seq; wait.set(id, { ok, no, method }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
  return {
    cmd, subs,
    async close() {   // 이 시험이 띄운 크롬만 닫아요
      const gone = new Promise((r) => proc.once('exit', r));
      try { await Promise.race([cmd('Browser.close'), sleep(3000)]); } catch {}
      await Promise.race([gone, sleep(5000)]); if (proc.exitCode === null) proc.kill();
      for (let i = 0; i < 10; i++) { try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(300); } }
    },
  };
}

// 기기 하나 = 저장 공간이 따로인 브라우저 창 하나
export async function openDevice(chrome, { name, width, height, tablet, initScript, dpr = 1 }) {
  const { browserContextId } = await chrome.cmd('Target.createBrowserContext');
  const { targetId } = await chrome.cmd('Target.createTarget', { url: 'about:blank', browserContextId, newWindow: true, width, height });
  const { sessionId } = await chrome.cmd('Target.attachToTarget', { targetId, flatten: true });
  const cmd = (m, p) => chrome.cmd(m, p, sessionId), errors = [];
  let loaded = () => {};
  chrome.subs.set(sessionId, (m) => {
    if (m.method === 'Page.loadEventFired') loaded();
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Page.javascriptDialogOpening') cmd('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  });
  await cmd('Page.enable'); await cmd('Runtime.enable');
  await cmd('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false, screenWidth: width, screenHeight: height });
  await cmd('Emulation.setFocusEmulationEnabled', { enabled: true });
  if (tablet) {
    const { userAgent } = await chrome.cmd('Browser.getVersion');
    await cmd('Emulation.setUserAgentOverride', { userAgent: userAgent.replace(/\([^)]*\)/, '(Linux; Android 14; SM-X710)').replace('Headless', ''), platform: 'Linux armv8l' });
    await cmd('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 10 });
  }
  if (initScript) await cmd('Page.addScriptToEvaluateOnNewDocument', { source: initScript });
  const d = {
    name, width, height, tablet, errors, cmd,
    async goto(url) { const p = new Promise((r) => { loaded = r; }); await cmd('Page.navigate', { url }); await p; },
    async reload() { const p = new Promise((r) => { loaded = r; }); await cmd('Page.reload'); await p; },
    // 화면 안에서 함수를 돌리고 값을 받아 와요
    async run(fn, ...args) {
      const r = await cmd('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`${name}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
      return r.result.value;
    },
    async until(fn, ms, what, ...args) { const end = Date.now() + ms; for (;;) { const v = await d.run(fn, ...args); if (v) return v; if (Date.now() > end) throw new Error(`${name}: 기다렸지만 안 됐어요 (${what})`); await sleep(60); } },
    mouse(type, x, y, o = {}) { return cmd('Input.dispatchMouseEvent', { type, x, y, button: 'none', pointerType: 'mouse', ...o }); },
    touch(type, pts, o = {}) { return cmd('Input.dispatchTouchEvent', { ...o, type, touchPoints: pts.map((p, i) => ({ x: p[0], y: p[1], id: i + 1, radiusX: p[2] || 8, radiusY: p[2] || 8, force: 1 })) }); },
    async key(key, code, vk) { await cmd('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: vk }); await cmd('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }); },
    // 단추 누르기: PC는 마우스, 태블릿은 손가락. 다른 것에 가려져 있으면 오류
    async tap(sel) {
      const at = await d.run((s) => { const e = document.querySelector(s); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, top = document.elementFromPoint(x, y); return { x, y, ok: !!top && (top === e || e.contains(top)), top: top && (top.id || top.className || top.tagName) }; }, sel);
      if (!at || !at.ok) throw new Error(`${name}: ${sel} 단추를 누를 수 없어요 (${at ? '가린 것: ' + at.top : '없음'})`);
      if (tablet) { await d.touch('touchStart', [[at.x, at.y]]); await d.touch('touchEnd', []); }
      else { await d.mouse('mousePressed', at.x, at.y, { button: 'left', buttons: 1, clickCount: 1 }); await d.mouse('mouseReleased', at.x, at.y, { button: 'left', clickCount: 1 }); }
    },
    // 펜(또는 마우스)으로 한 획
    async stroke(pts, { type = 'pen', gap = 0, onMid } = {}) {
      const o = { pointerType: type, button: 'left', buttons: 1, force: 0.5 };
      await d.mouse('mousePressed', ...pts[0], { ...o, clickCount: 1 });
      for (let i = 1; i < pts.length; i++) { await d.mouse('mouseMoved', ...pts[i], o); if (gap) await sleep(gap); if (onMid && i === pts.length >> 1) await onMid(); }
      await d.mouse('mouseReleased', ...pts[pts.length - 1], { ...o, buttons: 0, clickCount: 1 });
    },
    // 두 손가락 벌리기·오므리기 (from, to: 손가락 사이 거리의 절반)
    async pinch(cx, cy, from, to, steps = 10) {
      const at = (r) => [[cx - r, cy], [cx + r, cy]];
      await d.touch('touchStart', [at(from)[0]]); await d.touch('touchStart', at(from));
      for (let i = 1; i <= steps; i++) { await d.touch('touchMove', at(from + (to - from) * i / steps)); await sleep(12); }
      await d.touch('touchEnd', []);
    },
    async shot() { return (await cmd('Page.captureScreenshot', { format: 'png' })).data; },
    close: () => chrome.cmd('Target.disposeBrowserContext', { browserContextId }).catch(() => {}),
  };
  return d;
}
