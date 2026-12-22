import { PublicError } from './public-error.mjs';
import { chargeBytes, probeFile, renderBytes, renderMs, withMediaBudget } from './media-limits.mjs';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';



const maxBytes = 250 * 1024 * 1024;
const cloudVideoPreset = durationMs => durationMs <= 20_000 ? 'superfast' : 'veryfast';
const formats = {
  '.mp4': ['video', 'video/mp4', 'mov', 'h264'],
  '.wav': ['audio', 'audio/wav', 'wav', 'pcm_s16le'],
  '.mp3': ['audio', 'audio/mpeg', 'mp3', 'mp3'],
  '.m4a': ['audio', 'audio/mp4', 'mov', 'aac'],
  '.jpg': ['video', 'video/mp4', null, 'mjpeg'],
  '.jpeg': ['video', 'video/mp4', null, 'mjpeg'],
  '.png': ['video', 'video/mp4', null, 'png'],
};

export async function importMedia(request, projects, projectId, title, options = {}) {
  const audio = formats[extname(title).toLowerCase()]?.[0] === 'audio';
  const maximum = audio ? projects.audioUploadLimit ?? maxBytes : projects.uploadLimit ?? maxBytes;
  return withMediaBudget(projects, projectId, maximum * 2 + 8192, () => importMediaFiles(request, projects, projectId, title, options));
}

async function importMediaFiles(request, projects, projectId, title, options) {
  const format = Object.hasOwn(formats, extname(title).toLowerCase()) && formats[extname(title).toLowerCase()];
  if (!format || title.length > 255) throw new PublicError('Choose an MP4, JPEG, PNG, WAV, MP3, or M4A file with a valid filename.');
  const [kind, contentType, container, codec] = format;
  const maximum = kind === 'audio' ? projects.audioUploadLimit ?? maxBytes : projects.uploadLimit ?? maxBytes;
  const sizeMessage = `Each file must be ${projects.uploadLimit ? maximum / 1_000_000 : 250} MB or smaller.`;
  const declaredSize = Number(request.headers?.['content-length']);
  if (declaredSize > maximum) throw new PublicError(sizeMessage);
  const image = container === null;
  const imageSeconds = Number(options.imageSeconds ?? 3);
  if (image && (!Number.isInteger(imageSeconds) || imageSeconds < 1 || imageSeconds > 30)) {
    throw new PublicError('Choose an image duration from 1 to 30 seconds.');
  }
  const id = randomUUID();
  const path = projects.mediaPath(projectId, kind, id);
  const partial = path + '.upload';
  const converted = path + '.converted';
  let committed = false;
  try {
    const file = await open(partial, 'wx');
    try {
      let received = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        received += chunk.length;
        if (received > maximum) throw new PublicError(sizeMessage);
        chargeBytes(chunk.length);
        await file.writeFile(chunk);
      }
    } finally {
      await file.close();
    }
    options.onReceived?.();

    let info;
    try {
      const { stdout } = await probeFile('ffprobe', [
        '-v', 'error', '-protocol_whitelist', 'file', '-show_entries',
        'format=format_name,duration:stream=codec_type,codec_name', '-of', 'json', partial,
      ], { timeout: 15000, windowsHide: true });
      info = JSON.parse(stdout);
    } catch (error) {
      if (error.code === 'ENOENT') throw error;
      throw new PublicError('This file could not be read as supported media.');
    }
    const durationMs = image ? imageSeconds * 1000 : Math.round(Number(info.format?.duration) * 1000);
    const selectedStream = info.streams?.find((stream) => stream.codec_type === kind);
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0 ||
        (!image && !info.format?.format_name?.split(',').includes(container)) ||
        selectedStream?.codec_name !== codec) {
      throw new PublicError('Unsupported media. Use H.264 MP4, JPEG, PNG, 16-bit PCM WAV, MP3, or AAC M4A.');
    }
    const hasAudio = info.streams.some((stream) => stream.codec_type === 'audio');
    if (image || (kind === 'video' && hasAudio && options.muteSound)) {
      // Retain the image's display dimensions up to the cloud ceiling.
      // The final assembly scales to 1080p, so upscaling a small still here
      // only increases encoding time and temporary storage.
      const imageFilter = projects.uploadLimit
        ? "scale=w='max(2,trunc(min(min(ih*dar,1920),1920*dar)/2)*2)':h='max(2,trunc(min(min(ih,1920),1920/dar)/2)*2)',setsar=1,format=yuv420p"
        : 'scale=1920:1920:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1,format=yuv420p';
      const inputs = image
        ? ['-f', 'image2', '-pattern_type', 'none', '-loop', '1', '-framerate', '30', '-c:v', codec,
          '-i', partial, '-t', String(imageSeconds), '-vf', imageFilter,
          '-c:v', 'libx264', '-preset', projects.uploadLimit ? 'veryfast' : 'fast',
          ...(projects.uploadLimit ? ['-threads', '1'] : [])]
        : ['-i', partial, '-c:v', 'copy'];
      await probeFile('ffmpeg', ['-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-n',
        ...(projects.uploadLimit ? ['-filter_threads', '1'] : []),
        ...inputs, '-map', '0:v:0', '-an', '-movflags', '+faststart', '-f', 'mp4', converted],
      { timeout: 180000, windowsHide: true });
    }
    await rename(image || (kind === 'video' && hasAudio && options.muteSound) ? converted : partial, path);
    await projects.addMedia({ id, projectId, kind, title, contentType, durationMs });
    if (kind === 'video') {
      try {
        await projects.setVisualOptions(id, image, !image && hasAudio && Boolean(options.keepSound));
      } catch (error) {
        await projects.removeAsset('media', projectId, id);
        throw error;
      }
    }
    committed = true;
    return id;
  } finally {
    if (!committed) {
      await rm(path, { force: true });
    }
    await rm(partial, { force: true });
    await rm(converted, { force: true });
  }
}

