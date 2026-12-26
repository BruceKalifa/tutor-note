// server.mjs — 시험용 서버 하나로 앱 화면 파일과 PeerJS 연결 중계를 함께 해요 (바깥 인터넷을 쓰지 않아요)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8', '.pdf': 'application/pdf' };

export async function startServer(siteDir) {
  const root = path.resolve(siteDir);
  const peers = new Map();   // id -> { sock, token, send }
  const waiting = new Map(); // id -> 아직 없는 상대에게 온 신호
  let port = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/peerjs/id') { res.writeHead(200, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); return res.end(crypto.randomUUID()); }
    if (url.pathname === '/config.js') {   // 앱 설정만 시험용으로 바꿔 줘요: 중계는 이 서버, STUN은 없음
      res.writeHead(200, { 'content-type': TYPES['.js'], 'cache-control': 'no-store' });
      return res.end(`window.TUTOR_CONFIG = ${JSON.stringify({ prefix: 'e2e-', iceServers: [], signal: { host: '127.0.0.1', port, path: '/', secure: false }, publicUrl: '', materialsBase: '' })};`);
    }
    const file = path.join(root, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });

  server.on('upgrade', (req, sock) => {
    const url = new URL(req.url, 'http://x');
    const id = url.searchParams.get('id'), token = url.searchParams.get('token');
    const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sock.setNoDelay(true);
    const frame = (op, body) => {
      const n = body.length;
      const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 127; b.writeBigUInt64BE(BigInt(n), 2); return b; })();
      if (!sock.destroyed) sock.write(Buffer.concat([head, body]));
    };
    const send = (o) => frame(1, Buffer.from(JSON.stringify(o)));
    const old = peers.get(id);
    if (!id || (old && old.token !== token)) { send({ type: 'ID-TAKEN', payload: { msg: 'ID is taken' } }); return sock.end(); }
    const self = { sock, token, send };
    peers.set(id, self);
    send({ type: 'OPEN' });
    for (const m of waiting.get(id) || []) send(m);
    waiting.delete(id);

    const onText = (text) => {
      let m; try { m = JSON.parse(text); } catch { return; }
      if (m.type === 'HEARTBEAT' || !m.dst) return;
      const out = { ...m, src: id }, to = peers.get(m.dst);
      if (to) return to.send(out);
      if (m.type === 'LEAVE' || m.type === 'EXPIRE') return;
      const list = waiting.get(m.dst) || []; list.push(out); waiting.set(m.dst, list);
      setTimeout(() => {   // 상대가 끝내 안 오면 공개 서버처럼 알려 줘요
        const l = waiting.get(m.dst); if (!l || !l.includes(out)) return;
        l.splice(l.indexOf(out), 1); if (m.type === 'OFFER') send({ type: 'EXPIRE', src: m.dst, dst: id });
      }, 1000);
    };
    let buf = Buffer.alloc(0), parts = [];
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80;
        let n = buf[1] & 127, at = 2;
        if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
        const size = at + (masked ? 4 : 0) + n; if (buf.length < size) return;
        const body = Buffer.from(buf.subarray(size - n, size));
        if (masked) { const k = buf.subarray(at, at + 4); for (let i = 0; i < n; i++) body[i] ^= k[i & 3]; }
        buf = buf.subarray(size);
        if (op === 8) { sock.end(); return; }
        if (op === 9) { frame(10, body); continue; }
        if (op > 2) continue;
        parts.push(body); if (fin) { onText(Buffer.concat(parts).toString()); parts = []; }
      }
    });
    const gone = () => { if (peers.get(id) === self) peers.delete(id); };
    sock.on('close', gone); sock.on('error', gone);
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
  return { url: `http://127.0.0.1:${port}/`, close: () => { for (const p of peers.values()) p.sock.destroy(); server.closeAllConnections(); server.close(); } };
}
