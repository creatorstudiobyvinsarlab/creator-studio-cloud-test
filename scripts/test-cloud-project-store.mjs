import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { openPostgresProjectStore } from '../studio/postgres-project-store.mjs';
import { ensureCloudCutDuration } from '../studio/cloud-schema.mjs';

test('cloud projects, private objects, render queue and restart recovery', async () => {
  const db = new PGlite();
  const directory = await mkdtemp(join(tmpdir(), 'studio-cloud-test-'));
  const restarted = await mkdtemp(join(tmpdir(), 'studio-cloud-restart-'));
  const remote = new Map();
  const objectKey = ({bucket,ownerId,projectId,assetId}) => [bucket,ownerId,projectId,assetId].join('/');
  const storage = {
    async upload(object) {
      const key = objectKey(object);
      assert.ok(!remote.has(key));
      remote.set(key, await readFile(object.file));
    },
    async download(object) {
      assert.ok(remote.has(objectKey(object)));
      await writeFile(object.destination, remote.get(objectKey(object)), { flag: 'wx' });
    },
    async remove(object) { remote.delete(objectKey(object)); },
  };
  const query = async (sql, params = []) => {
    const result = await db.query(sql, params);
    return { ...result, rowCount: result.affectedRows ?? result.rows.length };
  };
  const pool = { query, connect: async () => ({ query, release() {} }) };
  try {
    await db.exec('CREATE ROLE anon; CREATE ROLE authenticated;');
    await db.exec(await readFile(new URL('../deployment/phase2-supabase/schema.sql', import.meta.url), 'utf8'));
    await db.exec(await readFile(new URL('../deployment/phase2-supabase/storage-state.sql', import.meta.url), 'utf8'));
    await db.exec(`ALTER TABLE creator_studio.slices DROP CONSTRAINT slices_duration_positive;
      ALTER TABLE creator_studio.slices ADD CONSTRAINT legacy_cut_duration CHECK (duration_ms = end_ms - start_ms);`);
    await ensureCloudCutDuration(pool);
    await ensureCloudCutDuration(pool);
    const store = openPostgresProjectStore(pool,storage,directory);
    async function login(name) {
      const {token} = await store.accounts.loginWithGoogle(name,`${name}@example.invalid`);
      return store.accounts.session({headers:{cookie:`studio_session=${token}`}});
    }
    const alice = await login('alice');
    const bob = await login('bob');
    const project = await store.create(alice.id,'Synthetic', '16:9');
    assert.equal(await store.get(project.id,bob.id),undefined);
    assert.equal((await store.list(bob.id)).length,0);
    await store.rename(project.id,alice.id,'Renamed',null);
    assert.equal((await store.get(project.id,alice.id)).title,'Renamed');
    const raw = randomUUID(), cut = randomUUID(), audio = randomUUID();
    await writeFile(store.mediaPath(project.id,'video',raw),'video fixture');
    await store.addMedia({id:raw,projectId:project.id,kind:'video',title:'Source',contentType:'video/mp4',durationMs:2000});
    await store.setVisualOptions(raw,false,true);
    await writeFile(store.slicePath(project.id,cut),'cut fixture');
    await store.addSlice({id:cut,projectId:project.id,sourceId:raw,title:'Cut',startMs:0,endMs:1900,durationMs:1933});
    await writeFile(store.mediaPath(project.id,'audio',audio),'audio fixture');
    await store.addMedia({id:audio,projectId:project.id,kind:'audio',title:'Voice',contentType:'audio/wav',durationMs:1500});
    await store.saveVoiceSource(audio,'script','Kore','auto');
    await store.saveScript(project.id,'Synthetic narration');
    await store.saveAssembly(project.id,[audio],[cut],{track:'soft-focus',volume:15});
    assert.equal((await store.getAssembly(project.id)).cuts[0].duration_ms,undefined);
    assert.equal((await store.getAssembly(project.id)).cuts[0].sourceDurationMs,1933);
    assert.equal(remote.size,3);
    const copy = await store.duplicate(project);
    assert.equal((await store.listMedia(copy.id)).length,2);
    assert.equal((await store.listSlices(copy.id)).length,1);
    assert.equal((await store.getAssembly(copy.id)).cuts.length,1);
    assert.equal(remote.size,6);
    const resumed = openPostgresProjectStore(pool,storage,restarted);
    assert.equal((await readFile(await resumed.ensureMedia(project.id,'video',raw),'utf8')),'video fixture');
    assert.equal((await readFile(await resumed.ensureSlice(project.id,cut),'utf8')),'cut fixture');
    const exportId = randomUUID();
    await resumed.enqueueRender(exportId,project,{project:{id:project.id},cuts:[cut],narrations:[audio]});
    assert.equal((await resumed.listExports(project.id))[0].status,'queued');
    const job = await resumed.claimRender();
    assert.equal(job.export_id,exportId);
    assert.equal(await resumed.hasRender(project.id),true);
    await writeFile(resumed.exportPath(project.id,exportId),'export fixture');
    await resumed.persistExport(project.id,exportId);
    assert.equal((await resumed.getExport(project.id,exportId)).status,'ready');
    assert.equal(await resumed.hasRender(project.id),false);
    assert.equal(remote.size,7);
    await resumed.delete(copy.id,alice.id);
    assert.equal(remote.size,4);
    assert.equal(await resumed.delete(project.id,bob.id),false);
    await resumed.removeAsset('media',project.id,raw);
    assert.equal((await resumed.listSlices(project.id)).length,0);
    assert.equal(remote.size,2);
    await resumed.delete(project.id,alice.id);
    assert.equal(remote.size,0);
    assert.equal((await query('SELECT count(*) AS n FROM creator_studio.stored_objects')).rows[0].n,0);
  } finally {
    await db.close();
    await rm(directory,{ recursive:true,force:true });
    await rm(restarted,{ recursive:true,force:true });
  }
});
