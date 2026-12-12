/* 파이어베이스 콘솔에서 복사한 설정 — authDomain 은 우리 도메인(로그인 창을 luvlog.me 안에서 띄우기 위함) */
export const firebaseConfig = {
  apiKey: "AIzaSyA0B2oOcvYmNkVkRfKdjsN08h1nWal0DcI",
  authDomain: "luvlog.me",
  projectId: "lovelog-cc579",
  storageBucket: "lovelog-cc579.firebasestorage.app",
  messagingSenderId: "581952636814",
  appId: "1:581952636814:web:3aeb3ec5d239e1644346df"
};

/* App Check(1009) — reCAPTCHA Enterprise(Fraud Defense) 사이트 키. 비어 있으면 App Check 를 켜지 않는다.
   (사이트 키는 공개 값이라 여기 둬도 됨 · 비밀 키는 Firebase 콘솔 App Check 등록에만) */
export const appCheckKey = "6LeNNOYtAAAAAGRY9rv-kVnG8cWjdKRQd7Vl7Z9y";
