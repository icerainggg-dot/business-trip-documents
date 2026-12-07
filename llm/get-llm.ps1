# 내장 AI(로컬 LLM) 내려받기 — get-llm.bat에서 실행
# Ollama를 설치하지 않고 이 폴더 안에서 AI를 돌리기 위해 두 가지를 내려받는다. (한 번만, 이후에는 인터넷 없이 동작)
#   1) llama.cpp 실행 파일(llama-server.exe) → llm\bin\      (설치 없음, 관리자 권한 불필요)
#   2) Gemma 4 E4B 모델(GGUF) + 이미지 인식 모듈(mmproj) → llm\models\
#   3) 보완 글자 인식용 PP-OCRv5 한국어 모델(약 13MB) → lib\paddleocr\  (tools\get-ocr-model.ps1, SHA-256 확인)
# 이미 받아 둔 파일은 건너뛴다. 공유 드라이브 등에서 llm\bin, llm\models 폴더를 복사해 와도 된다.
#
# 옵션 (get-llm.bat 뒤에 붙여도 됨)
#   -Build vulkan|cpu|cuda   GPU 종류. vulkan(기본)은 NVIDIA·AMD·Intel 그래픽 모두에서 동작하고, GPU가 없으면 CPU로 돈다
#   -Quant 4bit              모델 양자화. 4bit(기본): 4비트 양자화 모델을 받는다 — Q4_K_M을 먼저 찾고, 없으면
#                            Q4_K_S → Q4_0 → IQ4_XS → IQ4_NL → Q4_1 순 (Ollama gemma4:e4b 기본도 Q4_K_M)
#                            Q8_0 등 파일 이름의 양자화 표기를 직접 줄 수도 있음 (더 정확, 약 2배 크기)
#   -Repo  ggml-org/gemma-4-E4B-it-GGUF   Hugging Face 저장소 (다른 모델로 바꿀 때)
#                            지정하지 않으면 ggml-org(llama.cpp 공식)에서 찾고, 4비트 파일이 없으면
#                            unsloth → bartowski 저장소의 Gemma 4 E4B 4비트 파일을 찾는다
#   -HfBase https://huggingface.co        사내 미러 주소 (Hugging Face가 막힌 경우)
#   -LlamaZip <zip 경로 또는 URL>          llama.cpp zip을 직접 지정 (GitHub가 막힌 경우)
#   -Force                    이미 있어도 다시 받기
param(
  [ValidateSet('vulkan', 'cpu', 'cuda')][string]$Build = 'vulkan',
  [string]$Quant = '4bit',
  [string]$Repo = 'ggml-org/gemma-4-E4B-it-GGUF',
  [string]$HfBase = 'https://huggingface.co',
  [string]$LlamaZip = '',
  [switch]$Force,
  [switch]$FromStart   # start.bat(auto-llm.ps1)에서 부를 때: 끝 안내만 다름
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest 진행 표시가 다운로드를 몇 배 느리게 만듦
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
try { [Net.WebRequest]::DefaultWebProxy.Credentials = [Net.CredentialCache]::DefaultNetworkCredentials } catch { }

$here = $PSScriptRoot
$binDir = Join-Path $here 'bin'
$modelDir = Join-Path $here 'models'
$tmpDir = Join-Path $here 'download'
New-Item -ItemType Directory -Force -Path $binDir, $modelDir, $tmpDir | Out-Null
$HfBase = $HfBase.TrimEnd('/')
$ua = @{ 'User-Agent' = 'business-trip-documents-setup' }

function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function SizeTxt([long]$n) { if ($n -ge 1GB) { '{0:N1}GB' -f ($n / 1GB) } else { '{0:N0}MB' -f ($n / 1MB) } }

# 큰 파일 내려받기: curl.exe(이어받기 가능) → BITS(시스템 프록시 사용) → Invoke-WebRequest 순으로 시도
function Get-File([string]$url, [string]$out) {
  $part = "$out.part"
  $curl = Get-Command curl.exe -ErrorAction SilentlyContinue
  if ($curl) {
    & $curl.Source -L --fail --retry 5 --retry-delay 3 -C - -o $part -A $ua['User-Agent'] $url
    if ($LASTEXITCODE -eq 0) { Move-Item -Force $part $out; return }
    Say "  curl 다운로드 실패(코드 $LASTEXITCODE) → 다른 방법으로 다시 시도합니다" 'Yellow'
  }
  try {
    Import-Module BitsTransfer -ErrorAction Stop
    if (Test-Path $part) { Remove-Item -Force $part }
    Start-BitsTransfer -Source $url -Destination $part -DisplayName (Split-Path $out -Leaf) -ErrorAction Stop
    Move-Item -Force $part $out; return
  } catch { Say "  BITS 다운로드 실패: $($_.Exception.Message) → 마지막 방법으로 시도합니다" 'Yellow' }
  Invoke-WebRequest -Uri $url -OutFile $part -UseBasicParsing -Headers $ua
  Move-Item -Force $part $out
}

# ───────────── 1) llama.cpp 실행 파일 ─────────────
$server = Join-Path $binDir 'llama-server.exe'
if ((Test-Path $server) -and -not $Force) {
  Say "[1/3] llama.cpp: 이미 있습니다 ($server)" 'Green'
} else {
  Say "[1/3] llama.cpp 실행 파일($Build)을 내려받습니다"
  $zips = @()
  if ($LlamaZip) {
    if ($LlamaZip -match '^https?://') { $z = Join-Path $tmpDir (Split-Path $LlamaZip -Leaf); Get-File $LlamaZip $z; $zips += $z }
    else { $zips += (Resolve-Path $LlamaZip).Path }
  } else {
    $rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/ggml-org/llama.cpp/releases/latest' -Headers $ua -UseBasicParsing
    $assets = @($rel.assets | Where-Object { $_.name -match '(?i)win' -and $_.name -match '(?i)x64' -and $_.name -match '(?i)\.zip$' -and $_.name -notmatch '(?i)arm64' })
    $main = @($assets | Where-Object { $_.name -match "(?i)\b$Build\b" -and $_.name -notmatch '(?i)cudart' } | Sort-Object name -Descending)
    if (-not $main.Count) {
      Say "  최신 릴리스($($rel.tag_name))에서 Windows $Build 파일을 찾지 못했습니다. 있는 파일:" 'Red'
      $assets | ForEach-Object { Say "    $($_.name)" }
      throw "https://github.com/ggml-org/llama.cpp/releases 에서 zip을 직접 받은 뒤 -LlamaZip 경로 로 지정하세요."
    }
    $pick = @($main[0])
    if ($Build -eq 'cuda') {
      # CUDA 빌드는 같은 CUDA 버전의 런타임(cudart) zip이 따로 있음
      $ver = [regex]::Match($main[0].name, '(?i)cuda-?([\d.]+)').Groups[1].Value
      $pick += @($assets | Where-Object { $_.name -match '(?i)cudart' -and $_.name -match [regex]::Escape($ver) } | Select-Object -First 1)
    }
    foreach ($a in $pick) {
      Say "  $($rel.tag_name) · $($a.name) ($(SizeTxt $a.size))"
      $z = Join-Path $tmpDir $a.name
      Get-File $a.browser_download_url $z
      $zips += $z
    }
  }
  if ($Force) { Get-ChildItem $binDir | Remove-Item -Recurse -Force }
  foreach ($z in $zips) { Expand-Archive -Path $z -DestinationPath $binDir -Force }
  # zip 안에 하위 폴더가 있으면 위로 끌어올림
  $found = Get-ChildItem $binDir -Recurse -Filter 'llama-server.exe' | Select-Object -First 1
  if (-not $found) { throw 'zip 안에서 llama-server.exe를 찾지 못했습니다.' }
  if ($found.DirectoryName -ne $binDir) {
    Get-ChildItem $found.DirectoryName | Move-Item -Destination $binDir -Force
  }
  Say "  완료: $server" 'Green'
}

# ───────────── 2) 모델 + 이미지 인식 모듈 ─────────────
$have = @(Get-ChildItem $modelDir -Filter '*.gguf' -ErrorAction SilentlyContinue)
# 양자화 후보: '4bit'(기본)이면 4비트 형식을 순서대로, 아니면 준 값 하나
$quants = if ($Quant -eq '4bit') { @('Q4_K_M', 'Q4_K_S', 'Q4_0', 'IQ4_XS', 'IQ4_NL', 'Q4_1') } else { @($Quant) }
# 파일 이름 끝의 양자화 표기로 고른다 (Q4_0이 Q4_0_4_4 같은 ARM 전용 형식과 섞이지 않게). 나뉜 파일(-00001-of-00002)은 모두
function Find-Quant($files, $q) {
  $re = '(?i)[-_.]' + [regex]::Escape($q) + '(-\d{5}-of-\d{5})?\.gguf$'
  $m = @($files | Where-Object { $_ -notmatch '(?i)mmproj' -and $_ -match $re })
  if (-not $m.Count) { return @() }
  # 같은 양자화가 여러 이름으로 있으면(예: unsloth의 UD-Q4_K_M) 일반 이름을 먼저
  $plain = @($m | Where-Object { $_ -notmatch '(?i)(^|[-_/])UD-' })
  if ($plain.Count) { $m = $plain }
  $first = @($m | Sort-Object { $_.Length }, { $_ })[0] -replace '-\d{5}-of-\d{5}\.gguf$', ''
  return @($m | Where-Object { $_ -eq $first -or $_ -like ($first + '-*-of-*.gguf') -or ($_ -replace '\.gguf$', '') -eq $first } | Sort-Object)
}
$isWanted = { param($name) $quants | Where-Object { $name -match ('(?i)[-_.]' + [regex]::Escape($_) + '(-\d{5}-of-\d{5})?\.gguf$') } }
$haveModel = @($have | Where-Object { $_.Name -notmatch '(?i)^mmproj' -and (& $isWanted $_.Name) })
$haveProj = $have | Where-Object { $_.Name -match '(?i)^mmproj' }
if ($haveModel.Count -and $haveProj -and -not $Force) {
  Say "[2/3] 모델: 이미 있습니다 ($($haveModel[0].Name), $($haveProj[0].Name))" 'Green'
} else {
  # 저장소: -Repo를 주지 않았으면 공식 저장소에서 찾고, 4비트 파일이 없으면 다른 잘 알려진 변환 저장소에서 찾는다
  $repos = if ($PSBoundParameters.ContainsKey('Repo')) { @($Repo) } else { @($Repo, 'unsloth/gemma-4-E4B-it-GGUF', 'bartowski/google_gemma-4-E4B-it-GGUF') }
  $model = @(); $proj = $null; $tried = @()
  foreach ($r in $repos) {
    try { $info = Invoke-RestMethod -Uri "$HfBase/api/models/$r" -Headers $ua -UseBasicParsing }
    catch { $tried += "$r (열 수 없음)"; continue }
    $files = @($info.siblings | ForEach-Object { $_.rfilename } | Where-Object { $_ -match '(?i)\.gguf$' })
    foreach ($q in $quants) { $model = @(Find-Quant $files $q); if ($model.Count) { $Quant = $q; break } }
    if (-not $model.Count) { $tried += "$r (있는 파일: $((($files | ForEach-Object { Split-Path $_ -Leaf }) -join ', ')))"; continue }
    $projs = @($files | Where-Object { $_ -match '(?i)mmproj' })
    $proj = @($projs | Where-Object { $_ -match '(?i)f16' }) + @($projs | Where-Object { $_ -match '(?i)q8_0' }) + $projs | Select-Object -First 1
    $Repo = $r
    break
  }
  if (-not $model.Count) {
    Say "  $($quants -join '/') 모델 파일을 찾지 못했습니다:" 'Red'
    $tried | ForEach-Object { Say "    $_" }
    throw "-Quant 값을 위 목록에 있는 양자화 표기(예: Q4_K_M)로, 또는 -Repo 를 다른 저장소로 바꿔 다시 실행하세요."
  }
  Say "[2/3] 모델을 내려받습니다: $Repo · $Quant$(if ($Quant -match '^I?Q4') { ' (4비트 양자화)' })"
  # 다른 양자화로 받아 둔 모델이 있으면 치운다 (실행할 때 어느 것을 쓸지 헷갈리지 않게)
  $old = @($have | Where-Object { $_.Name -notmatch '(?i)^mmproj' -and ($model | ForEach-Object { Split-Path $_ -Leaf }) -notcontains $_.Name })
  if ($old.Count) { Say "  다른 양자화 모델은 지웁니다: $(($old | ForEach-Object Name) -join ', ')"; $old | Remove-Item -Force }
  if (-not $proj) { Say '  이 저장소에는 이미지 인식 모듈(mmproj)이 없습니다 → AI는 글자만 읽습니다.' 'Yellow' }
  # 이미지 인식 모듈도 모델과 같은 저장소의 것만 남긴다
  $oldProj = @($have | Where-Object { $_.Name -match '(?i)^mmproj' -and (-not $proj -or $_.Name -ne (Split-Path $proj -Leaf)) })
  if ($oldProj.Count) { $oldProj | Remove-Item -Force }
  if ($Force) { $have | Remove-Item -Force -ErrorAction SilentlyContinue }
  foreach ($f in @($model) + @($proj | Where-Object { $_ })) {
    $out = Join-Path $modelDir (Split-Path $f -Leaf)
    if ((Test-Path $out) -and -not $Force) { Say "  이미 있음: $(Split-Path $f -Leaf)"; continue }
    Say "  $f 내려받는 중… (수 GB라 오래 걸릴 수 있습니다. 끊기면 다시 실행하면 이어 받습니다)"
    Get-File "$HfBase/$Repo/resolve/main/$f" $out
    Say "  완료: $(Split-Path $f -Leaf) ($(SizeTxt (Get-Item $out).Length))" 'Green'
  }
}

# ───────────── 3) PP-OCRv5 한국어 모델 (AI 판독 보완용 글자 인식) ─────────────
Say '[3/3] PP-OCRv5 한국어 글자 인식 모델 (AI 판독 보완용)'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here '..\tools\get-ocr-model.ps1')
if ($LASTEXITCODE -ne 0) { Say '  PP-OCRv5 모델은 받지 못했습니다. AI와 Tesseract만으로도 동작합니다. 나중에 get-ocr-model.bat으로 받을 수 있습니다.' 'Yellow' }

Remove-Item -Recurse -Force $tmpDir -ErrorAction SilentlyContinue
Say ''
if ($FromStart) { Say '[AI] 내려받기가 끝났습니다. 곧 AI가 켜집니다.' 'Green' }
else { Say '내장 AI 준비가 끝났습니다. 이제 start.bat을 실행하면 AI가 함께 켜집니다.' 'Green' }
