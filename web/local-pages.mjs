// What only the local version has: the line that says how far the reading is, the way to a team, and its Settings. The app loads this
// file only there.
import { headHtml } from './surfaces.mjs';
import { esc } from './compare.mjs';
import { icon } from './icons.mjs';
import { READ } from './local-home.mjs';
import { startHref } from './local.mjs';

const status = () =>
  fetch('/local/status').then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))));

/**
 * Follows the reader: a line at the bottom while it reads the first time, and `changed(first)` when there is something new to draw. That
 * answers a promise, kept once it is drawn: until the first figures stand there, the line is all one sees (body.lc-first).
 * It asks often while it reads, else every 20 seconds (every 5 until there is a first session), and never while the page is hidden: then
 * the server may stop by itself.
 */
export function mountReading({ changed }) {
  const el = document.createElement('div');
  el.className = 'lc-read';
  el.setAttribute('role', 'status');
  el.hidden = true;
  document.body.append(el);
  let moves = READ.part === null ? 0 : null; // what is drawn: a page that was opened during the first reading has nothing yet
  let some = false; // whether anything was drawn already
  let last = null;
  let text = '';
  const alone = (on) => document.body.classList.toggle('lc-first', on);
  if (READ.part === null) alone(true);
  const say = (t, pct = null) => {
    el.hidden = !t;
    if (t !== text) {
      text = t;
      el.innerHTML = t
        ? `<span>${esc(t)}</span><i class="lc-bar"${pct == null ? ' hidden' : ''}><svg viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true"><rect width="0" height="2"/></svg></i>`
        : '';
    }
    if (pct != null) el.querySelector('rect')?.setAttribute('width', String(Math.max(2, pct)));
  };
  /** One question, and what follows from it. Answers how many milliseconds later the next one comes. */
  async function ask() {
    let s;
    try {
      s = await status();
    } catch {
      // The server is gone (Ctrl+C, or unused for a while), or this browser's key is of another one.
      if (last) last.stopped = true;
      alone(false);
      say(
        `${last?.name ?? 'It'} has stopped. Start it with ${last?.skill ?? '/claudeql'} or ${last?.command ?? 'the command'}.`,
      );
      return 3000;
    }
    const news = (moves !== null && s.moves !== moves) || Boolean(last?.stopped);
    last = s;
    moves = s.moves;
    READ.part = s.part;
    door(s.team);
    if (news) {
      const drawn = changed(!some);
      some = true;
      await drawn;
    }
    const first = s.reading && s.first;
    alone(first && s.moves === 0);
    if (s.failed && !s.at) say('The history could not be read. It is tried again soon.');
    else
      say(
        !first
          ? ''
          : s.part
            ? `These are the last ${s.part} days. Reading the rest`
            : 'Reading your Claude Code history',
        first ? s.pct : null,
      );
    return s.reading ? (first ? 250 : 1000) : s.empty ? 5000 : 20000;
  }
  let timer = 0;
  let busy = false; // one at a time: who returns to the page brings two events
  async function look() {
    clearTimeout(timer);
    if (busy || document.hidden) return;
    busy = true;
    const ms = await ask().catch(() => 3000);
    busy = false;
    timer = setTimeout(look, ms);
  }
  document.addEventListener('click', (e) => {
    if (e.target.closest('button[data-team-door]')) teamSheet(last ?? {});
  });
  document.addEventListener('visibilitychange', look);
  window.addEventListener('focus', look);
  look();
  comeBack();
  return { look };
}

// ---------- the way to a team ----------

const LEAVES = 'Nothing is sent until you connect. Then counts, names and answers, never prompts, code or transcripts.';
/** The row over Settings: "Add your team", and once this computer sends to one, the way there. */
function door(team) {
  const row = document.querySelector('[data-team-door]');
  if (!row || Boolean(team) === (row.tagName === 'A')) return;
  row.outerHTML = team
    ? `<a class="lc-set-a" data-team-door href="${esc(team)}/#/home" target="_blank" rel="noopener">${icon('people')}Open your team</a>`
    : `<button type="button" class="lc-set-a" data-team-door aria-haspopup="dialog">${icon('people')}Add your team</button>`;
}
/** Where a team starts, and what a computer sends then. Opening it sends nothing: both ways are links. */
function teamSheet({ host }) {
  if (document.querySelector('dialog[open]')) return;
  sheet(
    'Your whole team in this graph',
    `<p class="lc-p">Then ask their agents why.</p>
    <div class="lc-go"><a class="btn primary" href="${esc(startHref())}" target="_blank" rel="noopener">Start free</a><a class="btn" href="${esc(host)}" target="_blank" rel="noopener noreferrer">Host it yourself</a></div>
    <p class="lc-p faint">${icon('lock')}<span>${LEAVES}</span></p>`,
  );
}
/** Back from "Start free" (local/door.mjs), with an address in the query: this computer connects, then the graph of the team opens. */
async function comeBack() {
  const { search, pathname, hash } = location;
  if (!new URLSearchParams(search).has('connect')) return;
  history.replaceState(history.state, '', pathname + hash); // loaded again, it does not ask again
  const d = sheet(
    'Connecting this computer',
    '<div role="status"><p class="lc-p">Your last 30 days are on their way.</p><div class="lc-go"><span class="spin"></span></div></div>',
  );
  const r = await fetch(`/local/connect${search}`, { method: 'POST', headers: { 'x-claudeql': '1' } })
    .then((x) => x.json())
    .catch(() => ({ error: 'ClaudeQL has stopped.' }));
  if (!d.open) return;
  if (r.to) {
    location.href = r.to;
    return;
  }
  d.querySelector('h2').textContent = 'That did not work';
  d.querySelector('[role="status"]').innerHTML = `<p class="lc-p">${esc(r.error)}</p>
    <div class="lc-go"><a class="btn primary" href="${esc(startHref())}">Try again</a></div>`;
}
function sheet(title, html) {
  const d = document.createElement('dialog');
  d.className = 'lq-dialog lc-dlg';
  d.setAttribute('aria-labelledby', 'lc-team-h');
  d.innerHTML = `<div class="lq-dialog-h"><h2 id="lc-team-h">${title}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>${html}`;
  document.body.append(d);
  d.addEventListener('close', () => setTimeout(() => d.remove(), 220));
  d.addEventListener('click', (e) => {
    if (e.target === d || e.target.closest('[data-close], a[href]')) d.close();
  });
  d.showModal();
  return d;
}

