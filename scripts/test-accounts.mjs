import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { sessionCookie } from '../studio/accounts.mjs';
import { googleRoutes } from '../studio/google-auth.mjs';
import { generateVoiceover } from '../studio/voice.mjs';
import { PublicError } from '../studio/public-error.mjs';
import { probeFile, withMediaBudget } from '../studio/media-limits.mjs';

test('media subprocesses do not inherit provider credentials', async (t) => {
  const names = ['GOOGLE_CLIENT_SECRET', 'GEMINI_API_KEY', 'OPENAI_API_KEY'];
  const previous = names.map(name => process.env[name]);
  try {
    for (const name of names) process.env[name] = 'private-fixture';
    const store = { reserveMedia: () => ({ remaining: 1024 * 1024 }) };
    const program = `console.log(JSON.stringify(${JSON.stringify(names)}.map(name => Object.hasOwn(process.env, name))))`;
    const { stdout } = await withMediaBudget(store, 'test', 1024 * 1024,
      () => probeFile(process.execPath, ['-e', program], { timeout: 10000 }));
    assert.deepEqual(JSON.parse(stdout), [false, false, false]);
  } finally {
    names.forEach((name, i) => {
      if (previous[i] === undefined) delete process.env[name];
      else process.env[name] = previous[i];
    });
  }
});

test('OpenAI failures expose only approved recovery messages', async (t) => {
  const key = 'fixture-private-openai-key';
  for (const status of [401, 403, 429, 500]) {
    const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
      assert.equal(new URL(url).search, '');
      assert.equal(options.headers.Authorization, 'Bearer ' + key);
      assert.equal(options.redirect, 'error');
      return Response.json({ error: { message: key, code: 'insufficient_quota' } }, { status });
    });
    await assert.rejects(generateVoiceover(null, 'fixture', 'test', key), error =>
      error instanceof PublicError && !error.message.includes(key));
    mock.mock.restore();
  }
});

test('OAuth transactions expire and HTTPS cookies are secure', (t) => {
  t.mock.method(Date, 'now', () => time);
  let time = 1700000000000;
  const origin = 'https://studio.example';
  const routes = googleRoutes({
    accounts: { session: () => null, sessionBinding: () => null },
    page: (response, title, content, status) => { response.status = status; },
    escapeHtml: value => value,
    clientId: 'testing.apps.googleusercontent.com', clientSecret: 'fixture',
  });
  const response = () => ({
    headers: {}, setHeader(name, value) { this.headers[name] = value; },
    writeHead(status, headers) { this.status = status; Object.assign(this.headers, headers); }, end() {},
  });
  return (async () => {
    const start = response();
    await routes.handle({ method: 'POST', headers: {} }, start, { pathname: '/auth/google', origin });
    assert.equal(start.status, 303);
    const transaction = start.headers['Set-Cookie'];
    for (const attribute of ['HttpOnly', 'SameSite=Lax', 'Secure', 'Max-Age=300']) assert.ok(transaction.includes(attribute));
    const url = new URL(start.headers.Location);
    time += 5 * 60_000;
    const expired = response();
    await routes.handle({ method: 'GET', headers: { cookie: transaction.split(';')[0] } }, expired, {
      pathname: '/auth/google/callback', origin,
      searchParams: new URLSearchParams({ state: url.searchParams.get('state'), code: 'expired' }),
    });
    assert.equal(expired.status, 400);
    assert.match(sessionCookie('fixture', origin), /; Secure$/);
    assert.match(sessionCookie('', origin), /Max-Age=0; Secure$/);
  })();
});

