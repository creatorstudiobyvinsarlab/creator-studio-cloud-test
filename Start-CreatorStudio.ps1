param(
    [switch]$Gemini,
    [string]$NodePath,
    [string]$FFmpegBin,
    [string]$GoogleCredentialsPath
)

$ErrorActionPreference = 'Stop'

if (-not $FFmpegBin) {
    $FFmpegBin = 'C:\ffmpeg\ffmpeg-9.1-essentials_build\bin'
}
if (-not (Test-Path -LiteralPath $FFmpegBin -PathType Container)) {
    throw "FFmpeg folder '$FFmpegBin' was not found. Pass -FFmpegBin with the folder containing ffmpeg.exe and ffprobe.exe."
}
$FFmpegBin = (Get-Item -LiteralPath $FFmpegBin).FullName
foreach ($name in @('ffmpeg.exe', 'ffprobe.exe')) {
    $executable = Join-Path $FFmpegBin $name
    if (-not (Test-Path -LiteralPath $executable -PathType Leaf)) {
        throw "$name was not found in '$FFmpegBin'. Pass -FFmpegBin with the folder containing both tools."
    }
    & $executable -version | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "$name could not start from '$FFmpegBin'."
    }
}

if (-not $NodePath) {
    $candidates = @(Get-Command node.exe -All -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
    try {
        $candidates += @(Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction Stop |
            Sort-Object Version -Descending |
            ForEach-Object { Join-Path $_.InstallLocation 'dependencies\node\bin\node.exe' })
    } catch {
        # Windows can restrict package discovery. The installed runtime is also checked directly below.
    }
    $candidates += 'C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe'
    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
        try {
            & $candidate --no-warnings -e "require('node:sqlite')" 2>$null
            if ($LASTEXITCODE -eq 0) {
                $NodePath = $candidate
                break
            }
        } catch {
            continue
        }
    }
}
if (-not $NodePath -or -not (Test-Path -LiteralPath $NodePath -PathType Leaf)) {
    throw 'Node.js with built-in SQLite was not found. Pass -NodePath with the path to a compatible node.exe.'
}
$NodePath = (Get-Item -LiteralPath $NodePath).FullName

$previousPath = $env:Path
$previousGeminiKey = $env:GEMINI_API_KEY
$previousGoogleId = $env:GOOGLE_CLIENT_ID
$previousGoogleSecret = $env:GOOGLE_CLIENT_SECRET
Push-Location -LiteralPath $PSScriptRoot
try {
    if ($GoogleCredentialsPath) {
        try {
            $google = (Get-Content -Raw -LiteralPath $GoogleCredentialsPath -ErrorAction Stop | ConvertFrom-Json).web
        } catch {
            throw 'Could not read the Google OAuth credentials file. Choose a valid Web application JSON file.'
        }
        $env:GOOGLE_CLIENT_ID = $google.client_id
        $env:GOOGLE_CLIENT_SECRET = $google.client_secret
    }
    if ($env:GOOGLE_CLIENT_ID -notmatch '^[a-zA-Z0-9-]+\.apps\.googleusercontent\.com$' -or
        [string]::IsNullOrWhiteSpace($env:GOOGLE_CLIENT_SECRET)) {
        throw 'Pass -GoogleCredentialsPath with the downloaded Google Web application OAuth JSON file, or configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.'
    }
    if ($Gemini -and [string]::IsNullOrWhiteSpace($env:GEMINI_API_KEY)) {
        $secret = Read-Host 'Gemini API key' -AsSecureString
        $env:GEMINI_API_KEY = [System.Net.NetworkCredential]::new('', $secret).Password.Trim()
        if (-not $env:GEMINI_API_KEY) { throw 'No Gemini API key was entered.' }
    }
    $env:Path = "$FFmpegBin;$previousPath"
    & $NodePath (Join-Path $PSScriptRoot 'studio\server.mjs')
    if ($LASTEXITCODE -ne 0) {
        throw "Creator Studio stopped with exit code $LASTEXITCODE."
    }
} finally {
    $env:Path = $previousPath
    $env:GEMINI_API_KEY = $previousGeminiKey
    $env:GOOGLE_CLIENT_ID = $previousGoogleId
    $env:GOOGLE_CLIENT_SECRET = $previousGoogleSecret
    Pop-Location
}
