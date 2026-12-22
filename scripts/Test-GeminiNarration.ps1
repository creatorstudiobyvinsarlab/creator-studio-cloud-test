param(
    [string]$FFmpegBin = 'C:\ffmpeg\ffmpeg-9.1-essentials_build\bin',
    [switch]$Play
)
$ErrorActionPreference = 'Stop'
$previousPath = $env:Path
$key = $null
try {
    if (Test-Path -LiteralPath $FFmpegBin -PathType Container) {
        $env:Path = "$FFmpegBin;$previousPath"
    }
    foreach ($tool in 'node', 'ffmpeg', 'ffprobe') {
        Get-Command $tool -CommandType Application -ErrorAction Stop | Out-Null
    }
    & node --no-warnings -e "require('node:sqlite')"
    if ($LASTEXITCODE) { throw 'Studio requires a Node version with node:sqlite.' }
    $key = Read-Host 'Gemini API key from your intended Google AI Studio project' -AsSecureString
    if ($key.Length -eq 0) { throw 'No key entered.' }
    $outputFolder = Join-Path (Split-Path -Parent $PSScriptRoot) 'output'
    [void][IO.Directory]::CreateDirectory($outputFolder)
    $mp4 = Join-Path $outputFolder ("gemini-narration-{0}.mp4" -f [guid]::NewGuid())
    [System.Net.NetworkCredential]::new('', $key).Password |
        & node --no-warnings (Join-Path $PSScriptRoot 'test-live-gemini.mjs') $mp4
    if ($LASTEXITCODE) { throw 'Narration verification failed. See the error above.' }
    if ($Play) { Invoke-Item -LiteralPath $mp4 }
} finally {
    if ($null -ne $key) { $key.Dispose() }
    $env:Path = $previousPath
}
