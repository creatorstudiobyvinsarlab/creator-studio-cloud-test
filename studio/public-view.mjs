const sections = [['demo', 'How It Works'], ['features', 'Features'], ['why', 'Why Creator Studio'], ['pricing', 'Pricing']];

export const brand = () => '<a href="/" class="brand" aria-label="Creator Studio home"><i aria-hidden="true"></i>Creator Studio</a>';
export const action = (url, label = 'Get Started') => `<a class="button primary" href="${url}">${label} <span aria-hidden="true">↗</span></a>`;
const links = () => sections.map(([id, label]) => `<a href="/#${id}">${label}</a>`).join('');

export function header(toggle, signedIn = false) {
  const url = signedIn ? '/projects' : '/login';
  return `<a class="skip" href="#main">Skip to content</a><header><div class="shell top">${brand()}
    <nav class="wide" aria-label="Main navigation">${links()}</nav>
    <div class="tools">${toggle}<a class="account" href="${url}">${signedIn ? 'Projects' : 'Log In'}</a>${action(url)}
    <details class="menu"><summary aria-label="Navigation menu">☰</summary><nav aria-label="Mobile navigation">${links()}<a href="${url}">${signedIn ? 'Projects' : 'Log In'}</a></nav></details></div></div></header>`;
}

export function footer(signedIn) {
  return `<footer class="shell"><div>${brand()}<p>A video editor for Shorts, Reels, and landscape stories.</p></div><nav aria-label="Footer navigation">${links()}<a href="${signedIn ? '/projects' : '/login'}">${signedIn ? 'Projects' : 'Log In / Sign Up'}</a></nav></footer>`;
}