export async function serveMedia(request, response, asset, path) {
  const { size } = await stat(path);
  const headers = {
    'Content-Type': asset.content_type,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  };
  const range = request.headers.range;
  let start = 0;
  let end = size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match?.[1]) {
      start = Number(match[1]);
      if (match[2]) end = Math.min(end, Number(match[2]));
    } else if (match?.[2]) {
      start = Math.max(0, size - Number(match[2]));
    } else {
      start = size;
    }
    if (start > end || start >= size) {
      response.writeHead(416, { 'Content-Range': `bytes */${size}` });
      return response.end();
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  }
  headers['Content-Length'] = end - start + 1;
  response.writeHead(range ? 206 : 200, headers);
  if (request.method === 'HEAD') return response.end();
  await pipeline(createReadStream(path, { start, end }), response);
}

function trimRange(form, duration) {
  const parseTime = (value) => /^\d+(?:\.\d{1,3})?$/.test(value ?? '') ? Math.round(Number(value) * 1000) : NaN;
  const startMs = parseTime(form.get('start'));
  const endMs = parseTime(form.get('end'));
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) ||
      endMs > duration || endMs - startMs < 100) {
    throw new PublicError('Choose a range of at least 0.1 seconds within the source clip.');
  }
  return { startMs, endMs };
}

export async function trimUploadedAudio(projects, projectId, source, form) {
  return withMediaBudget(projects, projectId, maxBytes, () => trimUploadedAudioFiles(projects, projectId, source, form));
}

