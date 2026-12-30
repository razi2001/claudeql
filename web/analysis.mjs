// The analysis loop: where a campaign stands in one line, waiting for Claude to write, and follow-ups tracked against the data.
// The first part is plain functions, shared with the server so both write a status the same way. The rest draws on the page.

// ---------- words, shared with the server ----------

const EN = 'en-GB';
/** 17 Dec, whatever the browser's language. tz: a time zone name; left out, the reader's own. */
export const fmtDay = (iso, tz) =>
  new Date(iso).toLocaleDateString(EN, { day: 'numeric', month: 'short', timeZone: tz });
/** 14:32 */
export const fmtTime = (iso, tz) =>
  new Date(iso).toLocaleTimeString(EN, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz });
const runs = (n) => `${n} ${n === 1 ? 'task' : 'tasks'}`;
/** A time known to the day only is stored at noon. */
const dayOnly = (iso) => String(iso).endsWith('T12:00:00.000Z');

/** Why a deployed campaign has nothing yet, as words: when what it watches last ran, and how many machines can be asked. */
export const reasonWords = (r, tz) =>
  r.kind === 'machines'
    ? `${r.n} ${r.n === 1 ? 'machine' : 'machines'} connected`
    : r.kind === 'ran'
      ? `${r.name} last ran ${fmtDay(r.at, tz)}${dayOnly(r.at) ? '' : ` ${fmtTime(r.at, tz)}`}`
      : `${r.name} has not run since`;
/** Runs per day as words. Under one a day it is said per week. */
export const paceWords = (perDay) =>
  perDay == null
    ? ''
    : perDay >= 1
      ? `about ${Math.round(perDay)} a day`
      : `about ${Math.max(1, Math.round(perDay * 7))} a week`;

/** Where a campaign stands, in the one word the app, the agents and the docs use. It is done when it has what it asked for and asks nobody more. */
export const stateWord = (c) =>
  c.active ? 'Live' : c.goal && c.collected >= c.goal ? 'Done' : c.draft ? 'Draft' : 'Off';

/**
 * The one line under a campaign's title. s: the status the server returns:
 * { state: 'draft' | 'waiting' | 'collecting' | 'paused' | 'reached' | 'analyzed', at, collected, goal, pace, reasons, analysis }.
 * collected: the runs that count toward the goal. With questions, those where one was asked or answered.
 */
export function statusLine(s, tz) {
  const of = s.goal ? `${s.collected} of ${runs(s.goal)}` : runs(s.collected);
  if (s.state === 'draft') return 'Draft';
  if (s.state === 'analyzed') return `Analyzed ${fmtDay(s.at, tz)} · ${runs(s.analysis.runs)}`;
  if (s.state === 'reached') return `Done ${fmtDay(s.at, tz)} · ${runs(s.collected)}`;
  if (s.state === 'paused') return `Off since ${fmtDay(s.at, tz)} · ${of}`;
  if (s.state === 'waiting')
    return [`Live since ${fmtDay(s.at, tz)} · 0 tasks`, ...(s.reasons ?? []).map((r) => reasonWords(r, tz))].join(
      ' · ',
    );
  return [`Live since ${fmtDay(s.at, tz)} · ${of}`, paceWords(s.pace)].filter(Boolean).join(' · ');
}
/** The same in a table cell. */
export function statusShort(s) {
  if (s.state === 'draft') return 'Draft';
  if (s.state === 'analyzed') return 'Analyzed';
  if (s.state === 'reached') return 'Done';
  return s.goal ? `${s.collected} / ${runs(s.goal)}` : runs(s.collected);
}

// ---------- waiting for Claude ----------

const WAIT = 'claudeql-wait:';
const SHOWN_MS = 60000;
const store = {
  get(key) {
    try {
      return JSON.parse(sessionStorage.getItem(WAIT + key));
    } catch {
      return null;
    }
  },
  set(key, v) {
    try {
      sessionStorage.setItem(WAIT + key, JSON.stringify(v));
    } catch {
      /* private mode: the wait lasts as long as the page */
    }
  },
  del(key) {
    try {
      sessionStorage.removeItem(WAIT + key);
    } catch {
      /* nothing kept */
    }
  },
};
/** One poll per key. Starting a new one stops the one before. */
const POLLS = new Map();
const stopPoll = (key) => {
  POLLS.get(key)?.();
  POLLS.delete(key);
};

/**
 * Makes a button that opens Claude wait for what Claude writes, and brings it in when it is there.
 * key: names the resource, as in "view:b_1"; the wait is kept per tab under it, so it survives a redraw and a reload.
 * read(): loads the resource. changed(data): a value that is different once Claude has written, like its updated_at.
 * onChange(data, was): swaps the new content in; `was` is the value from before.
 * button: the link or button. While waiting it reads "Claude is working…" and a Cancel sits next to it.
 * data: the resource as the page already has it, so the click reads nothing. auto: false to start it yourself with start().
 * Call it each time the page is drawn: it picks a wait up where it was.
 */
