import { googleRoutes } from '../../studio/google-auth.mjs';
import { openPostgresAccounts, sessionCookie } from '../../studio/accounts.mjs';
import { openPostgresConnection } from '../../studio/postgres-connection.mjs';

const routes = new Set(['/auth-test','/login','/auth/google','/auth/google/callback','/projects','/logout']);
const escapeHtml = text => String(text).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);

function page(response,title,content,status=200) {
  response.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});
  response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><h1>${escapeHtml(title)}</h1>${content}</html>`);
}

function redirect(response,location) {
  response.writeHead(303,{Location:location});
  response.end();
}

export function createGoogleAuthTest({accounts,origin,clientId,clientSecret,testEmail}) {
  const expected=new URL(origin);
  const limitedAccounts={...accounts,loginWithGoogle(subject,email) {
    if (email.trim().toLowerCase()!==testEmail.trim().toLowerCase()) return {status:'invalid-email'};
    return accounts.loginWithGoogle(subject,email);
  }};
  const google=googleRoutes({accounts:limitedAccounts,page,escapeHtml,clientId,clientSecret});
  return {
    enabled:google.enabled,
    async handle(request,response) {
      let target;
      try { target=new URL(request.url,origin); } catch { return false; }
      if(!routes.has(target.pathname)) return false;
      response.setHeader('Cache-Control','no-store');
      response.setHeader('X-Content-Type-Options','nosniff');
      response.setHeader('X-Frame-Options','DENY');
      response.setHeader('Strict-Transport-Security','max-age=31536000');
      response.setHeader('Referrer-Policy','strict-origin');
      response.setHeader('Content-Security-Policy',"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com");
      if(target.origin!==origin || request.headers.host!==expected.host || (request.method==='POST' && request.headers.origin!==origin)) {
        page(response,'Access denied','',403); return true;
      }
      if(!google.enabled) { page(response,'Google Sign-In awaiting configuration','',503); return true; }
      if(await google.handle(request,response,{pathname:target.pathname,searchParams:target.searchParams,origin})) return true;
      if(target.pathname==='/logout') {
        if(request.method!=='POST') { page(response,'Method not allowed','',405); return true; }
        await accounts.logout(request);
        response.setHeader('Set-Cookie',sessionCookie('',origin));
        redirect(response,'/login'); return true;
      }
      if(request.method!=='GET') { page(response,'Method not allowed','',405); return true; }
      const account=await accounts.session(request);
      if(target.pathname==='/projects') {
        if(!account) { redirect(response,'/login'); return true; }
        page(response,'Google Sign-In successful','<p>Your Google identity was verified and the cloud account session was saved. No project data was created.</p><form method="post" action="/logout"><button type="submit">Log out</button></form>');
        return true;
      }
      if(account) { redirect(response,'/projects'); return true; }
      page(response,'Creator Studio Google Sign-In test','<p>Use the dedicated Creator Studio Google account to verify production sign-in.</p><form method="post" action="/auth/google"><button type="submit">Sign in with Google</button></form>');
      return true;
    },
  };
}

export async function openGoogleAuthTest(env=process.env) {
  if(env.STUDIO_OAUTH_TEST_ON!=='1' || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_TEST_EMAIL) return null;
  const origin='https://creator-studio-cloud-test.onrender.com';
  const pool=await openPostgresConnection({connectionString:env.SUPABASE_DB_URL,ca:env.SUPABASE_DB_CA});
  return createGoogleAuthTest({accounts:openPostgresAccounts(pool),origin,clientId:env.GOOGLE_CLIENT_ID,clientSecret:env.GOOGLE_CLIENT_SECRET,testEmail:env.GOOGLE_TEST_EMAIL});
}
