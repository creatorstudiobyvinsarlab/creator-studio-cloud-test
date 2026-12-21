import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPostgresConnection, transaction } from '../../studio/postgres-connection.mjs';
import { createSupabaseStorage } from '../../studio/supabase-storage.mjs';

export async function probeCloud(env = process.env) {
  const results = { database: 'pending', storage: 'pending' };
  if (env.SUPABASE_DB_URL && env.SUPABASE_DB_CA) {
    let pool;
    try {
      pool = await openPostgresConnection({ connectionString: env.SUPABASE_DB_URL, ca: env.SUPABASE_DB_CA });
      await transaction(pool, async client => {
        const owner = randomUUID();
        const project = randomUUID();
        await client.query('INSERT INTO creator_studio.users(id,email,verified_at) VALUES ($1,$2,$3)', [owner, `${owner}@example.invalid`, 1]);
        await client.query("INSERT INTO creator_studio.projects(id,owner_user_id,title,aspect_ratio) VALUES ($1,$2,'Cloud fixture','9:16')", [project, owner]);
        await client.query("UPDATE creator_studio.projects SET title='Updated fixture' WHERE id=$1 AND owner_user_id=$2", [project, owner]);
        const found = await client.query('SELECT title FROM creator_studio.projects WHERE id=$1 AND owner_user_id=$2', [project, owner]);
        if (found.rows[0]?.title !== 'Updated fixture') throw new Error('Verification failed');
        await client.query('DELETE FROM creator_studio.projects WHERE id=$1 AND owner_user_id=$2', [project, owner]);
        await client.query('DELETE FROM creator_studio.users WHERE id=$1', [owner]);
      });
      results.database = 'passed';
    } catch { results.database = 'failed'; }
    finally { await pool?.end().catch(() => {}); }
  }
  if (env.SUPABASE_URL && env.SUPABASE_SECRET_KEY) {
    const directory = await mkdtemp(join(tmpdir(), 'studio-cloud-probe-'));
    const source = join(directory, 'sample.png');
    const destination = join(directory, 'retrieved.png');
    const fixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3xkAAAAASUVORK5CYII=', 'base64');
    const object = { bucket: 'source-media', ownerId: randomUUID(), projectId: randomUUID(), assetId: randomUUID() };
    let storage;
    let attempted = false;
    try {
      storage = createSupabaseStorage({ url: env.SUPABASE_URL, secretKey: env.SUPABASE_SECRET_KEY });
      await writeFile(source, fixture);
      attempted = true;
      await storage.upload({ ...object, file: source, contentType: 'image/png' });
      await storage.download({ ...object, destination });
      if (!(await readFile(destination)).equals(fixture)) throw new Error('Verification failed');
      results.storage = 'passed';
    } catch { results.storage = 'failed'; }
    finally {
      if (attempted) {
        try { await storage.remove(object); }
        catch { results.storage = 'failed'; }
      }
      await rm(directory, { recursive: true, force: true });
    }
  }
  return results;
}
