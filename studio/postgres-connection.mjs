// The local application never imports this package unless cloud mode is enabled.
// Keep the session pool small for the Supabase free plan.
export async function openPostgresConnection({ connectionString, ca, PoolClass } = {}) {
  let url;
  try { url = new URL(connectionString); }
  catch { throw new Error('A valid cloud database connection URL is required.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !/^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(url.hostname) ||
      url.port !== '5432' || url.pathname !== '/postgres' || !url.username || !url.password || url.search || url.hash) {
    throw new Error('Use the Supabase session-pooler URL without query parameters.');
  }
  if (typeof ca !== 'string' || !ca.includes('-----BEGIN CERTIFICATE-----')) {
    throw new Error('The Supabase database CA certificate is required.');
  }
  const Pool = PoolClass ?? (await import('pg')).default.Pool;
  const pool = new Pool({
    connectionString,
    ssl: { ca, rejectUnauthorized: true },
    max: 3, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000, application_name: 'creator-studio',
  });
  pool.on('error', () => console.warn('Cloud database connection interrupted.'));
  try {
    const check = await pool.query("SELECT to_regclass('creator_studio.projects') IS NOT NULL AS ready");
    if (!check.rows[0]?.ready) throw new Error('Missing schema');
    return pool;
  } catch {
    await pool.end();
    throw new Error('Unable to connect to the Creator Studio cloud database.');
  }
}

export async function transaction(pool, operation) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    const result = await operation(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); }
    catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}
