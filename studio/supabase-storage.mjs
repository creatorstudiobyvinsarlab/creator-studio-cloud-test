import { createReadStream } from 'node:fs';
import { stat, open, rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { PublicError } from './public-error.mjs';

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const buckets = {
  'source-media': { limit: 50_000_000, types: ['video/mp4', 'image/jpeg', 'image/png'] },
  'processed-media': { limit: 50_000_000, types: ['video/mp4'] },
  audio: { limit: 10_000_000, types: ['audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/x-wav'] },
  exports: { limit: 50_000_000, types: ['video/mp4'] },
};

// Only pass identities from the application's authenticated project lookup.
// No arbitrary paths or caller-selected storage service URLs are accepted.
function objectPath(bucket, ownerId, projectId, assetId) {
  if (!Object.hasOwn(buckets, bucket) || ![ownerId, projectId, assetId].every(id => typeof id === 'string' && uuid.test(id))) {
    throw new PublicError('Invalid media reference.');
  }
  return `${ownerId}/${projectId}/${assetId}`;
}

export function createSupabaseStorage({ url, secretKey, request = fetch }) {
  const origin = new URL(url);
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/' || !/^[a-z0-9-]+\.supabase\.co$/.test(origin.hostname) || origin.port) {
    throw new Error('Invalid Supabase project URL.');
  }
  if (typeof secretKey !== 'string' || !/^sb_secret_[A-Za-z0-9_-]+$/.test(secretKey)) {
    throw new Error('A server-only Supabase secret key is required.');
  }

  const endpoint = `${origin.origin}/storage/v1/object`;
  async function send(path, options = {}) {
    try {
      return await request(endpoint + path, {
        ...options, redirect: 'error', signal: AbortSignal.timeout(180_000),
        headers: { ...options.headers, apikey: secretKey },
      });
    } catch {
      throw new PublicError('Cloud media storage is temporarily unavailable. Try again.');
    }
  }

  async function requireSuccess(response) {
    if (response.ok) return;
    await response.body?.cancel();
    throw new PublicError('Cloud media storage could not complete the request.');
  }

  return {
    async upload({ bucket, ownerId, projectId, assetId, file, contentType }) {
      const key = objectPath(bucket, ownerId, projectId, assetId);
      const { limit, types } = buckets[bucket];
      const info = await stat(file);
      if (!info.isFile() || info.size <= 0 || info.size > limit || !types.includes(contentType)) {
        throw new PublicError('Media format or size exceeds the cloud storage limit.');
      }
      const body = createReadStream(file);
      try {
        const response = await send(`/${bucket}/${key}`, {
          method: 'POST', body, duplex: 'half',
          headers: { 'Content-Type': contentType, 'Content-Length': String(info.size), 'x-upsert': 'false', 'Cache-Control': 'no-store' },
        });
        await requireSuccess(response);
        await response.body?.cancel();
      } finally { body.destroy(); }
    },

    async download({ bucket, ownerId, projectId, assetId, destination }) {
      const key = objectPath(bucket, ownerId, projectId, assetId);
      const response = await send(`/authenticated/${bucket}/${key}`);
      await requireSuccess(response);
      const limit = buckets[bucket].limit;
      let bytes = 0;
      const bounded = new Transform({
        transform(chunk, encoding, callback) {
          bytes += chunk.length;
          callback(bytes > limit ? new PublicError('Cloud media exceeds the storage limit.') : null, chunk);
        },
      });
      // Never overwrite a pre-existing work file; remove only files we create.
      let file;
      try {
        file = await open(destination, 'wx');
        await pipeline(Readable.fromWeb(response.body), bounded, file.createWriteStream());
      } catch (error) {
        try { await response.body?.cancel(); } catch { /* stream already closed */ }
        if (file) {
          await file.close().catch(() => {});
          await rm(destination, { force: true });
        }
        throw error;
      }
    },

    async remove({ bucket, ownerId, projectId, assetId }) {
      const key = objectPath(bucket, ownerId, projectId, assetId);
      const response = await send(`/${bucket}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: [key] }),
      });
      await requireSuccess(response);
      await response.body?.cancel();
    },
  };
}
