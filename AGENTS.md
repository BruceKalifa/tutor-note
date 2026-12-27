# AI 도구용 작업 안내 (Claude Code · Gemini CLI · Codex 공통)

이 폴더는 화상과외 웹앱 "여백"이에요(예전 이름: 화상과외 노트). 선생님(사용자)이 PC에서 AI 도구에게 말 한마디만 하면
배포·교재 올리기·안드로이드 앱 빌드가 끝나도록 준비돼 있어요. 아래 순서를 그대로 따라 주세요.

## 꼭 지킬 것

- 사용자와는 **한국어로**, 쉬운 말로 이야기해요. 진행 상황은 짧게 알려요.
- **빌드 단계는 PC에서 돌리지 않아요.** 웹 배포와 APK 빌드는 GitHub Actions가 해요.
  PC에 필요한 건 `git`과 `gh`(GitHub CLI) 두 개뿐이에요. Node.js, 안드로이드 스튜디오, JDK는 필요 없어요.
- 무언가를 **설치하기 전에는 꼭 사용자에게 먼저 물어봐요.** (무엇을, 왜 설치하는지 한 줄로)
- GitHub 로그인은 사용자가 직접 해요. 비밀번호나 토큰을 대신 입력하거나 묻지 않아요.
- 저장소는 **공개(public)** 로 만들어야 무료 GitHub Pages가 돼요. 만들기 전에 사용자에게
  "공개 저장소라서 코드와 교재 PDF를 누구나 볼 수 있다"는 점을 알리고 동의를 받아요.
- `site/` 안의 앱 코드는 고치지 않아요. 오류가 나서 꼭 고쳐야 하면 무엇을 왜 고치는지 먼저 말해요.
- 테스트를 끄거나 워크플로 단계를 지워서 "성공"으로 만들지 않아요.

## 폴더 구성

| 경로 | 내용 |
|---|---|
| `site/` | 웹앱 전체 (빌드 과정 없이 그대로 배포돼요) |
| `site/materials/` | 교재 PDF를 넣는 곳 (하위 폴더 가능) |
| `site/config.js` | 선택 설정 (TURN 서버 등). 기본값으로 동작해요 |
| `.github/workflows/pages.yml` | main에 올리면 웹 배포 + 교재 목록 자동 생성 |
| `.github/workflows/android.yml` | 앱 화면이 바뀌면 APK를 만들어 릴리스 `apk-latest`에 올림 |
| `scripts/` | 교재 목록·앱 파일·안드로이드 설정 스크립트 (Actions가 실행) |
| `android-config/` | 앱 아이콘·시작 화면·공용 서명 열쇠 |

---

## 작업 1. 처음 배포 ("배포해줘", "AGENTS.md대로 해줘")

1. **도구 확인**: `git --version`, `gh --version`을 실행해요.
   - 없으면 사용자에게 설치해도 되는지 묻고, 허락받으면 설치해요.
     - Windows: `winget install --id Git.Git -e` / `winget install --id GitHub.cli -e`
     - macOS: `brew install git gh`
   - 설치 뒤 새 터미널이 필요하면 사용자에게 알려요.
2. **GitHub 로그인 확인**: `gh auth status`
   - 로그인이 안 돼 있으면 `gh auth login --web --git-protocol https`를 실행하고,
     화면에 나온 코드를 사용자가 브라우저에서 넣도록 안내해요.
   - GitHub 계정이 없으면 https://github.com/signup 에서 사용자가 직접 만들도록 안내하고 기다려요.
3. **저장소 이름 정하기**: 사용자에게 물어요. 기본값은 `tutor-note`.
   공개 저장소가 된다는 점(교재 PDF 포함)을 알리고 동의를 받아요.
4. **올리기** (이 폴더에서):
   ```
   git init -b main
   git config core.quotepath false
   git add -A
   git commit -m "화상과외 노트 첫 배포"
   gh repo create <이름> --public --source . --remote origin --push
   ```
   - 이미 git 저장소이고 원격(origin)이 있으면 `git push` 만 해요.
   - 커밋할 때 사용자 이름/이메일이 없다고 나오면, 사용자에게 물어서
     `git config user.name`, `git config user.email`을 이 저장소에만 설정해요.
5. **GitHub Pages 켜기** (Actions로 배포하는 방식):
   ```
   gh api -X POST "repos/{owner}/{repo}/pages" -f build_type=workflow
   ```
   - `{owner}/{repo}`는 `gh repo view --json nameWithOwner -q .nameWithOwner`로 알아내요.
   - 이미 켜져 있다는 오류(409)가 나면 `gh api -X PUT "repos/{owner}/{repo}/pages" -f build_type=workflow`.
6. **웹 배포 돌리기**: 처음 push 때는 Pages가 아직 꺼져 있어서 실패했을 수 있어요. 다시 돌려요.
   ```
   gh workflow run pages.yml
   gh run list --workflow pages.yml --limit 1
   gh run watch <run-id> --exit-status
   ```
7. **APK 빌드 확인**: push 때 `android.yml`도 자동으로 돌아요 (10분쯤 걸려요).
   ```
   gh run list --workflow android.yml --limit 1
   gh run watch <run-id> --exit-status
   ```
   - 안 돌았으면 `gh workflow run android.yml`.
