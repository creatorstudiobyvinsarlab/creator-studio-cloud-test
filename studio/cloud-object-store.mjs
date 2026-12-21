import { mkdir, rm, stat, rename } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { PublicError } from './public-error.mjs';
import { transaction } from './postgres-connection.mjs';

const table = 'creator_studio.stored_objects';
const ownerLimit = 200_000_000;
const projectLimit = 800_000_000;
const key = object => [object.bucket, object.ownerId, object.projectId, object.assetId];
const where = 'bucket=$1 AND owner_id=$2 AND project_id=$3 AND asset_id=$4';
const objectFromRow = row => ({ bucket: row.bucket, ownerId: row.owner_id, projectId: row.project_id, assetId: row.asset_id });

// Cloud storage operations use a durable record for each object. Pending
// uploads and queued deletions can be cleaned up after an instance restarts.
export function openCloudObjects(pool, storage) {
  const downloads = new Map();
  async function reserve(object, file, contentType) {
    const info = await stat(file);
    if (!info.isFile() || info.size <= 0 || info.size > (object.bucket === 'audio' ? 10_000_000 : 50_000_000)) {
      throw new PublicError('Media exceeds the cloud storage file size limit.');
    }
    await transaction(pool, async db => {
      await db.query('SELECT pg_advisory_xact_lock(673142109)');
      const { rows: [usage] } = await db.query(`SELECT COALESCE(sum(bytes),0) AS total,
        COALESCE(sum(bytes) FILTER (WHERE owner_id=$1),0) AS own FROM ${table}`, [object.ownerId]);
      if (Number(usage.own) + info.size > ownerLimit || Number(usage.total) + info.size > projectLimit) {
        throw new PublicError('Cloud storage quota reached. Delete unused media or try a smaller file.');
      }
      await db.query(`INSERT INTO ${table}(bucket,owner_id,project_id,asset_id,bytes,content_type,state,available_at)
        VALUES ($1,$2,$3,$4,$5,$6,'pending',now()+interval '15 minutes')`, [...key(object), info.size, contentType]);
    });
  }

  async function remove(object) {
    await storage.remove(object);
    await pool.query(`DELETE FROM ${table} WHERE ${where} AND state <> 'ready'`, key(object));
  }

  return {
    async stage(object, file, contentType) {
      await reserve(object, file, contentType);
      try { await storage.upload({ ...object, file, contentType }); }
      catch (error) {
        await pool.query(`UPDATE ${table} SET state='deleting',available_at=now() WHERE ${where}`, key(object));
        try { await remove(object); } catch { /* Retry from the durable record. */ }
        throw error;
      }
    },
    async commit(db, object) {
      const result = await db.query(`UPDATE ${table} SET state='ready' WHERE ${where} AND state='pending'`, key(object));
      if (result.rowCount !== 1) throw new Error('Cloud object upload record unavailable.');
    },
    queueDeletion: (db, object) => db.query(`UPDATE ${table} SET state='deleting',available_at=now() WHERE ${where}`, key(object)),
    async discard(object) {
      await pool.query(`UPDATE ${table} SET state='deleting',available_at=now() WHERE ${where} AND state='pending'`, key(object));
      const { rows } = await pool.query(`SELECT 1 FROM ${table} WHERE ${where} AND state='deleting'`, key(object));
      if (rows.length) await remove(object).catch(() => {});
    },
    async cleanup() {
      const { rows } = await pool.query(`SELECT bucket,owner_id,project_id,asset_id FROM ${table}
        WHERE state <> 'ready' AND available_at <= now() ORDER BY available_at LIMIT 50`);
      for (const row of rows) {
        try { await remove(objectFromRow(row)); }
        catch { console.warn('Cloud object cleanup will be retried.'); }
      }
    },
    async ensure(object, destination) {
      const { rows: [record] } = await pool.query(`SELECT bytes FROM ${table} WHERE ${where} AND state='ready'`, key(object));
      if (!record) throw new PublicError('Cloud media is unavailable.');
      const info = await stat(destination).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      if (info?.isFile() && info.size === Number(record.bytes)) return destination;
      if (downloads.has(destination)) return downloads.get(destination);
      const transfer = (async () => {
        await mkdir(dirname(destination), { recursive: true });
        const partial = `${destination}.${randomUUID()}.download`;
        try {
          await storage.download({ ...object, destination: partial });
          if ((await stat(partial)).size !== Number(record.bytes)) throw new PublicError('Cloud media download is incomplete.');
          await rename(partial, destination);
          return destination;
        } finally { await rm(partial, { force: true }); }
      })();
      downloads.set(destination, transfer);
      try { return await transfer; }
      finally { downloads.delete(destination); }
    },
  };
}
