/*
 * 다른 웹사이트(내부망 홈페이지 등) 안에 넣어 쓸 때의 설정
 *  - 혼자 쓸 때(start.bat, serve.py)는 null 그대로 둔다.
 *  - 홈페이지에 넣을 때는 서버가 이 파일 대신 아래 내용을 보내 준다. AI 주소와 모델이 고정되고 연결 설정 칸은 숨긴다.
 *    기준자료 관리자 페이지를 홈페이지의 다른 화면으로 열려면 그 주소(adminUrl)와 배포 파일을 넣을 폴더(rulesDir)도 적는다.
 *      window.BTD_HOST = { name: '내부망 AI 플랫폼', baseUrl: '/api/llm/v1', model: 'qwen3-4b', maxTextChars: 1600, maxContextChars: 2800,
 *        adminUrl: '/tools/trip-rules', rulesDir: 'homepage/content' };
 */
window.BTD_HOST = null;
