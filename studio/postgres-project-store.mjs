import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PublicError } from './public-error.mjs';
import { transaction } from './postgres-connection.mjs';
import { openPostgresAccounts } from './accounts.mjs';
import { openCloudObjects } from './cloud-object-store.mjs';
import { directoryBytes, reserveStorage, releaseStorage } from './media-limits.mjs';

const schema = 'creator_studio';
const projectTypes = new Set(['short', 'long', 'custom']);
const mediaSelect = `SELECT m.*, v.is_image, v.keep_sound FROM ${schema}.media m
  LEFT JOIN ${schema}.visual_options v ON v.media_id=m.id`;
const sliceSelect = `SELECT s.*, 'video/mp4' AS content_type, v.is_image, v.keep_sound FROM ${schema}.slices s
  LEFT JOIN ${schema}.visual_options v ON v.media_id=s.source_id`;

function normalize(row) {
  if (!row) return undefined;
  for (const field of ['duration_ms', 'start_ms', 'end_ms', 'attempts']) {
    if (row[field] != null) row[field] = Number(row[field]);
  }
  for (const field of ['created_at', 'updated_at']) {
    if (row[field] instanceof Date) row[field] = row[field].toISOString();
  }
  return row;
}

async function one(db, sql, args = []) {
  const { rows: [row] } = await db.query(sql, args);
  return normalize(row);
}

async function many(db, sql, args = []) {
  return (await db.query(sql, args)).rows.map(normalize);
}

function title(value) {
  if (typeof value !== 'string' || !value.trim()) throw new PublicError('Enter a project title.');
  return value.trim();
}

function projectType(value) {
  if (value == null || value === '') return null;
  if (!projectTypes.has(value)) throw new PublicError('Choose a supported project type.');
  return value;
}

function placement(entry, assets) {
  const id = typeof entry === 'string' ? entry : entry?.id;
  const asset = assets.get(id);
  if (!asset || asset.kind === 'video') return null;
  const startMs = typeof entry === 'string' ? 0 : entry.startMs;
  const endMs = typeof entry === 'string' ? asset.duration_ms : entry.endMs;
  const full = startMs === 0 && endMs === asset.duration_ms;
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 ||
      endMs > asset.duration_ms || (!full && endMs - startMs < 100)) return null;
  return { id, startMs, endMs, sourceDurationMs: asset.duration_ms, keepSound: Boolean(asset.keep_sound) };
}

function savedPlacement({ id, startMs, endMs, sourceDurationMs }) {
  return startMs === 0 && endMs === sourceDurationMs ? id : { id, startMs, endMs };
}

async function assets(db, projectId) {
  const media = await many(db, `${mediaSelect} WHERE m.project_id=$1 ORDER BY m.seq`, [projectId]);
  const slices = await many(db, `${sliceSelect} WHERE s.project_id=$1 ORDER BY s.seq`, [projectId]);
  return {
    audio: new Map(media.map(asset => [asset.id, asset])),
    cuts: new Map(slices.map(asset => [asset.id, asset])),
  };
}

async function getAssembly(db, projectId) {
  const row = await one(db, `SELECT audio_ids,cut_ids FROM ${schema}.assemblies WHERE project_id=$1`, [projectId]);
  if (!row) return { audio: [], cuts: [] };
  const lookup = await assets(db, projectId);
  return {
    audio: row.audio_ids.map(entry => placement(entry, lookup.audio)).filter(Boolean),
    cuts: row.cut_ids.map(entry => placement(entry, lookup.cuts)).filter(Boolean),
  };
}

async function touch(db, projectId) {
  await db.query(`UPDATE ${schema}.projects SET updated_at=now() WHERE id=$1`, [projectId]);
}

