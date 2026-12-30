// The theme a person picked, set before the page paints so it never flashes the other one. app.js keeps it after that.
try {
  const t = localStorage.getItem('cq_theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch {
  /* storage blocked: follow the system */
}