8. **결과 알려 주기**: 아래 두 주소를 사용자에게 알려요.
   - 수업 링크: `gh api "repos/{owner}/{repo}/pages" --jq .html_url`
     (보통 `https://<아이디>.github.io/<저장소>/`, 첫 배포 뒤 1~2분 지나야 열려요)
   - 안드로이드 앱: `https://github.com/{owner}/{repo}/releases/download/apk-latest/tutor-note.apk`
   - 그리고 "선생님은 이 링크로 들어가 선생님으로 시작 → 초대 버튼으로 학생에게 링크를 보내면 된다"고 한 줄 안내해요.

### 실패했을 때

- `gh run view <run-id> --log-failed`로 원인을 읽어요.
- 흔한 원인과 해결:
  - Pages가 꺼져 있음 → 5번을 다시 하고 `gh workflow run pages.yml`.
  - `actions/...@vN`을 찾을 수 없음/지원 종료 → 그 액션의 최신 주 버전으로 바꿔 커밋·푸시.
  - 안드로이드 SDK 플랫폼 설치 실패 → `android.yml`의 "안드로이드 SDK 준비" 로그를 보고 버전을 맞춰요.
  - Node 버전 오류 → 워크플로의 `node-version`을 Capacitor가 요구하는 버전으로 맞춰요.
- 고친 뒤에는 커밋하고 push해서 다시 돌리고, 끝까지 성공하는 걸 확인해요.
- 사용자 계정 설정(결제, 조직 권한 등)이 필요한 문제면 고치려 하지 말고 무엇이 필요한지 알려요.

---

## 작업 2. 교재 올리기 ("교재 올려줘", "이 PDF 교재로 넣어줘")

1. 사용자가 말한 PDF를 `site/materials/`에 복사해요. 학년·과목별 하위 폴더를 써도 돼요
   (예: `site/materials/중2/일차함수.pdf`). 파일 이름이 목록에 보이는 교재 이름이 돼요.
2. 파일 하나가 **100MB를 넘으면** GitHub가 받지 않아요. 넘는 파일이 있으면 사용자에게 알리고
   (PDF 용량 줄이기나 나눠 올리기를 제안) 그 파일은 빼요.
3. `list.json`은 손대지 않아도 돼요. 배포 때 자동으로 새로 만들어져요.
4. 올리기:
   ```
   git add site/materials
   git commit -m "교재 추가: <파일 이름들>"
   git push
   ```
5. `pages.yml` 실행이 끝날 때까지 기다린 뒤(`gh run watch`), "수업 화면 위쪽 [교재] 버튼에서 고를 수 있다"고 알려요.
   교재만 바꾼 경우 APK는 다시 만들 필요가 없어요 (앱도 사이트의 교재 폴더를 읽어요).

교재 빼기도 같은 방법이에요: 파일을 지우고 커밋·push.

---

## 작업 3. 앱 업데이트 반영 ("업데이트 올려줘")

새 버전 파일을 받았다면, 이 폴더의 `site/`, `scripts/`, `.github/`, `android-config/` 등을 새 파일로 바꾸되
**`site/materials/` 안의 교재 PDF와 사용자가 고친 `site/config.js`는 지우지 말고 그대로 둬요.** 그다음 커밋·push하고
두 워크플로가 성공하는지 확인해요. 앱(APK)은 같은 서명 열쇠로 만들어져서, 휴대폰에서 지우지 않고 덮어 설치하면 돼요.

---

## 작업 4 (선택). 나만의 서명 열쇠 쓰기

기본 APK는 저장소에 든 공용 열쇠로 서명돼요. 공용 열쇠는 누구나 볼 수 있으니, 원하면 사용자 전용 열쇠로 바꿀 수 있어요.
이 작업은 JDK(`keytool`)가 있어야 해요. 없으면 설치해도 되는지 먼저 물어요.

1. 열쇠 비밀번호는 **사용자가 직접** 정해서 터미널에 입력하게 해요 (AI가 비밀번호를 정하거나 기억하지 않아요).
2. `keytool -genkeypair -keystore my-release.keystore -alias tutor -keyalg RSA -keysize 2048 -validity 10000`
3. 저장소 비밀값으로 넣기 (값은 사용자가 입력):
   ```
   gh secret set ANDROID_KEYSTORE_BASE64 < (base64로 바꾼 my-release.keystore)
   gh secret set ANDROID_KEYSTORE_PASSWORD
   gh secret set ANDROID_KEY_ALIAS --body tutor
   ```
4. `my-release.keystore`는 **절대 커밋하지 않고** 안전한 곳에 백업하라고 알려요. 잃어버리면 앱을 덮어 설치할 수 없어요.
5. 주의: 열쇠를 바꾸면 이미 설치한 앱은 한 번 지우고 다시 설치해야 해요 (앱에 저장된 노트도 지워져요).
   먼저 메뉴(⋯) > 수업 파일 백업(.json)으로 저장해 두라고 안내해요.

---

## 참고: 동작 방식

- 영상·필기는 PeerJS 공개 연결 서버(0.peerjs.com)를 거쳐 두 기기가 직접(P2P) 주고받아요. 서버 비용이 없어요.
- 학교·회사 와이파이처럼 막힌 곳에서 연결이 안 되면 `site/config.js`에 무료 TURN 서버를 넣으면 돼요.
- 노트는 각 기기 브라우저(IndexedDB)에 저장되고, 선생님 기기의 노트가 기준이에요.
