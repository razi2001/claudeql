// The first minutes: the sign-in page around the sign-in card, the page that connects this computer (#/welcome), the next step of the
// setup in the sidebar, and the short tour of Home. Plain functions, data in and HTML text out, plus the page hooks the shell calls.
// The app passes its helpers so this file stays free of the page.
import { esc } from './compare.mjs';
import { pictureHtml } from './example.mjs';
import { START } from './local.mjs';

/** What leaves the computer: at sign-in and at the foot of the first run, where one decides. So it says which names: everybody in the workspace sees them. */
export const LEAVES =
  'Counts, answers and the names of your projects, skills, routines and MCP servers are sent. Never prompts, code or transcripts.';

// ---------- sign in ----------

/** The common mailboxes anybody can open: no company behind the address. For words only: the server decides with its own, longer list (server/mail.mjs). */
export const PUBLIC_MAIL = [
  'gmail.com',
  'googlemail.com',
  'msn.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'yandex.ru',
  'hey.com',
  'fastmail.com',
  'tutanota.com',
  'tuta.io',
  'orange.fr',
  'free.fr',
  'laposte.net',
  'wanadoo.fr',
  'sfr.fr',
  'web.de',
  'qq.com',
  '163.com',
  'duck.com',
];
const isPrivate = (domain) =>
  PUBLIC_MAIL.includes(domain) || /^(hotmail|outlook|live|yahoo|gmx)\.[a-z]{2,3}(\.[a-z]{2})?$/.test(domain);
/** The company domain of an address, or '' for a private one. */
export const companyOf = (email) => {
  const d =
    String(email ?? '')
      .trim()
      .toLowerCase()
      .split('@')[1] ?? '';
  return d.includes('.') && !isPrivate(d) ? d : '';
};
/** A name for a new workspace, from the address: one at eu.blue-fox.co.uk gives 'Blue Fox'. A private address says no company: then from the person's first name, or ''. */
export function workspaceName(email, first = '') {
  const parts = companyOf(email).split('.');
  if (parts.length < 2) return first ? `${first}’s team`.slice(0, 60) : '';
  const two = parts.length > 2 && parts.at(-1).length === 2 && /^(co|com|org|net|ac|gov|gouv|edu)$/.test(parts.at(-2));
  return parts
    .at(two ? -3 : -2)
    .split('-')
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ')
    .slice(0, 60);
}

/**
 * The sign-in page: the card on one side, an example of the graph on the other. inner and line are HTML (escape what you pass).
 */
export function authShell({ inner, line, icon }) {
  return `<div class="auth onb-auth">
    <main class="onb-auth-main">
      <div class="onb-auth-col">
        <div class="auth-brand onb-auth-brand"><span>ClaudeQL</span></div>
        <p class="tagline onb-auth-line">${line}</p>
        ${inner}
        <p class="onb-auth-safe">${icon('lock')}<span>${LEAVES}</span></p>
      </div>
    </main>
    <section class="onb-auth-side" aria-label="Example">${pictureHtml()}</section></div>`;
}

// ---------- the command that connects a computer ----------

/** A phone or a tablet: Claude Code does not run there. An iPad says it is a Mac, with a touch screen. */
export const onPhone = (ua = navigator.userAgent, touch = navigator.maxTouchPoints ?? 0) =>
  /iPhone|iPad|iPod|Android/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
/** PowerShell on Windows refuses npx until somebody lets scripts run: npx.cmd is the same program, and no script. */
export const windowsLine = (ua = navigator.userAgent) =>
  /Windows/.test(ua) ? 'If PowerShell refuses npx, type npx.cmd instead.' : '';

/** What Claude Code is asked, for who would rather not open a terminal. -y: npx asks before it gets a package, and there nobody answers. */
export const askClaude = (command) => `Run this command, then tell me in one line what it said:

${command.replace(/^npx (?!-y )/, 'npx -y ')}

It connects this computer to ClaudeQL: it adds the ClaudeQL plugin, writes to my Claude Code settings, and sends the counts of my last 30 days. Never prompts, code or transcripts.`;

/** How long the page says that reading 30 days can take. */
const MINUTE = 60000;

/**
 * Asks how far the computer is (server/routes/connect.mjs) and tells on() each time that changed: 'todo', 'on' (its last 30 days are on the
 * way), then 'done', 'none' (it has no session to send) or 'late' (they did not get through). el: what waits, once it is gone nothing is told.
 * It asks every 1.5 seconds, and three times as often while the 30 days are on their way: that takes seconds, and somebody watches.
 * Behind a terminal it asks nothing (h.poll), and as soon as somebody looks again it does. After a minute of 'on' it says 'slow', once: the
 * terminal may be closed.
 */
