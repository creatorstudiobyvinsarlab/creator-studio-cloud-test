import { faviconLinks, header } from './public-view.mjs';
const scenes = [
  ['market', 'Night market'],
  ['griddle', 'On the griddle'],
  ['tacos', 'The final plate'],
];

function studioPreview() {
  return `<div class="auth-film" aria-hidden="true">
    <img class="auth-film-image" src="/welcome-media/market.webp" alt="">
    <div class="auth-film-shade"></div>
    <div class="auth-film-caption">
      <p><span></span> STREET FOOD REEL</p>
      <h2>From street stall<br>to final cut.</h2>
    </div>
    <div class="auth-edit">
      <div class="auth-edit-heading"><span>Street Food Reel / Sequence 01</span><span>00:04 / 00:09</span></div>
      <div class="auth-tracks">
        <div class="auth-clips">${scenes.map(([image, label]) => `<div><img src="/welcome-media/${image}.webp" alt=""><span>${label}</span></div>`).join('')}</div>
        <div class="auth-wave">${Array.from({ length: 64 }, (_, i) => `<i style="--level:${25 + (i * 17 + i * i * 3) % 70}%"></i>`).join('')}</div>
        <div class="auth-playhead"></div>
      </div>
    </div>
  </div>`;
}

export function authPage(response, title, content, status, themePicker, escapeHtml) {
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} · Creator Studio</title>
${faviconLinks}
<script src="/theme.js"></script><link rel="stylesheet" href="/welcome.css"><link rel="stylesheet" href="/auth.css"><script src="/auth-client.js" defer></script>
</head><body class="auth-page">
${header(themePicker)}
<main class="auth-layout" id="main">
  ${studioPreview()}
  <section class="auth-panel" aria-labelledby="auth-title">
    <h1 id="auth-title">${escapeHtml(title)}</h1>
    ${content}
  </section>
</main>
</body></html>`);
}

export function googleButton() {
  return `<p>Use your Google account to create a workspace or return to your projects.</p><form method="post" action="/auth/google" class="auth-google">
      <button type="submit"><img src="/google-mark.svg" alt="" width="18" height="18"><span>Sign in with Google</span></button>
    </form>`;
}