async function trimUploadedAudioFiles(projects, projectId, source, form) {
  const { startMs, endMs } = trimRange(form, source.duration_ms);
  const id = randomUUID();
  const path = projects.mediaPath(projectId, 'audio', id);
  const partial = path + '.upload';
  let committed = false;
  try {
    await projects.ensureMedia?.(projectId, 'audio', source.id);
    await probeFile('ffmpeg', [
      '-nostdin', '-v', 'error', '-n', '-ss', String(startMs / 1000),
      '-i', projects.mediaPath(projectId, 'audio', source.id),
      '-t', String((endMs - startMs) / 1000),
      '-map', '0:a:0', '-c:a', 'pcm_s16le', '-f', 'wav', partial,
    ], { timeout: 180000, windowsHide: true });
    const { stdout } = await probeFile('ffprobe', [
      '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', partial,
    ], { timeout: 15000, windowsHide: true });
    const durationMs = Math.round(Number(stdout.trim()) * 1000);
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new Error('The trim did not contain playable audio.');
    await rename(partial, path);
    await projects.addMedia({ id, projectId, kind: 'audio', title: source.title, contentType: 'audio/wav', durationMs });
    committed = true;
    return id;
  } finally {
    if (!committed) {
      await rm(partial, { force: true });
      await rm(path, { force: true });
    }
  }
}

export async function cutVideo(projects, projectId, source, form) {
  return withMediaBudget(projects, projectId, maxBytes, () => cutVideoFiles(projects, projectId, source, form));
}

async function cutVideoFiles(projects, projectId, source, form) {
  const title = form.get('title')?.trim();
  if (!title || title.length > 120) throw new PublicError('Enter a cut name of up to 120 characters.');
  const { startMs, endMs } = trimRange(form, source.duration_ms);

  const id = randomUUID();
  const path = projects.slicePath(projectId, id);
  const partial = path + '.upload';
  let committed = false;
  try {
    await projects.ensureMedia?.(projectId, source.kind, source.id);
    // An entire H.264 source can be remuxed without encoding it again. The
    // export stage still normalizes the final video to its selected profile.
    const fullCloudClip = projects.uploadLimit && startMs === 0 && endMs === source.duration_ms;
    const encoding = fullCloudClip
      ? ['-c:v', 'copy', '-c:a', 'aac']
      : ['-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-preset',
        projects.uploadLimit ? cloudVideoPreset(endMs - startMs) : 'fast',
        ...(projects.uploadLimit ? ['-threads', '1'] : []), '-c:a', 'aac'];
    await probeFile('ffmpeg', [
      '-nostdin', '-v', 'error', '-n', ...(projects.uploadLimit ? ['-filter_threads', '1'] : []), '-ss', String(startMs / 1000),
      '-i', projects.mediaPath(projectId, source.kind, source.id),
      ...(fullCloudClip ? [] : ['-t', String((endMs - startMs) / 1000)]),
      '-map', '0:v:0', '-map', '0:a:0?', ...encoding, '-movflags', '+faststart', '-f', 'mp4', partial,
    ], { timeout: 180000, windowsHide: true });
    const { stdout } = await probeFile('ffprobe', [
      '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', partial,
    ], { timeout: 15000, windowsHide: true });
    const durationMs = Math.round(Number(stdout.trim()) * 1000);
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
      throw new Error('The cut did not contain playable video.');
    }
    await rename(partial, path);
    await projects.addSlice({ id, projectId, sourceId: source.id, title, startMs, endMs, durationMs });
    committed = true;
    return id;
  } finally {
    if (!committed) {
      await rm(partial, { force: true });
      await rm(path, { force: true });
    }
  }
}

export async function renderAssembly(projects, project, id, cuts, audioClips, music) {
  return withMediaBudget(projects, project.id, renderBytes,
    () => renderAssemblyFiles(projects, project, id, cuts, audioClips, music), renderMs);
}

