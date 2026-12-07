# 내장 AI(llama.cpp llama-server) 실행 — start.bat에서 웹서버와 같은 창에서 함께 실행
#  - llm\bin\llama-server.exe 와 llm\models\*.gguf 가 있을 때만 켠다 (없으면 조용히 끝남 → 페이지는 AI 없이 동작)
#  - 이 PC에서만 접속 가능(127.0.0.1). 창을 닫으면 함께 꺼진다.
#  - 상태를 llm\runtime.json 에 기록 → 페이지가 읽고 자동으로 연결 (loading → ready | failed)
#  - GPU 메모리가 모자라 시작에 실패하면 CPU로 다시 시도한다
#  - 추가 옵션은 llm\options.txt 한 줄에 적으면 그대로 붙는다 (예: -c 32768 또는 -ngl 20)
#  - 실행할 때마다 임의 API 키를 만들어 걸어 둔다 → 브라우저에서 연 다른 웹사이트는 이 AI를 쓸 수 없고,
#    키는 runtime.json(이 페이지와 같은 주소에서만 읽힘)으로 페이지에만 전달된다
param([int]$Port = 8081, [int]$Ctx = 16384)

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$server = Join-Path $here 'bin\llama-server.exe'
$rtFile = Join-Path $here 'runtime.json'
$log = Join-Path $here 'server.log'
Remove-Item $rtFile -ErrorAction SilentlyContinue

$ggufs = @(Get-ChildItem (Join-Path $here 'models') -Filter '*.gguf' -ErrorAction SilentlyContinue)
# 모델이 여러 개면 4비트 양자화(Q4_K_M 등)를 먼저 쓴다
$model = $ggufs | Where-Object { $_.Name -notmatch '(?i)^mmproj' } | Sort-Object @{ Expression = { if ($_.Name -match '(?i)[-_.]I?Q4_') { 0 } else { 1 } } }, Name | Select-Object -First 1
$proj = $ggufs | Where-Object { $_.Name -match '(?i)^mmproj' } | Select-Object -First 1
if (-not (Test-Path $server) -or -not $model) { exit 0 }   # 내장 AI 미설치

# 모델 이름: 파일 이름에서 (gemma-4-E4B-it-Q4_K_M.gguf → gemma-4-e4b-it-q4_k_m)
$alias = ($model.BaseName -replace '-0+1-of-\d+$', '').ToLower()

# API 키: 이미 켜져 있는 내장 AI를 다시 쓸 때를 위해 llm\session.key 에도 둔다
$keyFile = Join-Path $here 'session.key'
function New-Key { $b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') }) }
$key = ''

function Write-Runtime($status, $msg) {
  $o = [ordered]@{ status = $status; baseUrl = "http://localhost:$Port/v1"; model = $alias; apiKey = $key; vision = [bool]$proj; message = $msg; time = (Get-Date).ToString('s') }
  [IO.File]::WriteAllText($rtFile, ($o | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
}
function Test-Health { try { (Invoke-WebRequest "http://127.0.0.1:$Port/health" -UseBasicParsing -TimeoutSec 3 -Headers @{ Authorization = "Bearer $key" }).StatusCode -eq 200 } catch { $false } }

# 이미 켜져 있는 내장 AI(다른 창)가 있으면 그대로 사용
if (Test-Path $keyFile) { $key = (Get-Content $keyFile -Raw).Trim() }
if (Test-Health) { Write-Runtime 'ready' '이미 실행 중인 내장 AI에 연결'; Write-Host "[AI] 이미 실행 중인 내장 AI를 사용합니다 (포트 $Port)"; exit 0 }
$key = New-Key
[IO.File]::WriteAllText($keyFile, $key)

$extra = @()
$optFile = Join-Path $here 'options.txt'
if (Test-Path $optFile) { $extra = @((Get-Content $optFile -Raw).Trim() -split '\s+' | Where-Object { $_ }) }

function Start-Llm([string[]]$gpuArgs) {
  $a = @('-m', "`"$($model.FullName)`"", '--alias', $alias, '--host', '127.0.0.1', '--port', "$Port",
            '-c', "$Ctx", '-np', '1', '--jinja', '--api-key', $key) + $gpuArgs + $extra
  if ($proj) { $a += @('--mmproj', "`"$($proj.FullName)`"") }
  # -NoNewWindow: 같은 콘솔에 붙어 있으므로 start.bat 창을 닫으면 함께 종료됨
  Start-Process -FilePath $server -ArgumentList $a -NoNewWindow -PassThru `
    -RedirectStandardOutput "$log.out" -RedirectStandardError $log
}

Write-Runtime 'loading' 'AI 모델을 불러오는 중'
Write-Host "[AI] 내장 AI($($model.Name))를 불러오는 중입니다… 처음에는 1~2분 걸릴 수 있습니다."
$tries = @(@{ name = 'GPU'; args = @() }, @{ name = 'CPU'; args = @('-ngl', '0') })
if ($extra -contains '-ngl' -or $extra -contains '--n-gpu-layers') { $tries = @($tries[0]) }   # GPU 설정을 직접 정했으면 그대로
foreach ($t in $tries) {
  $p = Start-Llm $t.args
  $ok = $false
  for ($i = 0; $i -lt 600; $i++) {        # 최대 5분 대기
    Start-Sleep -Milliseconds 500
    if ($p.HasExited) { break }
    if (Test-Health) { $ok = $true; break }
  }
  if ($ok) {
    Write-Runtime 'ready' "실행 중 ($($t.name))"
    Write-Host "[AI] 내장 AI 준비 완료 ($($t.name), http://localhost:$Port). 페이지가 자동으로 연결합니다." -ForegroundColor Green
    $p.WaitForExit()
    Write-Runtime 'failed' "AI 서버가 종료되었습니다 (코드 $($p.ExitCode)). llm\server.log 를 확인하세요."
    Write-Host "[AI] 내장 AI가 종료되었습니다. 자세한 내용: $log" -ForegroundColor Yellow
    exit 0
  }
  if (-not $p.HasExited) { try { $p.Kill() } catch { } }
  Write-Host "[AI] $($t.name)로 시작하지 못했습니다." -ForegroundColor Yellow
}
Write-Runtime 'failed' 'AI 서버를 시작하지 못했습니다. llm\server.log 를 확인하세요.'
Write-Host "[AI] 내장 AI를 시작하지 못했습니다. 페이지는 AI 없이 동작합니다. 자세한 내용: $log" -ForegroundColor Yellow
