@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PORT=8080
rem 내장 AI(llama.cpp) 포트
set LLM_PORT=8081
echo 출장비 증빙서류 취합 페이지를 시작합니다: http://localhost:%PORT%/
echo 잠시 후 브라우저가 열립니다. 열리지 않으면 위 주소를 브라우저 주소창에 직접 입력하세요.
echo 사용하는 동안 이 창을 닫지 마세요. 다 쓰면 이 창을 닫으면 됩니다.
rem 내장 AI: 같은 창에서 함께 실행 (창을 닫으면 함께 꺼짐)
rem  - llm 폴더에 llama.cpp와 모델이 있으면 바로 켬 (완성본 묶음으로 받은 경우 포함)
rem  - 없으면 처음 한 번 내려받을지 물어보고, 받는 동안 페이지는 AI 없이 쓰다가 다 받으면 AI가 켜짐
rem  - 지난번에 받다가 창을 닫았으면(llm\download 폴더가 남음) 묻지 않고 이어 받음
del "%~dp0llm\runtime.json" 2>nul
if exist "%~dp0llm\download\" goto aidl
if not exist "%~dp0llm\bin\llama-server.exe" goto ask
if not exist "%~dp0llm\models\*.gguf" goto ask
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0llm\run-llm.ps1" -Port %LLM_PORT%
goto web
:ask
if exist "%~dp0llm\no-ai.txt" goto noai
echo.
echo [AI] 내장 AI(서류를 AI가 직접 읽어 판독)가 아직 없습니다. 처음 한 번 내려받아야 합니다 (수 GB).
echo      내려받는 동안에도 페이지는 바로 쓸 수 있고, 다 받으면 AI가 자동으로 켜집니다.
echo      지금 내려받을까요?  Y = 예   N = 이번엔 아니오   S = 다시 묻지 않기   (30초 뒤 N)
choice /c YNS /n /t 30 /d N
if errorlevel 3 goto noask
if errorlevel 2 goto noai
:aidl
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0llm\auto-llm.ps1" -Port %LLM_PORT%
goto web
:noask
echo.> "%~dp0llm\no-ai.txt"
echo [AI] 다시 묻지 않습니다. 나중에 받으려면 get-llm.bat을 실행하세요.
goto web
:noai
echo [AI] 내장 AI 없이 시작합니다. 나중에 받으려면 get-llm.bat을 실행하세요.
:web
rem 서버가 응답할 때까지 기다렸다가 브라우저를 연다 (먼저 열면 '연결할 수 없음'이 뜸)
start "" /min powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 40;$i++){try{Invoke-WebRequest 'http://localhost:%PORT%/' -UseBasicParsing -TimeoutSec 5 | Out-Null; Start-Process 'http://localhost:%PORT%/'; break}catch{Start-Sleep -Milliseconds 500}}"
rem 설치 없이 Windows 기본 PowerShell로 웹서버 실행 (serve.ps1)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1" -Port %PORT%
echo.
echo [오류] 서버가 멈췄습니다. 위 메시지를 확인하세요.
echo 회사 보안 정책으로 PowerShell 실행이 막혀 있다면 인터넷 주소(README 참고)로 접속해 사용하세요.
pause
