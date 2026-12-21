(() => {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const storageKey = 'studio-theme';

  function readPreference() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {}
    return 'system';
  }

  let preference = readPreference();
  function applyTheme() {
    document.documentElement.dataset.theme = preference === 'system'
      ? (system.matches ? 'dark' : 'light')
      : preference;
  }

  applyTheme();
  system.addEventListener('change', applyTheme);
  addEventListener('DOMContentLoaded', () => {
    const menu = document.querySelector('details.menu');
    if (menu) {
      document.addEventListener('click', event => {
        if (!menu.contains(event.target) || event.target.closest('a')) menu.open = false;
      });
      menu.addEventListener('keydown', event => {
        if (event.key === 'Escape' && menu.open) {
          menu.open = false;
          menu.querySelector('summary').focus();
        }
      });
    }
    const toggle = document.querySelector('.theme-toggle');
    function updateLabel() {
      const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      toggle.title = `Switch to ${next} mode`;
      toggle.setAttribute('aria-label', toggle.title);
    }
    updateLabel();
    system.addEventListener('change', updateLabel);
    toggle.addEventListener('click', () => {
      preference = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      try { localStorage.setItem(storageKey, preference); } catch {}
      applyTheme();
      updateLabel();
    });
    addEventListener('storage', (event) => {
      if (event.key !== storageKey && event.key !== null) return;
      preference = readPreference();
      applyTheme();
      updateLabel();
    });
  });
})();