function follow(h, el, { since = '', last = 'todo', on, still }) {
  let next = 0,
    busy = false; // a slow server is not asked again before it answered
  let slow = Date.now() + MINUTE;
  h.poll(async () => {
    if (busy || Date.now() < next) return;
    busy = true;
    try {
      const { state } = await h.api(`/api/app/connect${since ? `?since=${encodeURIComponent(since)}` : ''}`);
      if (!el.isConnected) return;
      if (state !== last) {
        last = state;
        slow = Date.now() + MINUTE;
        on(state);
      } else if (state === 'on' && Date.now() > slow) {
        slow = Infinity;
        on('slow');
      } else await still?.(state);
    } catch {
      /* the next time */
    } finally {
      busy = false;
      next = last === 'on' ? 0 : Date.now() + 1400;
    }
  }, 500);
}

/**
 * The command, drawn into slot, and the wait for the computer that runs it: on the first page and in Settings, Machines.
 * more: one more computer, so only one that is connected from now on counts. Else any usage of this person does.
 * door: see doorOf(). Then a link back there stands in the place of the command.
 * leave: { label, run }, the way out. on(state): see follow(). h: { api, $, icon, copy, claudeLink, poll, setup, me, openClaude, toast }.
 */
export async function connectBox(slot, h, { more = false, door = null, leave, on }) {
  let renew = 0;
  /** An address works once, for ten minutes. A new one comes a minute before, by this clock alone: it may not be the server's. */
  const make = async () => {
    const asked = Date.now();
    const r = await h.api('/api/app/connect', {});
    renew = asked + Date.parse(r.until) - Date.parse(r.at) - 60000;
    return r;
  };
  let { address, command, needs, at } = await make();
  const back = () => `http://127.0.0.1:${door.port}/?${new URLSearchParams({ connect: address, word: door.word })}`;
  slot.innerHTML = door
    ? `<div class="onb-go"><a class="btn primary big" href="${esc(back())}">Connect</a><a class="btn ghost big" href="#/welcome?step=1">Use a command instead</a></div>`
    : `<div class="onb-cmd"><code>${esc(command)}</code><button type="button" class="btn primary">${h.icon('copy')}Copy</button></div>
    <div class="onb-or"><a class="link" href="${esc(h.claudeLink(askClaude(command)))}">Let Claude Code run it</a><button type="button" class="link">${esc(leave.label)}</button></div>
    <p class="onb-needs">${[needs, windowsLine()].filter(Boolean).map(esc).join('<br>')}</p>`;
  if (!door) {
    h.$(slot, '.btn').onclick = (e) => h.copy(command, e.currentTarget);
    h.$(slot, 'button.link').onclick = leave.run;
  }
  follow(h, slot, {
    since: more ? at : '',
    on,
    still: async (state) => {
      if (state !== 'todo' || Date.now() < renew) return;
      ({ address, command } = await make());
      if (!door) h.$(slot, 'code').textContent = command;
      h.$(slot, 'a').href = door ? back() : h.claudeLink(askClaude(command));
    },
  });
}

// ---------- the first run: #/welcome ----------

/** { port, word } of the version for one person that opened this page with "Start free" (local/door.mjs): it runs on this computer, and connects it. Else null. */
export const doorOf = (query) => {
  const [port, word] = [query.get('here'), query.get('word')];
  return /^\d{1,5}$/.test(port) && /^[\w-]{20,60}$/.test(word) ? { port, word } : null;
};
/** Set once the first run ended or was skipped: Home stops sending people here. Same key Home reads, one for each person (keyOf). */
export const SKIP_KEY = 'claudeql-onboarding-skipped';
/** What one person put away stays theirs: the next one on this browser gets their own start. */
export const keyOf = (key, id) => `${key}:${id}`;

/** Where one is once connected: who made the team sees all its usage, and who was invited their own first, with the team one step out. */
export const firstPlace = (me) => (me.role === 'member' ? `#/home/person/${encodeURIComponent(me.id)}` : START);

/** What the page says once the command ran: a title, a line, and what to press. The graph opens by itself as soon as there is one. */
const SAYS = {
  on: ['Reading your last 30 days', 'A few seconds. With a lot of sessions, up to a minute.'],
  slow: ['Reading your last 30 days', 'Still reading. If the terminal is closed, run the command again.'],
  none: [
    'Claude Code is connected',
    'No session here in the last 30 days. Use Claude Code once, and the graph fills by itself.',
  ],
  late: ['Claude Code is connected', 'Your last 30 days did not get through. They come with your next session.'],
};

