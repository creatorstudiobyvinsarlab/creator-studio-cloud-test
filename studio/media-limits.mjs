import { PublicError } from './public-error.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { fork } from 'node:child_process';
import { readdirSync, statSync, statfsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const MiB = 1024 ** 2;
function limit(name, fallback) {
  const n = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(n) || n <= 0 || n > Number.MAX_SAFE_INTEGER / MiB) throw new Error('Invalid limit: ' + name);
  return n;
}
export const renderBytes = limit('STUDIO_RENDER_MIB', 1024) * MiB;
export const ownerBytes = limit('STUDIO_USER_MEDIA_MIB', 2048) * MiB;
const diskReserve = limit('STUDIO_FREE_DISK_MIB', 512) * MiB;
export const renderMs = limit('STUDIO_RENDER_SECONDS', 600) * 1000;
const concurrency = limit('STUDIO_FFMPEG_CONCURRENCY', 1);
const cloudMode = process.env.STUDIO_STORAGE_MODE === 'cloud';
const context = new AsyncLocalStorage();
const reservations = new Set();
const encoding = { active: 0, limit: concurrency, waiting: [] };
const metadata = { active: 0, limit: 2, waiting: [] };

export class MediaLimitError extends PublicError {
  constructor(kind, message) {
    super(message);
    this.kind = kind;
  }
}

export function directoryBytes(directory) {
  let bytes = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) bytes += directoryBytes(path);
    else if (entry.isFile()) bytes += statSync(path).size;
  }
  return bytes;
}

export function reserveStorage(root, owner, used, maximum) {
  const disk = statfsSync(root);
  let available = disk.bavail * disk.bsize - diskReserve;
  let quota = ownerBytes - used;
  for (const reservation of reservations) {
    available -= reservation.remaining;
    if (reservation.owner === owner) quota -= reservation.remaining;
  }
  const remaining = Math.floor(Math.min(maximum, available, quota));
  if (remaining <= 0) throw new MediaLimitError('storage', 'Insufficient media storage or free disk space.');
  const reservation = { owner, remaining };
  reservations.add(reservation);
  return reservation;
}
export function releaseStorage(reservation) { reservations.delete(reservation); }

export async function withMediaBudget(store, projectId, maximum, task, timeout) {
  const budget = await store.reserveMedia(projectId, maximum);
  try {
    return await context.run({ budget, deadline: timeout ? Date.now() + timeout : Infinity }, task);
  } finally {
    releaseStorage(budget);
  }
}

export function chargeBytes(size) {
  const { budget } = context.getStore();
  if (size > budget.remaining) throw new MediaLimitError('storage', 'Media storage limit reached. Free space or shorten the export.');
  budget.remaining -= size;
}

async function acquire(queue, deadline) {
  if (queue.active < queue.limit) { queue.active++; return; }
  if (queue.waiting.length >= 64) throw new PublicError('Media processor busy. Try again shortly.');
  await new Promise((resolveSlot, reject) => {
    const grant = () => { clearTimeout(timer); resolveSlot(); };
    const timer = setTimeout(() => {
      queue.waiting.splice(queue.waiting.indexOf(grant), 1);
      reject(new MediaLimitError('timeout', 'Media processing time limit reached.'));
    }, Math.max(1, deadline - Date.now()));
    queue.waiting.push(grant);
  });
}

function execute(tool, args, cwd, expires) {
  return new Promise((resolveResult, reject) => {
    const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
      /^(path|pathext|systemroot|systemdrive|windir|temp|tmp|tmpdir|home|userprofile|lang|lc_.*|ld_library_path)$/i.test(name)));
    const helper = fork(new URL('./media-process.mjs', import.meta.url), [], {
      execArgv: [], env: environment, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
    });
    helper.once('error', reject);
    helper.once('exit', () => reject(new Error('Media processor exited unexpectedly.')));
    helper.once('message', result => {
      if (result.error) reject(Object.assign(new Error(result.error), { code: result.code, killed: result.killed }));
      else resolveResult(result);
    });
    helper.send({ tool, args, cwd, expires });
  });
}

export async function probeFile(tool, args, options) {
  const { budget, deadline } = context.getStore();
  // Cloud media validation should remain responsive during a video export.
  // FFprobe reads metadata, while FFmpeg still has a single encoding slot.
  const queue = cloudMode && tool === 'ffprobe' ? metadata : encoding;
  const waitDeadline = Math.min(deadline, Date.now() + (cloudMode && tool === 'ffmpeg' ? 300_000 : options.timeout));
  await acquire(queue, waitDeadline);
  try {
    const expires = cloudMode ? Math.min(deadline, Date.now() + options.timeout) : waitDeadline;
    const timeout = expires - Date.now();
    if (timeout <= 0) throw new MediaLimitError('timeout', 'Media processing time limit reached.');
    let output;
    if (tool === 'ffmpeg') {
      if (budget.remaining < 4096) throw new MediaLimitError('storage', 'Insufficient space for media output.');
      output = resolve(options.cwd ?? '.', args.at(-1));
      args = [...args.slice(0, -1), '-fs', String(budget.remaining), args.at(-1)];
    }
    const result = await execute(tool, args, options.cwd, expires);
    if (Date.now() >= expires) throw new MediaLimitError('timeout', 'Media processing time limit reached.');
    if (output) {
      const size = statSync(output).size;
      if (size >= budget.remaining - 4096) throw new MediaLimitError('storage', 'Media output exceeded its storage limit.');
      chargeBytes(size);
    }
    return result;
  } catch (error) {
    if (error.killed) throw new MediaLimitError('timeout', 'Media processing time limit reached.');
    throw error;
  } finally {
    const next = queue.waiting.shift();
    if (next) next();
    else queue.active--;
  }
}
