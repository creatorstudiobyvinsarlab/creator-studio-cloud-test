import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openPostgresConnection } from '../../studio/postgres-connection.mjs';
import { openPostgresProjectStore } from '../../studio/postgres-project-store.mjs';
import { createSupabaseStorage } from '../../studio/supabase-storage.mjs';

async function hash(file) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file)) digest.update(chunk);
  return digest.digest('hex');
}

export async function probeApplication(fixture, env = process.env) {
  if (!env.SUPABASE_DB_URL || !env.SUPABASE_DB_CA || !env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return 'pending';
  let pool, store, project, owner, other, directory, restarted;
  let passed = false;
  try {
    pool = await openPostgresConnection({ connectionString: env.SUPABASE_DB_URL, ca: env.SUPABASE_DB_CA });
    await pool.query(await readFile(new URL('./storage-state.sql',import.meta.url),'utf8'));
    const storage = createSupabaseStorage({url:env.SUPABASE_URL,secretKey:env.SUPABASE_SECRET_KEY});
    directory = await mkdtemp(join(tmpdir(),'cloud-app-test-'));
    restarted = await mkdtemp(join(tmpdir(),'cloud-app-restart-'));
    store = openPostgresProjectStore(pool,storage,directory);
    const makeAccount = async () => {
      const id = randomUUID();
      const {token} = await store.accounts.loginWithGoogle(`cloud-test-${id}`,`${id}@example.invalid`);
      return store.accounts.session({headers:{cookie:`studio_session=${token}`}});
    };
    owner = await makeAccount();
    other = await makeAccount();
    project = await store.create(owner.id,'Synthetic cloud application test','16:9');
    if (await store.get(project.id,other.id)) throw new Error('Project isolation failed');
    const source = randomUUID();
    await copyFile(fixture,store.mediaPath(project.id,'video',source));
    await store.addMedia({id:source,projectId:project.id,kind:'video',title:'Synthetic video',contentType:'video/mp4',durationMs:30_000});
    await store.setVisualOptions(source,false,false);
    await store.saveScript(project.id,'Synthetic narration');
    const resumed = openPostgresProjectStore(pool,storage,restarted);
    if (await resumed.getScript(project.id) !== 'Synthetic narration') throw new Error('Persistence failed');
    if (await hash(await resumed.ensureMedia(project.id,'video',source)) !== await hash(fixture)) throw new Error('Media verification failed');
    const exportId = randomUUID();
    await resumed.enqueueRender(exportId,project,{project:{id:project.id},cuts:[],narrations:[]});
    const queued = await resumed.listExports(project.id);
    if (queued[0]?.status !== 'queued') throw new Error('Queue verification failed');
    // Only update the synthetic export created above. Other queued jobs are
    // never claimed by this connectivity test.
    await copyFile(fixture,resumed.exportPath(project.id,exportId));
    await resumed.persistExport(project.id,exportId);
    if ((await resumed.getExport(project.id,exportId))?.status !== 'ready' || await resumed.hasRender(project.id)) throw new Error('Export verification failed');
    passed = true;
  } catch { passed = false; }
  finally {
    if (pool) {
      try {
        if (project && owner) {
          await pool.query('DELETE FROM creator_studio.render_jobs WHERE project_id=$1',[project.id]);
          await store.delete(project.id,owner.id);
          const {rows} = await pool.query('SELECT 1 FROM creator_studio.stored_objects WHERE project_id=$1',[project.id]);
          if (rows.length) passed = false;
        }
        for (const account of [owner,other].filter(Boolean)) await pool.query('DELETE FROM creator_studio.users WHERE id=$1',[account.id]);
      } catch { passed = false; }
      await pool.end().catch(() => {});
    }
    for (const path of [directory,restarted].filter(Boolean)) await rm(path,{recursive:true,force:true}).catch(() => {});
  }
  return passed ? 'passed' : 'failed';
}
