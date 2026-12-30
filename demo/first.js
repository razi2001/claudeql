// The live demo opens in the dark, with its question, and its story is about 30 days, whatever period this browser looked at last. A link to a
// place in it, and a system that asks for less motion, open with the lights on.
if (/^(#\/?|#\/home(\?days=30)?)?$/.test(location.hash)) history.replaceState(null, '', '#/home?days=30');
if (location.hash !== '#/home?days=30' || matchMedia('(prefers-reduced-motion: reduce)').matches)
  document.documentElement.classList.remove('dm-dark');
// What the app asks first, asked while its files are still on their way: it then finds the answers here (server.mjs lets a page keep them).
requestAnimationFrame(() =>
  setTimeout(() => {
    for (const a of [
      'auth/state',
      'app/me',
      'app/world?days=30',
      'app/weeks',
      'app/campaigns?days=30',
      'app/people?days=30',
      'app/boards',
      'app/start',
    ])
      fetch(`/api/${a}`).catch(() => {});
  }),
);
