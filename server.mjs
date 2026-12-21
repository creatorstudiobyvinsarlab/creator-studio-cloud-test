import { openGoogleAuthTest } from './deployment/phase4-google/auth-test.mjs';
import { probeGemini } from './deployment/phase3-gemini/gemini-probe.mjs';
import { probeApplication } from './deployment/phase2-supabase/application-probe.mjs';
import { probeCloud } from './deployment/phase2-supabase/cloud-probe.mjs';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const execute = promisify(execFile);
const work = await mkdtemp(join(tmpdir(), 'creator-render-benchmark-'));
const result = { status: 'starting', stages: [], metric: 'Cloud runtime only' };
const timeoutMs = 600_000;
const limitBytes = 50_000_000;
let deadline;

async function run(name, command, args) {
  const started = performance.now();
  result.stage = name;
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw new Error('Benchmark deadline reached');
  const { stdout } = await execute(command, args, {
    cwd: work, timeout: remaining, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
  });
  result.stages.push({ name, seconds: Math.round((performance.now() - started) / 100) / 10 });
  return stdout;
}

const ffmpeg = (name, args) => run(name, 'ffmpeg', ['-nostdin', '-hide_banner', '-v', 'error', '-n', '-filter_threads', '1', '-filter_complex_threads', '1', ...args]);
const encode = ['-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-pix_fmt', 'yuv420p'];

async function benchmark() {
  result.status = 'running';
  deadline = Date.now() + timeoutMs;
  try {
    // Generate all fixtures on the host. No account, API key, or user media is needed.
    await ffmpeg('Generate source video A', ['-f', 'lavfi', '-i', 'testsrc2=size=960x540:rate=30', '-t', '10', ...encode, 'a.mp4']);
    await ffmpeg('Generate source video B', ['-f', 'lavfi', '-i', 'smptebars=size=640x480:rate=30', '-t', '10', ...encode, 'b.mp4']);
    await ffmpeg('Generate still image', ['-f', 'lavfi', '-i', 'color=c=teal:s=640x480', '-frames:v', '1', '-threads', '1', 'still.png']);
    await ffmpeg('Generate narration fixture', ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '30', 'narration.wav']);
    await ffmpeg('Generate soundtrack fixture', ['-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000', '-t', '30', 'music.wav']);
    const started = performance.now();
    const filter = 'scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30';
    for (const [name, input] of [['a', ['-i', 'a.mp4']], ['b', ['-i', 'b.mp4']], ['still', ['-loop', '1', '-framerate', '30', '-i', 'still.png']]]) {
      await ffmpeg(`Normalize ${name}`, [...input, '-t', '10', '-vf', filter, '-an', ...encode, '-video_track_timescale', '30000', `${name}-normalized.mp4`]);
    }
    await writeFile(join(work, 'sequence.txt'), ['a', 'b', 'still'].map(name => `file '${name}-normalized.mp4'`).join('\n') + '\n');
    await ffmpeg('Assemble and mix MP4', ['-f', 'concat', '-safe', '1', '-i', 'sequence.txt', '-i', 'narration.wav', '-i', 'music.wav', '-filter_complex', '[2:a]volume=0.15[m];[1:a][m]amix=inputs=2:duration=longest[a]', '-map', '0:v:0', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '128k', '-shortest', '-movflags', '+faststart', 'result.mp4']);
    const metadata = JSON.parse(await run('Verify output', 'ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', 'result.mp4']));
    const video = metadata.streams.find(stream => stream.codec_type === 'video');
    const audio = metadata.streams.find(stream => stream.codec_type === 'audio');
    const { size } = await stat(join(work, 'result.mp4'));
    const duration = Number(metadata.format.duration);
    result.output = { codec: video?.codec_name, audio: audio?.codec_name, width: video?.width, height: video?.height, duration, bytes: size, fps: video?.avg_frame_rate };
    result.renderSeconds = Math.round((performance.now() - started) / 100) / 10;
    if (video?.codec_name !== 'h264' || audio?.codec_name !== 'aac' || video.width !== 1280 || video.height !== 720 || video.avg_frame_rate !== '30/1' || duration < 29.9 || duration > 30.2 || size > limitBytes) throw new Error('Output profile mismatch');
    result.status = 'passed';
  } catch {
    result.status = 'failed';
    result.message = 'An FFmpeg stage failed, exceeded the ten-minute total deadline, or produced an unexpected output. Review the stage and Render metrics.';
    await rm(join(work, 'result.mp4'), { force: true });
  } finally {
    for (const name of ['a.mp4', 'b.mp4', 'still.png', 'narration.wav', 'music.wav', 'a-normalized.mp4', 'b-normalized.mp4', 'still-normalized.mp4', 'sequence.txt']) await rm(join(work, name), { force: true });
    try { result.peakMemoryMiB = Math.round(Number(await readFile('/sys/fs/cgroup/memory.peak', 'utf8')) / 1048576); } catch { /* Host metrics are available in Render. */ }
    console.log(JSON.stringify(result));
  }
}