/**
 * The first run, one page: the command that connects this computer, then the graph of one's own last 30 days. #/welcome?step=1 connects one
 * more computer, or this one again. A phone gets one line instead: open this on the computer.
 * h: homeKit() of pages.mjs (api, $, icon, copy, claudeLink, poll, me(), setup(), workspace(), anew(), render()).
 */
export async function welcomePage(main, h) {
  const { $, icon } = h;
  const me = h.me();
  document.body.classList.add('onb');
  document.title = 'Connect Claude Code · ClaudeQL';
  document.onkeydown = null;
  const query = new URLSearchParams(location.hash.split('?')[1] ?? '');
  const door = doorOf(query);
  const more = Boolean(door) || query.get('step') === '1';
  const end = (to = START) => {
    try {
      localStorage.setItem(keyOf(SKIP_KEY, me.id), '1');
    } catch {
      /* storage blocked: it asks again the next time */
    }
    document.body.classList.remove('onb');
    h.anew();
    if (location.hash === to) h.render();
    else location.hash = to;
  };
  main.innerHTML = `<div class="onb-one"><div class="onb-brand">ClaudeQL</div>
    <div role="status"><h1></h1><p class="onb-lede"></p></div><div class="onb-body"></div>
    <p class="onb-foot">${icon('lock')}<span>${LEAVES}<br>${h.hidden?.() ? `Names are hidden in ${esc(h.workspace())}: nobody sees which are yours.` : `Everyone in ${esc(h.workspace())} sees them, by person.`} You can turn questions off in Settings.</span></p></div>`;
  const body = $(main, '.onb-body');
  /** What the page says now. line and html are HTML. */
  const page = (title, line, html = '') => {
    $(main, 'h1').textContent = title;
    $(main, '.onb-lede').innerHTML = line;
    body.innerHTML = html;
  };
  /** After the command: the graph, or why there is none yet. */
  const say = (state) => {
    if (state === 'done') return end(firstPlace(me));
    if (!SAYS[state]) return undefined;
    page(
      ...SAYS[state],
      state === 'on'
        ? '<span class="spin"></span>'
        : state === 'slow'
          ? '<div class="onb-go"><button type="button" class="btn big">New command</button><span class="spin"></span></div>'
          : '<div class="onb-go"><button type="button" class="btn primary big">Open the graph</button><a class="btn ghost big" href="#/welcome?step=1">Another computer</a></div>',
    );
    if (state !== 'on') $(body, 'button').onclick = () => (state === 'slow' ? offer(true) : end());
    return undefined;
  };
  const another = more && h.setup()?.connected > 0;
  const how = 'Run this in a terminal';
  /** The command, or a link through the door, and the wait for it. anew: only a computer that is connected from now on counts, not what is there or still on its way. */
  const offer = (anew, door = null) => {
    if (onPhone()) {
      page(
        'Connect Claude Code',
        `Open <b>${esc(location.host)}</b> on the computer where you use Claude Code.`,
        `<div class="onb-go"><button type="button" class="btn primary big">${icon('copy')}Copy link</button><button type="button" class="btn ghost big" data-skip>Skip for now</button></div>`,
      );
      $(body, '.primary').onclick = (e) => h.copy(`${location.origin}/#/welcome`, e.currentTarget);
      $(body, '[data-skip]').onclick = () => end();
      return undefined;
    }
    page(
      door ? 'Connect this computer' : 'Connect Claude Code',
      door
        ? 'Your last 30 days show here.'
        : another
          ? `${how} on that computer. Its last 30 days show here.`
          : `${how}. Your last 30 days show here.`,
    );
    return connectBox(body, h, {
      more: anew,
      door,
      on: say,
      leave:
        another && history.length > 1
          ? { label: 'Back', run: () => history.back() }
          : { label: 'Skip for now', run: () => end() },
    });
  };
  if (!more) {
    const { state } = await h.api('/api/app/connect');
    if (state === 'done') return end(firstPlace(me));
    if (state !== 'todo') {
      say(state);
      return follow(h, body, { last: state, on: say });
    } // it ran before this page was loaded
  }
  return offer(more, door);
}

// ---------- the setup: three steps, one at a time in the sidebar ----------

