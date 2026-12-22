import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, readdir, rm, access, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { openProjectStore } from '../studio/project-store.mjs';
import { probeFile, withMediaBudget, reserveStorage, releaseStorage, ownerBytes } from '../studio/media-limits.mjs';
import { importMedia } from '../studio/media.mjs';
import { Readable } from 'node:stream';

test('two users enqueue MP4 exports; a process restart preserves both job snapshots', { timeout: 120000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-render-'));
  const store = openProjectStore(root);
  let server, exited, base, log;
  async function start(options = {}) {
    log = '';
    server = spawn(process.execPath, ['studio/server.mjs'], {
      cwd: new URL('../', import.meta.url), windowsHide: true,
      env: { ...process.env, NODE_ENV: 'test', STUDIO_PUBLIC_ORIGIN: '', STUDIO_DATA_DIR: root, STUDIO_PORT: '0', ...options },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    exited = once(server, 'exit');
    server.stderr.on('data', chunk => { log += chunk; });
    server.stdout.on('data', chunk => { log += chunk; });
    for (let i = 0; i < 200 && !log.includes('running at'); i++) {
      assert.equal(server.exitCode, null, log);
      await delay(25);
    }
    base = log.match(/running at (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    assert.ok(base, log);
  }
  async function stop() {
    if (server) { server.kill('SIGKILL'); await exited; server = null; }
  }
  const post = async (u, route, body) => {
    try {
      return await fetch(base + '/projects/' + u.project.id + route, {
        method: 'POST', redirect: 'manual', headers: { Origin: base, Cookie: u.cookie, Connection: 'close' }, body,
      });
    } catch (error) { throw new Error(`Request failed for ${route}: ${log}`, { cause: error }); }
  };
  async function waitFor(project, status) {
    for (let i = 0; i < 1000; i++) {
      const latest = store.listExports(project.id)[0];
      if (latest?.status === status) return latest;
      assert.notEqual(latest?.status, 'failed', log);
      await delay(60);
    }
    assert.fail('Timed out waiting for ' + status + ': ' + log);
  }
  try {
    const fixture = join(root, 'fixture.mp4');
    execFileSync('ffmpeg', ['-nostdin','-v','error','-f','lavfi','-i','testsrc2=s=320x180:r=30',
      '-t','2','-c:v','libx264',fixture], { windowsHide: true });
    const users = [];
    for (const name of ['alice','bob']) {
      const { token } = store.accounts.loginWithGoogle(name, name + '@example.invalid');
      const cookie = 'studio_session=' + token;
      const owner = store.accounts.session({ headers: { cookie } });
      const project = store.create(owner.id, name, '16:9');
      const sourceId = randomUUID(), cut = randomUUID();
      store.addMedia({ id: sourceId, projectId: project.id, kind: 'video', title: 'fixture', contentType: 'video/mp4', durationMs: 2000 });
      store.addSlice({ id: cut, projectId: project.id, sourceId, title: 'cut', startMs: 0, endMs: 2000, durationMs: 2000 });
      await copyFile(fixture, store.slicePath(project.id, cut));
      await copyFile(fixture, store.mediaPath(project.id, 'video', sourceId));
      for (const suffix of ['.upload', '.converted']) {
        await writeFile(store.mediaPath(project.id, 'video', sourceId) + suffix, 'interrupted processing');
      }
      await writeFile(store.slicePath(project.id, randomUUID()) + '.upload', 'interrupted cut');
      store.saveAssembly(project.id, [], [cut]);
      users.push({ project, cookie, cut });
    }
    await start();
    for (const u of users) {
      const folder = join(root, 'projects', u.project.id);
      assert.equal((await readdir(join(folder, 'raw'))).length, 1);
      assert.deepEqual(await readdir(join(folder, 'slices')), [u.cut]);
      const corrupt = await post(u, '/media?filename=invalid.mp4', Buffer.from('not a video'));
      assert.equal(corrupt.status, 400);
      assert.match(await corrupt.text(), /supported media/);
      assert.equal((await readdir(join(folder, 'raw'))).length, 1);
    }
    const submitted = await Promise.all(users.map(u => post(u, '/exports')));
    assert.deepEqual(submitted.map(r => r.status), [303,303]);
    const jobs = users.map(u => store.listExports(u.project.id)[0]);
    assert.deepEqual(jobs.map(j => j.status).sort(), ['queued','rendering']);
    const queued = users[jobs.findIndex(j => j.status === 'queued')];
    assert.equal((await post(queued, '/exports')).status, 303);
    assert.equal(store.listExports(queued.project.id).length, 1);
    // The queued job must retain its submitted cuts after the live assembly changes.
    store.saveAssembly(queued.project.id, [], []);
    await stop();
    await start();
    for (const [index,u] of users.entries()) {
      const item = await waitFor(u.project, 'ready');
      assert.equal(item.id, jobs[index].id);
      const path = store.exportPath(u.project.id, item.id);
      const streams = JSON.parse(execFileSync('ffprobe', ['-v','error','-show_entries','stream=codec_name','-of','json',path])).streams;
      assert.deepEqual(streams.map(s => s.codec_name), ['h264','aac']);
      const url = base + '/projects/' + u.project.id + '/exports/' + item.id;
      assert.equal((await fetch(url, { method: 'HEAD', headers: { Cookie: u.cookie } })).status, 200);
      assert.equal((await fetch(url, { method: 'HEAD', headers: { Cookie: users[1-index].cookie } })).status, 404);
    }
    await stop();
    const u = users[0];
    store.saveAssembly(u.project.id, [], Array.from({ length: 30 }, (_, i) => ({
      id: u.cut, startMs: i * 20, endMs: 2000,
    })));
    for (const env of [{ STUDIO_RENDER_SECONDS: '1' }, { STUDIO_RENDER_MIB: '1' }, { STUDIO_FREE_DISK_MIB: '1000000000' }]) {
      await start(env);
      assert.equal((await post(u, '/exports')).status, 303);
      const failed = await waitFor(u.project, 'failed');
      assert.equal(failed.failure, env.STUDIO_RENDER_SECONDS ? 'timeout' : 'storage');
      assert.match(log, /time limit|storage|space/i);
      assert.equal((await readdir(join(root, 'projects', u.project.id, 'exports'))).filter(n => n.startsWith('.render-')).length, 0);
      await assert.rejects(access(store.exportPath(u.project.id, failed.id)), { code: 'ENOENT' });
      await stop();
    }
    await start({ STUDIO_USER_MEDIA_MIB: '1' });
    const payload = Buffer.alloc(1024 * 1024);
    const upload = await post(u, '/media?filename=large.wav', payload);
    assert.equal(upload.status, 400);
    assert.match(await upload.text(), /storage|space/i);
    const valid = await post(users[1], '/media?filename=valid.mp4', await readFile(fixture));
    assert.equal(valid.status, 201);
  } finally {
    await stop();
    store.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 });
  }
});

test('pending-export cap is per account and rejected jobs consume no slots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-queue-cap-'));
  const store = openProjectStore(root);
  try {
    function account(name) {
      const { token } = store.accounts.loginWithGoogle(name, name + '@example.invalid');
      return store.accounts.session({ headers: { cookie: 'studio_session=' + token } });
    }
    const alice = account('alice'), bob = account('bob');
    const projects = Array.from({ length: 9 }, (_, i) => store.create(alice.id, 'Test ' + i, '16:9'));
    for (const project of projects.slice(0, 8)) store.enqueueRender(randomUUID(), project, {});
    store.enqueueRender(randomUUID(), projects[0], {});
    assert.equal(store.listExports(projects[0].id).length, 1);
    assert.throws(() => store.enqueueRender(randomUUID(), projects[8], {}), /eight exports/);
    assert.equal(store.listExports(projects[8].id).length, 0);
    const independent = store.create(bob.id, 'Independent', '16:9');
    store.enqueueRender(randomUUID(), independent, {});
    assert.equal(store.listExports(independent.id)[0].status, 'queued');
    const first = store.claimRender();
    assert.equal(first.project_id, projects[0].id);
    store.finishRender(first.export_id, 'failed', 'processing');
    store.enqueueRender(randomUUID(), projects[8], {});
    assert.equal(store.listExports(projects[8].id)[0].status, 'queued');
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('concurrent quota reservations are isolated and released; oversized uploads are rejected', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-quota-'));
  const store = openProjectStore(root);
  try {
    const first = reserveStorage(root, 'alice', ownerBytes - 1024, 1024);
    try {
      assert.throws(() => reserveStorage(root, 'alice', ownerBytes - 1024, 1), /storage|disk space/);
      const independent = reserveStorage(root, 'bob', 0, 1024);
      releaseStorage(independent);
    } finally { releaseStorage(first); }
    const again = reserveStorage(root, 'alice', ownerBytes - 1024, 1024);
    releaseStorage(again);
    const { token } = store.accounts.loginWithGoogle('alice', 'alice@example.invalid');
    const account = store.accounts.session({ headers: { cookie: 'studio_session=' + token } });
    const project = store.create(account.id, 'Upload limit', '16:9');
    const stream = Readable.from([Buffer.from('not read')]);
    stream.headers = { 'content-length': 250 * 1024 * 1024 + 1 };
    await assert.rejects(importMedia(stream, store, project.id, 'large.mp4'), /250 MB/);
    assert.equal(store.listMedia(project.id).length, 0);
    assert.deepEqual(await readdir(join(root, 'projects', project.id, 'raw')), []);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('FFmpeg operations share a slot and a waiting job respects its deadline', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-ffmpeg-slot-'));
  const store = openProjectStore(root);
  try {
    const { token } = store.accounts.loginWithGoogle('test', 'test@example.invalid');
    const owner = store.accounts.session({ headers: { cookie: 'studio_session=' + token } });
    const project = store.create(owner.id, 'Slot test');
    const run = (filename, seconds, deadline) => withMediaBudget(store, project.id, 1024 * 1024, () =>
      probeFile('ffmpeg', ['-nostdin', '-v', 'error', '-re', '-f', 'lavfi', '-i', 'sine=f=400',
        '-t', String(seconds), filename], { cwd: root, timeout: 10000, windowsHide: true }), deadline);
    const first = run('first.wav', 2, 10000);
    await Promise.all([first, assert.rejects(run('waiting.wav', 0.1, 500), /time limit/)]);
    await assert.rejects(access(join(root, 'waiting.wav')), { code: 'ENOENT' });
    // The expired waiter must not consume the next slot.
    await run('next.wav', 0.1, 10000);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

