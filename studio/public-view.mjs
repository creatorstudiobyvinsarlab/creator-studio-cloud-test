const sections = [['demo', 'How It Works'], ['why', 'Why Creator Studio'], ['pricing', 'Pricing'], ['contact', 'Contact Us']];
const feedbackEmail = 'creatorstudiobyvinsarlabs@gmail.com';
const feedbackUrl = 'https://mail.google.com/mail/?view=cm&amp;fs=1&amp;to=creatorstudiobyvinsarlabs%40gmail.com&amp;su=Creator%20Studio%20Feedback';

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
  return `<footer class="shell" id="contact"><div>${brand()}<p>A video editor for Shorts, Reels, and landscape stories.</p></div>
    <div class="footer-contact"><h3>Contact Us</h3><p>Questions or feedback? We'd love to hear from you.</p><a href="${feedbackUrl}" target="_blank" rel="noopener noreferrer">${feedbackEmail}</a></div>
    <nav aria-label="Footer navigation">${links()}<a href="${signedIn ? '/projects' : '/login'}">${signedIn ? 'Projects' : 'Log In / Sign Up'}</a></nav>
    <p class="copyright">© ${new Date().getFullYear()} Creator Studio by VinSar Lab. All rights reserved.</p></footer>`;
}
