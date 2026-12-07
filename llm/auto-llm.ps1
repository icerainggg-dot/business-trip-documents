# 내장 AI 자동 준비 — start.bat에서 같은 창에서 함께 실행
#  내장 AI가 아직 없으면(또는 지난번에 받다가 끊겼으면) 내려받은 뒤 바로 켠다.
#  내려받는 동안 페이지는 AI 없이 바로 쓸 수 있고, 상태는 llm\runtime.json 으로 페이지에 알린다.
param([int]$Port = 8081)

$here = $PSScriptRoot
$rtFile = Join-Path $here 'runtime.json'
function Write-Runtime($status, $msg) {
  $o = [ordered]@{ status = $status; baseUrl = "http://localhost:$Port/v1"; model = ''; apiKey = ''; vision = $false; message = $msg; time = (Get-Date).ToString('s') }
  [IO.File]::WriteAllText($rtFile, ($o | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
}

Write-Runtime 'downloading' '내장 AI를 내려받는 중입니다 (처음 한 번, 수 GB). 끝나면 AI가 자동으로 켜집니다.'
Write-Host '[AI] 내장 AI를 내려받습니다. 그동안 페이지는 AI 없이 바로 쓸 수 있습니다. 이 창을 닫으면 멈추고, 다음 실행 때 이어 받습니다.'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'get-llm.ps1') -FromStart
if ($LASTEXITCODE -ne 0) {
  # 실패가 계속되는 환경(회사망 차단 등)에서 매번 몰래 다시 받지 않도록, 다음 실행 때 다시 묻게 한다
  # (모델은 llm\models\*.part 로 남아 있어 다시 받으면 이어 받음)
  Remove-Item -Recurse -Force (Join-Path $here 'download') -ErrorAction SilentlyContinue
  Write-Runtime 'failed' '내장 AI를 내려받지 못했습니다. get-llm.bat을 실행하면 자세한 오류를 볼 수 있습니다.'
  Write-Host '[AI] 내장 AI를 내려받지 못했습니다. 페이지는 AI 없이 동작합니다. get-llm.bat으로 다시 시도할 수 있습니다.' -ForegroundColor Yellow
  exit 1
}
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'run-llm.ps1') -Port $Port
