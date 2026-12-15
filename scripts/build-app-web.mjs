// 안드로이드 앱에 넣을 화면 파일을 app-www 폴더에 만들어요.
// 사용: node scripts/build-app-web.mjs https://아이디.github.io/저장소/
//  - 교재 PDF는 앱에 넣지 않아요 (앱은 위 주소의 교재 폴더에서 바로 읽어요).
//  - config.js의 publicUrl을 위 주소로 채워요 (학생 초대 링크와 교재 목록에 쓰여요).
import { cpSync, rmSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const site = fileURLToPath(new URL('../site/', import.meta.url));
const out = fileURLToPath(new URL('../app-www/', import.meta.url));
let url = (process.argv[2] || process.env.PUBLIC_URL || '').trim();
if (url && !/^https:\/\//.test(url)) { console.error('주소는 https:// 로 시작해야 해요:', url); process.exit(1); }
if (url && !url.endsWith('/')) url += '/';

rmSync(out, { recursive: true, force: true });
cpSync(site, out, {
  recursive: true,
  filter: (src) => !/[\\/]site[\\/]materials([\\/]|$)/.test(src) && !/[\\/]sw\.js$/.test(src),
});
const cfgPath = out + 'config.js';
let cfg = readFileSync(cfgPath, 'utf8');
if (!/publicUrl:\s*'[^']*'/.test(cfg)) { console.error('config.js에서 publicUrl 자리를 못 찾았어요'); process.exit(1); }
cfg = cfg.replace(/publicUrl:\s*'[^']*'/, `publicUrl: ${JSON.stringify(url).replace(/"/g, "'")}`);
writeFileSync(cfgPath, cfg);
if (!existsSync(out + 'index.html')) { console.error('index.html이 없어요'); process.exit(1); }
console.log('앱 화면 파일 준비 끝:', out, url ? `(사이트 주소 ${url})` : '(사이트 주소 없음: 초대 링크·교재 목록이 안 떠요)');
