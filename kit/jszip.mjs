/* 밀키트: app.js 가 cdn 에서 받던 JSZip 을 같은 폴더의 파일로 — kit.html 의 import map 이 cdn 주소를 이 파일로 바꿔 끼움 */
import "./jszip.min.js";
export default self.JSZip;