async function matchesExportProfile(path, width, height) {
  const { stdout } = await probeFile('ffprobe', [
    '-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,pix_fmt,sample_aspect_ratio,avg_frame_rate,r_frame_rate:stream_side_data=rotation:stream_tags=rotate',
    '-of', 'json', path,
  ], { timeout: 15000, windowsHide: true });
  const video = JSON.parse(stdout).streams?.[0];
  return video?.codec_name === 'h264' && video.width === width && video.height === height &&
    video.pix_fmt === 'yuv420p' && video.sample_aspect_ratio === '1:1' &&
    video.avg_frame_rate === '30/1' && video.r_frame_rate === '30/1' &&
    !Number(video.tags?.rotate ?? 0) &&
    !video.side_data_list?.some(side => Number(side.rotation ?? 0));
}

async function renderAssemblyFiles(projects, project, id, cuts, audioClips, music) {
  const finalPath = projects.exportPath(project.id, id);
  const workspace = projects.exportWorkPath(project.id, id);
  const work = join(workspace, randomUUID());
  await mkdir(work, { recursive: true });
  const [width, height] = project.aspect_ratio === '9:16' ? [1080, 1920] : [1920, 1080];
  const totalDurationMs = cuts.reduce((ms, clip) => ms + clip.endMs - clip.startMs, 0);
  const scale = projects.uploadLimit
    ? `scale=w='max(2,trunc(min(${width},${height}*dar)/2)*2)':h='max(2,trunc(min(${height},${width}/dar)/2)*2)':flags=bilinear,setsar=1`
    : `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2:reset_sar=1`;
  const filter = [
    scale,
    `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`,
    'fps=30', 'format=yuv420p',
  ].join(',');
  const threads = projects.uploadLimit ? ['-filter_threads','1','-filter_complex_threads','1'] : [];
  const run = (args) => probeFile('ffmpeg', ['-nostdin', '-v', 'error', '-n', ...threads, ...args], {
    cwd: work, timeout: 600000, windowsHide: true,
  });
  const keyFor = ({ id: clipId, startMs, endMs }) => `${clipId}:${startMs}:${endMs}`;
  const inputArgs = (clip, path) => {
    if (clip.startMs === 0 && clip.endMs === clip.sourceDurationMs) return ['-i', path];
    return ['-ss', String(clip.startMs / 1000), '-i', path, '-t', String((clip.endMs - clip.startMs) / 1000)];
  };
  try {
    const normalized = new Map();
    const clipSound = new Map();
    const hasClipSound = cuts.some((cut) => cut.keepSound);
    for (const cut of cuts) {
      const key = keyFor(cut);
      if (normalized.has(key)) continue;
      await projects.ensureSlice?.(project.id, cut.id);
      const sourcePath = projects.slicePath(project.id, cut.id);
      const name = `clip-${normalized.size}.mp4`;
      // A single untrimmed clip that already meets the export profile can
      // retain its encoded video. Mixed clips still share a normalized profile.
      const canCopy = projects.uploadLimit && cuts.length === 1 &&
        cut.startMs === 0 && cut.endMs === cut.sourceDurationMs &&
        await matchesExportProfile(sourcePath, width, height).catch(() => false);
      const videoEncoding = canCopy ? ['-c:v', 'copy'] :
        ['-vf', filter, '-c:v', 'libx264', '-preset', projects.uploadLimit ? cloudVideoPreset(totalDurationMs) : 'fast',
          ...(projects.uploadLimit ? ['-threads', '1'] : [])];
      await run([
        ...inputArgs(cut, sourcePath), '-map', '0:v:0', '-an', ...videoEncoding,
        '-video_track_timescale', '30000', name,
      ]);
      normalized.set(key, name);
      if (hasClipSound) {
        const soundName = `source-${clipSound.size}.wav`;
        const length = String((cut.endMs - cut.startMs) / 1000);
        const soundInput = cut.keepSound
          ? inputArgs(cut, projects.slicePath(project.id, cut.id))
          : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];
        await run([...soundInput, '-map', '0:a:0', '-af', 'apad', '-t', length,
          '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', soundName]);
        clipSound.set(key, soundName);
      }
    }
    // Include the additional source-audio manifest when original sound is kept.
    chargeBytes((cuts.length * (hasClipSound ? 2 : 1) + audioClips.length) * 128);
    await writeFile(join(work, 'sequence.txt'), cuts.map((cut) => `file '${normalized.get(keyFor(cut))}'\n`).join(''));
    const audioNames = new Map();
    for (const clip of audioClips) {
      const key = keyFor(clip);
      if (audioNames.has(key)) continue;
      await projects.ensureMedia?.(project.id, 'audio', clip.id);
      const name = `audio-${audioNames.size}.wav`;
      await run([...inputArgs(clip, projects.mediaPath(project.id, 'audio', clip.id)), '-map', '0:a:0',
        '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', name]);
      audioNames.set(key, name);
    }
    const audioInputs = [];
    const weights = [];
    if (audioClips.length) {
      await writeFile(join(work, 'audio.txt'), audioClips.map((clip) => `file '${audioNames.get(keyFor(clip))}'\n`).join(''));
      audioInputs.push('-f', 'concat', '-safe', '1', '-i', 'audio.txt');
      weights.push(1);
    }
    if (hasClipSound) {
      await writeFile(join(work, 'source.txt'), cuts.map((cut) => `file '${clipSound.get(keyFor(cut))}'\n`).join(''));
      audioInputs.push('-f', 'concat', '-safe', '1', '-i', 'source.txt');
      weights.push(1);
    }
    if (music?.volume > 0) {
      audioInputs.push('-stream_loop', '-1', '-i', music.path);
      weights.push(music.volume / 100);
    }
    if (!weights.length) {
      audioInputs.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
      weights.push(1);
    }
    const mix = weights.map((_, index) => `[${index + 1}:a:0]`).join('') +
      `amix=inputs=${weights.length}:weights='${weights.join(' ')}':normalize=0:duration=longest,alimiter=limit=0.96:level=0:latency=1,apad[mix]`;
    await run([
      '-f', 'concat', '-safe', '1', '-i', 'sequence.txt',
      ...audioInputs, '-filter_complex', mix,
      '-map', '0:v:0', '-map', '[mix]', '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000',
      '-shortest', '-movflags', '+faststart', 'output.mp4',
    ]);
    const output = join(work, 'output.mp4');
    const { stdout } = await probeFile('ffprobe', [
      '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,duration',
      '-of', 'json', output,
    ], { timeout: 15000, windowsHide: true });
    const streams = JSON.parse(stdout).streams;
    const video = streams.find((stream) => stream.codec_type === 'video');
    const audio = streams.find((stream) => stream.codec_type === 'audio');
    if (video?.codec_name !== 'h264' || video.width !== width || video.height !== height ||
        audio?.codec_name !== 'aac') {
      throw new Error('The rendered MP4 did not match the export profile.');
    }
    const expected = totalDurationMs / 1000;
    // Normalization rounds individual cuts to the nearest frame.
    const tolerance = (cuts.length + 1) / 30 + 0.1;
    if (![video, audio].every(stream => Number.isFinite(Number(stream.duration)) && Number(stream.duration) >= expected - tolerance)) {
      throw new Error('The exported media ended before the saved assembly.');
    }
    await rename(output, finalPath);
    await projects.persistExport?.(project.id, id);
  } finally {
    await removeRenderWorkspace(workspace).catch((error) => console.warn('Render workspace cleanup failed:', error.code));
  }
}

function removeRenderWorkspace(path) {
  return rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

export async function cleanFailedExport(projects, { project_id: projectId, id }) {
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  if (!uuid.test(projectId) || !uuid.test(id)) return;
  const results = await Promise.allSettled([
    removeRenderWorkspace(projects.exportWorkPath(projectId, id)),
    rm(projects.exportPath(projectId, id), { force: true }),
  ]);
  for (const result of results) {
    if (result.status === 'rejected') console.warn('Failed export cleanup will be retried on restart:', result.reason.code);
  }
}

