(() => {
  const root = document.documentElement;
  const preference = window.matchMedia('(prefers-color-scheme: dark)');
  let theme;

  try {
    theme = localStorage.getItem('sitelenz_theme');
  } catch {
    // The OS preference still works when storage is unavailable.
  }

  function applyTheme() {
    const dark = theme === 'dark' || (theme !== 'light' && preference.matches);
    root.classList.toggle('dark', dark);
    document.getElementById('theme-toggle')?.setAttribute(
      'aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme',
    );
  }

  applyTheme();
  preference.addEventListener('change', applyTheme);
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('theme-toggle');
    if (!button) return;
    button.hidden = false;
    applyTheme();
    button.addEventListener('click', () => {
      theme = root.classList.contains('dark') ? 'light' : 'dark';
      applyTheme();
      try {
        localStorage.setItem('sitelenz_theme', theme);
      } catch {
        // The toggle still works for the current page.
      }
    });
  });
})();
