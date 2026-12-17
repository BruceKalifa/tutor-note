// `npx cap add android`로 만든 안드로이드 프로젝트를 이 앱에 맞게 손봐요.
//  - 카메라·마이크 권한, 아이콘·시작 화면, S펜 버튼, 버전 번호, 서명 설정
// 사용: node scripts/prepare-android.mjs
// 서명: 환경 변수 YJ_KEYSTORE(파일 경로), YJ_STORE_PASSWORD, YJ_KEY_ALIAS, YJ_KEY_PASSWORD가 있으면 그 열쇠로,
//       없으면 저장소에 들어 있는 공용 열쇠(android-config/shared-debug.keystore)로 서명해요.
//       공용 열쇠라도 매번 같은 열쇠라서, 새 버전을 깔 때 지우지 않고 덮어 깔 수 있어요.
import { cpSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const repo = fileURLToPath(new URL('../', import.meta.url));
const app = resolve(repo, 'android/app');
if (!existsSync(app)) { console.error('android 폴더가 없어요. 먼저 npx cap add android 를 실행해요.'); process.exit(1); }
const must = (cond, what) => { if (!cond) { console.error('안드로이드 설정을 고치지 못했어요:', what); process.exit(1); } };

// 1) 권한
const mfPath = resolve(app, 'src/main/AndroidManifest.xml');
let mf = readFileSync(mfPath, 'utf8');
const perms = ['android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.MODIFY_AUDIO_SETTINGS'];
const add = perms.filter((p) => !mf.includes(`"${p}"`)).map((p) => `    <uses-permission android:name="${p}" />`);
if (!mf.includes('android.hardware.camera"')) {
  add.push('    <uses-feature android:name="android.hardware.camera" android:required="false" />');
  add.push('    <uses-feature android:name="android.hardware.microphone" android:required="false" />');
}
if (add.length) {
  must(mf.includes('</manifest>'), 'AndroidManifest.xml');
  mf = mf.replace('</manifest>', add.join('\n') + '\n</manifest>');
}
writeFileSync(mfPath, mf);

// 2) 아이콘과 시작 화면
cpSync(resolve(repo, 'android-config/res'), resolve(app, 'src/main/res'), { recursive: true });

// 2-1) S펜 버튼을 지우개로 (android-config/MainActivity.java)
const appId = JSON.parse(readFileSync(resolve(repo, 'capacitor.config.json'), 'utf8')).appId;
const maPath = resolve(app, 'src/main/java', ...appId.split('.'), 'MainActivity.java');
must(existsSync(maPath), 'MainActivity.java (' + maPath + ')');
let ma = readFileSync(maPath, 'utf8');
if (!ma.includes('dispatchTouchEvent')) {
  // 기본 틀의 다른 설정은 그대로 두고, 우리 파일의 클래스 안쪽만 끼워 넣어요
  const ours = readFileSync(resolve(repo, 'android-config/MainActivity.java'), 'utf8');
  const body = ours.slice(ours.indexOf('BridgeActivity {') + 'BridgeActivity {'.length, ours.lastIndexOf('}'));
  must(/class MainActivity extends BridgeActivity\s*\{/.test(ma) && /^package .*;$/m.test(ma), 'MainActivity.java 안의 클래스');
  const end = ma.lastIndexOf('}');
  ma = ma.slice(0, end).trimEnd() + '\n' + body.trimEnd() + '\n}\n';
  if (!ma.includes('import android.view.MotionEvent;')) ma = ma.replace(/^(package .*;)$/m, '$1\n\nimport android.view.MotionEvent;');
  writeFileSync(maPath, ma);
}

// 3) 버전 번호와 서명
const gPath = resolve(app, 'build.gradle');
let g = readFileSync(gPath, 'utf8');
const run = Math.max(1, parseInt(process.env.GITHUB_RUN_NUMBER || '1', 10) || 1);
must(/versionCode\s+\d+/.test(g), 'versionCode');
g = g.replace(/versionCode\s+\d+/, `versionCode ${run}`).replace(/versionName\s+"[^"]*"/, `versionName "1.0.${run}"`);
if (!g.includes('signingConfigs {')) {
  const ks = process.env.YJ_KEYSTORE ? resolve(process.env.YJ_KEYSTORE) : resolve(repo, 'android-config/shared-debug.keystore');
  must(existsSync(ks), '서명 열쇠 파일 ' + ks);
  const q = (v) => JSON.stringify(String(v));
  const block = `    signingConfigs {
        yj {
            storeFile file(${q(ks.split('\\').join('/'))})
            storePassword ${q(process.env.YJ_STORE_PASSWORD || 'android')}
            keyAlias ${q(process.env.YJ_KEY_ALIAS || 'androiddebugkey')}
            keyPassword ${q(process.env.YJ_KEY_PASSWORD || process.env.YJ_STORE_PASSWORD || 'android')}
        }
    }
    buildTypes {`;
  must(/\n\s*buildTypes \{/.test(g), 'buildTypes');
  g = g.replace(/\n\s*buildTypes \{/, '\n' + block);
  must(/release \{[^}]*minifyEnabled\s+\w+/.test(g), 'release 빌드 설정');
  g = g.replace(/release \{([^}]*?)minifyEnabled\s+\w+/, 'release {$1signingConfig signingConfigs.yj\n            minifyEnabled false');
}
writeFileSync(gPath, g);
console.log(`안드로이드 설정 끝 (버전 1.0.${run}, 권한 ${perms.length}개, ${process.env.YJ_KEYSTORE ? '내 서명 열쇠' : '공용 서명 열쇠'})`);
