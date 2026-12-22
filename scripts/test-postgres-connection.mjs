import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPostgresConnection, transaction } from '../studio/postgres-connection.mjs';
import { openPostgresAccounts } from '../studio/accounts.mjs';

test('cloud database uses verified TLS and a bounded pool', async () => {
  class FixturePool {
    constructor(options) { this.options = options; }
    on() {}
    async query() { return { rows: [{ ready: true }] }; }
    async end() {}
  }
  const settings = {
    connectionString: 'postgresql://fixture:fixture@aws-0-us-east-1.pooler.supabase.com:5432/postgres',
    ca: '-----BEGIN CERTIFICATE-----\nfixture', PoolClass: FixturePool,
  };
  const pool = await openPostgresConnection(settings);
  assert.equal(pool.options.ssl.rejectUnauthorized, true);
  assert.equal(pool.options.max, 3);
  await assert.rejects(openPostgresConnection({ ...settings, connectionString: settings.connectionString + '?sslmode=disable' }));
  await assert.rejects(openPostgresConnection({ ...settings, ca: '' }));
});

test('database transaction rolls back on failure and releases the client', async () => {
  const statements = [];
  const client = { query: async sql => statements.push(sql), release: discard => statements.push(`release:${discard}`) };
  const pool = { connect: async () => client };
  await assert.rejects(transaction(pool, async db => { await db.query('UPDATE fixture'); throw new Error('fixture'); }));
  assert.deepEqual(statements, ['BEGIN', 'UPDATE fixture', 'ROLLBACK', 'release:false']);
  statements.length = 0;
  assert.equal(await transaction(pool, async db => { await db.query('SELECT fixture'); return 'ok'; }), 'ok');
  assert.deepEqual(statements, ['BEGIN', 'SELECT fixture', 'COMMIT', 'release:false']);
});

test('cloud account creation stores a session digest and rejects an existing email', async () => {
  const statements = [];
  let identity, existingEmail, createdSession;
  const query = async (sql, args = []) => {
    statements.push(sql);
    if (sql.startsWith('SELECT user_id')) return { rows: identity ? [{ user_id: identity }] : [] };
    if (sql.startsWith('SELECT id FROM')) return { rowCount: existingEmail ? 1 : 0 };
    if (sql.startsWith('INSERT INTO creator_studio.users')) existingEmail = args[1];
    if (sql.startsWith('INSERT INTO creator_studio.google_identities')) identity = args[1];
    if (sql.startsWith('INSERT INTO creator_studio.account_sessions')) createdSession = args;
    if (sql.startsWith('SELECT u.id')) return { rows: [{ id: identity, email: existingEmail, last_seen: Date.now() }] };
    return { rows: [] };
  };
  const pool = { query, connect: async () => ({ query, release() {} }) };
  const accounts = openPostgresAccounts(pool);
  const login = await accounts.loginWithGoogle('subject-a', 'Example@Example.Invalid');
  assert.equal(login.status, 'ok');
  assert.equal(createdSession[0].length, 64);
  assert.ok(!createdSession.includes(login.token));
  assert.equal(existingEmail, 'example@example.invalid');
  const request = { headers: { cookie: 'studio_session=' + login.token } };
  assert.equal(accounts.sessionBinding(request), createdSession[0]);
  assert.equal((await accounts.session(request)).id, identity);
  await accounts.logout(request);
  assert.ok(statements.some(sql => sql.startsWith('DELETE FROM creator_studio.account_sessions WHERE token_hash')));
  identity = undefined;
  assert.deepEqual(await accounts.loginWithGoogle('subject-b', existingEmail), { status: 'existing-account' });
});
