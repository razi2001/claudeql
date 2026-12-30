// The three steps of New campaign on the page: what you want to know, about what, and the review. web/newcampaign.mjs has the
// addresses, the drafts and what each choice means. There is no inline style: the page's CSP forbids it.
import { plural } from './compare.mjs';
import { METRICS, PRESETS, sharedBase, guessTone, paceWords } from './presets.mjs';
import { headHtml } from './surfaces.mjs';
import {
  stepsBack,
  STACK,
  parentOf,
  shortName,
  ASKS,
  newHref,
  askOf,
  KINDS,
  thingsOf,
  KIND,
  findThings,
  targetOf,
  whenIdOf,
  NAME_MAX,
  nameFrom,
  nameOf,
  setTarget,
  setWhen,
  GOAL,
  GOALS,
  namedIn,
  paceQuery,
  untilWords,
  parseNew,
  newForm,
} from './newcampaign.mjs';

// ---------- drafts: one per address, kept while the tab is open ----------

const SAVED = 'cq_new';
const MAX_DRAFTS = 12;

// ---------- the pages ----------

/** When a question is asked, in the reader's words. */
const WHEN_WORDS = {
  always: 'Every time',
  errors: 'Only if something failed',
  stopped: 'Only if someone stopped it',
  long: 'Only if it took 15 min or more',
  big: 'Only if it used 2M tokens or more',
  loops: 'Only if it repeated a command',
};
const WHEN_SHORT = {
  errors: 'if it failed',
  stopped: 'if stopped',
  long: '15 min or more',
  big: '2M tokens or more',
  loops: 'if it repeated',
};
const METRIC_NAME = {
  tokens: 'Tokens',
  minutes: 'Time',
  errors: 'Errors',
  retries: 'Repeated commands',
  tool_calls: 'Tool calls',
  edits: 'File edits',
  commands: 'Commands',
  interrupts: 'Stops by the person',
};
/** The words before the thing: "After each task that used [ship-change]". */
const LEAD = {
  '': 'After',
  skill: 'After each task that used',
  mcp: 'After each task that used',
  project: 'After each task in',
  routine: 'After each run of',
  model: 'After each task that used',
  files: 'After each task that edited files like',
  command: 'After each task that ran a command like',
};
const SHOWN = 8;

/**
 * kit: { api, esc, $, $$, icon, toast, render, me, whenWords, reachOf, whoAnswers(some) ('' while
 * all do), save(F, { on, btn }), claude: { bind(main), suggest() } }.
 * page(main) draws the step the address says and returns null, or returns the draft when the full form must draw it.
 */
