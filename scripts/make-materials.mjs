// site/materials 폴더의 PDF를 찾아 교재 목록(list.json)을 만들어요.
// 사용: node scripts/make-materials.mjs   (배포 때 GitHub Actions가 자동으로 실행해요)
import { readdirSync, statSync, readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../site/materials/', import.meta.url));
if (!existsSync(root)) mkdirSync(root, { recursive: true });

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name.startsWith('.')) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (/\.pdf$/i.test(name)) files.push({ p, size: st.size });
  }
})(root);

// 사이트에 들어 있는 pdf.js로 쪽수를 세요 (못 세면 비워 둠 — 앱이 열 때 직접 셈)
let pdfjs = null;
try {
  const quiet = console.warn, quiet2 = console.log;
  console.warn = console.log = () => {};
  try {
    pdfjs = await import(pathToFileURL(fileURLToPath(new URL('../site/vendor/pdf.min.js', import.meta.url))).href);
    pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(fileURLToPath(new URL('../site/vendor/pdf.worker.min.js', import.meta.url))).href;
  } finally { console.warn = quiet; console.log = quiet2; }
} catch { pdfjs = null; }
async function countPages(p) {
  if (!pdfjs) return undefined;
  try {
    const doc = await pdfjs.getDocument({ data: new Uint8Array(readFileSync(p)), isEvalSupported: false, verbosity: 0 }).promise;
    const n = doc.numPages; await doc.destroy(); return n;
  } catch (e) {
    console.warn(`[경고] ${relative(root, p)}: PDF를 읽지 못했어요 (${e && e.message}). 파일이 깨졌거나 암호가 걸려 있을 수 있어요.`);
    return undefined;
  }
}

const coll = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });
const items = [];
for (const { p, size } of files) {
  const file = relative(root, p).split(sep).join('/');
  const title = file.split('/').pop().replace(/\.pdf$/i, '');
  const big = size > 95 * 1024 * 1024;
  if (big) console.warn(`[경고] ${file}: 95MB가 넘어요. GitHub는 100MB 넘는 파일을 받지 않아요.`);
  const it = { file, title };
  const pages = await countPages(p);
  if (pages) it.pages = pages;
  items.push(it);
}
items.sort((a, b) => coll.compare(a.file, b.file));

writeFileSync(join(root, 'list.json'), JSON.stringify(items, null, 2) + '\n');
console.log(`교재 ${items.length}개를 목록에 넣었어요.`);
for (const it of items) console.log(' -', it.file, it.pages ? `(${it.pages}쪽)` : '');