async function saveAssembly(db, projectId, audio, cuts, music) {
  const lookup = await assets(db, projectId);
  const narrations = audio.map(entry => placement(entry, lookup.audio));
  const videos = cuts.map(entry => placement(entry, lookup.cuts));
  if (narrations.includes(null) || videos.includes(null)) throw new PublicError('Choose clips from this project with valid trim ranges.');
  await db.query(`INSERT INTO ${schema}.assemblies(project_id,audio_ids,cut_ids) VALUES ($1,$2,$3)
    ON CONFLICT(project_id) DO UPDATE SET audio_ids=EXCLUDED.audio_ids,cut_ids=EXCLUDED.cut_ids`,
    [projectId, JSON.stringify(narrations.map(savedPlacement)), JSON.stringify(videos.map(savedPlacement))]);
  if (music) await db.query(`INSERT INTO ${schema}.background_music(project_id,track,volume) VALUES ($1,$2,$3)
    ON CONFLICT(project_id) DO UPDATE SET track=EXCLUDED.track,volume=EXCLUDED.volume`, [projectId, music.track, music.volume]);
  await touch(db, projectId);
}

// Cloud metadata methods deliberately take the same arguments as the local store.
// Ownership is checked in the authenticated server route before asset operations.
export function openPostgresProjectStore(pool, storage, directory) {
  const root = resolve(directory);
  const mediaRoot = join(root, 'projects');
  mkdirSync(mediaRoot, { recursive: true });
  const objects = openCloudObjects(pool, storage);
  const owner = id => one(pool, `SELECT owner_user_id FROM ${schema}.projects WHERE id=$1`, [id]);
  const folders = id => {
    for (const folder of ['raw', 'audio', 'slices', 'exports']) mkdirSync(join(mediaRoot, id, folder), { recursive: true });
  };
  const object = (bucket, ownerId, projectId, assetId) => ({ bucket, ownerId, projectId, assetId });
  const mediaBucket = kind => kind === 'audio' ? 'audio' : 'source-media';
  const mediaPath = (projectId, kind, id) => { folders(projectId); return join(mediaRoot, projectId, kind === 'audio' ? 'audio' : 'raw', id); };
  const slicePath = (projectId, id) => { folders(projectId); return join(mediaRoot, projectId, 'slices', id); };
  const exportPath = (projectId, id) => { folders(projectId); return join(mediaRoot, projectId, 'exports', id + '.mp4'); };
  async function objectFor(bucket, projectId, id) {
    const project = await owner(projectId);
    if (!project) throw new PublicError('Project unavailable.');
    return object(bucket, project.owner_user_id, projectId, id);
  }
  async function persist(ref, path, contentType, task) {
    await objects.stage(ref, path, contentType);
    try {
      return await transaction(pool, async db => {
        await task(db);
        await objects.commit(db, ref);
      });
    } catch (error) {
      await objects.discard(ref).catch(() => {});
      throw error;
    }
  }
  const get = (id, ownerId) => one(pool, `SELECT * FROM ${schema}.projects WHERE id=$1 AND owner_user_id=$2`, [id, ownerId]);
  return {
    accounts: openPostgresAccounts(pool),
    uploadLimit: 50_000_000,
    audioUploadLimit: 10_000_000,
    async create(ownerId, name, aspectRatio = '9:16', type = null) {
      if (!['9:16', '16:9'].includes(aspectRatio)) throw new PublicError('Choose 9:16 or 16:9.');
      return one(pool, `INSERT INTO ${schema}.projects(id,owner_user_id,title,aspect_ratio,project_type)
        VALUES ($1,$2,$3,$4,$5) RETURNING *`, [randomUUID(), ownerId, title(name), aspectRatio, projectType(type)]);
    },
    list: ownerId => many(pool, `SELECT * FROM ${schema}.projects WHERE owner_user_id=$1
      ORDER BY COALESCE(updated_at,created_at) DESC,created_at DESC,id`, [ownerId]),
    get,
    mediaPath,
    slicePath,
    exportPath,
    exportWorkPath: (projectId, id) => join(mediaRoot, projectId, 'exports', '.render-' + id),
    async ensureMedia(projectId, kind, id) {
      return objects.ensure(await objectFor(mediaBucket(kind), projectId, id), mediaPath(projectId,kind,id));
    },
    async ensureSlice(projectId, id) {
      return objects.ensure(await objectFor('processed-media', projectId, id), slicePath(projectId,id));
    },
    async ensureExport(projectId, id) {
      return objects.ensure(await objectFor('exports', projectId, id), exportPath(projectId,id));
    },
    async reserveMedia(projectId, maximum) {
      const project = await owner(projectId);
      if (!project) throw new PublicError('Project unavailable.');
      const projects = await this.list(project.owner_user_id);
      let used = 0;
      for (const item of projects) { folders(item.id); used += directoryBytes(join(mediaRoot,item.id)); }
      return reserveStorage(root, project.owner_user_id, used, maximum);
    },
    async addMedia(asset) {
      const ref = await objectFor(mediaBucket(asset.kind), asset.projectId, asset.id);
      await persist(ref, mediaPath(asset.projectId,asset.kind,asset.id), asset.contentType, async db => {
        await db.query(`INSERT INTO ${schema}.media(id,project_id,kind,title,content_type,duration_ms)
          VALUES ($1,$2,$3,$4,$5,$6)`, [asset.id,asset.projectId,asset.kind,asset.title,asset.contentType,asset.durationMs]);
        await touch(db, asset.projectId);
      });
    },
    async addSlice(slice) {
      const ref = await objectFor('processed-media', slice.projectId, slice.id);
      await persist(ref, slicePath(slice.projectId,slice.id), 'video/mp4', async db => {
        await db.query(`INSERT INTO ${schema}.slices(id,project_id,source_id,title,start_ms,end_ms,duration_ms)
          VALUES ($1,$2,$3,$4,$5,$6,$7)`, [slice.id,slice.projectId,slice.sourceId,slice.title,slice.startMs,slice.endMs,slice.durationMs]);
        await touch(db, slice.projectId);
      });
    },
    async persistExport(projectId, id) {
      const ref = await objectFor('exports', projectId, id);
      await persist(ref, exportPath(projectId,id), 'video/mp4', async db => {
        const result = await db.query(`UPDATE ${schema}.exports SET status='ready',failure=NULL WHERE id=$1 AND project_id=$2`, [id,projectId]);
        if (result.rowCount !== 1) throw new Error('Export unavailable.');
        await db.query(`DELETE FROM ${schema}.render_jobs WHERE export_id=$1`, [id]);
      });
    },
    async removeAsset(type, projectId, id) {
      await transaction(pool, async db => {
        const project = await one(db, `SELECT owner_user_id FROM ${schema}.projects WHERE id=$1 FOR UPDATE`, [projectId]);
        if (!project) return;
        if (await one(db,`SELECT 1 FROM ${schema}.render_jobs WHERE project_id=$1`,[projectId])) throw new PublicError('Wait for the current media job to finish.');
        const table = type === 'media' ? 'media' : 'slices';
        const asset = await one(db, `SELECT * FROM ${schema}.${table} WHERE project_id=$1 AND id=$2`, [projectId,id]);
        if (!asset) return;
        if (type === 'media') {
          const dependents = await many(db, `SELECT id FROM ${schema}.slices WHERE project_id=$1 AND source_id=$2`, [projectId,id]);
          for (const cut of dependents) await objects.queueDeletion(db, object('processed-media',project.owner_user_id,projectId,cut.id));
        }
        await objects.queueDeletion(db, object(type === 'media' ? mediaBucket(asset.kind) : 'processed-media',project.owner_user_id,projectId,id));
        await db.query(`DELETE FROM ${schema}.${table} WHERE project_id=$1 AND id=$2`, [projectId,id]);
        await touch(db, projectId);
      });
      await objects.cleanup();
    },
    async replaceAsset(type, projectId, previousId, replacementId) {
      await transaction(pool, async db => {
        const project = await one(db, `SELECT owner_user_id FROM ${schema}.projects WHERE id=$1 FOR UPDATE`, [projectId]);
        const table = type === 'media' ? 'media' : 'slices';
        const previous = await one(db, `SELECT * FROM ${schema}.${table} WHERE project_id=$1 AND id=$2`, [projectId,previousId]);
        const replacement = await one(db, `SELECT * FROM ${schema}.${table} WHERE project_id=$1 AND id=$2`, [projectId,replacementId]);
        if (!project || !previous || !replacement || previousId === replacementId) throw new PublicError('Choose a replacement clip from this project.');
        if (await one(db,`SELECT 1 FROM ${schema}.render_jobs WHERE project_id=$1`,[projectId])) throw new PublicError('Wait for the current media job to finish.');
        const assembly = await getAssembly(db,projectId);
        const replace = track => track.map(clip => {
          if (clip.id !== previousId) return clip;
          const endMs = Math.min(clip.endMs,replacement.duration_ms);
          return savedPlacement(clip) === previousId || endMs - clip.startMs < 100 ? replacementId : { id:replacementId,startMs:clip.startMs,endMs };
        });
        await saveAssembly(db,projectId,type === 'media' ? replace(assembly.audio) : assembly.audio,type === 'slice' ? replace(assembly.cuts) : assembly.cuts);
        await objects.queueDeletion(db, object(type === 'media' ? mediaBucket(previous.kind) : 'processed-media',project.owner_user_id,projectId,previousId));
        await db.query(`DELETE FROM ${schema}.${table} WHERE project_id=$1 AND id=$2`,[projectId,previousId]);
      });
      await objects.cleanup();
    },
    async delete(id, ownerId) {
      const deleted = await transaction(pool, async db => {
        const project = await one(db, `SELECT id FROM ${schema}.projects WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`,[id,ownerId]);
        if (!project) return false;
        if (await one(db, `SELECT 1 FROM ${schema}.render_jobs WHERE project_id=$1`, [id])) throw new PublicError('Wait for the current media job to finish.');
        await db.query(`UPDATE ${schema}.stored_objects SET state='deleting',
          available_at=CASE WHEN state='pending' THEN available_at ELSE now() END WHERE project_id=$1 AND owner_id=$2`,[id,ownerId]);
        await db.query(`DELETE FROM ${schema}.projects WHERE id=$1 AND owner_user_id=$2`,[id,ownerId]);
        return true;
      });
      if (deleted) {
        await rm(join(mediaRoot,id),{recursive:true,force:true});
        await objects.cleanup();
      }
      return deleted;
    },
    async duplicate(project) {
      const copyId = randomUUID();
      const budget = await this.reserveMedia(project.id, 200_000_000);
      const ids = new Map();
      const staged = [];
      try {
        // Stage immutable objects first. The copied metadata only becomes
        // visible when every object and reference is ready to commit.
        const media = await this.listMedia(project.id);
        const slices = await this.listSlices(project.id);
        const { audio,cuts } = await this.getAssembly(project.id);
        const voiceSettings = new Map();
        for (const asset of media) {
          const id = randomUUID();
          const file = mediaPath(copyId,asset.kind,id);
          const ref = object(mediaBucket(asset.kind),project.owner_user_id,copyId,id);
          await copyFile(await this.ensureMedia(project.id,asset.kind,asset.id),file);
          await objects.stage(ref,file,asset.content_type);
          staged.push(ref);
          ids.set(asset.id,id);
          voiceSettings.set(asset.id,await this.getVoiceSettings(asset.id));
        }
        for (const cut of slices) {
          const id = randomUUID();
          const file = slicePath(copyId,id);
          const ref = object('processed-media',project.owner_user_id,copyId,id);
          await copyFile(await this.ensureSlice(project.id,cut.id),file);
          await objects.stage(ref,file,'video/mp4');
          staged.push(ref);
          ids.set(cut.id,id);
        }
        const music = await this.getMusic(project.id);
        const script = await this.getScript(project.id);
        return await transaction(pool,async db => {
          if (!await one(db,`SELECT id FROM ${schema}.projects WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`,[project.id,project.owner_user_id])) throw new PublicError('Project unavailable.');
          const copy = await one(db,`INSERT INTO ${schema}.projects(id,owner_user_id,title,aspect_ratio,project_type) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
            [copyId,project.owner_user_id,`${Array.from(project.title).slice(0,113).join('')} (copy)`,project.aspect_ratio,project.project_type]);
          for (const asset of media) {
            const id = ids.get(asset.id);
            await db.query(`INSERT INTO ${schema}.media(id,project_id,kind,title,content_type,duration_ms) VALUES ($1,$2,$3,$4,$5,$6)`,
              [id,copyId,asset.kind,asset.title,asset.content_type,asset.duration_ms]);
            if (asset.is_image != null) await db.query(`INSERT INTO ${schema}.visual_options VALUES ($1,$2,$3)`,[id,asset.is_image,asset.keep_sound]);
            const voice = voiceSettings.get(asset.id);
            if (voice) await db.query(`INSERT INTO ${schema}.voice_sources(media_id,script,voice,language) VALUES ($1,$2,$3,$4)`,[id,voice.script,voice.voice,voice.language]);
          }
          for (const cut of slices) await db.query(`INSERT INTO ${schema}.slices(id,project_id,source_id,title,start_ms,end_ms,duration_ms) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [ids.get(cut.id),copyId,ids.get(cut.source_id),cut.title,cut.start_ms,cut.end_ms,cut.duration_ms]);
          const remap = track => track.map(clip => ({...clip,id:ids.get(clip.id)}));
          await db.query(`INSERT INTO ${schema}.narration_scripts(project_id,script) VALUES ($1,$2)`,[copyId,script]);
          await saveAssembly(db,copyId,remap(audio),remap(cuts),music);
          for (const ref of staged) await objects.commit(db,ref);
          await db.query(`UPDATE ${schema}.projects SET updated_at=NULL WHERE id=$1`,[copyId]);
          return copy;
        });
      } catch (error) {
        for (const ref of staged) await objects.discard(ref).catch(() => {});
        await rm(join(mediaRoot,copyId),{recursive:true,force:true});
        throw error;
      } finally { releaseStorage(budget); }
    },
    async rename(id, ownerId, name, type) {
      return transaction(pool, async db => {
        const project = await one(db, `SELECT * FROM ${schema}.projects WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`, [id, ownerId]);
        if (!project) return undefined;
        const nextName = title(name);
        const nextType = type == null ? project.project_type : projectType(type);
        if (project.title === nextName && project.project_type === nextType) return project;
        return one(db, `UPDATE ${schema}.projects SET title=$1,project_type=$2,updated_at=now()
          WHERE id=$3 AND owner_user_id=$4 RETURNING *`, [nextName, nextType, id, ownerId]);
      });
    },
    listMedia: projectId => many(pool, `${mediaSelect} WHERE m.project_id=$1 ORDER BY m.seq`, [projectId]),
    getMedia: (projectId, id) => one(pool, `${mediaSelect} WHERE m.project_id=$1 AND m.id=$2`, [projectId, id]),
    listSlices: projectId => many(pool, `${sliceSelect} WHERE s.project_id=$1 ORDER BY s.seq`, [projectId]),
    getSlice: (projectId, id) => one(pool, `${sliceSelect} WHERE s.project_id=$1 AND s.id=$2`, [projectId, id]),
    async getScript(projectId) {
      return (await one(pool, `SELECT script FROM ${schema}.narration_scripts WHERE project_id=$1`, [projectId]))?.script ?? '';
    },
    async saveScript(projectId, script) {
      return transaction(pool, async db => {
        await db.query(`INSERT INTO ${schema}.narration_scripts(project_id,script) VALUES ($1,$2)
          ON CONFLICT(project_id) DO UPDATE SET script=EXCLUDED.script`, [projectId, script]);
        await touch(db, projectId);
      });
    },
    getAssembly: projectId => getAssembly(pool, projectId),
    saveAssembly: (projectId, audio, cuts, music) => transaction(pool, db => saveAssembly(db, projectId, audio, cuts, music)),
    async getMusic(projectId) {
      return (await one(pool, `SELECT track,volume FROM ${schema}.background_music WHERE project_id=$1`, [projectId])) ?? { track: '', volume: 15 };
    },
    getVoiceSettings: id => one(pool, `SELECT script,voice,language FROM ${schema}.voice_sources WHERE media_id=$1`, [id]),
    async getVoiceSource(id) {
      return (await this.getVoiceSettings(id))?.script;
    },
    saveVoiceSource: (id, script, voice = null, language = null) => pool.query(`INSERT INTO ${schema}.voice_sources(media_id,script,voice,language)
      VALUES ($1,$2,$3,$4)`, [id, script, voice, language]),
    setVisualOptions: (id, image, keepSound) => pool.query(`INSERT INTO ${schema}.visual_options(media_id,is_image,keep_sound)
      VALUES ($1,$2,$3)`, [id, Boolean(image), Boolean(keepSound)]),
    async renameAsset(type, projectId, id, name) {
      if (!name || name.length > 120) throw new PublicError('Enter a name of up to 120 characters.');
      const table = type === 'media' ? 'media' : 'slices';
      await transaction(pool, async db => {
        await db.query(`UPDATE ${schema}.${table} SET title=$1 WHERE project_id=$2 AND id=$3`, [name, projectId, id]);
        await touch(db, projectId);
      });
    },
    async hasRender(projectId) {
      return Boolean(await one(pool, `SELECT 1 FROM ${schema}.render_jobs WHERE project_id=$1`, [projectId]));
    },
    async enqueueRender(id, project, snapshot) {
      await transaction(pool, async db => {
        // A single owner lock serializes its queue-limit checks across projects.
        await db.query(`SELECT id FROM ${schema}.users WHERE id=$1 FOR UPDATE`, [project.owner_user_id]);
        if (!await one(db,`SELECT id FROM ${schema}.projects WHERE id=$1 AND owner_user_id=$2 FOR UPDATE`,[project.id,project.owner_user_id])) throw new PublicError('Project unavailable.');
        if (await one(db, `SELECT 1 FROM ${schema}.render_jobs WHERE project_id=$1`, [project.id])) return;
        const count = await one(db, `SELECT count(*) AS n FROM ${schema}.render_jobs j JOIN ${schema}.projects p ON p.id=j.project_id
          WHERE p.owner_user_id=$1`, [project.owner_user_id]);
        if (Number(count.n) >= 8) throw new PublicError('Up to eight exports per account may be pending.');
        await db.query(`INSERT INTO ${schema}.exports(id,project_id,status) VALUES ($1,$2,'rendering')`, [id, project.id]);
        await db.query(`INSERT INTO ${schema}.render_jobs(export_id,project_id,snapshot) VALUES ($1,$2,$3)`, [id, project.id, JSON.stringify(snapshot)]);
      });
    },
    async claimRender() {
      const job = await one(pool, `UPDATE ${schema}.render_jobs SET running=true,attempts=attempts+1,lease_expires=now()+interval '15 minutes' WHERE seq=(
        SELECT seq FROM ${schema}.render_jobs WHERE NOT running ORDER BY seq LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`);
      if (job) job.snapshot = JSON.stringify(job.snapshot);
      return job;
    },
    async finishRender(id, status, failure = null) {
      await transaction(pool, async db => {
        await db.query(`UPDATE ${schema}.exports SET status=$1,failure=$2 WHERE id=$3`, [status, failure, id]);
        await db.query(`DELETE FROM ${schema}.render_jobs WHERE export_id=$1`, [id]);
      });
    },
    async recoverExports() {
      await transaction(pool, async db => {
        const stale = await many(db, `SELECT export_id FROM ${schema}.render_jobs WHERE running AND lease_expires <= now() AND attempts>=2 FOR UPDATE SKIP LOCKED`);
        for (const job of stale) {
          await db.query(`UPDATE ${schema}.exports SET status='failed',failure='interrupted' WHERE id=$1`, [job.export_id]);
          await db.query(`DELETE FROM ${schema}.render_jobs WHERE export_id=$1`, [job.export_id]);
        }
        await db.query(`UPDATE ${schema}.render_jobs SET running=false,lease_expires=NULL WHERE running AND lease_expires <= now() AND attempts<2`);
      });
      return [];
    },
    recoverMediaUploads: () => objects.cleanup(),
    listExports: projectId => many(pool, `SELECT e.id,e.project_id,e.failure,CASE WHEN NOT j.running THEN 'queued' ELSE e.status END AS status
      FROM ${schema}.exports e LEFT JOIN ${schema}.render_jobs j ON j.export_id=e.id WHERE e.project_id=$1 ORDER BY e.seq DESC`, [projectId]),
    getExport: (projectId, id) => one(pool, `SELECT *, 'video/mp4' AS content_type FROM ${schema}.exports
      WHERE project_id=$1 AND id=$2 AND status='ready'`, [projectId, id]),
  };
}