test('verified accounts can only use their own projects', { timeout: 45_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'creator-accounts-'));
  await mkdir(join(root, 'projects'));
  const dbPath = join(root, 'studio.sqlite');
  const legacy = new DatabaseSync(dbPath);
  legacy.exec(`CREATE TABLE projects (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, aspect_ratio TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  INSERT INTO projects (id, title, aspect_ratio)
  VALUES ('00000000-0000-4000-8000-000000000001', 'Unclaimed legacy project', '9:16');`);
  legacy.close();

  const bootstrap = `
    import { createHash, generateKeyPairSync, sign } from 'node:crypto';
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    let malformedKeys = false;
    globalThis.fetch = async (url, options) => {
      if (url === 'https://www.googleapis.com/oauth2/v3/certs') {
        if (malformedKeys) { malformedKeys = false; return Response.json({ keys: null }, { headers: { 'Cache-Control': 'max-age=3600' } }); }
        return Response.json({ keys: [{ ...publicKey.export({ format:'jwk' }), kid:'fixture', alg:'RS256' }] });
      }
      if (url === 'https://oauth2.googleapis.com/token') {
        const { nonce, challenge, subject, audience, email } = JSON.parse(Buffer.from(options.body.get('code'), 'base64url'));
        if (subject === 'invalid-client') return Response.json({ error: 'invalid_client', error_description: 'test-fixture-private-oauth-secret' }, { status: 401 });
        if (subject === 'invalid-grant') return Response.json({ error: 'invalid_grant', error_description: 'test-fixture-private-oauth-secret' }, { status: 400 });
        if (subject === 'network-error') throw new Error('test-fixture-private-oauth-secret');
        if (subject === 'malformed-keys') malformedKeys = true;
        const verifier = options.body.get('code_verifier');
        if (createHash('sha256').update(verifier).digest('base64url') !== challenge) return new Response(null, { status: 400 });
        const iat = Math.floor(Date.now()/1000);
        const content = encode({ alg:'RS256', kid:'fixture' }) + '.' + encode({
          iss:'https://accounts.google.com', iat, exp:iat+300, aud:audience,
          nonce, sub:subject, email, email_verified:true,
        });
        return Response.json({ id_token:content + '.' + sign('RSA-SHA256', Buffer.from(content), privateKey).toString('base64url') });
      }
      if (url === 'https://generativelanguage.googleapis.com/v1beta/interactions') {
        if (options.headers['x-goog-api-key'] !== 'test-fixture-private-gemini-key' || options.redirect !== 'error') throw Error('Credential forwarding regression');
        const script = JSON.parse(options.body).input[0].content[0].text;
        if (script === 'network') throw new TypeError('test-fixture-private-gemini-key internal provider URL');
        if (script === 'malformed') return Response.json({ steps: {} });
        return Response.json({ error: { message: 'test-fixture-private-gemini-key', details: [{ reason: 'API_KEY_INVALID' }] } }, { status: Number(script) });
      }
      throw Error('Unexpected outbound request');
    };
    await import('./studio/server.mjs');
  `;
  const server = spawn(process.execPath, ['--input-type=module', '-e', bootstrap], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, STUDIO_DATA_DIR: root, STUDIO_PORT: '0',
      NODE_ENV: 'test', STUDIO_PUBLIC_ORIGIN: '', GOOGLE_CLIENT_ID: 'testing.apps.googleusercontent.com',
      GOOGLE_CLIENT_SECRET: 'test-fixture-private-oauth-secret', GEMINI_API_KEY: 'test-fixture-private-gemini-key' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(server, 'exit');
  let stdout = '';
  let stderr = '';
  server.stderr.on('data', (chunk) => { stderr += chunk; });

  try {
    const base = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Server startup timed out. ${stderr}`)), 6000);
      server.once('error', (error) => { clearTimeout(timer); reject(error); });
      server.once('exit', () => { clearTimeout(timer); reject(new Error(stderr)); });
      server.stdout.on('data', (chunk) => {
        stdout += chunk;
        const match = /running at (http:\/\/127\.0\.0\.1:\d+)/.exec(stdout);
        if (match) { clearTimeout(timer); resolve(match[1]); }
      });
    });
    const request = (path, { method = 'GET', cookie, data, headers = {} } = {}) => {
      if (cookie) headers.Cookie = cookie;
      if (method === 'POST') headers = { Origin: base, 'Content-Type': 'application/x-www-form-urlencoded', ...headers };
      return fetch(base + path, { method, headers, body: data && new URLSearchParams(data), redirect: 'manual' });
    };
    const post = (path, data, cookie) => request(path, { method: 'POST', data, cookie });
    async function googleFlow(path, { studioCookie, subject = 'google-first', audience = 'testing.apps.googleusercontent.com', email = first } = {}) {
      const response = await post(path, {}, studioCookie);
      assert.equal(response.status, 303);
      const authorization = new URL(response.headers.get('location'));
      assert.equal(authorization.origin, 'https://accounts.google.com');
      const params = authorization.searchParams;
      assert.equal(params.get('code_challenge_method'), 'S256');
      assert.equal(params.get('redirect_uri'), base + '/auth/google/callback');
      const code = Buffer.from(JSON.stringify({
        nonce: params.get('nonce'), challenge: params.get('code_challenge'), subject, audience, email,
      })).toString('base64url');
      const target = '/auth/google/callback?' + new URLSearchParams({ state: params.get('state'), code });
      const cookie = [studioCookie, response.headers.get('set-cookie').split(';')[0]].filter(Boolean).join('; ');
      return { target, cookie };
    }

    const first = 'fixture.user@gmail.com';
    const second = 'fixture.other@gmail.com';
    async function signIn(identity) {
      const flow = await googleFlow('/auth/google', identity);
      const response = await request(flow.target, { cookie: flow.cookie });
      assert.equal(response.headers.get('location'), '/projects');
      assert.equal((await request(flow.target, { cookie: flow.cookie })).status, 400);
      return response.headers.getSetCookie()[0].split(';')[0];
    }
    assert.match(await (await request('/')).text(), /href="\/login"/);
    assert.equal((await request('/projects')).headers.get('location'), '/login');
    assert.equal((await post('/projects', { title: 'anonymous' })).status, 401);
    for (const route of ['/register','/verify-email','/forgot-password','/reset-password','/resend-verification','/auth/google/link']) {
      assert.equal((await request(route)).status, 404);
      assert.equal((await post(route, {})).status, 404);
    }
    assert.equal((await post('/login', {})).status, 405);
    const owner = await signIn({ subject: 'google-first', email: first });
    const other = await signIn({ subject: 'google-other', email: second });
    for (const origin of ['https://other.example', 'null', base + '.other.example']) {
      for (const route of ['/projects', '/logout', '/auth/google']) {
        assert.equal((await request(route, { method: 'POST', cookie: owner, data: {}, headers: { Origin: origin } })).status, 403);
      }
    }
    assert.equal((await fetch(base + '/logout', { method: 'POST', headers: { Cookie: owner } })).status, 403);
    assert.equal((await request('/logout', { cookie: owner })).status, 405);
    const raw = (target, host = new URL(base).host) => new Promise((resolve, reject) => {
      const req = httpRequest(base, { path: target, headers: { Host: host, Cookie: owner } }, res => {
        res.resume();
        res.on('end', () => resolve(res.statusCode));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(await raw('/projects', 'other.example'), 403);
    assert.equal(await raw('http://other.example/projects'), 403);
    assert.equal(await raw('//other.example/projects'), 403);
    const pending = await googleFlow('/auth/google');
    assert.equal((await request(pending.target)).status, 400);
    assert.equal((await request(pending.target, { cookie: 'studio_google=wrong' })).status, 400);
    assert.equal((await request(pending.target + '&state=duplicate', { cookie: pending.cookie })).status, 400);
    assert.equal((await request(pending.target, { cookie: `${pending.cookie}; ${owner}` })).status, 403);
    assert.equal((await request(pending.target, { cookie: pending.cookie })).status, 400);
    const cookieFlow = await googleFlow('/auth/google', { subject: 'cookie-test', email: 'cookie@example.com' });
    const issued = await request(cookieFlow.target, { cookie: cookieFlow.cookie });
    const sessionHeader = issued.headers.getSetCookie()[0];
    for (const attribute of ['HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=604800']) assert.ok(sessionHeader.includes(attribute));
    assert.doesNotMatch(sessionHeader, /; Domain=/i);
    const cookie = sessionHeader.split(';')[0];
    const token = cookie.split('=')[1];
    const hash = createHash('sha256').update('google-session-v1:' + token).digest('hex');
    const sessionDb = new DatabaseSync(dbPath);
    try {
      assert.equal(sessionDb.prepare('SELECT count(*) AS n FROM account_sessions WHERE token_hash = ?').get(token).n, 0);
      assert.equal(sessionDb.prepare('SELECT count(*) AS n FROM account_sessions WHERE token_hash = ?').get(hash).n, 1);
      sessionDb.prepare('UPDATE account_sessions SET last_seen = ? WHERE token_hash = ?').run(Date.now() - 25 * 3600000, hash);
      assert.equal((await request('/projects', { cookie })).headers.get('location'), '/login');
      sessionDb.prepare('UPDATE account_sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?').run(Date.now(), Date.now() - 1, hash);
      assert.equal((await request('/projects', { cookie })).headers.get('location'), '/login');
    } finally { sessionDb.close(); }
    assert.equal((await request('/projects', { cookie: 'studio_session=' + 'x'.repeat(43) })).headers.get('location'), '/login');
    const project = await post('/projects', { title: 'First private project', aspectRatio: '9:16' }, owner);
    assert.equal(project.status, 303);
    const path = project.headers.get('location');
    const assertSecretFree = value => assert.doesNotMatch(value, /test-fixture-private-|internal provider URL|studio\.sqlite|\bnode:internal\b/);
    for (const subject of ['invalid-client', 'invalid-grant', 'network-error', 'malformed-keys']) {
      const flow = await googleFlow('/auth/google', { subject });
      const response = await request(flow.target, { cookie: flow.cookie });
      assert.equal(response.status, 502);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.getSetCookie().some(value => value.startsWith('studio_session=')), false);
      assertSecretFree(await response.text());
    }
    await signIn({ subject: 'recovery-test', email: 'recovery@example.com' });
    for (const script of ['400', '401', '403', '404', '429', '500', 'network', 'malformed']) {
      const response = await post(path + '/voice', { script, intent: 'generate' }, owner);
      assert.equal(response.status, 502);
      const body = await response.text();
      assertSecretFree(body);
      assert.match(body, /^Gemini TTS HTTP|^Voice generation failed/);
      assert.match(await (await request(path, { cookie: owner })).text(), new RegExp('>' + script + '<'));
    }
    for (const url of ['/', '/login', '/projects', path, '/welcome-client.js', '/auth-client.js', '/design-client.js', '/workspace-client.js', '/assembly-client.js', '/theme.js']) {
      const response = await request(url, { cookie: owner });
      assertSecretFree(await response.text());
      assertSecretFree(JSON.stringify([...response.headers]));
    }
    for (const filename of ['.env', 'client_secret.json', '.studio-data/studio.sqlite', 'studio/server.mjs']) {
      const response = await request('/' + filename);
      assert.equal(response.status, 404);
      assertSecretFree(await response.text());
    }
    const injection = "test'); DROP TABLE projects; -- <b>Test</b>";
    const injected = await post('/projects', { title: injection, aspectRatio: '9:16' }, owner);
    assert.equal(injected.status, 303);
    const injectionPath = injected.headers.get('location');
    const injectedPage = await (await request(injectionPath, { cookie: owner })).text();
    assert.match(injectedPage, /DROP TABLE projects; -- &lt;b&gt;Test&lt;\/b&gt;/);
    assert.equal((await request(injectionPath, { cookie: other })).status, 404);
    assert.equal((await request(path, { cookie: owner })).status, 200);
    assert.equal((await request(path, { cookie: other })).status, 404);
    assert.equal((await request('/projects/00000000-0000-4000-8000-000000000001', { cookie: owner })).status, 404);
    assert.match(await (await request('/projects', { cookie: owner })).text(), /First private project/);
    assert.doesNotMatch(await (await request('/projects', { cookie: other })).text(), /First private project|Unclaimed legacy project/);
    assert.equal((await post(path + '/delete', {}, other)).status, 404);
    assert.equal((await post(path + '/duplicate', { return: 'dashboard' }, owner)).status, 303);
    assert.match(await (await request('/projects', { cookie: owner })).text(), /First private project \(copy\)/);
    const fakeAsset = '00000000-0000-4000-8000-000000000002';
    const projectId = path.split('/').at(-1);
    const mediaDb = new DatabaseSync(dbPath);
    try {
      mediaDb.prepare('INSERT INTO media VALUES (?, ?, ?, ?, ?, ?)')
        .run(fakeAsset, projectId, 'video', 'Private clip', 'video/mp4', 1000);
    } finally {
      mediaDb.close();
    }
    await writeFile(join(root, 'projects', projectId, 'raw', fakeAsset), 'private media fixture');
    const ownerRange = await request(`${path}/media/${fakeAsset}`, { cookie: owner, headers: { Range: 'bytes=0-6' } });
    assert.equal(ownerRange.status, 206);
    assert.equal(await ownerRange.text(), 'private');
    for (const family of ['media', 'slices', 'exports']) {
      const asset = `${path}/${family}/${fakeAsset}`;
      assert.equal((await request(asset, { method: 'HEAD', cookie: other, headers: { Range: 'bytes=0-20' } })).status, 404);
      assert.equal((await request(asset, { headers: { Range: 'bytes=0-20' } })).status, 401);
      for (const traversal of ['..%2f..%2fstudio.sqlite', '%2e%2e%5cstudio.sqlite', '..%252fstudio.sqlite']) {
        assert.equal(await raw(`${path}/${family}/${traversal}`), 404);
      }
    }
    for (const route of ['/rename', '/delete', '/duplicate', '/assembly', '/voice', '/exports', '/media', `/manage-media/${fakeAsset}`, `/cut/${fakeAsset}`]) {
      assert.equal((await post(path + route, {}, other)).status, 404);
      assert.equal((await post(path + route, {})).status, 401);
    }
    for (const url of ['/', '/login', '/projects', path, `${path}/media/${fakeAsset}`, '/missing']) {
      const response = await request(url, { cookie: owner });
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(response.headers.get('x-frame-options'), 'DENY');
      assert.equal(response.headers.get('referrer-policy'), 'strict-origin');
      const csp = response.headers.get('content-security-policy');
      for (const directive of ["script-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'"]) assert.ok(csp.includes(directive));
      assert.equal(response.headers.has('strict-transport-security'), false);
    }
    assert.match(await (await request('/login')).text(), /Sign in with Google/);
    const returning = await signIn({ subject: 'google-first', email: first });
    assert.equal((await request(path, { cookie: returning })).status, 200);
    const collision = await googleFlow('/auth/google', { subject: 'different-google-subject', email: first });
    assert.equal((await request(collision.target, { cookie: collision.cookie })).status, 409);
    const wrongAudience = await googleFlow('/auth/google', { audience: 'different-client' });
    assert.equal((await request(wrongAudience.target, { cookie: wrongAudience.cookie })).status, 502);
    const crossOrigin = await fetch(base + '/logout', { method: 'POST', headers: { Cookie: owner, Origin: 'http://other.example' } });
    assert.equal(crossOrigin.status, 403);
    assert.equal((await post('/logout', {}, other)).status, 303);
    assert.equal((await request('/projects', { cookie: other })).headers.get('location'), '/login');

    // Force a filesystem failure on the disposable fixture, then verify the
    // response and diagnostic omit the private file path and stack trace.
    await rm(join(root, 'projects', projectId, 'raw', fakeAsset));
    const missingMedia = await request(`${path}/media/${fakeAsset}`, { cookie: owner });
    assert.equal(missingMedia.status, 500);
    assertSecretFree(await missingMedia.text());
    assert.doesNotMatch(stderr, /creator-accounts-|test-fixture-private-|node:internal|ENOENT/);
    assert.equal(stderr.trim(), 'Studio request failed.');
  } finally {
    server.kill();
    await exited;
    await rm(root, { recursive: true, force: true });
  }
});
