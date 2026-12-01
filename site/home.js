(() => {
  const toggle = document.getElementById('themeToggle');
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
  const storageKey = 'mohafzaty-marketing-theme';
  let selectedTheme;

  try {
    selectedTheme = localStorage.getItem(storageKey);
  } catch {
    // The control still works when the browser blocks storage.
  }

  function applyTheme() {
    if (selectedTheme === 'dark' || selectedTheme === 'light') {
      document.body.dataset.theme = selectedTheme;
    }
    const dark = selectedTheme ? selectedTheme === 'dark' : systemTheme.matches;
    toggle.setAttribute('aria-pressed', String(dark));
  }

  if (selectedTheme !== 'dark' && selectedTheme !== 'light') {
    selectedTheme = null;
  }
  applyTheme();
  toggle.hidden = false;

  toggle.addEventListener('click', () => {
    selectedTheme = toggle.getAttribute('aria-pressed') === 'true' ? 'light' : 'dark';
    applyTheme();
    try {
      localStorage.setItem(storageKey, selectedTheme);
    } catch {
      // Keep the current page's selection.
    }
  });
  systemTheme.addEventListener('change', applyTheme);
})();
