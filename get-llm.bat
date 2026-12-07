@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 내장 AI(llama.cpp + Gemma 4 E4B 모델)를 llm 폴더에 내려받습니다. 한 번만 하면 됩니다.
echo 모델이 수 GB라 인터넷 속도에 따라 오래 걸릴 수 있습니다. 중간에 끊기면 다시 실행하면 이어 받습니다.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0llm\get-llm.ps1" %*
if not errorlevel 1 goto done
echo.
echo [오류] 내려받지 못했습니다. 위 메시지를 확인하세요. 회사망에서 막혀 있으면 README의 "내장 AI" 항목을 참고하세요.
:done
pause
