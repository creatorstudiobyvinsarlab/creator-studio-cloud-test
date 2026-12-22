import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { createSupabaseStorage } from '../studio/supabase-storage.mjs';

test('private media transfer uses scoped object names and keeps credentials server-side', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-storage-test-'));
  const source = join(root, 'source');
  const destination = join(root, 'destination');
  const fixture = Buffer.from('synthetic media bytes');
  const object = { bucket: 'source-media', ownerId: randomUUID(), projectId: randomUUID(), assetId: randomUUID() };
  const objectKey = `${object.ownerId}/${object.projectId}/${object.assetId}`;
  const calls = [];
  const storage = createSupabaseStorage({
    url: 'https://test.supabase.co', secretKey: 'sb_secret_test',
    request: async (url, options) => {
      calls.push({ url, options });
      assert.equal(options.headers.apikey, 'sb_secret_test');
      assert.equal(options.redirect, 'error');
      if (options.method === 'POST') {
        const chunks = [];
        for await (const chunk of options.body) chunks.push(chunk);
        assert.deepEqual(Buffer.concat(chunks), fixture);
        assert.equal(options.headers['x-upsert'], 'false');
        return new Response('{}', { status: 200 });
      }
      if (options.method === 'DELETE') {
        assert.deepEqual(JSON.parse(options.body), { prefixes: [objectKey] });
        return new Response('[]', { status: 200 });
      }
      return new Response(fixture);
    },
  });
  try {
    await writeFile(source, fixture);
    await storage.upload({ ...object, file: source, contentType: 'video/mp4' });
    await storage.download({ ...object, destination });
    assert.deepEqual(await readFile(destination), fixture);
    await assert.rejects(storage.download({ ...object, destination }), { code: 'EEXIST' });
    assert.deepEqual(await readFile(destination), fixture);
    await storage.remove(object);
    assert.equal(calls[0].url, `https://test.supabase.co/storage/v1/object/source-media/${objectKey}`);
    assert.equal(calls[1].url, `https://test.supabase.co/storage/v1/object/authenticated/source-media/${objectKey}`);
    const count = calls.length;
    await assert.rejects(storage.upload({ ...object, assetId: '../private', file: source, contentType: 'video/mp4' }));
    await assert.rejects(storage.upload({ ...object, file: source, contentType: 'text/html' }));
    assert.equal(calls.length, count);
    assert.throws(() => createSupabaseStorage({ url: 'https://attacker.example', secretKey: 'sb_secret_test' }));
    assert.throws(() => createSupabaseStorage({ url: 'https://test.supabase.co', secretKey: 'sb_publishable_test' }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