/** The steps in order: key, title, what it gives, its button. */
const SETUP = [
  ['connected', 'Connect Claude Code', 'Your last 30 days, then every session', 'Connect'],
  ['team', 'Add your team', 'Their agents show in this graph', 'Add people'],
  ['campaign', 'Ask your agents', 'A question when a task ends', 'Turn on'],
];
const HIDE_KEY = 'cq_setup_hidden';

/**
 * The steps for this person: [{ key, title, sub, done, go, icon, href, run(button) }]. One that nobody can take here is left out.
 * steps: which are done (/api/app/start). kit: setupKit() of shell.mjs; its invite() says how people get in here (web/invite.mjs).
 */
export async function setupSteps(kit, steps) {
  const out = [];
  for (const [key, title, sub, go] of SETUP) {
    const done = Boolean(steps[key]);
    const own = done ? {} : key === 'team' ? await kit.invite() : { run: kit.act[key] };
    if (own) out.push({ key, title, sub, go, done, ...own });
  }
  return out;
}
/** The button of a step: its own work here, or a page to read in a new tab. sent(): the invitation is out of one's hands. */
const stepButton = (s, cls, icon) =>
  s.href
    ? `<a class="btn small${cls}" href="${esc(s.href)}" target="_blank" rel="noopener" data-step="${s.key}">${s.go}</a>`
    : `<button type="button" class="btn small${cls}" data-step="${s.key}">${s.icon ? icon(s.icon) : ''}${s.go}</button>`;
const bindSteps = (root, steps, sent) =>
  root.querySelectorAll('[data-step]').forEach((b) => {
    const s = steps.find((x) => x.key === b.dataset.step);
    b.onclick = () => (s.href ? sent?.() : s.run(b, sent));
  });

/** The steps as a list, each done or with its button (Settings, Setup). */
export function drawSteps(slot, steps, icon) {
  const next = steps.find((s) => !s.done);
  slot.innerHTML = `<ol class="onb-steps">${steps.map((s) => `<li${s.done ? ' class="done"' : ''}><span class="onb-rk">${s.done ? icon('check') : ''}</span><span class="onb-rt"><b>${s.title}</b>${s.done ? '' : `<small>${s.sub}</small>`}</span>${s.done ? '' : stepButton(s, s === next ? ' primary' : '', icon)}</li>`).join('')}</ol>`;
  bindSteps(slot, steps);
}

/** On a person's first day the graph says what its amounts are, over the Ask line; the note of the total always does (web/notes.mjs). ask: the line's slot. */
export function sayEstimate(ask, { since = null } = {}) {
  if (!ask || ask.querySelector('.onb-est') || Date.now() - Date.parse(since ?? '') > 86400000) return;
  ask.insertAdjacentHTML('afterbegin', '<p class="onb-est">Costs are estimated at API list prices</p>');
}

/** Whether the sidebar still shows the next step: not a week after one came. */
export const setupShows = (since = null, now = Date.now()) => !(now - Date.parse(since ?? '') > 7 * 86400000);

/** The next step of the setup, above the account: its name, what it gives, and its button, which does it here. */
export async function mountSetup(slot, kit) {
  const me = kit.user();
  const [hidden, sent] = [keyOf(HIDE_KEY, me.id), keyOf('cq_invited', me.id)];
  const clear = () => {
    slot.innerHTML = '';
    delete slot.dataset.step;
  };
  if (localStorage.getItem(hidden) || !setupShows(me.since)) return clear();
  const s = await kit.start();
  if (!s?.steps) return undefined;
  // Once the invitation is sent the next step comes, before anybody has joined.
  const steps = await setupSteps(kit, { ...s.steps, team: s.steps.team || Boolean(localStorage.getItem(sent)) });
  const step = steps.find((x) => !x.done);
  if (!slot.isConnected) return undefined;
  if (!step) return clear();
  const key = `${step.key}|${step.sub}`;
  if (slot.dataset.step === key && slot.firstElementChild) return undefined; // the same step: a press on its button is not drawn over
  slot.dataset.step = key;
  slot.innerHTML = `<div class="onb-next"><button type="button" class="onb-next-x" aria-label="Hide the setup">${kit.icon('x')}</button>
    <b>${step.title}</b><small>${step.sub}</small>${stepButton(step, ' primary', kit.icon)}</div>`;
  bindSteps(slot, steps, () => {
    localStorage.setItem(sent, '1');
    setTimeout(() => mountSetup(slot, kit), 2200);
  }); // after "Copied"
  slot.querySelector('.onb-next-x').onclick = () => {
    localStorage.setItem(hidden, '1');
    clear();
  };
  return undefined;
}

