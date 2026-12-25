# 배포용 완성본 만들기 — make-bundle.bat에서 실행
#  인터넷이 되는 PC 한 대에서 실행하면, 내장 AI(llama.cpp + Gemma 4 E4B 모델)와 PP-OCRv5 모델까지 모두 들어 있는
#  압축 파일을 dist 폴더에 만든다. 받는 PC는 압축을 풀고 start.bat만 실행하면 된다(인터넷·추가 내려받기 불필요).
#
#  - 개인 서류가 섞여 나가지 않도록 '실행에 필요한 파일'만 골라 담는다(허용 목록). 폴더에 둔 탑승권·영수증 등은 담기지 않음
#  - 모델 파일은 이미 압축된 형태라 다시 압축하지 않고 그대로 담는다(시간 절약)
#  - 모델은 4비트 양자화(Q4_K_M 우선)로 담는다. 옵션은 get-llm.bat과 같다 (예: make-bundle.bat -Quant Q8_0). 여러 PC에 나눠 줄 것이므로 GPU 종류와 상관없는 vulkan 빌드가 기본
param(
  [ValidateSet('vulkan', 'cpu', 'cuda')][string]$Build = 'vulkan',
  [string]$Quant = '4bit',
  [string]$Repo = 'ggml-org/gemma-4-E4B-it-GGUF',
  [string]$HfBase = 'https://huggingface.co',
  [string]$LlamaZip = '',
  [switch]$WithAdmin   # 관리자 페이지(admin.html)도 담기. 기본은 제외 → 일반 PC에서는 기준자료를 고칠 수 없음
)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..')).TrimEnd('\')

# 1) 내장 AI·모델 준비 (이미 받아 둔 것은 건너뜀)
$getArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $root 'llm\get-llm.ps1'), '-Build', $Build, '-Quant', $Quant, '-HfBase', $HfBase)
if ($PSBoundParameters.ContainsKey('Repo')) { $getArgs += @('-Repo', $Repo) }   # 주지 않으면 get-llm이 공식→대체 저장소 순으로 찾음
if ($LlamaZip) { $getArgs += @('-LlamaZip', $LlamaZip) }
& powershell @getArgs
if ($LASTEXITCODE -ne 0) { throw '내장 AI를 준비하지 못해 완성본을 만들 수 없습니다. 위 오류를 확인하세요.' }

$models = @(Get-ChildItem (Join-Path $root 'llm\models') -Filter '*.gguf' -ErrorAction SilentlyContinue)
if (-not (Test-Path (Join-Path $root 'llm\bin\llama-server.exe')) -or -not ($models | Where-Object { $_.Name -notmatch '(?i)^mmproj' })) {
  throw 'llm\bin\llama-server.exe 또는 llm\models\*.gguf 가 없습니다.'
}
if (-not (Test-Path (Join-Path $root 'lib\paddleocr\korean_PP-OCRv5_mobile_rec.onnx'))) {
  Write-Host '[주의] PP-OCRv5 한국어 모델이 없어 완성본에서 PP-OCRv5 보완 인식은 쓸 수 없습니다.' -ForegroundColor Yellow
}

# 2) 담을 파일 (허용 목록)
$files = New-Object System.Collections.Generic.List[string]
foreach ($f in @('index.html', 'README.md', 'start.bat', 'get-llm.bat', 'get-ocr-model.bat', 'serve.ps1', 'serve.py', 'web.config')) {
  if (Test-Path (Join-Path $root $f)) { $files.Add($f) }
}
foreach ($d in @('css', 'js', 'lib', 'tools', 'llm\bin', 'llm\models')) {
  Get-ChildItem (Join-Path $root $d) -Recurse -File | Where-Object { $_.Extension -ne '.part' -and $_.Name -ne 'admin-app.js' } | ForEach-Object { $files.Add($_.FullName.Substring($root.Length + 1)) }
}
# 관리자 페이지는 -WithAdmin 을 줄 때만
if ($WithAdmin) { foreach ($f in @('admin.html', 'js\admin-app.js')) { $files.Add($f) } }
if (-not (Test-Path (Join-Path $root 'rules\rules-data.json'))) { Write-Host '[주의] rules\rules-data.json 이 없습니다. 관리자 페이지에서 배포 파일을 만들어 rules 폴더에 넣어야 받는 PC에서 검증 기준자료를 쓸 수 있습니다.' -ForegroundColor Yellow }
# [증빙서류 검증] 기준자료(여비규정·100문100답·운임표)를 rules 폴더에 넣어 두었으면 함께 담음
foreach ($f in @('rules\rules-data.json', 'rules\README.txt')) { if (Test-Path (Join-Path $root $f)) { $files.Add($f) } }
Get-ChildItem (Join-Path $root 'llm') -Filter '*.ps1' -File | ForEach-Object { $files.Add('llm\' + $_.Name) }

# 3) 압축 (모델·이미 압축된 파일은 저장만, 나머지는 압축). 4GB가 넘는 파일도 담을 수 있는 ZIP64 형식
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$distDir = Join-Path $root 'dist'
New-Item -ItemType Directory -Force -Path $distDir | Out-Null
$zipPath = Join-Path $distDir ("출장증빙서류취합_내장AI포함_{0}.zip" -f (Get-Date -Format 'yyyyMMdd'))
if (Test-Path $zipPath) { Remove-Item -Force $zipPath }
$top = 'business-trip-documents'   # 압축을 풀면 생기는 폴더 이름 (영문: 한글 이름은 압축 프로그램에 따라 깨질 수 있음)
$store = '(?i)\.(gguf|onnx|wasm|gz|zip|png|jpg|pdf|dll|exe)$'
$total = ($files | ForEach-Object { (Get-Item (Join-Path $root $_)).Length } | Measure-Object -Sum).Sum
Write-Host ("[묶음] 파일 {0}개, {1:N1}GB를 압축합니다: {2}" -f $files.Count, ($total / 1GB), $zipPath)
$fs = [IO.File]::Open($zipPath, 'CreateNew')
$zip = New-Object IO.Compression.ZipArchive($fs, [IO.Compression.ZipArchiveMode]::Create)
try {
  $done = 0
  foreach ($rel in $files) {
    $level = if ($rel -match $store) { [IO.Compression.CompressionLevel]::NoCompression } else { [IO.Compression.CompressionLevel]::Optimal }
    $entry = $zip.CreateEntry(($top + '/' + $rel.Replace('\', '/')), $level)
    $src = [IO.File]::OpenRead((Join-Path $root $rel))
    $dst = $entry.Open()
    try { $src.CopyTo($dst, 4MB) } finally { $dst.Dispose(); $src.Dispose() }
    $done += (Get-Item (Join-Path $root $rel)).Length
    if ((Get-Item (Join-Path $root $rel)).Length -gt 100MB) { Write-Host ("  {0} ({1:N0}%)" -f $rel, ($done * 100 / $total)) }
  }
} finally { $zip.Dispose(); $fs.Dispose() }

$size = (Get-Item $zipPath).Length
Write-Host ''
Write-Host ("완성본을 만들었습니다: {0} ({1:N1}GB)" -f $zipPath, ($size / 1GB)) -ForegroundColor Green
Write-Host '나눠 받는 PC: 압축을 풀고 business-trip-documents 폴더의 start.bat을 실행하면 내장 AI가 바로 켜집니다.'
Write-Host '압축이 크므로 공유 드라이브·USB로 전달하세요. Windows 기본 압축 풀기가 오래 걸리거나 실패하면 7-Zip으로 푸세요.'
