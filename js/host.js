/*
 * 다른 웹사이트(내부망 홈페이지 등) 안에 넣어 쓸 때의 설정
 *  - 혼자 쓸 때(start.bat, serve.py)는 null 그대로 둔다.
 *  - 홈페이지에 넣을 때는 서버가 이 파일 대신 아래 내용을 보내 준다. AI 주소와 모델이 고정되고 연결 설정 칸은 숨긴다.
 *      window.BTD_HOST = { name: '내부망 AI 플랫폼', baseUrl: '/api/llm/v1', model: 'qwen3-4b', maxTextChars: 1600, maxContextChars: 2800 };
 */
window.BTD_HOST = null;