// ---------- the tour of Home ----------

/** The coach marks, in order: the data-tour hook on Home, its title and what it says. */
const MARKS = [
  [
    'stage',
    'Go in',
    globalThis.matchMedia?.('(pointer: coarse)').matches
      ? 'Tap a dot, or pinch. The arrow goes back out.'
      : 'Click a dot, or scroll on it. Escape goes back out.',
  ],
  ['show', 'What the sizes show', 'Cost, what changed, or what failed.'],
];
const TOUR_KEY = 'cq_tour';

/**
 * The coach marks on Home, when somebody asks for them ("Show me around" sets cq_tour to 'again'). Each points at a data-tour hook; a hook that is not on the page
 * is skipped, and with none at all the tour waits for a later visit. Next, Back, Done; Escape ends it. No scrim: the page
 * stays usable under it.
 */
export function tour(main) {
  if (localStorage.getItem(TOUR_KEY) !== 'again' || document.querySelector('.onb-tip')) return;
  const marks = MARKS.map(([k, t, s]) => ({ el: main.querySelector(`[data-tour="${k}"]`), t, s })).filter((m) => m.el);
  if (!marks.length) return;
  localStorage.setItem(TOUR_KEY, '1');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const tip = document.createElement('div');
  tip.className = 'onb-tip';
  tip.setAttribute('role', 'dialog');
  tip.setAttribute('aria-live', 'polite');
  document.body.append(tip);
  let at = 0;
  let lit = null;
  const scroller = document.querySelector('.content');
  // The graph is as big as the window: the tip stands in the corner of its free part, and nothing gets a frame.
  const whole = (el) => el.offsetHeight > innerHeight * 0.8;
  const corner = () => {
    const b = document.querySelector('.gp-bar')?.getBoundingClientRect();
    return { left: (b?.left ?? 0) + 12, bottom: (b?.bottom ?? 48) + 4, top: 0, width: 0 };
  };
  const place = () => {
    const m = marks[at];
    if (!m?.el.isConnected) return stop();
    const r = whole(m.el) ? corner() : m.el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const below = r.bottom + t.height + 16 < innerHeight;
    const top = below ? r.bottom + 12 : Math.max(8, r.top - t.height - 12);
    const left = Math.min(innerWidth - t.width - 12, Math.max(12, r.left + Math.min(24, r.width / 4)));
    tip.classList.toggle('up', !below);
    tip.style.setProperty('top', `${Math.round(top)}px`);
    tip.style.setProperty('left', `${Math.round(left)}px`);
  };
  const show = () => {
    const m = marks[at];
    lit?.classList.remove('onb-lit');
    lit = m.el;
    if (!whole(lit)) lit.classList.add('onb-lit');
    const last = at === marks.length - 1;
    tip.setAttribute('aria-label', `Tour, ${at + 1} of ${marks.length}`);
    tip.innerHTML = `<div class="onb-tip-h"><span class="onb-tip-n num">${at + 1} of ${marks.length}</span><button type="button" class="onb-tip-x" data-t="x" aria-label="End the tour">×</button></div>
      <b>${esc(m.t)}</b><p>${esc(m.s)}</p>
      <div class="onb-tip-f">${at ? '<button type="button" class="btn small ghost" data-t="back">Back</button>' : '<span></span>'}<button type="button" class="btn small primary" data-t="next">${last ? 'Done' : 'Next'}</button></div>`;
    if (!whole(m.el)) m.el.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
    place();
    setTimeout(place, calm ? 0 : 320);
    tip.querySelector('[data-t="next"]').focus({ preventScroll: true });
  };
  const stop = () => {
    lit?.classList.remove('onb-lit');
    tip.remove();
    removeEventListener('resize', place);
    scroller?.removeEventListener('scroll', place);
    removeEventListener('scroll', place);
    document.removeEventListener('keydown', key, true);
    removeEventListener('hashchange', stop);
  };
  const key = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      stop();
    }
  };
  tip.addEventListener('click', (e) => {
    const t = e.target.closest('[data-t]')?.dataset.t;
    if (t === 'x') stop();
    else if (t === 'back') {
      at -= 1;
      show();
    } else if (t === 'next') {
      if (at === marks.length - 1) stop();
      else {
        at += 1;
        show();
      }
    }
  });
  addEventListener('resize', place);
  scroller?.addEventListener('scroll', place, { passive: true });
  addEventListener('scroll', place, { passive: true });
  document.addEventListener('keydown', key, true);
  addEventListener('hashchange', stop);
  show();
}