async function checkSupabase() {
  const base = 'https://dxiuidnadijbyrwsncgb.supabase.co';
  const checks = [
    ['databaseGateway', '/rest/v1/', [401]],
    ['privateStorage', '/storage/v1/object/public/source-media/phase1-synthetic-connectivity.png', [400, 401, 403, 404]],
  ];
  const results = {};
  for (const [name, path, expected] of checks) {
    try {
      const response = await fetch(base + path, { signal: AbortSignal.timeout(15000), redirect: 'error' });
      await response.arrayBuffer();
      results[name] = { httpStatus: response.status, passed: expected.includes(response.status) };
    } catch {
      results[name] = { passed: false, message: 'HTTPS request failed' };
    }
  }
  result.supabase = results;
}

let authTest = null;
result.googleSignIn = 'pending';
void openGoogleAuthTest().then(test => {
  authTest = test;
  result.googleSignIn = test ? (test.enabled ? 'configured' : 'failed') : 'pending';
}).catch(() => { result.googleSignIn = 'failed'; });

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  try {
    if (authTest && await authTest.handle(request,response)) return;
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405).end(); return; }
    if (request.url === '/health') { response.writeHead(200).end('ok'); return; }
    if (request.url === '/status') { response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result, null, 2)); return; }
    if (request.url === '/result.mp4' && result.status === 'passed') {
      const path = join(work, 'result.mp4');
      response.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': (await stat(path)).size, 'Content-Disposition': 'attachment; filename="benchmark.mp4"' });
      if (request.method === 'HEAD') response.end(); else createReadStream(path).on('error', () => response.destroy()).pipe(response);
      return;
    }
    if (request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Creator Studio Cloud Benchmark</title><h1>Creator Studio cloud render benchmark</h1><p>One automated synthetic 30-second render begins when this service starts. <a href="/status">Check benchmark status</a> and refresh to see progress.</p><p>When status is passed, <a href="/result.mp4">download the test MP4</a>.</p></html>');
      return;
    }
    response.writeHead(404).end();
  } catch { if (!response.headersSent) response.writeHead(500); response.end(); }
});
server.listen(Number(process.env.PORT || 10000), '0.0.0.0', () => {
  console.log(`Cloud benchmark listening on ${server.address().port}; starting synthetic render.`);
  void checkSupabase();
  result.authenticatedSupabase = { database: 'checking', storage: 'checking' };
  void probeCloud().then(value => { result.authenticatedSupabase = value; }).catch(() => {
    result.authenticatedSupabase = { database: 'failed', storage: 'failed' };
  });
  result.applicationIntegration = 'checking';
  result.gemini = { status:'pending', model:'gemini-3.8-flash-tts' };
  void benchmark().then(async () => {
    result.applicationIntegration = result.status === 'passed' ? await probeApplication(join(work, 'result.mp4')) : 'failed';
    if (result.applicationIntegration === 'passed') {
      if (process.env.GEMINI_TEST_ON_START === '1' && process.env.GEMINI_API_KEY) result.gemini.status = 'checking';
      result.gemini = await probeGemini(join(work, 'result.mp4'));
    }
  }).catch(() => { if(result.applicationIntegration === 'passed') result.gemini.status='failed'; else result.applicationIntegration='failed'; });
});