export function newPages(kit) {
  const { api, esc, $, $$, icon, toast, render, me, whenWords, reachOf, whoAnswers, save, claude } = kit;
  const DRAFTS = new Map(); // via → draft, the newest last
  let TEXT = '';
  let shown = null; // { depth, hash, fresh } of the step on screen; fresh: another step was there before
  let force = '';
  let bound = false;
  const clean = (F) =>
    JSON.stringify([
      F.name,
      F.targets,
      F.goal,
      F.items.map(({ type, metric, text, kind, good, problems, conditions }) => [
        type,
        metric,
        text,
        kind,
        good,
        problems,
        conditions,
      ]),
    ]);

  const load = () => {
    try {
      const d = JSON.parse(sessionStorage.getItem(SAVED) ?? '{}');
      TEXT = String(d.text ?? '');
      for (const [via, F] of d.drafts ?? []) if (F?.items) DRAFTS.set(via, F);
    } catch {
      /* nothing kept */
    }
  };
  const keep = () => {
    try {
      sessionStorage.setItem(SAVED, JSON.stringify({ text: TEXT, drafts: [...DRAFTS] }));
    } catch {
      /* private mode: kept as long as the page */
    }
  };
  const put = (via, F) => {
    F.via = via;
    F.was ??= clean(F);
    DRAFTS.delete(via);
    DRAFTS.set(via, F);
    if (DRAFTS.size > MAX_DRAFTS) DRAFTS.delete(DRAFTS.keys().next().value);
    return F;
  };

  /** Keeps a draft made elsewhere (Undo, "Change first", a question typed on the first page) and gives the address that shows it. */
  const open = (F) => {
    bind();
    const via = F.via || newHref({ draft: Date.now().toString(36) });
    F.was ??= '';
    put(via, F);
    return via;
  };

  /** One step back: the browser's own, or the parent of a page that was opened straight on its address. */
  const back = () => {
    const at = history.state?.nc ?? 0;
    const n = at > 0 ? stepsBack(STACK, at) : 0;
    if (n > 0) {
      history.go(-n);
      return;
    }
    force = 'back';
    const to = parentOf(location.hash);
    if (!to.startsWith('#/new')) {
      location.hash = to;
      return;
    }
    history.replaceState(history.state, '', to);
    render();
  };
  const onKey = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !/^#\/new(\?|$)/.test(location.hash)) return;
    if (
      document.querySelector('dialog[open], .dl.open, .nav-open, body > .pop') ||
      e.target.closest?.('.toast, select')
    )
      return;
    const el = e.target.closest?.('input, textarea');
    if (el?.dataset.ncFind != null && !el.value) {
      e.preventDefault();
      back();
      return;
    }
    if (el?.dataset.ncFind != null) {
      e.preventDefault();
      el.value = '';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (el) {
      el.blur();
      return;
    }
    e.preventDefault();
    back();
  };
  const bind = () => {
    if (bound) return;
    bound = true;
    load();
    document.addEventListener('keydown', onKey, true);
    addEventListener('pagehide', keep);
    addEventListener('hashchange', keep);
  };

  /** Runs once the new step is on screen: at the top of the page, with the focus where the work starts. */
  const settle = (main, find) => {
    const go = () => {
      if (!main.isConnected) return;
      $$(main, '[data-q]').forEach(grow);
      // A redraw of the same step stays where it was. The page scrolls in .content, on a phone in the window.
      if (shown.fresh)
        for (const s of [document.querySelector('.content'), window]) s?.scrollTo({ top: 0, behavior: 'instant' });
      const el = (matchMedia('(pointer: fine)').matches && find ? $(main, find) : null) ?? $(main, '[data-nc-h]');
      el?.focus({ preventScroll: true });
      if (el?.matches('textarea')) el.setSelectionRange(el.value.length, el.value.length);
    };
    setTimeout(() => (main.classList.contains('arriving') ? setTimeout(go, 170) : go()), 0);
  };
  const frame = (main, body, { wide = false, backTo = true } = {}) => {
    const depth = history.state?.nc ?? 0;
    const dir = !shown || shown.hash === location.hash ? '' : force || (depth < shown.depth ? 'back' : 'next');
    force = '';
    shown = { depth, hash: location.hash, fresh: shown?.hash !== location.hash };
    main.ask = { hidden: true }; // the page has its own box for Claude
    main.innerHTML = `${headHtml({ path: [{ label: 'Campaigns', href: '#/home/campaigns' }, { label: 'New campaign' }] })}<div class="nc${wide ? ' nc-wide' : ''}${dir ? ` go-${dir}` : ''}">${body}</div>`;
    const b = $(main, '[data-back]');
    if (b && backTo) {
      b.setAttribute('aria-label', 'Back');
      b.title = 'Back';
      b.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        back();
      };
    }
  };
  /** Up and down move through a list of links. */
  const arrows = (list, from) => {
    const links = [...list];
    links.forEach((a, i) => {
      a.addEventListener('keydown', (e) => {
        const to = { ArrowDown: links[i + 1], ArrowUp: links[i - 1] ?? from, Home: links[0], End: links.at(-1) }[e.key];
        if (to) {
          e.preventDefault();
          to.focus();
        }
      });
    });
    from?.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' && from.selectionStart === from.value.length) {
        e.preventDefault();
        links[0]?.focus();
      }
    });
  };
  /** A question's box is as tall as its text (CSS field-sizing where the browser has it). */
  const grow = (el) => {
    if (CSS.supports('field-sizing', 'content') || !el.isConnected) return;
    el.style.setProperty('height', 'auto');
    el.style.setProperty('height', `${el.scrollHeight}px`);
  };

  /** A question that names a skill, a routine or a project is about it, until the person says what it is about. */
  const aim = (F, text, names) => {
    if (F.aimed === false || targetOf(F.items)?.f !== '') return false;
    const t = namedIn(text, names);
    if (!t) return false;
    setTarget(F.items, t.f, t.v, t.in);
    F.aimed = true;
    return true;
  };

  // ---- 1. What do you want to ask your agents? ----
  async function askPage(main) {
    const names = await usedNames().catch(() => ({}));
    const top = names.skill?.find((n) => !/^(local_|_)/.test(n));
    const left = [...DRAFTS.values()].reverse().find((F) => F.via && clean(F) !== F.was);
    frame(
      main,
      `<h2 class="nc-h" data-nc-h tabindex="-1" id="nc-h">What do you want to ask your agents?</h2>
      <form class="cq-box nc-box" id="cp-ask" data-cq-prefix="/claudeql:campaign" aria-labelledby="nc-h">
        <textarea id="nc-text" name="q" rows="2" maxlength="300" aria-labelledby="nc-h" enterkeyhint="send" placeholder="${esc(top ? `Why does ${shortName('skill', top)} take so long?` : 'Why do our deploys fail?')}">${esc(TEXT)}</textarea>
        <div class="nc-box-a"><button type="submit" class="cq-btn cq-primary cq-lg" title="Opens Claude, which sets the campaign up">${icon('sparkles', 'cq-mark')}<span>Set it up with Claude</span>${icon('external', 'nc-out')}</button><a class="nc-quiet" id="nc-own" href="${newHref({ from: 'blank' })}">Write it yourself</a></div>
      </form>
      <p class="cp-hero-wait nc-wait" role="status" hidden>Finish in Claude. Your campaign shows here.</p>
      <p class="nc-wait nc-off" role="status" hidden>Claude cannot use team data on your computer, so it cannot set this up. <a class="link" href="#/settings/machines">Turn it on</a></p>
      <h2 class="nc-or" id="nc-or">Or pick one</h2>
      <ul class="nc-list nc-asks" aria-labelledby="nc-or">${ASKS.map((a) => `<li><a class="nc-row" href="${newHref({ ask: a.id, from: a.kind ?? 'every' })}">${icon(a.icon, 'nc-i')}<span class="nc-row-t">${esc(a.label)}</span>${icon('chevron', 'nc-go')}</a></li>`).join('')}</ul>
      <p class="nc-foot">${left ? `<a class="nc-quiet" href="${esc(left.via)}">Continue “${esc(left.name || 'your draft')}”</a>` : ''}<a class="nc-quiet" href="${newHref({ start: 'all' })}">More ways to start</a></p>`,
      { backTo: false },
    );
    const text = $(main, '#nc-text');
    text.oninput = () => {
      TEXT = text.value;
    };
    text.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        $(main, '#cp-ask').requestSubmit();
      }
    });
    // What is typed already goes along: it is the first question of the draft.
    $(main, '#nc-own').onclick = (e) => {
      const q = TEXT.trim();
      if (!q || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      TEXT = '';
      const F = newForm({ from: 'blank', text: q });
      aim(F, q, names);
      location.hash = open(F);
    };
    arrows($$(main, '.nc-row'), text);
    claude.bind(main);
    settle(main, '#nc-text');
  }

  // ---- 2. About what? ----
  let NAMES = null;
  /** The names agents used, per kind, most used first (the last 30 days), then every other name seen. Read once a minute. */
  async function usedNames() {
    if (NAMES && Date.now() - NAMES.at < 60000) return NAMES.d;
    const rows = (kind, by) =>
      api(`/api/app/browse?days=30&kind=${kind}`)
        .then((r) => [...(r.rows ?? [])].sort((a, b) => (b[by] ?? 0) - (a[by] ?? 0)).map((x) => x.name))
        .catch(() => []);
    const [w, skill, mcp, project] = await Promise.all([
      api('/api/app/workspace'),
      rows('skills', 'uses'),
      rows('mcp', 'uses'),
      rows('projects', 'sessions'),
    ]);
    const d = {
      skill: [...skill, ...(w.skills ?? [])],
      mcp: [...mcp, ...(w.mcps ?? [])],
      project: [...project, ...(w.projects ?? [])],
      routine: w.routines ?? [],
      model: w.models ?? [],
      pace: { maxPerTask: w.maxPerTask, dailyCap: w.dailyCap },
    };
    NAMES = { at: Date.now(), d };
    return d;
  }
  async function aboutPage(main, { ask }) {
    const a = askOf(ask);
    const only = a ? a.kind : ask;
    const kinds = only ? [only] : KINDS.map((k) => k[0]);
    const things = thingsOf(await usedNames(), kinds);
    const all = only ? { label: KIND[only][2], from: only } : { label: 'Everything', from: 'every' };
    const word = only ? `${KIND[only][1].toLowerCase()}` : '';
    const hrefOf = (o) => newHref({ ask: a ? ask : '', from: o.kind ?? o.from, v: o.name ?? '' });
    let open = false; // every name, not the first few
    let typed = false; // the typed text as a name of its own
    let at = 0;
    let list = [];
    frame(
      main,
      `${a ? `<p class="nc-eye">${esc(a.label)}</p>` : ''}<h2 class="nc-h" data-nc-h tabindex="-1" id="nc-h">${only ? `Which ${word}?` : 'About what?'}</h2>
      <label class="nc-find">${icon('search')}<input id="nc-find" type="search" data-nc-find maxlength="80" autocomplete="off" spellcheck="false" enterkeyhint="go" role="combobox" aria-expanded="true" aria-controls="nc-things" aria-autocomplete="list" aria-labelledby="nc-h" placeholder="${only ? `Find a ${word}` : 'Find a skill, project or server'}"></label>
      <ul class="nc-list nc-things" id="nc-things" role="listbox" aria-labelledby="nc-h"></ul><p class="sr-only" role="status" id="nc-n"></p>`,
    );
    const input = $(main, '#nc-find');
    const ul = $(main, '#nc-things');
    const mark = (i, { scroll = true } = {}) => {
      at = Math.max(0, Math.min(list.length - 1, i));
      $$(ul, '[role="option"]').forEach((li, k) => {
        li.setAttribute('aria-selected', String(k === at));
        if (k === at && scroll) li.scrollIntoView({ block: 'nearest' });
      });
      input.setAttribute('aria-activedescendant', list.length ? `nc-o${at}` : '');
    };
    const pick = (o) => {
      if (!o) return;
      if (o.more) {
        const n = at;
        open = true;
        draw();
        mark(n);
        return;
      }
      if (o.other) {
        typed = true;
        draw();
        mark(list.findIndex((x) => x.fresh));
        return;
      }
      location.hash = hrefOf(o);
    };
    const draw = () => {
      const t = input.value.trim();
      const found = findThings(things, t);
      const isAll = !t || all.label.toLowerCase().includes(t.toLowerCase());
      const exact = found.some(
        (x) => x.label.toLowerCase() === t.toLowerCase() || x.name.toLowerCase() === t.toLowerCase(),
      );
      const cut = open || found.length <= SHOWN + 1 ? found : found.slice(0, SHOWN);
      const fresh = t && !exact ? kinds.map((k) => ({ kind: k, name: t, label: t, fresh: true })) : [];
      list = [
        ...(isAll ? [all] : []),
        ...cut,
        ...(cut.length < found.length ? [{ more: true, label: `Show all ${found.length}` }] : []),
        ...(!fresh.length
          ? []
          : typed || !found.length || kinds.length === 1
            ? fresh
            : [{ other: true, label: `Use “${t}” as a new name` }]),
      ];
      ul.innerHTML = list
        .map(
          (
            o,
            i,
          ) => `<li class="nc-row${o.more || o.other ? ' quiet' : ''}" role="option" id="nc-o${i}" data-i="${i}" aria-selected="false"${o.name && o.name !== o.label ? ` title="${esc(o.name)}"` : ''}>
          <span class="nc-row-t">${esc(o.label)}${o.hint ? `<small>${esc(o.hint)}</small>` : ''}</span>${o.kind ? `<span class="nc-kind">${o.fresh ? `New ${KIND[o.kind][1].toLowerCase()}` : only ? '' : KIND[o.kind][1]}</span>` : ''}</li>`,
        )
        .join('');
      $(main, '#nc-n').textContent = t ? `${found.length} found` : '';
      mark(0, { scroll: false });
    };
    input.oninput = () => {
      typed = false;
      draw();
    };
    input.onkeydown = (e) => {
      const to = { ArrowDown: at + 1 >= list.length ? 0 : at + 1, ArrowUp: at ? at - 1 : list.length - 1 }[e.key];
      if (to != null) {
        e.preventDefault();
        mark(to);
      }
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        pick(list[at]);
      }
    };
    ul.onclick = (e) => {
      const li = e.target.closest('[data-i]');
      if (li) {
        at = Number(li.dataset.i);
        pick(list[at]);
      }
    };
    ul.onpointermove = (e) => {
      const li = e.target.closest('[data-i]');
      if (li && Number(li.dataset.i) !== at) mark(Number(li.dataset.i), { scroll: false });
    };
    draw();
    settle(main, '#nc-find');
  }

  // ---- every ready-made start, in one quiet place ----
  async function allPage(main) {
    const ones = PRESETS.filter((p) => KIND[p.id]);
    const topics = PRESETS.filter((p) => !KIND[p.id] && p.id !== 'blank');
    const said = await claude.suggest().catch(() => []);
    const row = (href, t, sub = '', mark = '') =>
      `<li><a class="nc-row" href="${esc(href)}">${mark}<span class="nc-row-t">${esc(t)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${icon('chevron', 'nc-go')}</a></li>`;
    const part = (id, title, rows) =>
      `<section class="nc-part"><h2 class="nc-or" id="${id}">${title}</h2><ul class="nc-list" aria-labelledby="${id}">${rows}</ul></section>`;
    frame(
      main,
      `<h2 class="nc-h" data-nc-h tabindex="-1">More ways to start</h2>
      ${part('nc-a1', 'Ready-made', topics.map((p) => row(newHref({ from: p.id }), p.name, p.blurb)).join(''))}
      ${part('nc-a2', 'Watch one thing', ones.map((p) => row(newHref({ ask: p.id }), p.name)).join(''))}
      ${said.length ? part('nc-a3', 'With Claude', said.map((s) => row(s.href, s.text, '', icon('sparkles', 'nc-i'))).join('')) : ''}
      ${part('nc-a4', 'From scratch', row(newHref({ from: 'blank' }), 'Start blank'))}`,
    );
    arrows($$(main, '.nc-row'));
    settle(main);
  }

  // ---- 3. The review: what is asked, what is recorded, when, who ----
  async function reviewPage(main, F) {
    const [names, { people }] = await Promise.all([
      usedNames().catch(() => ({})),
      api('/api/app/people').catch(() => ({ people: [] })),
    ]);
    let who = false; // the people picker is open
    let more = false; // the other things to record are open
    let typing = ''; // a name agents did not use yet is being typed: its kind
    const cost = await api('/api/app/ask-cost')
      .then((r) => r.cost)
      .catch(() => null);
    // How often it came up in the last 30 days, asked again when what it is about, or who, changes.
    const PACE = new Map();
    const paceOf = () => paceQuery(F);
    const estimate = () => {
      const el = $(root, '#nc-est');
      const q = paceOf();
      const say = (tasks) => {
        const w = untilWords({ goal: F.goal, tasks, cost, asks: F.items.some((it) => it.type === 'question') });
        el.textContent = w;
      };
      say(PACE.get(q) ?? 0);
      if (q == null || PACE.has(q)) return;
      api(`/api/app/ask-pace?${q}`).then(
        (r) => {
          PACE.set(q, r.tasks);
          if (paceOf() === q) say(r.tasks);
        },
        () => {},
      );
    };
    frame(main, '<div id="nc-r"></div>');
    const root = $(main, '#nc-r');
    const team = (id) => me().teams.find((t) => t.id === id);
    const whoWords = () =>
      F.targets.everyone
        ? 'Everyone'
        : [
            ...F.targets.teams.map((id) => team(id)?.name),
            ...F.targets.people.map((id) => me().people.find((p) => p.id === id)?.name),
          ]
            .filter(Boolean)
            .join(', ') || 'Nobody';
    const opt = (v, l, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(l)}</option>`;
    const targetHtml = (t) => {
      if (!t)
        return `<span>${esc(whenWords({ conditions: sharedBase(F.items) }).replace(/^Every task$/, 'Each question has its own'))}</span>`;
      if (typing)
        return `<label for="nc-about">${LEAD[typing]}</label> <input id="nc-about" class="nc-pat" maxlength="200" value="${esc(t.f === typing ? t.v : '')}" data-f="${typing}" placeholder="Name of the ${KIND[typing][1].toLowerCase()}">`;
      if (t.f && !KIND[t.f])
        return `<label for="nc-about">${LEAD[t.f]}</label> <input id="nc-about" class="nc-pat" maxlength="200" value="${esc(t.v)}" data-f="${t.f}">`;
      const groups = KINDS.map(([k, , any, many]) => {
        const seen = thingsOf({ [k]: names[k] ?? [] }, [k]).filter((x) => !x.hidden || x.name === t.v);
        if (t.f === k && t.v && !seen.some((x) => x.name.toLowerCase() === t.v.toLowerCase()))
          seen.unshift({ name: t.v, label: shortName(k, t.v), hint: '' });
        const cur = (x) => t.f === k && x.name.toLowerCase() === t.v.toLowerCase();
        return `<optgroup label="${many}">${opt(`${k}:`, any.toLowerCase(), t.f === k && !t.v)}${seen.map((x) => opt(`${k}:${x.name}`, x.hint ? `${x.label} (${x.hint})` : x.label, cur(x))).join('')}${opt(`${k}*`, `another ${KIND[k][1].toLowerCase()}…`)}</optgroup>`;
      }).join('');
      return `<label for="nc-about">${LEAD[t.f]}</label> <select id="nc-about" class="nc-sel">${opt('', 'every task', !t.f)}${groups}</select>${placeHtml(t)}`;
    };
    /** One skill, server, routine or model can be asked about in one project only. */
    const placeHtml = (t) => {
      if (!t.v || t.f === 'project') return '';
      const seen = thingsOf({ project: names.project ?? [] }, ['project']).filter((x) => !x.hidden || x.name === t.in);
      if (t.in && !seen.some((x) => x.name.toLowerCase() === t.in.toLowerCase()))
        seen.unshift({ name: t.in, label: shortName('project', t.in) });
      if (!seen.length) return '';
      return ` <label for="nc-in">in</label> <select id="nc-in" class="nc-sel">${opt('', 'every project', !t.in)}${seen.map((x) => opt(x.name, x.label, x.name.toLowerCase() === (t.in ?? '').toLowerCase())).join('')}</select>`;
    };
    const draw = (focus = '') => {
      delete F.runsIn; // the full form reads it again from the conditions
      const base = sharedBase(F.items);
      const t = targetOf(F.items);
      const { reach, off } = reachOf(people, F.targets);
      const at = (type) => F.items.map((it, i) => [it, i]).filter(([it]) => it.type === type);
      const answer = at('question').length ? whoAnswers(!F.targets.everyone) : '';
      const full = F.items.length >= 12;
      const qs = at('question')
        .map(([it, i]) => {
          const w = whenIdOf(it, base);
          return `<li class="nc-q"><textarea id="nc-q${i}" data-q="${i}" rows="1" maxlength="${me().limits.maxQuestionLength}" aria-label="Question" placeholder="Write your question">${esc(it.text ?? '')}</textarea>
          <button type="button" class="nc-x" data-rm="${i}" aria-label="Remove “${esc(it.text || 'this question')}”" title="Remove">${icon('x')}</button>
          <div class="nc-q-m"><select class="nc-sel" id="nc-w${i}" data-w-of="${i}" aria-label="When it is asked">${w ? '' : opt('', whenWords(it, { base }) || 'Every time', true)}${Object.entries(
            WHEN_WORDS,
          )
            .map(([k, l]) => opt(k, l, k === w))
            .join('')}</select>
            <select class="nc-sel" id="nc-k${i}" data-k-of="${i}" aria-label="How agents answer">${opt('text', 'Answer in words', it.kind !== 'yes_no')}${opt('yes', 'Yes or no, yes is good', it.kind === 'yes_no' && it.good !== 'no')}${opt('no', 'Yes or no, no is good', it.kind === 'yes_no' && it.good === 'no')}</select>
            <label class="check nc-bad"${it.kind === 'yes_no' ? ' hidden' : ''}><input type="checkbox" id="nc-b${i}" data-b-of="${i}"${it.problems ? ' checked' : ''}><span>Counts as a problem</span></label></div></li>`;
        })
        .join('');
      const pace = paceWords(at('question').length, names.pace);
      const ms = at('measure');
      const rest = Object.keys(METRICS).filter((k) => !ms.some(([it]) => it.metric === k));
      const chips = ms
        .map(([it, i]) => {
          const w = WHEN_SHORT[whenIdOf(it, base)];
          const n = METRIC_NAME[it.metric];
          return `<button type="button" class="nc-chip on" data-rm="${i}" aria-label="Stop recording ${esc(n)}" title="Remove">${esc(n)}${w ? `<small>${esc(w)}</small>` : ''}${icon('x')}</button>`;
        })
        .join('');
      const pick = (id, label, on, sub = '') =>
        `<button type="button" class="nc-chip${on ? ' on' : ''}" id="nc-p-${esc(id)}" data-who="${esc(id)}" aria-pressed="${on}">${esc(label)}${sub ? `<small>${esc(sub)}</small>` : ''}</button>`;
      root.innerHTML = `<h2 class="nc-name" data-nc-h tabindex="-1"><label class="sr-only" for="nc-name">Name of the campaign</label><input id="nc-name" maxlength="${NAME_MAX}" value="${esc(F.name)}" placeholder="Name it" autocomplete="off"></h2>
        <dl class="nc-facts">
          <div><dt>Agents are asked</dt><dd><ol class="nc-qs">${qs}</ol>${pace ? `<p class="nc-pace">${esc(pace)}</p>` : ''}${full ? '' : `<button type="button" class="nc-add" data-addq id="nc-addq">${icon('plus')}Add a question</button>`}</dd></div>
          <div><dt>Also recorded</dt><dd class="nc-chips">${chips}${full || !rest.length ? '' : more ? rest.map((k) => `<button type="button" class="nc-chip add" data-m="${k}">${icon('plus')}${esc(METRIC_NAME[k])}</button>`).join('') : `<button type="button" class="nc-add" data-more id="nc-more">${icon('plus')}Add</button>`}</dd></div>
          <div><dt>When</dt><dd class="nc-line">${targetHtml(t)}${F.aimed && t?.f ? ' <span class="nc-aimed">from your question</span>' : ''}</dd></div>
          <div><dt>Who</dt><dd>${
            // Names are hidden: a campaign asks everybody, and nobody is told who is connected.
            off
              ? `<button type="button" class="nc-who" id="nc-who" data-whos aria-expanded="${who}" aria-controls="nc-whos"><span>${esc(whoWords())}</span>${icon('chevron')}</button>`
              : `<span>${esc(whoWords())}</span>`
          }
            ${off && people.length ? `<span class="nc-reach num${reach.length > off.length ? '' : ' warn'}" title="People whose Claude Code is connected">${reach.length - off.length} of ${reach.length} connected</span>` : ''}
            ${answer || (!off && people.length) ? `<span class="nc-reach num">${answer || plural(reach.length, 'person', 'people')}</span>` : ''}
            <div class="nc-chips nc-whos" id="nc-whos"${who && off ? '' : ' hidden'}>${pick('everyone', 'Everyone', F.targets.everyone)}${me()
              .teams.map((x) => pick(`team:${x.id}`, x.name, F.targets.teams.includes(x.id), String(x.members)))
              .join('')}${me()
              .people.map((p) => pick(`person:${p.id}`, p.name, F.targets.people.includes(p.id)))
              .join('')}</div></dd></div>
          <div><dt>Until</dt><dd class="nc-line"><label class="sr-only" for="nc-goal">Until when it asks</label><select id="nc-goal" class="nc-sel">${[
            ...new Set([...GOALS, F.goal ?? GOAL]),
          ]
            .sort((a, b) => a - b)
            .map((n) => opt(n, `${n} ${at('question').length ? 'tasks answered' : 'tasks'}`, n === F.goal))
            .join(
              '',
            )}${opt('', 'you turn it off', !F.goal)}</select><span class="nc-est num" id="nc-est"></span></dd></div>
        </dl>
        <div class="nc-acts"><button type="button" class="btn primary" id="nc-on">Turn on</button><button type="button" class="btn ghost" id="nc-draft">Save as draft</button><a class="nc-quiet" id="nc-edit" href="${esc(`${F.via}${F.via.includes('?') ? '&' : '?'}edit=1`)}">Edit details</a></div>`;
      $$(root, '[data-q]').forEach(grow);
      estimate();
      if (focus) $(root, focus)?.focus();
    };
    const drop = (i) => {
      const isQ = F.items[i].type === 'question';
      F.items.splice(i, 1);
      draw(isQ ? '#nc-addq' : more ? '[data-m]' : '#nc-more');
    };
    const rename = (t) => {
      if (!F.autoName || !t) return;
      const n = nameOf({
        ask: askOf(F.ask)?.kind && t.f !== 'skill' ? '' : F.ask,
        from: t.f || 'every',
        v: t.v,
        in: t.in,
      });
      if (n) F.name = n;
    };
    /** What a question being typed asks for says how it is answered and which answer is the good one: its two controls follow, with no redraw. */
    const toneOf = (it, i) => {
      guessTone(it);
      const box = $(root, `#nc-b${i}`);
      if (box) {
        box.checked = Boolean(it.problems);
        box.closest('label').hidden = it.kind === 'yes_no';
      }
      $(root, `#nc-k${i}`).value = it.kind === 'yes_no' ? it.good : 'text';
    };
    root.oninput = (e) => {
      const el = e.target;
      if (el.id === 'nc-name') {
        F.name = el.value;
        F.autoName = false;
      }
      if (el.dataset.q != null) {
        const it = F.items[el.dataset.q];
        it.text = el.value.replace(/\n/g, ' ');
        grow(el);
        toneOf(it, el.dataset.q);
      }
      if (el.id === 'nc-about' && el.tagName === 'INPUT' && !typing) setTarget(F.items, el.dataset.f, el.value.trim());
    };
    root.onchange = (e) => {
      const el = e.target;
      // The first question of a blank draft says what it is about.
      if (el.dataset.q != null && F.from === 'blank' && aim(F, el.value, names)) draw();
      if (el.id === 'nc-goal') {
        F.goal = Number(el.value) || null;
        estimate();
      }
      if (el.id === 'nc-about' || el.id === 'nc-in') F.aimed = false;
      if (el.dataset.wOf != null && el.value) {
        setWhen(F.items[el.dataset.wOf], el.value, sharedBase(F.items));
        draw(`#${el.id}`);
      }
      if (el.dataset.kOf != null) {
        const it = F.items[el.dataset.kOf];
        if (el.value === 'text') {
          Object.assign(it, { kind: 'text', picked: true });
          guessTone(it);
        } else Object.assign(it, { kind: 'yes_no', good: el.value, picked: true, told: true });
        draw(`#${el.id}`);
      }
      if (el.dataset.bOf != null) Object.assign(F.items[el.dataset.bOf], { problems: el.checked, told: true });
      if (el.id === 'nc-about' && el.tagName === 'SELECT' && el.value.endsWith('*')) {
        typing = el.value.slice(0, -1);
        draw('#nc-about');
        return;
      }
      if (el.id === 'nc-about' && typing) {
        const f = typing;
        typing = '';
        if (el.value.trim()) {
          setTarget(F.items, f, el.value.trim(), targetOf(F.items)?.in);
          rename(targetOf(F.items));
        }
        draw();
        return;
      }
      if (el.id === 'nc-about' && el.tagName === 'SELECT') {
        const cut = el.value.indexOf(':');
        const [kind, name] = cut < 0 ? ['', ''] : [el.value.slice(0, cut), el.value.slice(cut + 1)];
        setTarget(F.items, kind, name, name ? targetOf(F.items)?.in : '');
        rename(targetOf(F.items));
        draw('#nc-about');
      }
      if (el.id === 'nc-in') {
        const t = targetOf(F.items);
        setTarget(F.items, t.f, t.v, el.value);
        rename(targetOf(F.items));
        draw('#nc-in');
      }
    };
    root.onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.target.matches('textarea, input')) {
        e.preventDefault();
        e.target.blur();
      }
    };
    root.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const d = b.dataset;
      if (d.rm != null) drop(Number(d.rm));
      else if (d.addq != null) {
        F.items.push({
          type: 'question',
          text: '',
          kind: 'text',
          good: 'yes',
          problems: false,
          conditions: sharedBase(F.items).map((c) => ({ ...c })),
        });
        draw(`#nc-q${F.items.length - 1}`);
      } else if (d.more != null) {
        more = true;
        draw('[data-m]');
      } else if (d.m) {
        F.items.push({ type: 'measure', metric: d.m, conditions: sharedBase(F.items).map((c) => ({ ...c })) });
        draw('[data-m]');
      } else if (d.whos != null) {
        who = !who;
        draw('#nc-who');
        if (who) $(root, '#nc-whos').scrollIntoView({ block: 'nearest' });
      } else if (d.who) {
        const [kind, id] = [d.who.split(':')[0], d.who.slice(d.who.indexOf(':') + 1)];
        const T = F.targets;
        if (kind === 'everyone') F.targets = { everyone: true, teams: [], people: [] };
        else {
          const list = kind === 'team' ? T.teams : T.people;
          const k = list.indexOf(id);
          if (k >= 0) list.splice(k, 1);
          else list.push(id);
          T.everyone = !T.teams.length && !T.people.length;
        }
        draw(`#${CSS.escape(b.id)}`);
      } else if (b.id === 'nc-on' || b.id === 'nc-draft') finish(b.id === 'nc-on', b);
    };
    const finish = async (on, btn) => {
      const qs = F.items.filter((it) => it.type === 'question' && it.text?.trim());
      const stop = (msg, sel) => {
        toast(msg, true);
        $(root, sel)?.focus();
      };
      if (!qs.length && !F.items.some((it) => it.type === 'measure'))
        return stop('Write a question first', '[data-q], #nc-addq');
      const t = targetOf(F.items);
      if (t?.f && !KIND[t.f] && !t.v) return stop('Say which files or commands', '#nc-about');
      if (!F.name.trim()) {
        F.name = nameFrom((qs[0]?.text ?? METRIC_NAME[F.items[0].metric]).trim());
        $(root, '#nc-name').value = F.name;
      }
      return save(F, { on, btn, seen: true });
    };
    draw();
    // A blank start puts the cursor in its question.
    settle(main, F.items.some((it) => it.type === 'question' && !it.text) ? '[data-q]' : '#nc-on');
  }

  async function page(main) {
    bind();
    const p = parseNew(location.hash);
    let F = null;
    if (p.step === 'review') {
      F = DRAFTS.get(p.via) ?? (p.draft ? null : newForm(p));
      if (!F) {
        history.replaceState(history.state, '', '#/new');
        return page(main);
      }
      put(p.via, F);
    }
    if (p.edit) {
      shown = { depth: history.state?.nc ?? 0 };
      return F;
    }
    if (F) await reviewPage(main, F);
    else await { ask: askPage, about: aboutPage, all: allPage }[p.step](main, p);
    return null;
  }

  return {
    page,
    back,
    open,
    /** The address of a draft's full form: where "Add a question or measure" comes back to. */
    editHref: (F) => (F?.via ? `${F.via}${F.via.includes('?') ? '&' : '?'}edit=1` : '#/new'),
    /** A draft that was saved is done with. */
    done: (F) => {
      DRAFTS.delete(F.via);
      keep();
    },
    /** Claude made the campaign: the typed sentence is done with. */
    clearText: () => {
      TEXT = '';
      keep();
    },
  };
}