export function watchFor({ key, read, changed, onChange, button, data, auto = true, every = 5000, max = 15 * 60000 }) {
  stopPoll(key);
  if (!button) return { start() {}, cancel() {} };
  const was = { html: button.innerHTML, href: button.getAttribute('href') };
  let cancelEl = null;
  let againEl = null;
  const idle = () => {
    button.classList.remove('working');
    button.removeAttribute('aria-disabled');
    if ('disabled' in button) button.disabled = false;
    if (was.href != null) button.setAttribute('href', was.href);
    button.innerHTML = was.html;
    cancelEl?.remove();
    cancelEl = null;
    againEl?.remove();
    againEl = null;
  };
  const cancel = () => {
    store.del(key);
    stopPoll(key);
    idle();
  };
  const working = () => {
    button.classList.add('working');
    button.setAttribute('aria-disabled', 'true');
    if ('disabled' in button) button.disabled = true;
    button.removeAttribute('href');
    button.innerHTML = '<span class="spin"></span>Claude is working…';
    if (cancelEl) return;
    cancelEl = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'link an-cancel',
      textContent: 'Cancel',
    });
    cancelEl.onclick = cancel;
    button.after(cancelEl);
  };
  const updated = (at) => {
    const note = Object.assign(document.createElement('span'), {
      className: 'an-updated',
      textContent: `Updated ${fmtTime(new Date(at).toISOString())}`,
    });
    button.after(note);
    const t = setTimeout(
      () => {
        note.remove();
        if (store.get(key)?.done === at) store.del(key);
      },
      Math.max(0, SHOWN_MS - (Date.now() - at)),
    );
    t.unref?.(); // outside a browser, a note still on screen keeps nothing running
  };
  let busy = false;
  const tick = async () => {
    if (!button.isConnected) return stopPoll(key); // the page moved on; it calls again if it is drawn again
    const w = store.get(key);
    if (!w?.since || Date.now() - w.since > max) return cancel();
    // A minute with nothing written: Claude may never have opened. Offer to open it again.
    if (!againEl && was.href && Date.now() - w.since > 60000 && cancelEl) {
      againEl = Object.assign(document.createElement('a'), {
        className: 'link an-again',
        href: was.href,
        textContent: 'Claude did not open? Open it again',
      });
      cancelEl.after(againEl);
    }
    if (document.hidden || busy) return;
    busy = true;
    let d;
    try {
      d = await read();
    } catch {
      return;
    } finally {
      busy = false;
    }
    if (!store.get(key)?.since) return; // cancelled while it was read
    if (String(changed(d) ?? '') === w.stamp) return;
    stopPoll(key);
    const at = Date.now();
    store.set(key, { done: at });
    idle();
    await onChange(d, w.stamp);
    // A page that swapped itself in draws its own note; one that kept this button gets it here.
    if (button.isConnected) updated(at);
  };
  const poll = () => {
    working();
    const t = setInterval(tick, every);
    const back = () => {
      if (!document.hidden) tick();
    };
    document.addEventListener('visibilitychange', back);
    POLLS.set(key, () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', back);
    });
  };
  const start = async () => {
    if (store.get(key)?.since) return;
    let from = data;
    try {
      from ??= await read();
    } catch {
      return;
    }
    store.set(key, { since: Date.now(), stamp: String(changed(from) ?? '') });
    poll();
  };
  const w = store.get(key);
  if (w?.since && Date.now() - w.since < max) poll();
  else if (w?.done && Date.now() - w.done < SHOWN_MS) updated(w.done);
  else if (w) store.del(key);
  // After the click has done its own work: a link with no href opens nothing.
  if (auto) button.addEventListener('click', () => setTimeout(start, 0));
  return { start, cancel };
}

// ---------- follow-ups ----------

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const DOTS =
  '<svg class="i" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg>';

async function send(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json', 'x-claudeql': '1' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || `Request failed (${res.status})`);
  return out;
}

const ORDER = { open: 0, done: 1, dropped: 2 };
/**
 * What a follow-up's number did: "$190 in 7 days, was $310", or ''. fmt(value, unit) writes a number. What it was in the first days after it was done (since)
 * is not said beside it: these are 7 days too, and read as all of them they are false.
 */
export function followupFigure(f, fmt) {
  if (!f.ql || f.baseline == null) return '';
  const days = `${f.days} ${f.days === 1 ? 'day' : 'days'}`;
  const [was, now] = [f.baseline, f.now ?? f.baseline].map((v) => fmt(v, f.unit));
  return `${now} in ${days}${now === was ? '' : `, was ${was}`}`;
}