// ---------- its Settings ----------

const DATA = [
  ['usage', 'Cost and tokens', 'Per day, project and model'],
  ['usage_work', 'Sessions', 'Sessions, active minutes and tool calls per day'],
  ['usage_tools', 'Skills and servers', 'Skills and MCP servers used per day'],
];

/**
 * Settings of the local version: the theme, where the data is, how to take it out.
 * k: { icon, toast, ago, themes, themeOf, setTheme, reading } of web/settings.mjs.
 */
export async function localSettings(main, k) {
  const { icon } = k;
  const s = await status();
  const row = (name, value, sub = '') =>
    `<div class="srow pp-srow"><div class="grow"><div class="srow-k">${name}</div>${sub ? `<div class="sub">${sub}</div>` : ''}</div>${value}</div>`;
  const sec = (id, title, inner) =>
    `<section class="pp-ssec" id="set-${id}" aria-labelledby="set-${id}-h"><div class="pp-ssec-h"><h2 id="set-${id}-h">${title}</h2></div><div class="scard">${inner}</div></section>`;
  const file = (p) => `<code class="lc-path" title="${esc(p)}">${esc(p)}</code>`;
  main.innerHTML = `${headHtml({ path: [{ label: 'Settings' }] })}
    <div class="pp-set lc-set"><div class="pp-set-body">
    ${sec('look', 'Look', row('Theme', `<div class="seg" role="group" aria-label="Theme">${k.themes.map(([v, l]) => `<button type="button" data-theme-set="${v}" class="${k.themeOf() === v ? 'on' : ''}" aria-pressed="${k.themeOf() === v}">${l}</button>`).join('')}</div>`))}
    ${sec(
      'history',
      'History',
      `${row('Last read', '<button type="button" class="btn" id="lc-again">Read again</button>', s.reading ? 'Reading now' : s.at ? esc(k.ago(s.at)) : 'Not yet')}
      ${row('Read from', '', file(s.claude))}
      ${row('Kept in', '', file(s.home))}
      ${row('Privacy', icon('lock'), s.team ? `The plugin sends counts, names and answers to ${esc(new URL(s.team).host)}. Never prompts, code or transcripts.` : 'Nothing leaves this computer.')}`,
    )}
    ${sec(
      'data',
      'Data export',
      `<table class="tbl pp-dl"><tbody>${DATA.map(
        ([t, label, about]) => `<tr><td><b>${esc(label)}</b></td><td class="pp-dl-what faint">${esc(about)}</td>
      <td class="r"><span class="pp-fmts" role="group" aria-label="${esc(`Download ${label}`)}">${[
        ['csv', 'CSV'],
        ['json', 'JSON'],
        ['md', 'MD'],
      ]
        .map(([f, l]) => `<a class="btn small ghost" href="/api/app/export/${t}?format=${f}" download>${l}</a>`)
        .join('')}</span></td></tr>`,
      ).join('')}</tbody></table>`,
    )}
    <p class="lc-more">${esc(s.name)} ${esc(s.version)}</p>
    </div></div>`;
  for (const b of main.querySelectorAll('[data-theme-set]'))
    b.addEventListener('click', () => {
      k.setTheme(b.dataset.themeSet);
      for (const x of main.querySelectorAll('[data-theme-set]')) x.classList.toggle('on', x === b);
    });
  const again = main.querySelector('#lc-again');
  again.onclick = async () => {
    again.disabled = true;
    const say = main.querySelector('#set-history .sub');
    say.textContent = 'Reading now';
    try {
      await fetch('/local/read', { method: 'POST', headers: { 'x-claudeql': '1' } });
      let now = await status();
      while (now.reading && main.isConnected) {
        await new Promise((r) => setTimeout(r, 300));
        now = await status();
      }
      say.textContent = now.failed ? 'It could not be read' : k.ago(now.at);
      k.reading()?.look();
    } catch {
      k.toast('It has stopped: start it again.', true);
    }
    again.disabled = false;
  };
}
