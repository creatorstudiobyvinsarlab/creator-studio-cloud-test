param(
    [string]$OutputDirectory = (Join-Path ([System.IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
)

$ErrorActionPreference = 'Stop'

function Invoke-FFmpeg([string[]]$Arguments) {
    & ffmpeg -nostdin -hide_banner -loglevel error -n @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "FFmpeg failed with exit code $LASTEXITCODE."
    }
}

New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null
Push-Location -LiteralPath $OutputDirectory
try {
    Invoke-FFmpeg @('-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=60:duration=4', '-c:v', 'libx264', '-preset', 'fast', '-an', 'source-60fps.mp4')
    Invoke-FFmpeg @('-f', 'lavfi', '-i', 'smptebars=size=640x480:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-c:v', 'libx264', '-preset', 'fast', '-c:a', 'aac', 'source-30fps.mp4')
    Invoke-FFmpeg @('-f', 'lavfi', '-i', 'sine=frequency=440:duration=3.5', '-c:a', 'pcm_s16le', 'narration-fixture.wav')

    $normalize = 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p'
    Invoke-FFmpeg @('-ss', '0.7', '-i', 'source-60fps.mp4', '-t', '2', '-map', '0:v:0', '-vf', $normalize, '-c:v', 'libx264', '-preset', 'fast', '-video_track_timescale', '30000', '-an', 'slice-1.mp4')
    Invoke-FFmpeg @('-ss', '1.1', '-i', 'source-30fps.mp4', '-t', '2', '-map', '0:v:0', '-vf', $normalize, '-c:v', 'libx264', '-preset', 'fast', '-video_track_timescale', '30000', '-an', 'slice-2.mp4')

    @("file 'slice-1.mp4'", "file 'slice-2.mp4'") | Set-Content -Encoding ascii -Path sequence.txt
    Invoke-FFmpeg @('-f', 'concat', '-safe', '1', '-i', 'sequence.txt', '-i', 'narration-fixture.wav', '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', 'apad', '-c:a', 'aac', '-ar', '48000', '-shortest', '-movflags', '+faststart', 'final.mp4')

    $probeJson = & ffprobe -v error -show_streams -show_format -of json final.mp4
    if ($LASTEXITCODE -ne 0) {
        throw 'Could not inspect the final export.'
    }
    $probe = ($probeJson -join "`n") | ConvertFrom-Json
    $video = @($probe.streams | Where-Object codec_type -eq 'video')
    $audio = @($probe.streams | Where-Object codec_type -eq 'audio')
    if ($video.Count -ne 1 -or $audio.Count -ne 1 -or
        $video[0].codec_name -ne 'h264' -or $audio[0].codec_name -ne 'aac' -or
        $video[0].width -ne 1920 -or $video[0].height -ne 1080 -or
        $video[0].avg_frame_rate -ne '30/1' -or $video[0].nb_frames -ne 120 -or
        [math]::Abs([double]$probe.format.duration - 4) -gt 0.05 -or
        [math]::Abs([double]$audio[0].duration - 4) -gt 0.05) {
        throw 'The export did not match the expected 4-second 1080p/30 H.264/AAC profile.'
    }

    Invoke-FFmpeg @('-xerror', '-i', 'final.mp4', '-f', 'null', '-')
    Write-Output "Verified 120 video frames and a 4-second audio track. Export: $((Resolve-Path -LiteralPath final.mp4).Path)"
}
finally {
    Pop-Location
}
