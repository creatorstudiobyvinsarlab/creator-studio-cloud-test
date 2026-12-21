const pendingForms = new Map();
for (const form of document.querySelectorAll('.auth-panel form')) {
  form.addEventListener('submit', event => {
    if (pendingForms.has(form)) {
      event.preventDefault();
      return;
    }
    const button = event.submitter ?? form.querySelector('button[type="submit"]');
    if (!button) return;
    pendingForms.set(form, button);
    form.setAttribute('aria-busy', 'true');
    button.setAttribute('aria-disabled', 'true');
    button.classList.add('auth-pending');
  });
}
addEventListener('pageshow', () => {
  for (const [form, button] of pendingForms) {
    form.removeAttribute('aria-busy');
    button.removeAttribute('aria-disabled');
    button.classList.remove('auth-pending');
  }
  pendingForms.clear();
});
