import { createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { sessionCookie } from './accounts.mjs';

const authorizeUrl = 'https://accounts.google.com/o/oauth2/v2/auth';
const tokenUrl = 'https://oauth2.googleapis.com/token';
const keysUrl = 'https://www.googleapis.com/oauth2/v3/certs';
const callback = '/auth/google/callback';
const transactionAge = 5 * 60_000;
const entropy = () => randomBytes(32).toString('base64url');
const digest = (value) => createHash('sha256').update(value).digest('base64url');
class GoogleSignInError extends Error {}

export function googleRoutes({ accounts, page, escapeHtml, clientId, clientSecret }) {
  const validClientId = /^[a-z\d-]+\.apps\.googleusercontent\.com$/i.test(clientId ?? '');
  const enabled = Boolean(validClientId && clientSecret);
  const pending = new Map();
  let keyCache = { expires: 0, keys: [] };

  async function requestJson(url, options = {}) {
    let response;
    try {
      response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8000) });
    } catch {
      throw new GoogleSignInError('Studio could not reach Google. Check the connection on the computer running Studio, then start sign-in again.');
    }
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      if (url === tokenUrl && failure?.error === 'invalid_client') {
        throw new GoogleSignInError('Google rejected the Studio client credentials. Check that GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET belong to the same Google OAuth client, then restart Studio.');
      }
      if (url === tokenUrl && failure?.error === 'invalid_grant') {
        throw new GoogleSignInError('Google rejected the sign-in code. Select Log in and start a fresh Google sign-in.');
      }
      throw new GoogleSignInError(`Google returned HTTP ${response.status} during ${url === tokenUrl ? 'the sign-in code exchange' : 'signing key retrieval'}. Start sign-in again.`);
    }
    return { data: await response.json(), cacheControl: response.headers.get('cache-control') ?? '' };
  }

  async function publicKey(id) {
    let key = keyCache.keys.find((item) => item.kid === id);
    if (!key || Date.now() >= keyCache.expires) {
      const { data, cacheControl } = await requestJson(keysUrl);
      if (!Array.isArray(data?.keys) || data.keys.some(item => !item || typeof item !== 'object' || typeof item.kid !== 'string')) {
        throw new Error('Invalid Google signing keys');
      }
      const ttl = Number(/\bmax-age=(\d+)/.exec(cacheControl)?.[1] ?? 0) * 1000;
      keyCache = { expires: Date.now() + Math.min(ttl, 60 * 60_000), keys: data.keys };
      key = keyCache.keys.find((item) => item.kid === id);
    }
    if (!key || key.kty !== 'RSA' || (key.alg && key.alg !== 'RS256') || (key.use && key.use !== 'sig')) {
      throw new Error('Google OAuth signing key unavailable');
    }
    return createPublicKey({ key, format: 'jwk' });
  }

  async function identify(code, transaction, origin) {
    const { data } = await requestJson(tokenUrl, {
      method: 'POST',
      body: new URLSearchParams({
        code, client_id: clientId, client_secret: clientSecret,
        redirect_uri: origin + callback, grant_type: 'authorization_code', code_verifier: transaction.verifier,
      }),
    });
    if (typeof data.id_token !== 'string' || data.id_token.length > 16384) throw new Error('Invalid Google ID token');
    const parts = data.id_token.split('.');
    if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) {
      throw new Error('Invalid Google ID token encoding');
    }
    const [header, payload, signature] = parts;
    const metadata = JSON.parse(Buffer.from(header, 'base64url'));
    if (metadata.alg !== 'RS256' || typeof metadata.kid !== 'string' || !metadata.kid || metadata.crit) {
      throw new Error('Unexpected Google ID token signature algorithm');
    }
    const key = await publicKey(metadata.kid);
    if (!verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), key, Buffer.from(signature, 'base64url'))) {
      throw new Error('Invalid Google ID token signature');
    }
    const claim = JSON.parse(Buffer.from(payload, 'base64url'));
    const now = Math.floor(Date.now() / 1000);
    if (!['https://accounts.google.com', 'accounts.google.com'].includes(claim.iss) ||
        claim.aud !== clientId || (claim.azp !== undefined && claim.azp !== clientId) ||
        !Number.isInteger(claim.exp) || claim.exp <= now ||
        !Number.isInteger(claim.iat) || claim.iat > now + 60 || claim.iat < now - 360 ||
        claim.nonce !== transaction.nonce ||
        typeof claim.sub !== 'string' || !claim.sub.length || claim.sub.length > 255 ||
        typeof claim.email !== 'string' || !claim.email.length || claim.email.length > 254 || claim.email_verified !== true) {
      throw new Error('Invalid Google identity claims');
    }
    return { subject: claim.sub, email: claim.email };
  }

  function transactionCookie(value, origin) {
    const secure = origin.startsWith('https:') ? '; Secure' : '';
    return `studio_google=${value}; Path=${callback}; HttpOnly; SameSite=Lax; Max-Age=${value ? transactionAge / 1000 : 0}${secure}`;
  }

  async function handle(request, response, { pathname, searchParams, origin }) {
    if (!['/auth/google', callback].includes(pathname)) return false;
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'strict-origin');
    const show = (title, content, status = 200) => {
      page(response, title, content, status);
      return true;
    };
    const redirect = (location, cookies) => {
      const headers = { Location: location };
      if (cookies) headers['Set-Cookie'] = cookies;
      response.writeHead(303, headers);
      response.end();
      return true;
    };
    const restart = '<p><a href="/login">Log in</a></p>';
    if (!enabled) {
      const message = clientId && !validClientId
        ? 'The configured Google OAuth client ID has an invalid format. Copy the full Client ID ending in .apps.googleusercontent.com from Google Cloud.'
        : 'Creator Studio needs a Google OAuth client ID and client secret.';
      return show('Google sign-in is awaiting setup', `<p>${message}</p><p><a href="/projects">Back to Projects</a></p>`, 503);
    }
    if (pathname === callback) {
      if (request.method !== 'GET') return show('Method not allowed', '', 405);
      const state = searchParams.get('state');
      const transaction = pending.get(state);
      const cookies = request.headers.cookie?.split(';').map((cookie) => cookie.trim()) ?? [];
      const browser = cookies.find((cookie) => cookie.startsWith('studio_google='))?.slice('studio_google='.length);
      if (!transaction || searchParams.getAll('state').length !== 1 ||
          transaction.expires <= Date.now() || !browser || digest(browser) !== transaction.browser) {
        return show('Google sign-in expired', `<p>Start Google sign-in again from this browser.</p>${restart}`, 400);
      }
      pending.delete(state);
      response.setHeader('Set-Cookie', transactionCookie('', origin));
      const code = searchParams.get('code');
      if (!code || searchParams.has('error') || searchParams.getAll('code').length !== 1) {
        return show('Google sign-in was cancelled', restart, 400);
      }
      if (accounts.sessionBinding(request) !== transaction.session) {
        return show('Your Studio session changed', restart, 403);
      }
      let identity;
      try {
        identity = await identify(code, transaction, origin);
      } catch (error) {
        const message = error instanceof GoogleSignInError ? error.message
          : 'Studio could not verify the identity response from Google. Check the date and time on the computer running Studio, then start sign-in again.';
        return show('Google could not complete sign-in', `<p>${escapeHtml(message)}</p>${restart}`, 502);
      }
      const result = await accounts.loginWithGoogle(identity.subject, identity.email);
      if (result.status === 'not-allowed') return show('This account is not enabled for cloud testing', restart, 403);
      if (result.status === 'existing-account') {
        return show('This email already has a Creator Studio account',
          `<p>Contact the Studio operator to recover access to the existing workspace.</p>${restart}`, 409);
      }
      if (result.status !== 'ok') return show('Google did not provide a usable email address', restart, 400);
      await accounts.logout(request);
      return redirect('/projects', [sessionCookie(result.token, origin), transactionCookie('', origin)]);
    }

    const account = await accounts.session(request);
    if (request.method !== 'POST') {
      return show('Method not allowed', restart, 405);
    } else if (account) {
      return redirect('/projects');
    }

    const now = Date.now();
    for (const [key, transaction] of pending) if (transaction.expires <= now) pending.delete(key);
    if (pending.size >= 128) return show('Google sign-in is busy', restart, 503);
    const state = entropy();
    const browser = entropy();
    const transaction = {
      nonce: entropy(), verifier: entropy(), browser: digest(browser),
      session: accounts.sessionBinding(request), expires: now + transactionAge,
    };
    pending.set(state, transaction);
    const url = new URL(authorizeUrl);
    url.search = new URLSearchParams({
      client_id: clientId, redirect_uri: origin + callback, response_type: 'code', scope: 'openid email',
      state, nonce: transaction.nonce, code_challenge: digest(transaction.verifier), code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    return redirect(url.href, transactionCookie(browser, origin));
  }

  return { enabled, handle };
}
