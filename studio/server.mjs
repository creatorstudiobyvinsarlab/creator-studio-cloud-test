import { PublicError } from './public-error.mjs';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openProjectStore } from './project-store.mjs';
import { openPostgresConnection } from './postgres-connection.mjs';
import { ensureCloudCutDuration } from './cloud-schema.mjs';
import { openPostgresProjectStore } from './postgres-project-store.mjs';
import { createSupabaseStorage } from './supabase-storage.mjs';
import { cleanFailedExport, cutVideo, importMedia, renderAssembly, serveMedia, trimUploadedAudio } from './media.mjs';
import { generateGeminiVoiceover, generateVoiceover, narrationLanguages, narrationVoices } from './voice.mjs';
import { assemblyView } from './assembly-view.mjs';
import { dashboardView } from './dashboard-view.mjs';
import { exportsView } from './exports-view.mjs';
import { welcomeView } from './welcome-view.mjs';
import { sessionCookie } from './accounts.mjs';
import { googleRoutes } from './google-auth.mjs';
import { authPage, googleButton } from './auth-view.mjs';
import { faviconLinks } from './public-view.mjs';

let publicUrl = null;
try {
  if (process.env.STUDIO_PUBLIC_ORIGIN) publicUrl = new URL(process.env.STUDIO_PUBLIC_ORIGIN);
} catch {
  throw new Error('STUDIO_PUBLIC_ORIGIN must be an HTTPS origin without credentials, path or query.');
}
if (publicUrl && (publicUrl.protocol !== 'https:' || publicUrl.href !== publicUrl.origin + '/')) {
  throw new Error('STUDIO_PUBLIC_ORIGIN must be an HTTPS origin without credentials, path or query.');
}
if (process.env.NODE_ENV === 'production' && (!publicUrl || !process.env.GOOGLE_CLIENT_ID?.trim() || !process.env.GOOGLE_CLIENT_SECRET?.trim())) {
  throw new Error('Production requires an HTTPS public origin and Google OAuth client credentials.');
}
const cloudMode = process.env.STUDIO_STORAGE_MODE === 'cloud';
if (process.env.NODE_ENV === 'production' && !cloudMode) throw new Error('Production requires cloud storage mode.');
const cloudPool = cloudMode ? await openPostgresConnection({
  connectionString: process.env.SUPABASE_DB_URL, ca: process.env.SUPABASE_DB_CA,
}) : null;
if (cloudPool) await ensureCloudCutDuration(cloudPool);
const projects = cloudMode ? openPostgresProjectStore(
  cloudPool,
  createSupabaseStorage({ url: process.env.SUPABASE_URL, secretKey: process.env.SUPABASE_SECRET_KEY }),
  await mkdtemp(join(tmpdir(), 'creator-studio-cloud-')),
) : openProjectStore(resolve(process.env.STUDIO_DATA_DIR ?? '.studio-data'), { worker: true });
const importing = new Set();
const projectMutations = new Set();
const cuttingProjects = new Set();
const mediaJobs = new Map();
let workerActive = false;
const generatingVoice = new Set();
const geminiKey = process.env.GEMINI_API_KEY?.trim();
const voiceKey = geminiKey || (cloudMode ? undefined : process.env.OPENAI_API_KEY?.trim());
const voiceProvider = geminiKey ? 'Google Gemini' : 'OpenAI';
const assemblyClient = readFileSync(new URL('./assembly-client.js', import.meta.url));
const workspaceStyles = readFileSync(new URL('./workspace.css', import.meta.url), 'utf8');
const designStyles = readFileSync(new URL('./design.css', import.meta.url), 'utf8');
const designClient = readFileSync(new URL('./design-client.js', import.meta.url));
const themeClient = readFileSync(new URL('./theme.js', import.meta.url));
const fonts = new Map(['inter', 'manrope'].map(name =>
  [`/fonts/${name}.woff2`, readFileSync(new URL(`./fonts/${name}.woff2`, import.meta.url))]));
const workspaceClient = readFileSync(new URL('./workspace-client.js', import.meta.url));
const welcomeFiles = new Map([
  ['/studio-palette.css', ['text/css; charset=utf-8', './studio-palette.css']],
  ['/choice-menu.css', ['text/css; charset=utf-8', './choice-menu.css']],
  ['/editor-menus.js', ['text/javascript; charset=utf-8', './editor-menus.js']],
  ['/editor.css', ['text/css; charset=utf-8', './editor.css']],
  ['/dashboard.css', ['text/css; charset=utf-8', './dashboard.css']],
  ['/auth.css', ['text/css; charset=utf-8', './auth.css']],
  ['/auth-client.js', ['text/javascript; charset=utf-8', './auth-client.js']],
  ['/google-mark.svg', ['image/svg+xml', './google-mark.svg']],
  ['/favicon.svg', ['image/svg+xml', './favicon.svg']],
  ['/favicon-animated.svg', ['image/svg+xml', './favicon-animated.svg']],
  ...[16, 32, 48].map(size => [`/favicon-${size}.png`, ['image/png', `./favicon-${size}.png`]]),
  ['/welcome.css', ['text/css; charset=utf-8', './welcome.css']],
  ['/welcome-client.js', ['text/javascript; charset=utf-8', './welcome-client.js']],
  ...['market', 'griddle', 'tacos'].map(name =>
    [`/welcome-media/${name}.webp`, ['image/webp', `./welcome-media/${name}.webp`]]),
  ...['vertical', 'landscape'].map(name =>
    [`/welcome-media/${name}.mp4`, ['video/mp4', `./welcome-media/${name}.mp4`]]),
]);
const themePicker = `<button type="button" class="theme-toggle" aria-label="Toggle color theme" title="Toggle color theme">
  <span class="theme-sun" aria-hidden="true">☀</span><span class="theme-moon" aria-hidden="true">☾</span>
</button>`;
const musicTracks = new Map([
  ['soft-focus', { id: 'soft-focus', title: 'Soft Focus' }],
  ['gentle-motion', { id: 'gentle-motion', title: 'Gentle Motion' }],
]);
const musicPath = (id) => fileURLToPath(new URL(`./music/${id}.mp3`, import.meta.url));
const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);
function removeClipFile(path) {
  try { rmSync(path, { force: true }); }
  catch (error) { console.warn('Clip file could not be removed:', error.code); }
}
async function isGeneratedAudio(asset) {
  return (await projects.getVoiceSource(asset.id)) !== undefined ||
    /^AI voiceover(?: \(Gemini\))? \d{4}(?:-\d{2}){5}\.(?:mp3|wav)$/.test(asset.title);
}

