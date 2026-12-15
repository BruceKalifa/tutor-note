/* global self, caches, Response */
// 홈 화면에 설치했을 때 빨리 열리고, 잠깐 인터넷이 끊겨도 앱 화면은 뜨게 해 주는 파일이에요.
// 수업 자체(영상·필기 주고받기)는 인터넷이 있어야 해요.
const VER = 'v3';
const SHELL = 'shell-' + VER;
const LIB = 'lib-' + VER;
const CORE = [
  './', 'index.html', 'style.css', 'app.js', 'core.js', 'config.js', 'manifest.webmanifest',
  'vendor/peerjs.min.js', 'vendor/perfect-freehand.js', 'vendor/qrcode.js',
  'icons/icon.svg', 'icons/icon-192.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== LIB).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;            // 다른 사이트(연결 서버 등)는 손대지 않음
  if (req.headers.has('range')) return;                  // PDF 부분 읽기는 그대로
  const path = url.pathname;
  if (path.includes('/materials/')) return;              // 교재는 늘 최신으로
  // 큰 라이브러리: 한 번 받아 두고 계속 씀
  if (/\/vendor\/(pdf|jspdf|pdfjs\/)/.test(path)) {
    e.respondWith(caches.open(LIB).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok) c.put(req, res.clone());
      return res;
    }));
    return;
  }
  // 앱 파일: 새 버전을 먼저 받고, 안 되면 저장해 둔 것으로
  e.respondWith(fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
    return res;
  }).catch(async () => {
    const hit = await caches.match(req, { ignoreSearch: true });
    if (hit) return hit;
    if (req.mode === 'navigate') return caches.match('index.html');
    return Response.error();
  }));
});
