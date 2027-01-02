# Downloads the offline voice engine and model into the app, then you run: npm run dist
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$dir = Join-Path $PSScriptRoot 'app\resources\speech'
$tmp = Join-Path $env:TEMP 'whisper-get'
New-Item -ItemType Directory -Force "$dir\models", $tmp | Out-Null
Write-Host 'Downloading the voice engine (whisper.cpp v1.9.1)...'
Invoke-WebRequest 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.9.1/whisper-bin-x64.zip' -OutFile "$tmp\w.zip"
Expand-Archive "$tmp\w.zip" "$tmp\w" -Force
$exe = Get-ChildItem "$tmp\w" -Recurse -Filter whisper-server.exe | Select-Object -First 1
if (-not $exe) { throw 'whisper-server.exe was not in the download.' }
Copy-Item $exe.FullName $dir -Force
Copy-Item (Join-Path $exe.DirectoryName '*.dll') $dir -Force
Write-Host 'Downloading the speech model (about 57 MB)...'
Invoke-WebRequest 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base-q5_1.bin' -OutFile "$dir\models\ggml-base-q5_1.bin"
Write-Host 'Done. Now run: npm run dist'