function page(response, title, content, status = 200, workspace = false, heading = !workspace, showAccountMenu) {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<script src="/theme.js"></script>
<link rel="preload" href="/fonts/manrope.woff2" as="font" type="font/woff2" crossorigin>
<title>${escapeHtml(title)} · Creator Studio</title>
${faviconLinks}
<style>
*{box-sizing:border-box}body{margin:0;background:var(--page);color:var(--ink);font:16px/1.5 system-ui}
header,main{max-width:1240px;margin:auto;padding:24px}header{border-bottom:1px solid var(--line)}
a{color:var(--accent)}h1{font-size:clamp(2rem,6vw,3.4rem);line-height:1.1}
form,.project{display:flex;gap:12px;align-items:end;flex-wrap:wrap}
.project{justify-content:space-between;align-items:center}
form,.project,details{padding:16px;background:var(--panel);border:1px solid var(--line);border-radius:12px;margin:12px 0}
label{display:grid;gap:4px}input,button,select{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid var(--edge)}
input,select{background:var(--page);color:inherit}button{background:var(--accent);color:var(--accent-ink);cursor:pointer}
textarea{width:100%;resize:vertical;font:inherit;padding:10px;background:var(--page);color:inherit;border:1px solid var(--edge);border-radius:8px}
.voice-script{flex-basis:100%}
small{color:var(--muted)}summary{cursor:pointer}:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
video,audio{width:100%;max-width:420px}video{max-height:360px;background:var(--page)}.media h3{overflow-wrap:anywhere}
.trim-editor{flex-basis:100%;min-width:0}.trim-labels{display:flex;justify-content:space-between}
.trim-rail{position:relative;height:36px;margin:4px 16px 12px;background:var(--page);border-radius:8px}
.trim-selection{position:absolute;top:4px;bottom:4px;background:var(--selection);border:1px solid var(--accent);border-radius:4px;pointer-events:none}
.trim-rail button{position:absolute;top:0;width:30px;height:36px;padding:0;transform:translateX(-50%);touch-action:none;cursor:ew-resize}
.trim-rail button:focus-visible,.trim-rail button:active{z-index:1}
.assembly{display:block}.assembly-controls{display:flex;gap:12px;align-items:end;flex-wrap:wrap;margin:12px 0}
.assembly select{max-width:100%}.assembly li{margin:8px 0;overflow-wrap:anywhere}.assembly li button{margin:4px}
.steps{display:flex;gap:16px;flex-wrap:wrap;margin:24px 0}.steps a{padding:8px 12px;border:1px solid var(--line);border-radius:8px}
.steps a[aria-current="step"]{background:var(--accent);color:var(--accent-ink)}
.assembly-layout{display:grid;grid-template-columns:minmax(190px,1fr) minmax(0,3fr);gap:18px}
.assembly-library,.master-preview,.assembly-track{background:var(--surface);border:1px solid var(--line);padding:12px;border-radius:8px;margin-bottom:12px}
.assembly-library{align-self:start;position:sticky;top:12px;max-height:calc(100vh - 24px);overflow:auto}
.clip-library{display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(92px,1fr))}
.library-clip,.assembly-track li{min-width:0;background:var(--raised);color:var(--ink);overflow-wrap:anywhere;text-align:left}
.library-clip span,.library-clip small,.assembly-track small{display:block}.library-clip video{height:52px;object-fit:cover;pointer-events:none}
.assembly-track ol{display:flex;gap:8px;overflow-x:auto;min-height:100px;padding:8px;list-style:none;border:1px dashed var(--edge);border-radius:8px}
.assembly-track ol:empty::before{content:'Drop clips here';margin:auto;color:var(--muted)}
.assembly-track ol.drop-target{border-color:var(--accent);background:var(--accent-tint)}.assembly-track li{flex:0 0 130px;margin:0;padding:8px;border-radius:6px;cursor:grab}
.track-actions{display:flex}.track-actions button{padding:3px 7px}.master-preview video{display:block;width:auto;max-width:100%;height:min(36vh,360px);margin:auto;object-fit:contain;background:#07080b}
.preview-controls{display:flex;align-items:center;gap:10px;margin-top:10px}.preview-controls input{flex:1;min-width:0}
.voice-note{flex-basis:100%;display:grid;gap:8px}.voice-note + .voice-note{border-top:1px solid var(--line);padding-top:12px}
.audio-workspace{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:24px;align-items:start}
.audio-editor,.audio-library{min-width:0}.audio-library{border-left:1px solid var(--line);padding-left:24px}
.audio-library h3,.audio-editor h3{margin-top:0}.audio-editor #voice-form{align-items:start}
.audio-editor textarea{min-height:220px}.audio-editor #voice-status:empty,.voice-note small:empty{display:none}
.audio-editor .voice-actions{display:flex;gap:8px;flex-wrap:wrap;width:100%}
.audio-editor .voice-actions #reset-voice{background:var(--raised);color:var(--ink)}
.audio-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.audio-card{min-width:0;overflow-wrap:anywhere;border:1px solid var(--line);border-radius:12px;background:var(--panel);padding:12px}
.audio-card h4{margin:0 0 2px}.audio-card audio{width:100%;margin:10px 0;display:block}
.audio-card-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.audio-card-actions button{width:36px;height:34px;padding:0;background:var(--raised);color:var(--ink)}
.audio-card form{background:none;border:0;padding:0;margin:0}.audio-card .rename-audio{margin-top:10px}
.audio-card input{width:100%}.audio-card button:disabled{opacity:.45;cursor:default}
.audio-tag{display:inline-block;margin:4px 0;padding:2px 7px;border-radius:5px;background:var(--recorded-tint);color:var(--recorded-ink)}
.audio-tag.generated{background:var(--accent-tint);color:var(--tag-ink)}
.video-workspace-layout{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-rows:clamp(350px,44vh,460px);gap:16px}
.video-panel{display:flex;flex-direction:column;min-width:0;min-height:0;background:var(--panel);border:1px solid var(--line);border-radius:12px}
.video-panel>h3{margin:0;padding:12px 14px;border-bottom:1px solid var(--line);font-size:1rem}
.video-panel-body{flex:1;min-height:0;overflow:auto;padding:12px;scrollbar-gutter:stable}
.video-panel-body>p:first-child,.video-panel-body>.import-media:first-child{margin-top:0}
.video-panel-body .import-media label,.video-panel-body .import-media input{min-width:0;max-width:100%}
.video-panel-body .import-media p:empty{display:none}
.video-panel-body .audio-grid{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}
.video-panel-body .audio-grid>p{grid-column:1/-1;margin:0}
.video-card video{display:block;width:100%;max-width:none;aspect-ratio:16/9;object-fit:contain;border-radius:6px;margin-bottom:8px}
.video-card .audio-card-actions{margin-top:8px}
.video-preview video{display:block;width:100%;max-width:none;max-height:clamp(130px,22vh,205px);background:#080910}
.video-preview .cut-form{margin-bottom:0}.video-preview-header{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}
.video-preview-header h3{margin:0;overflow-wrap:anywhere}
.audio-card .audio-trim{margin-top:12px;display:grid;gap:8px}.audio-trim .audio-mark{width:auto;padding:4px 8px}
@media(max-width:850px){.audio-grid{grid-template-columns:minmax(0,1fr)}}
@media(max-width:650px){
  .audio-workspace,.video-workspace-layout{grid-template-columns:minmax(0,1fr)}
  .audio-library{border-left:0;padding-left:0}
}
@media(max-width:650px){.assembly-layout{grid-template-columns:1fr}.assembly-library{margin:0;position:static;max-height:none}}
${workspaceStyles}
${designStyles}
</style>
${workspace ? '<link rel="stylesheet" href="/editor.css">' : ''}
<body${workspace ? ' class="project-workspace"' : ''}>
<a class="skip-link" href="#main-content">Skip to content</a>
${workspace ? '' : `<header><a href="/">Creator Studio</a><div class="header-actions">${showAccountMenu ? `<details class="account-menu">
  <summary>Account</summary><div class="account-menu-panel">
  <form method="post" action="/logout"><button type="submit">Log out</button></form></div></details>` : ''}${themePicker}</div></header>`}
<main id="main-content" tabindex="-1">${heading ? `<h1>${escapeHtml(title)}</h1>` : ''}${content}</main>
<script src="/design-client.js" defer></script></body></html>`);
}

function redirect(response, location) {
  response.writeHead(303, { Location: location });
  response.end();
}

async function readForm(request, maxLength = 4096) {
  if (!request.headers['content-type']?.startsWith('application/x-www-form-urlencoded')) {
    throw new PublicError('Submit the project form from Creator Studio.');
  }
  let body = '';
  for await (const chunk of request.setEncoding('utf8')) {
    body += chunk;
    if (body.length > maxLength) throw new PublicError('The project form is too large.');
  }
  return new URLSearchParams(body);
}

const renderAuthPage = (response, title, content, status) => authPage(response, title, content, status, themePicker, escapeHtml);
const testEmail = cloudMode && process.env.STUDIO_OAUTH_TEST_ON === '1'
  ? process.env.GOOGLE_TEST_EMAIL?.trim().toLowerCase() : undefined;
if (cloudMode && process.env.STUDIO_OAUTH_TEST_ON === '1' && !testEmail) {
  throw new Error('Cloud testing requires the dedicated Google test account.');
}
const signInAccounts = testEmail ? {
  ...projects.accounts,
  loginWithGoogle(subject, email) {
    if (email.toLowerCase() !== testEmail) return { status: 'not-allowed' };
    return projects.accounts.loginWithGoogle(subject, email);
  },
} : projects.accounts;
// A cloud proxy can close a long request while the media operation is still
// running. Acknowledge the operation after input is received and report its
// actual result through an authenticated, project-scoped status request.
async function runMediaJob(response, projectId, task, failureMessage, { waitForInput = false, next } = {}) {
  for (const [id, job] of mediaJobs) {
    if (job.status !== 'processing' && job.finished < Date.now() - 20 * 60_000) mediaJobs.delete(id);
  }
  if (mediaJobs.size >= 256) throw new PublicError('Media processing is busy. Try again shortly.');
  const id = randomUUID();
  const job = { projectId, status: 'processing' };
  let accepted = false;
  const accept = () => {
    if (accepted) return;
    accepted = true;
    mediaJobs.set(id, job);
    response.writeHead(202, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ statusUrl: `/projects/${projectId}/jobs/${id}` }));
  };
  if (!waitForInput) accept();
  try {
    await task(accept);
    accept();
    Object.assign(job, { status: 'ready', next });
  } catch (error) {
    if (!accepted) throw error;
    Object.assign(job, { status: 'failed', message: error instanceof PublicError ? error.message : failureMessage });
    if (!(error instanceof PublicError)) console.warn('Cloud media operation failed.');
  } finally {
    job.finished = Date.now();
  }
}
const google = googleRoutes({
  accounts: signInAccounts, page: renderAuthPage, escapeHtml,
  clientId: process.env.GOOGLE_CLIENT_ID?.trim(),
  clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim(),
});
const server = createServer(async (request, response) => {
  let lockedProject;
  try {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Referrer-Policy', 'strict-origin');
    response.setHeader('Content-Security-Policy', [
      "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:", "media-src 'self' blob:", "object-src 'none'",
      "base-uri 'none'", "frame-ancestors 'none'", "form-action 'self' https://accounts.google.com",
    ].join('; '));
    if (publicUrl) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
    if (cloudMode && request.url === '/health' && ['GET','HEAD'].includes(request.method)) {
      response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain' });
      return response.end('ok');
    }
    const port = server.address().port;
    const localOrigin = publicUrl?.origin ?? `http://127.0.0.1:${port}`;
    if (request.headers.host !== (publicUrl?.host ?? `127.0.0.1:${port}`) ||
        (request.method === 'POST' && request.headers.origin !== localOrigin)) {
      return page(response, 'Access denied', '', 403);
    }
    const target = new URL(request.url, localOrigin);
    if (target.origin !== localOrigin) return page(response, 'Access denied', '', 403);
    const { pathname, searchParams } = target;
    if (await google.handle(request, response, { pathname, searchParams, origin: localOrigin })) return;
    if (pathname === '/login' || pathname === '/logout') {
      response.setHeader('Cache-Control', 'no-store');
      if (pathname === '/logout' && request.method === 'POST') {
        await projects.accounts.logout(request);
        response.setHeader('Set-Cookie', sessionCookie('', localOrigin));
        response.setHeader('Clear-Site-Data', '"storage"');
        return redirect(response, '/');
      }
      if (pathname !== '/login' || request.method !== 'GET') return page(response, 'Method not allowed', '', 405);
      if (await projects.accounts.session(request)) return redirect(response, '/projects');
      return renderAuthPage(response, 'Welcome to Creator Studio', googleButton(), 200);
    }
    let account;
    if (pathname === '/projects' || pathname.startsWith('/projects/')) {
      response.setHeader('Cache-Control', 'private, no-store');
      account = await projects.accounts.session(request);
      if (!account) {
        if (request.method === 'GET' && (pathname === '/projects' || /^\/projects\/[a-f0-9-]{36}$/.test(pathname))) {
          return redirect(response, '/login');
        }
        return page(response, 'Log in required', '<p><a href="/login">Log in to Creator Studio</a></p>', 401);
      }
    }
    const welcomeFile = welcomeFiles.get(pathname);
    if (welcomeFile && ['GET', 'HEAD'].includes(request.method)) {
      const [content_type, file] = welcomeFile;
      return await serveMedia(request, response, { content_type }, fileURLToPath(new URL(file, import.meta.url)));
    }
    if (request.method === 'GET' && fonts.has(pathname)) {
      response.writeHead(200, { 'Content-Type': 'font/woff2', 'Cache-Control': 'public, max-age=86400' });
      return response.end(fonts.get(pathname));
    }
    if (['GET', 'HEAD'].includes(request.method) && pathname.startsWith('/music/')) {
      const id = pathname.slice('/music/'.length);
      if (!musicTracks.has(id)) return page(response, 'Music track not found', '', 404);
      return await serveMedia(request, response, { content_type: 'audio/mpeg' }, musicPath(id));
    }
    if (request.method === 'GET' && pathname === '/') {
      if (searchParams.has('notice')) {
        return redirect(response, `/projects?notice=${encodeURIComponent(searchParams.get('notice'))}#project-library`);
      }
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return response.end(welcomeView(Boolean(await projects.accounts.session(request)), themePicker));
    }
    if (request.method === 'GET' && pathname === '/projects') {
      const cards = await Promise.all((await projects.list(account.id)).map(async (project) => {
        const cut = (await projects.listSlices(project.id))[0];
        const raw = cut ? null : (await projects.listMedia(project.id)).find((asset) => asset.kind === 'video');
        const previewUrl = cut ? `/projects/${project.id}/slices/${cut.id}`
          : raw ? `/projects/${project.id}/media/${raw.id}` : '';
        return { ...project, previewUrl };
      }));
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return response.end(dashboardView(cards, escapeHtml, themePicker, account.email));
    }
    if (request.method === 'POST' && pathname === '/projects') {
      const form = await readForm(request);
      const project = await projects.create(account.id, form.get('title'), form.get('aspectRatio'), form.get('projectType'));
      return redirect(response, `/projects/${project.id}${form.get('source') === 'dashboard' ? '?notice=created' : ''}`);
    }

    if (request.method === 'GET' && pathname === '/assembly-client.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return response.end(assemblyClient);
    }
    if (request.method === 'GET' && pathname === '/design-client.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return response.end(designClient);
    }
    if (request.method === 'GET' && pathname === '/theme.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return response.end(themeClient);
    }
    if (request.method === 'GET' && pathname === '/workspace-client.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      return response.end(workspaceClient);
    }
    const match = /^\/projects\/([a-f0-9-]{36})(?:\/(rename|duplicate|delete|media|cut|slices|assembly|exports|voice|manage-media|manage-cut|trim-audio|jobs)(?:\/([a-f0-9-]{36}))?)?$/.exec(pathname);
    const project = match && await projects.get(match[1], account.id);
    if (project) {
      const path = `/projects/${project.id}`;
      if (match[2] === 'jobs' && match[3] && request.method === 'GET') {
        const job = mediaJobs.get(match[3]);
        if (job?.projectId !== project.id) return page(response, 'Media job unavailable', '', 404);
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return response.end(JSON.stringify({ status: job.status, message: job.message, next: job.next }));
      }
      if (match[2] === 'exports' && !match[3] && request.method === 'GET') {
        const latest = (await projects.listExports(project.id))[0];
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return response.end(JSON.stringify({ status: latest?.status ?? 'none' }));
      }
      if (cloudMode && request.method === 'POST') {
        if (projectMutations.has(project.id)) {
          if (['media', 'cut', 'trim-audio', 'voice'].includes(match[2])) {
            response.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8' });
            return response.end('Another media operation is still processing in this project. Wait for it to finish and try again.');
          }
          return page(response, 'Project is processing another change', `<p><a href="${path}">Try again</a></p>`, 409);
        }
        projectMutations.add(project.id);
        lockedProject = project.id;
      }
      if (match[2] === 'trim-audio' && match[3] && request.method === 'POST') {
        const asset = await projects.getMedia(project.id, match[3]);
        if (asset?.kind !== 'audio' || await isGeneratedAudio(asset)) return page(response, 'Uploaded audio not found', '', 404);
        if (await projects.hasRender(project.id) || cuttingProjects.has(project.id)) {
          response.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8' });
          return response.end('Wait for the current media job to finish.');
        }
        cuttingProjects.add(project.id);
        try {
          const form = await readForm(request);
          const task = async () => {
            const id = await trimUploadedAudio(projects, project.id, asset, form);
            await projects.replaceAsset('media', project.id, asset.id, id);
            removeClipFile(projects.mediaPath(project.id, 'audio', asset.id));
          };
          if (cloudMode) return await runMediaJob(response, project.id, task, 'Could not trim this clip. Try again.');
          await task();
          response.writeHead(201);
          return response.end();
        } catch (error) {
          if (!(error instanceof PublicError)) console.error('Audio trim failed.');
          response.writeHead(error instanceof PublicError ? 400 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
          return response.end(error instanceof PublicError ? error.message : 'Could not trim this clip.');
        } finally {
          cuttingProjects.delete(project.id);
        }
      }
      if (['manage-media', 'manage-cut'].includes(match[2]) && match[3] && request.method === 'POST') {
        const type = match[2] === 'manage-media' ? 'media' : 'slice';
        const asset = type === 'media' ? await projects.getMedia(project.id, match[3]) : await projects.getSlice(project.id, match[3]);
        if (!asset) return page(response, 'Clip not found', '', 404);
        const form = await readForm(request);
        const section = asset.kind === 'audio' ? 'voice' : 'video-workspace';
        if (form.get('intent') === 'delete') {
          if (await projects.hasRender(project.id) || cuttingProjects.has(project.id) || generatingVoice.has(project.id)) {
            return page(response, 'Wait for project processing to finish', `<a href="${path}#${section}">Back to project</a>`, 409);
          }
          const dependents = type === 'media' && asset.kind === 'video'
            ? (await projects.listSlices(project.id)).filter((cut) => cut.source_id === asset.id) : [];
          await projects.removeAsset(type, project.id, asset.id);
          for (const cut of dependents) removeClipFile(projects.slicePath(project.id, cut.id));
          removeClipFile(type === 'media' ? projects.mediaPath(project.id, asset.kind, asset.id) : projects.slicePath(project.id, asset.id));
        } else {
          await projects.renameAsset(type, project.id, asset.id, form.get('title')?.trim());
        }
        return redirect(response, `${path}#${section}`);
      }
      if (match[2] === 'voice' && !match[3] && request.method === 'POST') {
        const form = await readForm(request, 48000);
        if (!await projects.get(project.id, account.id)) return page(response, 'Project not found', '', 404);
        const script = form.get('script') ?? '';
        const title = form.get('title')?.trim();
        const previousId = form.get('replace');
        if (title?.length > 120) throw new PublicError('Enter a clip name of up to 120 characters.');
        if (previousId && (!await projects.getMedia(project.id, previousId) || !await projects.getVoiceSource(previousId))) {
          throw new PublicError('Choose a generated voiceover from this project.');
        }
        if (script.length > 3500) throw new PublicError('Keep the narration script to 3,500 characters or fewer.');
        if (!previousId) await projects.saveScript(project.id, script);
        if (form.get('intent') !== 'generate') return redirect(response, `${path}?voice=saved#voice`);

        if (!script.trim() || !voiceKey || (previousId && await projects.hasRender(project.id)) || generatingVoice.has(project.id)) {
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          return response.end(!script.trim() ? 'Enter a script to generate narration.' :
            !voiceKey ? (cloudMode ? 'Gemini narration is temporarily unavailable. Your script was saved.' : 'Set GEMINI_API_KEY or OPENAI_API_KEY and restart Creator Studio. Your script was saved.') :
              'A voiceover is already being generated for this project.');
        }
        generatingVoice.add(project.id);
        try {
          const voice = form.get('voice') ?? 'Kore';
          const language = form.get('language') ?? 'auto';
          const task = async () => {
            const id = geminiKey
              ? await generateGeminiVoiceover(projects, project.id, script, voiceKey, voice, language)
              : await generateVoiceover(projects, project.id, script, voiceKey);
            await projects.saveVoiceSource(id, script, geminiKey ? voice : null, geminiKey ? language : null);
            if (title) await projects.renameAsset('media', project.id, id, title);
            if (previousId) {
              await projects.replaceAsset('media', project.id, previousId, id);
              removeClipFile(projects.mediaPath(project.id, 'audio', previousId));
            }
          };
          if (cloudMode) return await runMediaJob(response, project.id, task,
            'Voice generation failed. Your script was saved. Try again.', { next: `${path}?voice=generated#voice` });
          await task();
          return redirect(response, `${path}?voice=generated#voice`);
        } catch (error) {
          response.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
          return response.end(error instanceof PublicError
            ? error.message : 'Voice generation failed. Your script was saved. Try again.');
        } finally {
          generatingVoice.delete(project.id);
        }
      }
      if (match[2] === 'exports' && match[3] && ['GET', 'HEAD'].includes(request.method)) {
        const asset = await projects.getExport(project.id, match[3]);
        if (!asset) return page(response, 'Export not found', '', 404);
        if (searchParams.has('download')) {
          response.setHeader('Content-Disposition', `attachment; filename="creator-studio-${asset.id}.mp4"`);
        }
        await projects.ensureExport?.(project.id, asset.id);
        return await serveMedia(request, response, asset, projects.exportPath(project.id, asset.id));
      }
      if (match[2] === 'exports' && !match[3] && request.method === 'POST') {
        if (cuttingProjects.has(project.id) || generatingVoice.has(project.id)) {
          return redirect(response, `${path}?export=busy#exports`);
        }
        const { audio: narrations, cuts } = await projects.getAssembly(project.id);
        if (!cuts.length) {
          return redirect(response, `${path}?export=blocked#exports`);
        }
        const duration = (clips) => clips.reduce((sum, clip) => sum + clip.endMs - clip.startMs, 0);
        const missing = duration(narrations) - duration(cuts);
        if (missing > 50) {
          return redirect(response, `${path}?export=blocked#exports`);
        }
        const id = randomUUID();
        const music = await projects.getMusic(project.id);
        await projects.enqueueRender(id, project, { project: { id: project.id, aspect_ratio: project.aspect_ratio }, cuts, narrations, music });
        void drainRenderQueue();
        return redirect(response, `${path}#exports`);
      }
      if (match[2] === 'assembly' && !match[3] && request.method === 'POST') {
        const form = await readForm(request, 26000);
        if (!await projects.get(project.id, account.id)) return page(response, 'Project not found', '', 404);
        const cutIds = form.getAll('cut');
        const audioIds = form.has('narration') && !form.has('audio')
          ? [form.get('narration')].filter(Boolean) : form.getAll('audio');
        if (cutIds.length > 60 || audioIds.length > 60) throw new PublicError('Each track can contain up to 60 clips.');
        const decode = (value) => {
          if (!value.startsWith('{')) return value;
          try { return JSON.parse(value); }
          catch { throw new PublicError('Invalid clip trim. Check the assembly and try again.'); }
        };
        const track = form.get('music');
        const volume = Number(form.get('musicVolume'));
        if (track !== null && ((track && !musicTracks.has(track)) || !Number.isInteger(volume) || volume < 0 || volume > 100)) {
          throw new PublicError('Choose a background track and a volume between 0 and 100.');
        }
        await projects.saveAssembly(project.id, audioIds.map(decode), cutIds.map(decode),
          track === null ? undefined : { track, volume });
        return redirect(response, `${path}?assembly=saved#exports`);
      }
      if (match[2] === 'slices' && match[3] && ['GET', 'HEAD'].includes(request.method)) {
        const slice = await projects.getSlice(project.id, match[3]);
        if (!slice) return page(response, 'Cut not found', '', 404);
        await projects.ensureSlice?.(project.id, slice.id);
        return await serveMedia(request, response, slice, projects.slicePath(project.id, slice.id));
      }
      if (match[2] === 'cut' && match[3] && request.method === 'POST') {
        const source = await projects.getMedia(project.id, match[3]);
        if (source?.kind !== 'video') return page(response, 'Video not found', '', 404);
        if (await projects.hasRender(project.id) || cuttingProjects.has(project.id)) {
          response.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8' });
          return response.end('Wait for the current media job to finish.');
        }
        cuttingProjects.add(project.id);
        try {
          const form = await readForm(request);
          const previousId = form.get('replace');
          if (previousId && (await projects.getSlice(project.id, previousId))?.source_id !== source.id) {
            throw new PublicError('Choose a cut from this source video.');
          }
          const task = async () => {
            const id = await cutVideo(projects, project.id, source, form);
            if (previousId) {
              await projects.replaceAsset('slice', project.id, previousId, id);
              removeClipFile(projects.slicePath(project.id, previousId));
            }
          };
          if (cloudMode) return await runMediaJob(response, project.id, task, 'Could not save the cut. Try again.');
          await task();
          response.writeHead(201);
          return response.end();
        } catch (error) {
          if (!(error instanceof PublicError)) console.error('Video cut failed.');
          response.writeHead(error instanceof PublicError ? 400 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
          return response.end(error instanceof PublicError ? error.message : 'Could not save the cut. Try a shorter range.');
        } finally {
          cuttingProjects.delete(project.id);
        }
      }
      if (match[2] === 'media' && match[3] && ['GET', 'HEAD'].includes(request.method)) {
        const asset = await projects.getMedia(project.id, match[3]);
        if (!asset) return page(response, 'Media not found', '', 404);
        await projects.ensureMedia?.(project.id, asset.kind, asset.id);
        return await serveMedia(request, response, asset, projects.mediaPath(project.id, asset.kind, asset.id));
      }
      if (match[2] === 'media' && !match[3] && request.method === 'POST') {
        if (importing.has(project.id)) {
          response.writeHead(409);
          return response.end('Wait for the current upload to finish.');
        }
        importing.add(project.id);
        try {
          const title = new URL(request.url, localOrigin).searchParams.get('filename') ?? '';
          const sound = searchParams.get('sound');
          const task = onReceived => importMedia(request, projects, project.id, title, {
            muteSound: sound === 'mute', keepSound: sound === 'keep',
            imageSeconds: searchParams.get('seconds') ?? 3, onReceived,
          });
          if (cloudMode) return await runMediaJob(response, project.id, task, 'Import could not be completed. Try again.', { waitForInput: true });
          await task();
          response.writeHead(201);
          return response.end();
        } catch (error) {
          if (!(error instanceof PublicError)) throw error;
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          return response.end(error.message);
        } finally {
          importing.delete(project.id);
        }
      }
      if (request.method === 'GET' && !match[2]) {
        const [media, savedCuts, assembly, exports] = await Promise.all([
          projects.listMedia(project.id), projects.listSlices(project.id), projects.getAssembly(project.id), projects.listExports(project.id),
        ]);
        const audio = media.filter((asset) => asset.kind === 'audio');
        const videos = media.filter((asset) => asset.kind === 'video');
        const projectMusic = await projects.getMusic(project.id);
        const trimRail = `
            <div class="trim-editor">
              <div class="trim-labels"><small>Drag the handles to trim</small><small class="trim-length"></small></div>
              <div class="trim-rail">
                <div class="trim-selection"></div>
                <button type="button" class="trim-handle" data-edge="start" role="slider" aria-label="Trim in point" style="left:0%">[</button>
                <button type="button" class="trim-handle" data-edge="end" role="slider" aria-label="Trim out point" style="left:100%">]</button>
              </div>
            </div>
        `;
        const trim = `
          <form class="cut-form" method="post">
            <input name="replace" type="hidden">
            ${trimRail}
            <div class="cut-fields">
              <label>Cut name<input name="title" required maxlength="120"></label>
              <div class="cut-point">
                <label>In (seconds)<input name="start" type="number" min="0" step="0.001" required></label>
                <button type="button" data-mark="start">Mark In</button>
              </div>
              <div class="cut-point">
                <label>Out (seconds)<input name="end" type="number" min="0" step="0.001" required></label>
                <button type="button" data-mark="end">Mark Out</button>
              </div>
            </div>
            <div class="cut-actions">
              <button type="submit" data-save-cut>Save cut</button>
              <div data-full-cut><button type="submit" value="full">Save full video</button></div>
            </div>
            <small role="status"></small>
          </form>`;
        const videoCard = (asset, source, saved = false) => {
          const label = escapeHtml(asset.title);
          const route = `${path}/${saved ? 'manage-cut' : 'manage-media'}/${asset.id}`;
          return `<article class="audio-card video-card" data-search-item data-kind="${saved ? 'cut' : asset.is_image ? 'image' : 'video'}" data-name="${label}">
            <video muted playsinline preload="none" aria-hidden="true"
              data-preview="${path}/${saved ? 'slices' : 'media'}/${asset.id}#t=0.001"></video>
            <h4 title="${label}">${label}</h4><small class="video-card-duration">${(asset.duration_ms / 1000).toFixed(1)} s</small>
            <div class="audio-card-actions">
              <button type="button" data-rename-audio aria-expanded="false" aria-label="Rename ${label}" title="Rename">Aa</button>
              <button type="button" data-edit-video data-title="${label}" data-source="${path}/media/${source.id}"
                data-cut-url="${path}/cut/${source.id}" data-replace="${saved ? asset.id : ''}"
                data-start="${(asset.start_ms ?? 0) / 1000}" data-end="${(asset.end_ms ?? source.duration_ms) / 1000}"
                data-duration="${source.duration_ms / 1000}" aria-label="Edit ${label}" title="Edit video">✎</button>
              <form method="post" action="${route}">
                <button name="intent" value="delete" data-delete="${saved ? 'Delete this saved clip?' : 'Delete this video and its saved cuts?'}"
                  aria-label="Delete ${label}" title="Delete">×</button>
              </form>
            </div>
            <div hidden><form class="rename-audio" method="post" action="${route}">
              <label>Clip name<input name="title" required maxlength="120" value="${label}"></label>
              <button name="intent" value="rename">Save name</button>
            </form></div>
          </article>`;
        };
        const videoCards = videos.filter((asset) => !asset.is_image).map((asset) => videoCard(asset, asset)).join('');
        const imageCards = videos.filter((asset) => asset.is_image).map((asset) => videoCard(asset, asset)).join('');
        const audioCard = async (asset, generated) => {
          const source = await projects.getVoiceSettings(asset.id);
          const script = source?.script;
          const label = escapeHtml(asset.title);
          return `<article class="audio-card audio-row" data-search-item data-kind="${generated ? 'ai' : 'uploaded'}" data-name="${label}">
            <button type="button" class="audio-play" data-audio-play aria-label="Play ${label}" aria-pressed="false">▶</button>
            <div class="audio-row-info"><h4 title="${label}">${label}</h4><small>${(asset.duration_ms / 1000).toFixed(1)} s</small>
            <small class="audio-tag${generated ? ' generated' : ''}">${generated ? 'AI voice' : 'Recording'}</small></div>
            <audio controls hidden preload="none" aria-label="Preview ${label}" src="${path}/media/${asset.id}"></audio>
            <div class="audio-card-actions">
              <button type="button" data-rename-audio aria-expanded="false" aria-label="Rename ${label}" title="Rename">Aa</button>
              ${generated ? `<button type="button" data-edit-audio="${asset.id}" data-title="${label}" data-voice="${escapeHtml(source?.voice ?? 'Kore')}" data-language="${escapeHtml(source?.language ?? 'auto')}" data-script="${escapeHtml(script ?? '').replace(/\r\n?|\n/g, '&#10;')}"
                aria-label="Edit script for ${label}" title="${script === undefined ? 'Original script unavailable' : 'Edit script'}" ${script === undefined ? 'disabled' : ''}>✎</button>` :
                `<button type="button" data-trim-audio aria-expanded="false" aria-label="Trim ${label}" title="Trim audio">✎</button>`}
              <form method="post" action="${path}/manage-media/${asset.id}">
                <button name="intent" value="delete" data-delete="Delete this audio clip?" aria-label="Delete ${label}" title="Delete">×</button>
              </form>
            </div>
            <div hidden>
              <form class="rename-audio" method="post" action="${path}/manage-media/${asset.id}">
                <label>Clip name<input name="title" required maxlength="120" value="${label}"></label>
                <button name="intent" value="rename">Save name</button>
              </form>
            </div>
            ${generated ? '' : `<div hidden>
              <form class="audio-trim" method="post" action="${path}/trim-audio/${asset.id}">
                ${trimRail}
                <label>Start (seconds)<input type="number" name="start" value="0" required min="0" step="0.001"></label>
                <button type="button" class="audio-mark" data-mark="start">Use playhead for start</button>
                <label>End (seconds)<input type="number" name="end" value="${asset.duration_ms / 1000}" required min="0" max="${asset.duration_ms / 1000}" step="0.001"></label>
                <button type="button" class="audio-mark" data-mark="end">Use playhead for end</button>
                <button type="submit" class="audio-mark">Save trim</button>
                <small>Saving keeps only the selected range in this project.</small>
                <small role="status"></small>
              </form>
            </div>`}
          </article>`;
        };
        const audioCards = (await Promise.all(audio.map(async asset => audioCard(asset, await isGeneratedAudio(asset))))).join('');
        const videoSources = new Map(videos.map((asset) => [asset.id, asset]));
        const slices = savedCuts.map((slice) => videoCard(slice, videoSources.get(slice.source_id), true)).join('');
        const uploadForm = (type, label, accept) => `<form class="import-media" action="${path}/media">
          <label>${label}<input name="media" type="file" accept="${accept}" multiple required></label>
          <button type="submit">Import ${type}</button><p role="status"></p></form>`;
        return page(response, project.title, `
          <div class="workspace-toolbar">
            <div class="workspace-title"><a class="project-back" href="/projects" aria-label="Back to projects" title="Creator Studio projects"><i aria-hidden="true"></i><span>Creator Studio</span></a>
              <h1 title="${escapeHtml(project.title)}">${escapeHtml(project.title)}</h1><small>${project.aspect_ratio}</small></div>
            <nav class="steps" aria-label="Project steps">
              <a href="#video-workspace">Video</a><a href="#voice">Audio</a><a href="#assembly">Editor</a><a href="#exports">Export</a>
            </nav>
            <div class="workspace-utilities">${themePicker}<details class="workspace-settings"><summary>Project settings</summary><div>
              <form method="post" action="${path}/rename">
                <label>Project title<input name="title" value="${escapeHtml(project.title)}" required maxlength="120"></label>
                <button>Save title</button>
              </form>
              <p>Deleting this project permanently removes its local media.</p>
              <form method="post" action="${path}/delete"><button data-delete="Delete this project and its local media?">Delete project</button></form>
            </div></details></div>
          </div>
          <div class="workspace-stage">
          <section id="video-workspace">
            <div class="screen-heading"><h2>Video</h2>
              <div class="mobile-actions">
                <button type="button" data-expand-library data-library-target="video-upload-content">Import</button>
                <button type="button" data-expand-library data-library-target="video-source-content">Sources</button>
                <button type="button" data-expand-library data-library-target="video-cuts-content">Saved cuts</button>
              </div>
            </div>
            <div class="video-workspace-layout">
              <section class="video-panel video-uploader" aria-labelledby="video-uploader-heading">
                <h3 id="video-uploader-heading">Video uploader</h3>
                <div class="video-panel-body"><div id="video-upload-content" data-library-content data-library-title="Import video or images">
                  <form class="import-media visual-import" action="${path}/media">
                    <label>Media type<select name="mediaType"><option value="video">Video</option><option value="image">Image</option></select></label>
                    <label data-video-sound>Original sound<select name="sound">
                      <option value="mute">Mute</option><option value="keep">Keep</option>
                    </select></label>
                    <label data-image-duration hidden>Image duration (seconds)<input name="seconds" type="number" min="1" max="30" value="3" required></label>
                    <label class="media-file">Files<input name="media" type="file" accept=".mp4" multiple required></label>
                    <button type="submit">Import media</button><p role="status"></p>
                  </form>
                </div></div>
              </section>
              <section class="video-panel video-library-group imported-videos" aria-labelledby="imported-videos-heading">
                <h3 id="imported-videos-heading">Imported videos <button type="button" class="expand-library" data-expand-library aria-haspopup="dialog" aria-label="Expand imported videos">Expand</button></h3>
                <div class="video-panel-body" tabindex="0" aria-label="Imported video cards">
                  <div id="video-source-content" data-library-content data-library-title="Imported videos and images" data-filter-panel>
                    <div class="library-filters"><label>Find media<input type="search" placeholder="Search sources" data-filter-query></label>
                      <label>Type<select data-filter-kind aria-label="Media filter"><option value="">All media</option><option value="video">Videos</option><option value="image">Images</option></select></label></div>
                    <div class="audio-grid">${videoCards}${imageCards}${videoCards || imageCards ? '' : '<p>Import a video or image to start.</p>'}</div>
                    <p class="filter-empty" hidden>No sources match.</p>
                  </div>
                </div>
              </section>
              <section class="video-panel" id="video-editor" aria-labelledby="video-editor-heading">
                <h3 id="video-editor-heading">Video editor</h3>
                <div class="video-panel-body">
                  <div id="video-editor-empty" class="empty-state editor-empty"><span class="empty-icon" aria-hidden="true">▷</span>
                    <h3>Choose a clip to edit</h3><p>Open a video or image, then save the full clip or select a range.</p>
                    <button type="button" class="button-secondary" data-expand-library data-library-target="video-source-content">Browse sources</button></div>
                  <div class="video-preview" hidden>
                    <div class="video-preview-header"><h3 id="video-editor-title"></h3>
                      <button type="button" id="close-video-editor" class="button-secondary">Close editor</button></div>
                    <video controls playsinline preload="metadata" aria-label="Video editor preview"></video>
                    ${trim}
                  </div>
                </div>
              </section>
              <section class="video-panel video-library-group generated-videos" aria-labelledby="generated-videos-heading">
                <h3 id="generated-videos-heading">Generated videos <button type="button" class="expand-library" data-expand-library aria-haspopup="dialog" aria-label="Expand generated videos">Expand</button></h3>
                <div class="video-panel-body" tabindex="0" aria-label="Generated video cards">
                  ${searchParams.get('video') === 'saved' ? '<p role="status">Video clip saved.</p>' : ''}
                  <div id="video-cuts-content" data-library-content data-library-title="Saved cuts" data-filter-panel>
                    <div class="library-filters"><label>Find a cut<input type="search" placeholder="Search saved cuts" data-filter-query></label></div>
                    <div class="audio-grid">${slices || '<p>Save a full video or a cut to use in Assembly.</p>'}</div>
                    <p class="filter-empty" hidden>No saved cuts match.</p>
                  </div>
                </div>
              </section>
            </div>
          </section>
          <section id="voice" hidden>
            <div class="screen-heading"><h2>Audio</h2>
              <div class="mobile-actions" aria-label="Audio workspace view">
                <button type="button" data-audio-view="script" aria-pressed="true">Script</button>
                <button type="button" data-audio-view="clips" aria-pressed="false">Clips</button>
              </div>
            </div>
            <div class="audio-workspace" data-mobile-view="script">
              <div class="audio-editor">
                ${searchParams.get('voice') === 'saved' ? '<p role="status">Script saved.</p>' : ''}
                <form id="voice-form" method="post" action="${path}/voice">
                  <p id="voice-editing" class="voice-script" hidden></p>
                  <div id="voice-notes" class="voice-script"><div class="voice-note">
                    <label>Narration script<textarea name="script" rows="8" maxlength="3500">${searchParams.get('voice') === 'generated' ? '' : escapeHtml(await projects.getScript(project.id))}</textarea></label>
                    <label>Audio clip name (optional)<input name="title" maxlength="120"></label>
                    <small role="status"></small>
                  </div></div>
                  ${geminiKey ? `<div class="narration-options">
                    <label>Language or accent<select name="language">${Array.from(narrationLanguages, ([code, label]) => `<option value="${code}">${label}</option>`).join('')}</select></label>
                    <label>Narrator<select name="voice">${Array.from(narrationVoices, ([name, label]) => `<option value="${name}">${label}</option>`).join('')}</select></label>
                  </div>` : ''}
                  <div class="voice-actions">
                    <button id="generate-voice" type="submit" value="generate" ${voiceKey ? '' : 'disabled'}>Generate voiceover</button>
                    <button id="reset-voice" type="button">Reset</button>
                  </div>
                  <p id="voice-status" role="status"></p>
                </form>
                <small>${voiceKey
                  ? `Generation sends scripts to ${voiceProvider}. ${cloudMode ? 'The free service may use submitted content to improve its products. Avoid private or confidential information. ' : ''}Disclose AI-generated narration when publishing.`
                  : cloudMode ? 'AI voice generation is temporarily unavailable. You can upload a recording in Clips.'
                    : 'AI voice generation is off. Launch Creator Studio with <code>-Gemini</code> to enable it, or open Clips to upload a recording.'}</small>
              </div>
              <div class="audio-library">
                <h3>Audio clips</h3>
                ${searchParams.get('voice') === 'generated' ? '<p role="status">Audio saved.</p>' : ''}
                ${uploadForm('audio', 'Upload recording', '.wav,.mp3,.m4a')}
                <div class="filterable-library" data-filter-panel>
                  <div class="library-filters">
                    <label>Find audio<input type="search" placeholder="Search clips" data-filter-query></label>
                    <label>Source<select data-filter-kind aria-label="Audio source"><option value="">All audio</option><option value="ai">AI voices</option><option value="uploaded">Recordings</option></select></label>
                  </div>
                  <div class="audio-grid audio-list">${audioCards || '<div class="empty-state"><p>Generate a voiceover or upload your first recording.</p></div>'}</div>
                  <p class="filter-empty" hidden>No audio clips match.</p>
                </div>
              </div>
            </div>
          </section>
          ${assemblyView(path, project, videos, audio, savedCuts, assembly, escapeHtml, [...musicTracks.values()], projectMusic)}

          ${exportsView({ path, project, assembly, exports,
            justSaved: searchParams.get('assembly') === 'saved',
            musicTitle: musicTracks.get(projectMusic.track)?.title,
            error: searchParams.get('export') === 'busy' ? 'Another media job is running. Try again when it finishes.' : '',
          })}
          </div>
          <dialog id="library-dialog" aria-labelledby="library-dialog-title">
            <div class="library-dialog-header"><h2 id="library-dialog-title"></h2>
              <button type="button" id="close-library">Close</button></div>
            <p id="library-dialog-help" hidden>Select a clip to add it to its Assembly track.</p>
            <div class="library-dialog-body"></div>
            <p id="library-dialog-status" role="status"></p>
          </dialog>
          <div id="workspace-toast" class="workspace-toast" role="status" hidden>
            <p></p><button type="button" data-retry-upload hidden>Choose files to retry</button>
            <button type="button" class="button-secondary" data-close-toast aria-label="Dismiss notification">Dismiss</button>
          </div>
          <script src="/workspace-client.js"></script><script src="/editor-menus.js" defer></script>`, 200, true);
      }
      if (request.method === 'POST' && match[2] === 'rename' && !match[3]) {
        const form = await readForm(request);
        await projects.rename(project.id, account.id, form.get('title'), form.get('projectType'));
        return redirect(response, form.get('return') === 'dashboard' ? '/projects?notice=updated#project-library' : path);
      }
      if (request.method === 'POST' && ['delete', 'duplicate'].includes(match[2]) && !match[3]) {
        const form = await readForm(request);
        const fromDashboard = form.get('return') === 'dashboard';
        if (importing.has(project.id) || generatingVoice.has(project.id) ||
            cuttingProjects.has(project.id) || await projects.hasRender(project.id)) {
          if (fromDashboard) return redirect(response, '/projects?notice=busy#project-library');
          return page(response, 'Media operation in progress', `<p><a href="${path}">Back to project</a></p>`, 409);
        }
        if (match[2] === 'duplicate') {
          try { await projects.duplicate(project); }
          catch (error) {
            console.error('Project duplication failed.');
            return redirect(response, '/projects?notice=duplicate-failed#project-library');
          }
          return redirect(response, '/projects?notice=duplicated#project-library');
        }
        await projects.delete(project.id, account.id);
        return redirect(response, fromDashboard ? '/projects?notice=deleted#project-library' : '/projects');
      }
    }
    return page(response, 'Project not found', '<p><a href="/projects">Back to projects</a></p>', 404);
  } catch (error) {
    if (response.headersSent || response.destroyed) return response.destroy();
    if (error instanceof PublicError) {
      return page(response, 'Check the project details', `<p>${escapeHtml(error.message)}</p><a href="/projects">Back to projects</a>`, 400);
    }
    console.error('Studio request failed.');
    return page(response, 'Something went wrong', '<p><a href="/projects">Back to projects</a></p>', 500);
  } finally { if (lockedProject) projectMutations.delete(lockedProject); }
});

async function drainRenderQueue() {
  if (workerActive) return;
  workerActive = true;
  try {
    for (let job; (job = await projects.claimRender());) {
      let status = 'failed';
      let failure = null;
      try {
        const { project, cuts, narrations, music } = JSON.parse(job.snapshot);
        const soundtrack = musicTracks.has(music.track) ? { ...music, path: musicPath(music.track) } : null;
        await renderAssembly(projects, project, job.export_id, cuts, narrations, soundtrack);
        status = 'ready';
      } catch (error) {
        failure = error.kind === 'timeout' || error.kind === 'storage' ? error.kind : 'processing';
        const diagnostic = { timeout: 'Media processing time limit reached.', storage: 'Media storage limit reached.', processing: 'Media processing failed.' };
        console.error('Export failed:', job.export_id, diagnostic[failure]);
        await cleanFailedExport(projects, { project_id: job.project_id, id: job.export_id });
      }
      await projects.finishRender(job.export_id, status, failure);
    }
  } finally { workerActive = false; }
}

await projects.recoverMediaUploads();
for (const asset of await projects.recoverExports()) await cleanFailedExport(projects, asset);
server.listen(Number(process.env.PORT ?? process.env.STUDIO_PORT ?? 3210), cloudMode ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`Creator Studio is running at ${cloudMode ? publicUrl?.origin : `http://127.0.0.1:${server.address().port}`}`);
  void drainRenderQueue();
});
if (cloudMode) setInterval(async () => {
  try {
    await projects.recoverMediaUploads();
    await projects.recoverExports();
    await drainRenderQueue();
  } catch { console.warn('Cloud media recovery will retry.'); }
}, 60_000).unref();
