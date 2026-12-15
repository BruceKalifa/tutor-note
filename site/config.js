// 수업 앱 설정 (선택). 고치지 않아도 바로 동작해요.
//
// TURN 서버: 학교·회사 와이파이나 일부 모바일 데이터처럼 막힌 네트워크에서는
// 영상과 필기가 안 이어질 수 있어요. 그럴 때 무료 TURN 계정(예: metered.ca,
// Cloudflare Calls)을 만들어 아래 iceServers에 주소와 아이디/비밀번호를 넣으면 돼요.
// 앱 안의 메뉴 > 연결 설정에서 기기별로 넣을 수도 있어요.
window.TUTOR_CONFIG = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    // { urls: 'turn:서버주소:3478', username: '아이디', credential: '비밀번호' },
  ],
  // PeerJS 연결 중계 서버. 기본값은 PeerJS가 무료로 운영하는 공개 서버예요.
  signal: { host: '0.peerjs.com', port: 443, path: '/', secure: true },
  // 다른 사람의 수업방과 겹치지 않게 붙는 접두어
  prefix: 'yjnote-',

  // 수업 사이트 주소 (안드로이드 앱에서만 필요해요. 웹에서는 비워 두면 돼요).
  // 앱 안에서는 사이트 주소를 알 수 없어서, 학생 초대 링크와 교재 목록을 이 주소 기준으로 만들어요.
  // 예: 'https://아이디.github.io/저장소이름/'  (APK 자동 빌드가 알아서 채워요)
  publicUrl: '',
  // 교재 PDF 폴더 주소. 비워 두면 사이트의 materials/ 폴더를 써요.
  materialsBase: '',
};
