// Runs before the page is drawn so there is no light-mode flash when dark mode is chosen.
(function () {
  try {
    var s = JSON.parse(localStorage.getItem('ne-settings') || '{}');
    var t = s.theme || 'system';
    var dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  } catch (e) {}
})();
