const sections = [['demo', 'How It Works'], ['why', 'Why Creator Studio'], ['pricing', 'Pricing'], ['contact', 'Contact Us']];
const feedbackEmail = 'creatorstudiobyvinsarlabs@gmail.com';
const feedbackUrl = `mailto:${feedbackEmail}?subject=Creator%20Studio%20Feedback`;
export const faviconLinks = '<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png"><link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png"><link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png"><link rel="icon" type="image/svg+xml" sizes="any" href="/favicon-animated.svg">';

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

export function contactSection() {
  return `<section class="contact-section" id="contact" aria-labelledby="contact-heading"><div class="shell contact-layout">
    <div class="contact-intro"><p class="contact-eyebrow"><span aria-hidden="true"></span> Contact the studio</p><h2 id="contact-heading">Let's talk<span>.</span></h2>
      <p>Have a question, an idea, or feedback on Creator Studio? Tell us what's on your mind.</p></div>
    <div class="contact-action"><div class="contact-art" aria-hidden="true"><span class="contact-art-play"></span><span class="contact-art-line"></span><span class="contact-art-line"></span><span class="contact-art-line"></span></div>
      <p class="contact-caption">A conversation starts here</p><a class="contact-email" href="${feedbackUrl}" aria-label="Email Creator Studio at ${feedbackEmail}"><span><small>Email the studio</small><strong>${feedbackEmail}</strong></span><span class="contact-arrow" aria-hidden="true">↗</span></a>
      <p class="contact-note">Opens your email app <span aria-hidden="true">·</span> Questions and feedback welcome</p></div>
  </div></section>`;
}

export function footer(signedIn) {
  return `<footer class="shell"><div>${brand()}<p>A video editor for Shorts, Reels, and landscape stories.</p></div>
    <nav aria-label="Footer navigation">${links()}<a href="${signedIn ? '/projects' : '/login'}">${signedIn ? 'Projects' : 'Log In / Sign Up'}</a></nav>
    <p class="copyright">© ${new Date().getFullYear()} Creator Studio by VinSar Lab. All rights reserved.</p></footer>`;
}
