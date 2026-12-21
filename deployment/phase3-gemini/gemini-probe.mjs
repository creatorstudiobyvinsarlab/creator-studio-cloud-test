import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openPostgresConnection } from '../../studio/postgres-connection.mjs';
import { openPostgresProjectStore } from '../../studio/postgres-project-store.mjs';
import { createSupabaseStorage } from '../../studio/supabase-storage.mjs';
import { generateGeminiVoiceover } from '../../studio/voice.mjs';
import { renderAssembly } from '../../studio/media.mjs';

const execute = promisify(execFile);
const script = 'Welcome to Creator Studio. This is a cloud narration test.';

async function verifyAudio(file, expectedMs) {
  // Decode the exported track independently of the assembly code.
  const env=Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(path|pathext|systemroot|systemdrive|windir|temp|tmp|tmpdir|home|userprofile|lang|lc_.*|ld_library_path)$/i.test(name)));
  const { stdout } = await execute('ffmpeg', ['-nostdin','-v','error','-i',file,'-map','0:a:0',
    '-ac','1','-ar','8000','-f','s16le','pipe:1'], { env,encoding:'buffer',timeout:30_000,maxBuffer:4_000_000 });
  let peak = 0;
  for (let i=0; i+1<stdout.length; i+=2) peak=Math.max(peak,Math.abs(stdout.readInt16LE(i)));
  if (peak<32 || stdout.length/16<expectedMs-100) throw new Error('Audio is silent or incomplete');
}

export async function probeGemini(fixture, env=process.env) {
  const result = { status:'pending', model:'gemini-3.8-flash-tts' };
  if (env.GEMINI_TEST_ON_START!=='1' || !env.GEMINI_API_KEY) return result;
  let pool,store,project,owner,directory,restarted;
  let stage='connect';
  try {
    pool=await openPostgresConnection({connectionString:env.SUPABASE_DB_URL,ca:env.SUPABASE_DB_CA});
    const storage=createSupabaseStorage({url:env.SUPABASE_URL,secretKey:env.SUPABASE_SECRET_KEY});
    directory=await mkdtemp(join(tmpdir(),'studio-gemini-test-'));
    restarted=await mkdtemp(join(tmpdir(),'studio-gemini-restart-'));
    store=openPostgresProjectStore(pool,storage,directory);
    const id=randomUUID();
    const {token}=await store.accounts.loginWithGoogle(`gemini-test-${id}`,`${id}@example.invalid`);
    owner=await store.accounts.session({headers:{cookie:`studio_session=${token}`}});
    project=await store.create(owner.id,'Synthetic Gemini narration test','16:9');
    stage='generate narration';
    const audioId=await generateGeminiVoiceover(store,project.id,script,env.GEMINI_API_KEY,'Kore','en-US');
    const audio=await store.getMedia(project.id,audioId);
    if (!audio || audio.duration_ms<500 || audio.duration_ms>25000) throw new Error('Unexpected narration duration');
    await store.saveVoiceSource(audioId,script,'Kore','en-US');
    result.narrationSeconds=audio.duration_ms/1000;
    stage='verify private audio';
    const resumed=openPostgresProjectStore(pool,storage,restarted);
    await verifyAudio(await resumed.ensureMedia(project.id,'audio',audioId),audio.duration_ms);
    result.privateAudio='passed';
    stage='prepare visual';
    const source=randomUUID(), cut=randomUUID();
    await copyFile(fixture,resumed.mediaPath(project.id,'video',source));
    await resumed.addMedia({id:source,projectId:project.id,kind:'video',title:'Synthetic video',contentType:'video/mp4',durationMs:30_000});
    await resumed.setVisualOptions(source,false,false);
    await copyFile(fixture,resumed.slicePath(project.id,cut));
    await resumed.addSlice({id:cut,projectId:project.id,sourceId:source,title:'Synthetic clip',startMs:0,endMs:30_000,durationMs:30_000});
    const videoPlacement={id:cut,startMs:0,endMs:audio.duration_ms+500,sourceDurationMs:30_000,keepSound:false};
    const audioPlacement={id:audioId,startMs:0,endMs:audio.duration_ms,sourceDurationMs:audio.duration_ms};
    await resumed.saveAssembly(project.id,[audioPlacement],[videoPlacement]);
    const exportId=randomUUID();
    await resumed.enqueueRender(exportId,project,{project:{id:project.id,aspect_ratio:project.aspect_ratio},cuts:[videoPlacement],narrations:[audioPlacement],music:{track:'',volume:0}});
    stage='render video with narration';
    await renderAssembly(resumed,project,exportId,[videoPlacement],[audioPlacement]);
    stage='verify exported audio';
    if ((await resumed.getExport(project.id,exportId))?.status!=='ready') throw new Error('Export was not persisted');
    await verifyAudio(await resumed.ensureExport(project.id,exportId),audio.duration_ms);
    result.exportedAudio='passed';
    result.status='passed';
  } catch (error) {
    result.status='failed';
    result.stage=stage;
    const http=String(error?.message??'').match(/Gemini TTS HTTP (\d{3})/);
    if (http) result.providerStatus=Number(http[1]);
  } finally {
    if(pool) {
      try {
        if(project && owner) {
          await pool.query('DELETE FROM creator_studio.render_jobs WHERE project_id=$1',[project.id]);
          await store.delete(project.id,owner.id);
          const {rows}=await pool.query('SELECT 1 FROM creator_studio.stored_objects WHERE project_id=$1',[project.id]);
          if(rows.length) throw new Error('Cleanup incomplete');
        }
        if(owner) await pool.query('DELETE FROM creator_studio.users WHERE id=$1',[owner.id]);
        result.cleanup='passed';
      } catch { result.status='failed';result.cleanup='failed'; }
      await pool.end().catch(()=>{});
    }
    for(const path of [directory,restarted].filter(Boolean)) await rm(path,{recursive:true,force:true}).catch(()=>{});
  }
  return result;
}
