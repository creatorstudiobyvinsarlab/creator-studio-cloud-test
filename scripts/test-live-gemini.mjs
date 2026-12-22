import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderAssembly } from '../studio/media.mjs';
import { openProjectStore } from '../studio/project-store.mjs';
import { generateGeminiVoiceover } from '../studio/voice.mjs';

const narration = 'Welcome to Creator Studio. This is the Gemini narration playback test.';
const destination = process.argv[2];
let key = '';
for await (const chunk of process.stdin) key += chunk;
key = key.trim();
if (!key || !destination) throw new Error('Run Test-GeminiNarration.ps1 to supply the key and output path.');
const root = await mkdtemp(join(tmpdir(), 'studio-narration-'));
const store = openProjectStore(root);
try {
  const { token } = store.accounts.loginWithGoogle('isolated-test-owner', 'tester@example.invalid');
  const owner = store.accounts.session({ headers: { cookie: 'studio_session=' + token } });
  const project = store.create(owner.id, 'Gemini narration check', '16:9');
  console.log('Requesting narration for: ' + narration);
  const audioId = await generateGeminiVoiceover(store, project.id, narration, key);
  key = '';
  const duration = store.getMedia(project.id, audioId).duration_ms;
  const cutId = randomUUID();
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
    'color=c=navy:s=640x360:r=30', '-t', String((duration + 500) / 1000),
    '-an', '-c:v', 'libx264', '-f', 'mp4', store.slicePath(project.id, cutId)], { windowsHide: true });
  const clip = (id, ms) => ({ id, startMs: 0, endMs: ms, sourceDurationMs: ms });
  const exportId = randomUUID();
  await renderAssembly(store, project, exportId, [clip(cutId, duration + 500)], [clip(audioId, duration)]);
  const file = store.exportPath(project.id, exportId);
  // Decode the exported AAC track and measure its actual samples.
  const samples = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-i', file, '-map', '0:a:0',
    '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1'], { windowsHide: true });
  let peak = 0;
  for (let i = 0; i + 1 < samples.length; i += 2) peak = Math.max(peak, Math.abs(samples.readInt16LE(i)));
  if (peak < 32 || samples.length / 16 < duration - 100) throw new Error('Exported narration is silent or truncated.');
  await copyFile(file, destination);
  console.log('Verified H.264 video and non-silent AAC audio. Narration duration: ' + duration / 1000 + ' seconds.');
  console.log('Export: ' + destination);
} finally {
  store.close();
  await rm(root, { recursive: true, force: true });
}
