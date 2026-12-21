import { PublicError } from './public-error.mjs';
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { directoryBytes, reserveStorage, releaseStorage } from './media-limits.mjs';
import { openAccounts } from './accounts.mjs';

const legacyProjectTypes = new Set(['short', 'long', 'custom']);

export function openProjectStore(dataDirectory, { worker = false } = {}) {
  const root = resolve(dataDirectory);
  const mediaRoot = join(root, 'projects');
  mkdirSync(mediaRoot, { recursive: true });

  // The OS releases this SQLite file lock even if the worker process crashes.
  const workerLock = worker ? new DatabaseSync(join(root, 'worker-lock.sqlite')) : null;
  if (workerLock) {
    try { workerLock.exec('BEGIN EXCLUSIVE'); }
    catch { workerLock.close(); throw new Error('Another Studio worker already owns this data directory.'); }
  }
  const db = new DatabaseSync(join(root, 'studio.sqlite'));
  // A short concurrent read must not abort a render completion transaction.
  db.exec('PRAGMA busy_timeout = 5000');
  const accounts = openAccounts(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      aspect_ratio TEXT NOT NULL CHECK (aspect_ratio IN ('9:16', '16:9')),
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS media (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK (kind IN ('video', 'audio')),
      title TEXT NOT NULL,
      content_type TEXT NOT NULL,
      duration_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS slices (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      source_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      start_ms INTEGER NOT NULL,
      end_ms INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS assemblies (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      narration_id TEXT REFERENCES media(id) ON DELETE SET NULL,
      cut_ids TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS exports (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('rendering', 'ready', 'failed'))
    );
    CREATE TABLE IF NOT EXISTS render_jobs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      export_id TEXT NOT NULL UNIQUE REFERENCES exports(id) ON DELETE CASCADE,
      project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
      snapshot TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      running INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS narration_scripts (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      script TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS voice_sources (
      media_id TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
      script TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS visual_options (
      media_id TEXT PRIMARY KEY REFERENCES media(id) ON DELETE CASCADE,
      is_image INTEGER NOT NULL DEFAULT 0,
      keep_sound INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS background_music (
      project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      track TEXT NOT NULL,
      volume INTEGER NOT NULL CHECK (volume BETWEEN 0 AND 100)
    );
  `);
  if (!db.prepare('PRAGMA table_info(assemblies)').all().some(({ name }) => name === 'audio_ids')) {
    db.exec('ALTER TABLE assemblies ADD COLUMN audio_ids TEXT');
  }
  const columns = db.prepare('PRAGMA table_info(projects)').all().map(({ name }) => name);
  if (!columns.includes('project_type')) db.exec('ALTER TABLE projects ADD COLUMN project_type TEXT');
  if (!columns.includes('updated_at')) db.exec('ALTER TABLE projects ADD COLUMN updated_at TEXT');
  if (!columns.includes('owner_user_id')) db.exec('ALTER TABLE projects ADD COLUMN owner_user_id TEXT REFERENCES users(id)');
  db.exec(`
    CREATE INDEX IF NOT EXISTS projects_owner ON projects(owner_user_id);
    CREATE TRIGGER IF NOT EXISTS project_owner_required
      BEFORE INSERT ON projects WHEN NEW.owner_user_id IS NULL
      BEGIN SELECT RAISE(ABORT, 'Project owner required'); END;
    CREATE TRIGGER IF NOT EXISTS project_owner_cannot_be_cleared
      BEFORE UPDATE OF owner_user_id ON projects
      WHEN OLD.owner_user_id IS NOT NULL AND NEW.owner_user_id IS NULL
      BEGIN SELECT RAISE(ABORT, 'Project owner required'); END;
  `);
  for (const table of ['media', 'slices', 'assemblies', 'narration_scripts', 'background_music']) {
    for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
      const row = operation === 'DELETE' ? 'OLD' : 'NEW';
      db.exec(`CREATE TRIGGER IF NOT EXISTS touch_project_${table}_${operation}
        AFTER ${operation} ON ${table} BEGIN
          UPDATE projects SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
          WHERE id = ${row}.project_id;
        END;`);
    }
  }

  const insert = db.prepare('INSERT INTO projects (id, title, aspect_ratio, project_type, owner_user_id) VALUES (?, ?, ?, ?, ?) RETURNING *');
  const list = db.prepare('SELECT * FROM projects WHERE owner_user_id = ? ORDER BY COALESCE(julianday(updated_at), julianday(created_at)) DESC, created_at DESC, id');
  const clearModification = db.prepare('UPDATE projects SET updated_at = NULL WHERE id = ?');
  const get = db.prepare('SELECT * FROM projects WHERE id = ? AND owner_user_id = ?');
  const rename = db.prepare(`UPDATE projects SET title = ?, project_type = ?,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND owner_user_id = ? RETURNING *`);
  const remove = db.prepare('DELETE FROM projects WHERE id = ? AND owner_user_id = ?');
  const addMedia = db.prepare('INSERT INTO media VALUES (?, ?, ?, ?, ?, ?)');
  const mediaQuery = 'SELECT media.*, visual_options.is_image, visual_options.keep_sound FROM media LEFT JOIN visual_options ON visual_options.media_id = media.id';
  const listMedia = db.prepare(mediaQuery + ' WHERE project_id = ? ORDER BY media.rowid');
  const getMedia = db.prepare(mediaQuery + ' WHERE project_id = ? AND id = ?');
  const setVisualOptions = db.prepare('INSERT INTO visual_options VALUES (?, ?, ?)');
  const addSlice = db.prepare('INSERT INTO slices VALUES (?, ?, ?, ?, ?, ?, ?)');
  const sliceQuery = "SELECT slices.*, 'video/mp4' AS content_type, visual_options.is_image, visual_options.keep_sound FROM slices LEFT JOIN visual_options ON visual_options.media_id = slices.source_id";
  const listSlices = db.prepare(sliceQuery + ' WHERE project_id = ? ORDER BY slices.rowid');
  const getSlice = db.prepare(sliceQuery + ' WHERE project_id = ? AND id = ?');
  const getMusic = db.prepare('SELECT track, volume FROM background_music WHERE project_id = ?');
  const saveMusic = db.prepare(`
    INSERT INTO background_music VALUES (?, ?, ?)
    ON CONFLICT(project_id) DO UPDATE SET track = excluded.track, volume = excluded.volume
  `);
  const getAssembly = db.prepare('SELECT narration_id, cut_ids, audio_ids FROM assemblies WHERE project_id = ?');
  const saveAssembly = db.prepare(`
    INSERT INTO assemblies (project_id, narration_id, cut_ids, audio_ids) VALUES (?, ?, ?, ?)
    ON CONFLICT(project_id) DO UPDATE SET narration_id = excluded.narration_id, cut_ids = excluded.cut_ids, audio_ids = excluded.audio_ids
  `);
  const renameAsset = {
    media: db.prepare('UPDATE media SET title = ? WHERE project_id = ? AND id = ?'),
    slice: db.prepare('UPDATE slices SET title = ? WHERE project_id = ? AND id = ?'),
  };
  const deleteAsset = {
    media: db.prepare('DELETE FROM media WHERE project_id = ? AND id = ?'),
    slice: db.prepare('DELETE FROM slices WHERE project_id = ? AND id = ?'),
  };
  const voiceColumns = db.prepare('PRAGMA table_info(voice_sources)').all().map(column => column.name);
  if (!voiceColumns.includes('voice')) db.exec('ALTER TABLE voice_sources ADD COLUMN voice TEXT');
  if (!voiceColumns.includes('language')) db.exec('ALTER TABLE voice_sources ADD COLUMN language TEXT');
  const getVoiceSource = db.prepare('SELECT script, voice, language FROM voice_sources WHERE media_id = ?');
  const saveVoiceSource = db.prepare('INSERT INTO voice_sources (media_id, script, voice, language) VALUES (?, ?, ?, ?)');
  if (!db.prepare('PRAGMA table_info(exports)').all().some(column => column.name === 'failure')) {
    db.exec('ALTER TABLE exports ADD COLUMN failure TEXT');
  }
  const createExport = db.prepare("INSERT INTO exports (id,project_id,status) VALUES (?, ?, 'rendering')");
  const updateExport = db.prepare('UPDATE exports SET status = ?, failure = ? WHERE id = ?');
  const listExports = db.prepare(`SELECT e.id, e.project_id, e.failure,
    CASE WHEN j.running=0 THEN 'queued' ELSE e.status END AS status
    FROM exports e LEFT JOIN render_jobs j ON j.export_id=e.id WHERE e.project_id=? ORDER BY e.rowid DESC`);
  const getExport = db.prepare("SELECT *, 'video/mp4' AS content_type FROM exports WHERE project_id = ? AND id = ? AND status = 'ready'");
  const failedExports = db.prepare("SELECT id, project_id FROM exports WHERE status = 'failed'");
  const getScript = db.prepare('SELECT script FROM narration_scripts WHERE project_id = ?');
  const saveScript = db.prepare(`
    INSERT INTO narration_scripts (project_id, script) VALUES (?, ?)
    ON CONFLICT(project_id) DO UPDATE SET script = excluded.script
  `);

  function validateTitle(title) {
    if (typeof title !== 'string' || !title.trim()) {
      throw new PublicError('Enter a project title.');
    }
    return title.trim();
  }

  function validateType(type) {
    if (type == null || type === '') return null;
    if (!legacyProjectTypes.has(type)) throw new PublicError('Choose a supported project type.');
    return type;
  }

  function readPlacement(projectId, entry, lookup) {
    const id = typeof entry === 'string' ? entry : entry?.id;
    if (typeof id !== 'string') return null;
    const asset = lookup.get(projectId, id);
    if (!asset || asset.kind === 'video') return null;
    const startMs = typeof entry === 'string' ? 0 : entry.startMs;
    const endMs = typeof entry === 'string' ? asset.duration_ms : entry.endMs;
    const full = startMs === 0 && endMs === asset.duration_ms;
    if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) ||
        startMs < 0 || endMs > asset.duration_ms || (!full && endMs - startMs < 100)) return null;
    return { id, startMs, endMs, sourceDurationMs: asset.duration_ms, keepSound: Boolean(asset.keep_sound) };
  }

  function storePlacement({ id, startMs, endMs, sourceDurationMs }) {
    return startMs === 0 && endMs === sourceDurationMs ? id : { id, startMs, endMs };
  }

  return {
    accounts,
    create(ownerId, title, aspectRatio = '9:16', projectType = null) {
      const name = validateTitle(title);
      const type = validateType(projectType);
      if (aspectRatio !== '9:16' && aspectRatio !== '16:9') {
        throw new PublicError('Choose 9:16 or 16:9.');
      }

      const id = randomUUID();
      const directory = join(mediaRoot, id);
      mkdirSync(directory);
      try {
        for (const folder of ['raw', 'slices', 'audio', 'exports']) {
          mkdirSync(join(directory, folder));
        }
        return insert.get(id, name, aspectRatio, type, ownerId);
      } catch (error) {
        rmSync(directory, { recursive: true, force: true });
        throw error;
      }
    },
    list: (ownerId) => list.all(ownerId),
    get: (id, ownerId) => get.get(id, ownerId),
    rename(id, ownerId, title, type) {
      const project = get.get(id, ownerId);
      const name = validateTitle(title);
      const legacyType = type == null ? project?.project_type ?? null : validateType(type);
      if (!project || (project.title === name && project.project_type === legacyType)) return project;
      return rename.get(name, legacyType, id, ownerId);
    },
    reserveMedia(projectId, maximum) {
      const owner = db.prepare('SELECT owner_user_id AS id FROM projects WHERE id=?').get(projectId);
      if (!owner?.id) throw new PublicError('Project unavailable.');
      const used = list.all(owner.id).reduce((sum, p) => sum + directoryBytes(join(mediaRoot, p.id)), 0);
      return reserveStorage(root, owner.id, used, maximum);
    },
    duplicate(project) {
      const expected = ['audio','raw','slices'].reduce((sum, folder) =>
        sum + directoryBytes(join(mediaRoot, project.id, folder)), 0);
      const budget = this.reserveMedia(project.id, Math.max(1, expected));
      try {
        if (budget.remaining < expected) throw new PublicError('Insufficient storage to duplicate this project.');
        return this.copyProject(project);
      } finally { releaseStorage(budget); }
    },
    copyProject(project) {
      const { audio, cuts } = this.getAssembly(project.id);
      const music = this.getMusic(project.id);
      const ids = new Map();
      let copy;
      db.exec('BEGIN');
      try {
        copy = this.create(project.owner_user_id, `${Array.from(project.title).slice(0, 113).join('')} (copy)`, project.aspect_ratio, project.project_type);
        for (const asset of this.listMedia(project.id)) {
          const id = randomUUID();
          copyFileSync(this.mediaPath(project.id, asset.kind, asset.id), this.mediaPath(copy.id, asset.kind, id));
          this.addMedia({ id, projectId: copy.id, kind: asset.kind, title: asset.title,
            contentType: asset.content_type, durationMs: asset.duration_ms });
          if (asset.is_image != null) this.setVisualOptions(id, asset.is_image, asset.keep_sound);
          const source = this.getVoiceSettings(asset.id);
          if (source) this.saveVoiceSource(id, source.script, source.voice, source.language);
          ids.set(asset.id, id);
        }
        for (const slice of this.listSlices(project.id)) {
          const id = randomUUID();
          copyFileSync(this.slicePath(project.id, slice.id), this.slicePath(copy.id, id));
          this.addSlice({ id, projectId: copy.id, sourceId: ids.get(slice.source_id), title: slice.title,
            startMs: slice.start_ms, endMs: slice.end_ms, durationMs: slice.duration_ms });
          ids.set(slice.id, id);
        }
        const remap = (track) => track.map((clip) => ({ ...clip, id: ids.get(clip.id) }));
        this.saveScript(copy.id, this.getScript(project.id));
        this.saveAssembly(copy.id, remap(audio), remap(cuts));
        saveMusic.run(copy.id, music.track, music.volume);
        clearModification.run(copy.id);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        if (copy) rmSync(join(mediaRoot, copy.id), { recursive: true, force: true });
        throw error;
      }
      return copy;
    },
    addMedia: (asset) => addMedia.run(asset.id, asset.projectId, asset.kind, asset.title, asset.contentType, asset.durationMs),
    setVisualOptions: (id, image, keepSound) => setVisualOptions.run(id, Number(image), Number(keepSound)),
    listMedia: (projectId) => listMedia.all(projectId),
    getMedia: (projectId, id) => getMedia.get(projectId, id),
    addSlice: (slice) => addSlice.run(slice.id, slice.projectId, slice.sourceId, slice.title, slice.startMs, slice.endMs, slice.durationMs),
    listSlices: (projectId) => listSlices.all(projectId),
    getSlice: (projectId, id) => getSlice.get(projectId, id),
    renameAsset(type, projectId, id, title) {
      if (!title || title.length > 120) throw new PublicError('Enter a name of up to 120 characters.');
      renameAsset[type].run(title, projectId, id);
    },
    removeAsset: (type, projectId, id) => deleteAsset[type].run(projectId, id),
    replaceAsset(type, projectId, previousId, replacementId) {
      const { cuts, audio } = this.getAssembly(projectId);
      const lookup = type === 'media' ? getMedia : getSlice;
      const duration = lookup.get(projectId, replacementId).duration_ms;
      const replace = (track) => track.map((clip) => {
        if (clip.id !== previousId) return clip;
        const endMs = Math.min(clip.endMs, duration);
        if (storePlacement(clip) === previousId || endMs - clip.startMs < 100) return replacementId;
        return { id: replacementId, startMs: clip.startMs, endMs };
      });
      db.exec('BEGIN');
      try {
        this.saveAssembly(projectId, type === 'media' ? replace(audio) : audio,
          type === 'slice' ? replace(cuts) : cuts);
        deleteAsset[type].run(projectId, previousId);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    getVoiceSource: (id) => getVoiceSource.get(id)?.script,
    getMusic: (projectId) => getMusic.get(projectId) ?? { track: '', volume: 15 },
    getVoiceSettings: (id) => getVoiceSource.get(id),
    saveVoiceSource: (id, script, voice = null, language = null) => saveVoiceSource.run(id, script, voice, language),
    getAssembly(projectId) {
      const assembly = getAssembly.get(projectId);
      if (!assembly) return { audio: [], cuts: [] };
      const audio = assembly.audio_ids ? JSON.parse(assembly.audio_ids) : [assembly.narration_id].filter(Boolean);
      return {
        audio: audio.map((entry) => readPlacement(projectId, entry, getMedia)).filter(Boolean),
        cuts: JSON.parse(assembly.cut_ids).map((entry) => readPlacement(projectId, entry, getSlice)).filter(Boolean),
      };
    },
    saveAssembly(projectId, audio, cuts, music) {
      const narrations = audio.map((entry) => readPlacement(projectId, entry, getMedia));
      const videos = cuts.map((entry) => readPlacement(projectId, entry, getSlice));
      if (narrations.includes(null) || videos.includes(null)) {
        throw new PublicError('Choose clips from this project with valid trim ranges.');
      }
      const values = [projectId, narrations[0]?.id ?? null,
        JSON.stringify(videos.map(storePlacement)), JSON.stringify(narrations.map(storePlacement))];
      if (!music) {
        saveAssembly.run(...values);
        return;
      }
      db.exec('BEGIN');
      try {
        saveAssembly.run(...values);
        saveMusic.run(projectId, music.track, music.volume);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    hasRender: projectId => Boolean(db.prepare('SELECT 1 FROM render_jobs WHERE project_id=?').get(projectId)),
    enqueueRender(id, project, snapshot) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (!this.hasRender(project.id)) {
          const count = db.prepare(`SELECT count(*) AS n FROM render_jobs j JOIN projects p ON p.id=j.project_id
            WHERE p.owner_user_id=?`).get(project.owner_user_id).n;
          if (count >= 8) throw new PublicError('Up to eight exports per account may be pending.');
          createExport.run(id, project.id);
          db.prepare('INSERT INTO render_jobs(export_id,project_id,snapshot) VALUES (?,?,?)')
            .run(id, project.id, JSON.stringify(snapshot));
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    claimRender() {
      return db.prepare(`UPDATE render_jobs SET running=1, attempts=attempts+1 WHERE seq=(
        SELECT seq FROM render_jobs WHERE running=0 ORDER BY seq LIMIT 1
      ) RETURNING *`).get();
    },
    finishRender(id, status, failure = null) {
      db.exec('BEGIN IMMEDIATE');
      try {
        updateExport.run(status, failure, id);
        db.prepare('DELETE FROM render_jobs WHERE export_id=?').run(id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    recoverExports() {
      const interrupted = db.prepare('SELECT export_id AS id, project_id, attempts FROM render_jobs WHERE running=1').all();
      for (const job of interrupted) {
        if (job.attempts >= 2) this.finishRender(job.id, 'failed', 'interrupted');
        else db.prepare('UPDATE render_jobs SET running=0 WHERE export_id=?').run(job.id);
      }
      db.exec("UPDATE exports SET status='failed' WHERE status='rendering' AND id NOT IN (SELECT export_id FROM render_jobs)");
      return [...interrupted, ...failedExports.all()];
    },
    recoverMediaUploads() {
      // Only the exclusive server worker can remove abandoned processing files.
      if (!workerLock) throw new Error('Media recovery requires the worker lock.');
      const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
      const temporary = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:upload|converted)$/;
      for (const project of readdirSync(mediaRoot, { withFileTypes: true })) {
        if (!project.isDirectory() || !uuid.test(project.name)) continue;
        const directory = join(mediaRoot, project.name);
        for (const folder of readdirSync(directory, { withFileTypes: true })) {
          if (!folder.isDirectory() || !['raw', 'audio', 'slices'].includes(folder.name)) continue;
          const path = join(directory, folder.name);
          for (const file of readdirSync(path, { withFileTypes: true })) {
            if (!file.isFile() || !temporary.test(file.name)) continue;
            try { rmSync(join(path, file.name), { force: true }); }
            catch { console.warn('Abandoned media cleanup will be retried on restart.'); }
          }
        }
      }
    },
    listExports: (projectId) => listExports.all(projectId),
    getExport: (projectId, id) => getExport.get(projectId, id),
    getScript: (projectId) => getScript.get(projectId)?.script ?? '',
    saveScript: (projectId, script) => saveScript.run(projectId, script),
    exportPath: (projectId, id) => join(mediaRoot, projectId, 'exports', id + '.mp4'),
    exportWorkPath: (projectId, id) => join(mediaRoot, projectId, 'exports', '.render-' + id),
    slicePath: (projectId, id) => join(mediaRoot, projectId, 'slices', id),
    mediaPath: (projectId, kind, id) => join(mediaRoot, projectId, kind === 'video' ? 'raw' : 'audio', id),
    delete(id, ownerId) {
      const project = get.get(id, ownerId);
      if (!project) return false;

      rmSync(join(mediaRoot, project.id), { recursive: true, force: true });
      remove.run(project.id, ownerId);
      return true;
    },
    close() { db.close(); workerLock?.close(); },
  };
}
