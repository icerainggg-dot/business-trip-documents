@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 배포용 완성본(내장 AI·모델 포함 압축 파일)을 dist 폴더에 만듭니다.
echo 인터넷이 되는 PC에서 한 번만 하면 됩니다. 모델을 아직 받지 않았다면 먼저 내려받습니다 (수 GB).
echo 폴더 안의 탑승권·영수증 같은 개인 서류는 담지 않고, 실행에 필요한 파일만 담습니다.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\make-bundle.ps1" %*
if not errorlevel 1 goto done
echo.
echo [오류] 완성본을 만들지 못했습니다. 위 메시지를 확인하세요.
:done
pause