function followupRow(f, o) {
  const fig = followupFigure(f, o.fmt);
  const src =
    o.source && f.sourceName
      ? `<a class="fu-src" href="#/${f.source === 'view' ? 'board' : 'c'}/${encodeURIComponent(f.sourceId)}">${esc(f.sourceName)}</a>`
      : '';
  const acts = [
    f.state === 'dropped' ? '' : '<button type="button" data-act="dropped">Drop</button>',
    f.state === 'open' ? '' : '<button type="button" data-act="open">Reopen</button>',
    '<button type="button" class="bad" data-act="delete">Delete</button>',
  ].join('');
  return `<div class="fu-row ${f.state}" data-fu="${esc(f.id)}">
    <input type="checkbox" class="fu-check" aria-label="Done"${f.state === 'done' ? ' checked' : ''}${f.state === 'dropped' ? ' disabled' : ''}>
    <div class="fu-main"><div class="fu-title">${esc(f.title)}${src}</div>${f.text ? `<div class="fu-text">${esc(f.text)}</div>` : ''}</div>
    ${fig ? `<span class="fu-fig" title="${esc(f.ql)}">${esc(fig)}</span>` : ''}
    ${f.state === 'done' ? `<span class="fu-state">Done ${fmtDay(f.stateAt)}</span>` : f.state === 'dropped' ? '<span class="fu-state">Dropped</span>' : ''}
    ${f.ask && o.link ? `<a class="link fu-ask" href="${esc(o.link(f.ask))}" title="${esc(f.ask)}">Do it with Claude</a>` : ''}
    <details class="fu-more"><summary aria-label="More">${DOTS}</summary><div class="fu-pop">${acts}</div></details></div>`;
}

/**
 * Draws a list of follow-ups in `el` and keeps it up to date as its rows are ticked, dropped or deleted.
 * load(): the rows, as GET /api/app/followups returns them. fmt(value, unit): the app's number formats. link(prompt): a link that opens Claude.
 * collapsed: one line, "3 follow-ups", that opens. source: each row names the view or the campaign it comes from.
 * recent: with a number of days, only the open ones and the ones done in that many days. Nothing is drawn when there is none.
 */
export async function mountFollowups(el, o) {
  if (!el) return;
  const draw = (all) => {
    const cut = Date.now() - (o.recent ?? 0) * 86400000;
    const list = all
      .filter((f) => !o.recent || f.state === 'open' || (f.state === 'done' && Date.parse(f.stateAt) >= cut))
      .sort(
        (a, b) => ORDER[a.state] - ORDER[b.state] || String(b.stateAt ?? '').localeCompare(String(a.stateAt ?? '')),
      );
    const open = el.querySelector('details.fu-box')?.open ?? false;
    el.hidden = !list.length;
    if (!list.length) {
      el.innerHTML = '';
      return;
    }
    const rows = `<div class="fu-list">${list.map((f) => followupRow(f, o)).join('')}</div>`;
    el.innerHTML = o.collapsed
      ? `<details class="fu-box"${open ? ' open' : ''}><summary>${list.length} ${list.length === 1 ? 'follow-up' : 'follow-ups'}</summary>${rows}</details>`
      : `<div class="sec fu-head"><h2>Follow-ups</h2></div>${rows}`;
    el.querySelectorAll('[data-fu]').forEach((row) => {
      const f = list.find((x) => x.id === row.dataset.fu);
      const path = `/api/app/followups/${encodeURIComponent(f.id)}`;
      const run = async (fn) => {
        try {
          await fn();
          await refresh();
        } catch (e) {
          o.toast?.(e.message, true);
          await refresh();
        }
      };
      row.querySelector('.fu-check').onchange = (e) =>
        run(() => send('PATCH', path, { state: e.target.checked ? 'done' : 'open' }));
      row.querySelectorAll('[data-act]').forEach((b) => {
        b.onclick = () => {
          if (b.dataset.act !== 'delete') return run(() => send('PATCH', path, { state: b.dataset.act }));
          if (confirm(`Delete "${f.title}"?`)) run(() => send('DELETE', path));
          return null;
        };
      });
    });
  };
  const refresh = async () => {
    try {
      draw((await o.load()).followups ?? []);
    } catch {
      el.hidden = true;
      el.innerHTML = '';
    }
  };
  await refresh();
}
// A menu of a row closes when one presses beside it. Safari gives no click for a tap on a plain place.
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (e) => {
    document.querySelectorAll('details.fu-more[open]').forEach((d) => {
      if (!d.contains(e.target)) d.open = false;
    });
  });
}
