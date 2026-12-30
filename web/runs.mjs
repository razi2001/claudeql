// Sessions: the log of sessions against the period before, and one session against a typical one. One skill's page is explore.mjs's.
// A run is one stretch of a session, from the moment a skill took it over to its end. A session with no skill is one run.
// The first half is plain functions over the data, with no page under them. The pages take the app's helpers as `h`.

import { openHtml } from './open.mjs';
import { labelOf } from './world.mjs';
import { sessionsPath } from './whose.mjs';
import { YOU } from './names.mjs';
import { headFigure, headHtml } from './surfaces.mjs';
import { sessionsAction, sessionAction } from './actions.mjs';
import { quoted } from './claude.mjs';
import { esc as escH, kpi, fmt, fmtExact, plural, shortSkill } from './compare.mjs';
import {
  PERIODS,
  choiceOf,
  inPeriod,
  monthOf,
  periodOf,
  periodParams,
  putPeriod,
  savedDays,
  saveDays,
  weekOf,
} from './period.mjs';
import { thingTable } from './rank.mjs';
import { filterBar, periodFilter, bindFilterBar } from './filter-bar.mjs';
import { LOCAL } from './local.mjs';

// ---------- what the pages work out ----------

/** Sessions are looked at by the day too. */
export const RUN_PERIODS = [1, ...PERIODS];
export const DEFAULT_DAYS = 30;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const two = (n) => String(n).padStart(2, '0');

/** 14:21, in the reader's time. */
export const clock = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${two(d.getHours())}:${two(d.getMinutes())}`;
};
/** 17 Dec 14:21, in the reader's time. */
export const runTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getDate()} ${MONTHS[d.getMonth()]} ${clock(iso)}`;
};
/** The same said from today, for the last sessions of a thing: "today 14:02", "yesterday 9:01", "24 Dec 14:02". */
export const latelyWords = (iso, now = new Date()) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.round((new Date(now).setHours(12, 0, 0, 0) - new Date(d).setHours(12, 0, 0, 0)) / 86400000);
  return days === 0 || days === 1 ? `${days ? 'yesterday' : 'today'} ${clock(iso)}` : runTime(iso);
};

/** What the list can be sorted by, the most first; without it the newest comes first. */
const SORTED = { cost: 'Cost', minutes: 'Active', errors: 'Failed' };
/** What a session cost. Tokens at no cost at all are of a model without a price: that is not $0. */
export const costWords = (r) => (r.cost > 0 || !(r.tokens > 0) ? fmt(r.cost ?? 0, 'usd') : 'no price');

/** The filters a hash carries after its "?": #/runs?skill=deploy&days=90. days: a week by its Monday, or 1 to 365 days, 30 when missing or wrong. */
export function parseRunQuery(hash) {
  const p = new URLSearchParams(String(hash ?? '').split('?')[1] ?? '');
  const days = Number(p.get('days'));
  const text = (k) => p.get(k)?.trim() || '';
  return {
    skill: text('skill'),
    project: text('project'),
    person: text('person'),
    routine: text('routine'),
    q: text('q'),
    sort: SORTED[text('sort')] ? text('sort') : '',
    days:
      weekOf(choiceOf(p.get('week'))) ??
      monthOf(p.get('month')) ??
      (Number.isInteger(days) && days >= 1 && days <= 365 ? days : DEFAULT_DAYS),
  };
}
/** The same filters as a query string: empty ones and the default period are left out. */
export function runQuery(f = {}) {
  const p = new URLSearchParams();
  for (const k of ['skill', 'project', 'person', 'routine', 'q', 'sort']) if (f[k]) p.set(k, f[k]);
  if (f.days && f.days !== DEFAULT_DAYS) putPeriod(p, f.days);
  return p.toString();
}
const withQuery = (path, qs) => (qs ? `${path}?${qs}` : path);
/** Links other pages use. skill "-" is the runs with no skill. */
export const runsHref = (f = {}) => withQuery('#/sessions', runQuery(f));
export const runHref = (id) => `#/run/${encodeURIComponent(id)}`;
/** project, person: where the skill is looked at in one project, or what one person did with it. */
export const skillHref = (name, days, { project = '', person = '' } = {}) => {
  const at = new URLSearchParams([...(project ? [['in', project]] : []), ...(person ? [['who', person]] : [])]);
  const qs = [at.toString(), runQuery({ days })].filter(Boolean).join('&');
  return withQuery(`#/home/skill/${encodeURIComponent(name)}`, qs);
};

/** What the runs used, added up by name and sorted from the most used: steps or mcps. */
export function sumCounts(runs, key = 'steps') {
  const sums = new Map();
  for (const r of runs)
    for (const [name, n] of Object.entries(r[key] ?? {})) if (name && n > 0) sums.set(name, (sums.get(name) ?? 0) + n);
  return [...sums].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}
/** The models of a run with their tokens, the biggest first. */
export function modelRows(models) {
  return Object.entries(models ?? {})
    .map(([model, m]) => {
      const n = (k) => Number(m?.[k]) || 0;
      return {
        model,
        in: n('in'),
        out: n('out'),
        cr: n('cr'),
        cw: n('cw'),
        tokens: n('in') + n('out') + n('cr') + n('cw'),
      };
    })
    .sort((a, b) => b.tokens - a.tokens || a.model.localeCompare(b.model));
}
/** Minutes from the first line of a run to its last. */
export function wallMinutes(start, end) {
  const ms = Date.parse(end) - Date.parse(start);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 60000) : null;
}
/** A part of a whole in percent. Nothing when the whole is nothing. */
export const share = (part, whole) => (whole > 0 ? Math.round(((part ?? 0) / whole) * 100) : null);
/** A skill's name inside a SHOW line: the line has no way to carry a quote. */
export const qlName = (name) => String(name).replace(/["\\]/g, '');

/** The latest sessions as rows that each open one, on Details and on the page of a person. rows: [{ r: the session, what, by: [words], failed }]. */
export const latestHtml = (title, all, rows) =>
  `<section class="xi-sec"><div class="xi-h"><h2>${title}</h2>${all}</div><ol class="xi-runs">${rows
    .map(
      ({ r, what, by, failed }) =>
        `<li><a class="xi-run" href="${escH(runHref(r.id))}"><span class="xi-run-n">${escH(what)}<small>${escH(by.filter(Boolean).join(', '))}</small></span><span class="xi-run-v num">${escH(r.cost == null ? 'no price' : fmt(r.cost, 'usd'))}${failed && r.errors ? `<small>${plural(r.errors, 'failed call')}</small>` : ''}</span></a></li>`,
    )
    .join('')}</ol></section>`;
/** What ran in a session: the routine, else the skill. */
export const whatRan = (r) => r.routine ?? (r.skill ? shortSkill(r.skill).short : 'No skill');

// ---------- the pages ----------

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** The local day of a moment, as a key: 2026-12-17. */
export const localDay = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};
/** A day as a heading of the log says it: Today, Yesterday, Wed 17 Dec (with its year when it is not this one). */
export function dayHeading(iso, now = Date.now()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const key = localDay(iso);
  if (key === localDay(now)) return 'Today';
  if (key === localDay(now - 86400000)) return 'Yesterday';
  const year = d.getFullYear() !== new Date(now).getFullYear() ? ` ${d.getFullYear()}` : '';
  return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}${year}`;
}
/**
 * h: the app's helpers: api, esc, $, $$, icon, avatar, fmtUsd, fmtBig, hoursWords, stat, claudeLink, chartBox, mountCharts, dateLabel, toast,
 * deploySkill (optional), and people() and projects(), the lists the filters offer. hidden(): names are hidden, so of a session it is only said when it
 * is one's own.
 * Returns the three pages, each (main, arg) as the router calls it.
 */
export function runsPages(h) {
  const { api, esc, $, $$, icon, avatar, chartBox, mountCharts, toast } = h;
  const hidden = () => Boolean(h.hidden?.());
  const count = (n) => Number(n ?? 0).toLocaleString('en-US');
  const usd = (v) => fmt(v, 'usd');
  const mins = (m) => (m == null ? '–' : fmt(m, 'minutes'));
  const title = (name) => {
    document.title = `${name} · ClaudeQL`;
  };
  const listPath = (f, more = {}) => {
    const p = new URLSearchParams(runQuery({ ...f, days: null }));
    for (const [k, v] of Object.entries(periodParams(more.days ?? f.days))) p.set(k, v);
    if (more.limit) p.set('limit', String(more.limit));
    if (more.before) p.set('before', more.before);
    return `/api/app/runs?${p}`; // the sort is in runQuery
  };
  /** The names of a list: short, the full one in the title. Two plugins that share a skill's name keep theirs (twins). Escaped here. */
  const twinsOf = (names) => {
    const seen = new Map();
    for (const n of new Set(names)) {
      const { short } = shortSkill(n);
      seen.set(short, (seen.get(short) ?? 0) + 1);
    }
    return new Set([...seen].filter(([, n]) => n > 1).map(([s]) => s));
  };
  const skillName = (name, twins = null) => `<span title="${esc(name)}">${esc(labelOf('skill', name, twins))}</span>`;
  const projName = (name) => `<span class="rn-proj" title="${esc(name)}">${esc(labelOf('project', name))}</span>`;
  const blankHtml = (t, text, action = '') =>
    `<div class="blank"><span class="blank-i">${icon('text')}</span><b class="blank-t">${t}</b>${text ? `<p class="blank-s">${text}</p>` : ''}${action ? `<div class="blank-a">${action}</div>` : ''}</div>`;

  // ---------- the log ----------

  /** What a turn of one session cost, as a short bar against its dearest turn. */
  const costBar = (v, scale) => {
    const w = Math.min(100, ((v ?? 0) / (scale || 1)) * 100);
    return `<svg class="rn-cbar" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true"><rect class="rn-cbar-t" y="2" width="100" height="4" rx="2"/><rect class="rn-cbar-f" y="2" width="${Math.max(w > 0 ? 1.5 : 0, w).toFixed(1)}" height="4" rx="2"/></svg>`;
  };
  const COLS = [
    ['When', 0, '', 'time'],
    ['Who'],
    ['What'],
    ['Active', 1, '', 'minutes'],
    ['Cost', 1, '', 'cost'],
    ['Failed', 1, 'Tool calls that failed', 'errors'],
    ['', 1],
  ];
  /** The head of a column: a press sorts by it, the most first, or by time, the newest first. */
  const headOf = (f, [l, r, t, by]) => {
    const on = by && (f.sort || 'time') === by;
    const words = by
      ? `<a class="rt-sort" href="${esc(runsHref({ ...f, sort: by === 'time' ? '' : by }))}">${l}</a>`
      : l;
    return `<th class="${r ? 'r' : ''}"${t ? ` title="${t}"` : ''}${on ? ' aria-sort="descending"' : ''}>${words}</th>`;
  };
  const runRow = (r, f, o) => {
    const href = runHref(r.id);
    const time = f.sort ? runTime(r.start) : clock(r.start);
    // What ran, in ink, as everywhere: the routine, else the skill. Then where.
    const skill =
      r.skill && !o.noSkill
        ? `<a class="${r.routine ? 'rn-proj' : 'rn-skill'}" href="${esc(skillHref(r.skill, f.days === 1 ? null : f.days, f.person ? { project: r.project, person: f.person } : {}))}">${skillName(r.skill, o.twins)}</a>`
        : '';
    const routine = r.routine
      ? `<a class="rn-skill" href="${esc(runsHref({ routine: r.routine, days: f.days }))}" title="Routine">${esc(r.routine)}</a>`
      : '';
    const what = `${routine}${skill}${projName(r.project)}`;
    const detail = `${fmtExact(r.cost, 'usd')} · ${fmtExact(r.tokens, 'tokens')} · ${plural(r.turns, 'prompt')}${r.subagents ? ` · ${plural(r.subagents, 'sub-agent')}` : ''}`;
    return (
      `<tr data-href="${esc(href)}"${r.cost >= o.p90 && o.p90 > 0 ? ' class="hi"' : ''}>` +
      `<td class="rn-when"><a class="rowname num" href="${esc(href)}" title="${esc(runTime(r.start))} – ${esc(clock(r.end))}" aria-label="${esc([time, hidden() ? '' : r.person?.name, whatRan(r)].filter(Boolean).join(', '))}">${esc(time)}</a></td>` +
      `<td class="rn-whoc">${hidden() ? '' : `<a class="rn-who" href="#/person/${encodeURIComponent(r.person.id)}">${avatar(r.person.name)}<span>${esc(r.person.name)}</span></a>`}</td>` +
      `<td class="rn-what"><div class="rn-what-l">${what}${hidden() && r.person ? '<span class="tag-faint">You</span>' : ''}</div></td>` +
      `<td class="r num rn-act">${mins(r.minutes)}</td>` +
      `<td class="r rn-cost" title="${esc(detail)}"><span class="num">${costWords(r)}</span></td>` +
      `<td class="r num rn-fail">${r.errors ? `<span class="rn-err" title="${plural(r.errors, 'tool call')} failed">${count(r.errors)}</span>` : ''}</td>` +
      `<td class="r rn-open">${openHtml(r, { short: true })}</td></tr>`
    );
  };
  /** How many sessions these rows are of: a session has one row per skill it used. */
  const sessionsIn = (runs) => new Set(runs.map((r) => `${r.person?.id ?? ''}|${r.session}`)).size;
  /** The rows, grouped by the reader's day. The last day is said in full only when no page is left to load. */
  const bodyHtml = (runs, f, o, complete) => {
    if (f.sort) return runs.map((r) => runRow(r, f, o)).join('');
    const groups = [];
    for (const r of runs) {
      const key = localDay(r.start);
      if (groups.at(-1)?.key !== key) groups.push({ key, at: r.start, runs: [] });
      groups.at(-1).runs.push(r);
    }
    return groups
      .map((g, i) => {
        const whole = complete || i < groups.length - 1;
        const cost = g.runs.reduce((a, r) => a + (r.cost ?? 0), 0);
        const sum = whole
          ? `<span class="rn-day-n num">${plural(sessionsIn(g.runs), 'session')} · <span title="${esc(fmtExact(cost, 'usd'))}">${usd(cost)}</span></span>`
          : '';
        return `<tr class="rn-day"><td colspan="${COLS.length}"><span class="rn-day-l">${esc(dayHeading(g.at))}</span>${sum}</td></tr>${g.runs.map((r) => runRow(r, f, o)).join('')}`;
      })
      .join('');
  };

  /** The most rows the server gives at once. */
  const MOST = 500;
  /** The log: one row per run, newest first, by day (sorted by something else: one list, each with its day): the first 30, then 50 more at a time. f: the filters of the list. d: its first page. */
  function mountLog(box, f, d, { noSkill = false, empty = '', first = 30 } = {}) {
    const runs = [...d.runs];
    const s = d.summary ?? {};
    const o = { noSkill, twins: twinsOf(runs.map((r) => r.skill).filter(Boolean)), p90: s.p90_cost ?? 0 };
    let last = runs.at(-1)?.start;
    let shown = Math.min(Math.max(first, h.shown?.() ?? 0), runs.length);
    if (!runs.length) {
      box.innerHTML = empty;
      return;
    }
    // Said in sessions, as the head of the page counts them.
    const moreText = () =>
      `Show more <span class="faint num">· ${count(sessionsIn(runs.slice(0, shown)))} of ${plural(s.sessions ?? d.total, 'session')}</span>`;
    const body = () => bodyHtml(runs.slice(0, shown), f, o, shown >= d.total);
    box.innerHTML = `<div class="box rn-log" data-shown="${shown}"><table class="tbl rows rn-tbl2${hidden() ? ' no-who' : ''}"><thead><tr>${COLS.map((c) => headOf(f, c)).join('')}</tr></thead>
        <tbody>${body()}</tbody></table></div>
      ${shown < d.total ? `<div class="rn-more"><button type="button" class="btn" data-more>${moreText()}</button></div>` : ''}`;
    const wire = () =>
      $$(box, 'tr[data-href]').forEach((tr) => {
        tr.onclick = (e) => {
          if (!e.target.closest('a, button')) location.hash = tr.dataset.href;
        };
      });
    wire();
    const more = $(box, '[data-more]');
    if (more)
      more.onclick = async () => {
        more.disabled = true;
        try {
          // The rows already here first; then the page after the last one.
          if (shown >= runs.length) {
            // Sorted, there is no last time to go on from: the list is asked for again, longer.
            const next = await api(
              listPath(f, f.sort ? { limit: Math.min(MOST, runs.length + 50) } : { before: last }),
            );
            if (f.sort) runs.splice(0, runs.length, ...next.runs);
            else runs.push(...next.runs);
            last = next.runs.at(-1)?.start ?? last;
            if (!next.runs.length || (f.sort && runs.length >= MOST)) d.total = Math.min(d.total, runs.length);
          }
          shown = Math.min(runs.length, shown + 50);
          $(box, 'tbody').innerHTML = body();
          $(box, '.rn-log').dataset.shown = shown;
          if (shown >= d.total) more.parentElement.remove();
          else more.innerHTML = moreText();
          wire();
        } catch (e) {
          toast(e.message, true);
        }
        more.disabled = false;
      };
  }

  // ---------- Sessions ----------

  const FILTERS = [
    ['skill', 'Skill'],
    ['project', 'Project'],
    ['person', 'Person'],
    ['routine', 'Routine'],
  ];

  /** One person's sessions are reached through the person; everybody's are of the usage. */
  const pathOf = (f) => {
    const p = f.person && (h.people?.() ?? []).find((x) => x.id === f.person);
    if (!p) return [{ label: 'Usage', href: '#/home/usage' }, { label: 'Sessions' }];
    const name = hidden() ? YOU : p.name;
    return sessionsPath({ ...f, workspace: h.workspace(), who: p.id, name, days: f.days === 1 ? null : f.days });
  };

  /** The header: how many sessions against the period before, one line on what the figures under it do not say, the period. */
  const listHead = (d, f) => {
    const s = d.summary ?? {};
    const b = d.before ?? null;
    // Usage counts every session, as Home does; only a machine that sends its runs has them one by one.
    const all = d.counted > s.sessions;
    const [n, was] = all ? [d.counted, d.countedBefore ?? null] : [s.sessions ?? 0, b?.sessions ?? null];
    const narrowed = FILTERS.some(([k]) => f[k]) || f.q;
    const said = [
      all ? `${count(s.sessions)} with details` : '',
      !s.runs && narrowed ? 'Nothing matches' : '',
      s.errors
        ? `${plural(s.errors, 'failed call')}${b?.sessions && was != null ? `, was ${count(b.errors)}` : ''}`
        : '',
      f.skill && f.skill !== '-'
        ? `<a class="link" href="${esc(skillHref(f.skill, f.days === 1 ? null : f.days, f))}">${esc(f.skill)} page</a>`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
    return headHtml({
      path: pathOf(f),
      figure: s.runs || narrowed ? headFigure(n, was, 'count', ['session', 'sessions']) : null,
      saysHtml: said,
      toolsHtml: filterBar([periodFilter(f.days, RUN_PERIODS)]),
    });
  };
  /** The sessions usage counted in the period before, for a project and a person: null when nothing is known of it. */
  async function countedBefore(f) {
    const who = f.person ? ((h.people?.() ?? []).find((p) => p.id === f.person)?.name ?? f.person) : '';
    const where = [f.project ? `project = "${qlName(f.project)}"` : '', who ? `person = "${qlName(who)}"` : '']
      .filter(Boolean)
      .join(' AND ');
    const r = await api('/api/app/query', {
      ql: `SHOW sessions${where ? ` WHERE ${where}` : ''}`,
      ...periodParams(f.days),
      compare: true,
    }).catch(() => null);
    return r?.before ? (r.before.rows[0]?.sessions ?? 0) : null;
  }
  /** What the Claude line knows and offers on the list, for what the filters keep. */
  const listAsk = (d, f) => {
    const s = d.summary ?? {};
    const who = f.person ? ((h.people?.() ?? []).find((p) => p.id === f.person)?.name ?? f.person) : '';
    const scope = [
      f.skill === '-' ? ' with no skill' : f.skill ? ` of the skill ${quoted(f.skill)}` : '',
      f.project ? ` in the project ${quoted(f.project)}` : '',
      who ? ` by ${quoted(who)}` : '',
      f.routine ? ` of the routine ${quoted(f.routine)}` : '',
    ].join('');
    const act = s.runs ? sessionsAction(s, d.before ?? null, { days: f.days, scope }) : null;
    return {
      about: 'these sessions',
      context: s.runs ? `${plural(s.sessions, 'session')}${scope}, ${fmtExact(s.cost, 'usd')} ${inPeriod(f.days)}` : '',
      suggestions: act ? [{ text: act.label, prompt: act.prompt }] : [],
    };
  };

  /** The top of the Sessions page: the chart by day beside two figures, then what each skill cost. */
  function topHtml(d, f) {
    const s = d.summary;
    const b = d.before ?? null;
    const days = f.days;
    const dl = d.daily;
    const tile = (label, now, before, hint = '') => {
      const x = headFigure(now, before ?? null);
      return `<div class="rn-fig"${hint ? ` title="${hint}"` : ''}><span>${label}</span><b class="num" title="${esc(x.exact)}">${esc(x.text)}</b><small class="num">${x.change ? `<b>${esc(x.change.text)}</b> ` : ''}${esc(x.was)}</small></div>`;
    };
    const tiles = [
      tile('Cost', s.cost, b?.cost),
      s.session_cost == null
        ? ''
        : tile('Typical session', s.session_cost, b?.session_cost, 'The median cost of one session'),
    ].join('');
    const chart =
      dl && days !== 1
        ? `<section class="rn-chart"><div class="rn-chart-h"><div class="seg" role="group" aria-label="What each day shows"><button type="button" class="on" aria-pressed="true" data-m="cost">Cost</button><button type="button" aria-pressed="false" data-m="runs">Sessions</button></div><span class="faint">each day</span></div><div class="rn-chart-c" data-chart></div></section>`
        : '';
    const skillTwins = twinsOf((d.bySkill ?? []).map((r) => r.skill));
    const skills =
      !f.skill && d.bySkill?.length > 1
        ? thingTable(
            d.bySkill.map((r) => ({
              key: r.skill,
              text: r.skill === '-' ? 'No skill' : r.skill,
              name: r.skill === '-' ? 'No skill' : esc(labelOf('skill', r.skill, skillTwins)),
              now: r.cost,
              href: runsHref({ ...f, skill: r.skill }),
            })),
            { kind: 'skill', nameLabel: 'Skill', top: 5, label: 'Cost by skill' },
          )
        : '';
    return `<div class="lq-top${chart ? '' : ' bare'}">${chart}<div class="lq-top-k">${tiles}</div></div>${skills ? `<section class="rn-skills">${skills}</section>` : ''}`;
  }
  /** Draws the chart of the top, cost or sessions of each day: today is not over and stands pale, a day before the first one known has nothing. */
  function drawChart(root, d, f, m) {
    const box = $(root, '[data-chart]');
    if (!box || !d.daily) return;
    const { days, cost, sessions, first } = d.daily;
    const today = new Date().toISOString().slice(0, 10);
    const known = (list) => list.map((v, i) => ((first && days[i] < first) || days[i] > today ? null : v));
    box.innerHTML = chartBox({
      times: days,
      grain: 'day',
      unit: m === 'cost' ? 'usd' : 'count',
      bars: true,
      series: [{ name: m === 'cost' ? 'Cost' : 'Sessions', values: known(m === 'cost' ? cost : sessions) }],
      partial: days.includes(today) ? [days.indexOf(today)] : [],
    });
    mountCharts(box);
  }

  /** Sessions: every session of the period, for a skill, a project, a person or a routine. */
  async function runsPage(main) {
    const f = parseRunQuery(location.hash);
    f.days = savedDays(location.hash, { choices: RUN_PERIODS });
    // A view's bar links to a person by name: the filter shows them by id.
    const byName = f.person && h.people().find((p) => p.id !== f.person && p.name === f.person);
    if (byName) f.person = byName.id;
    const own = pathOf(f).at(-1).alone;
    if (own) title(own);
    const back = Math.min(500, h.shown?.() ?? 0); // one comes back to a list that showed more rows
    const [d, bySkill] = await Promise.all([
      api(listPath(f, { limit: back > 50 ? back : 0 })),
      api('/api/app/query', { ql: 'SHOW runs BY skill TOP 100', ...periodParams(f.days) }).catch(() => ({ rows: [] })),
    ]);
    const skills = [
      ...new Set([
        ...bySkill.rows.map((r) => r.skill).filter(Boolean),
        ...(d.bySkill ?? []).map((r) => r.skill).filter((x) => x !== '-'),
        ...(f.skill && f.skill !== '-' ? [f.skill] : []),
      ]),
    ].sort((a, b) => a.localeCompare(b));
    const people = h.people();
    const routines = [...new Set([...(h.routines?.() ?? []), ...(f.routine ? [f.routine] : [])])].sort((x, y) =>
      x.localeCompare(y),
    );
    const projects = [...new Set([...h.projects(), ...d.runs.map((r) => r.project), ...(f.project ? [f.project] : [])])]
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
    // One bar under the header: skill, project, person and routine, each "All" by default. A set one is tinted; Clear drops them.
    const pick = (key, label, list) => ({ key, label, value: f[key], def: '', options: [['', 'All'], ...list] });
    const bar = filterBar([
      pick('skill', 'Skill', [['-', 'No skill'], ...skills.map((x) => [x, x])]),
      pick(
        'project',
        'Project',
        projects.map((p) => [p, p]),
      ),
      hidden() && !f.person
        ? null
        : pick('person', 'Person', [
            ...people.map((p) => [p.id, hidden() ? 'You' : p.name]),
            ...(f.person && !people.some((p) => p.id === f.person) ? [[f.person, f.person]] : []),
          ]),
      routines.length
        ? pick(
            'routine',
            'Routine',
            routines.map((x) => [x, x]),
          )
        : null,
    ]);
    // The sessions usage counted in the period before, for the head: only when it counts more than what is recorded one by one.
    if (d.counted > (d.summary?.sessions ?? 0) && !('countedBefore' in d)) d.countedBefore = await countedBefore(f);
    const filtered0 = FILTERS.some(([k]) => f[k]) || f.q;
    // Nothing the hook read yet, and no filter: one line that says how many sessions usage counted, and how to see each one.
    if (!d.total && !filtered0 && h.nothing?.()) {
      main.innerHTML = listHead({}, f) + h.nothing();
      return;
    }
    if (!d.total && !filtered0) {
      const by = await api('/api/app/query', { ql: 'SHOW sessions BY project', ...periodParams(f.days) }).catch(
        () => null,
      );
      const n = (by?.rows ?? []).reduce((a, r) => a + (Number(r.sessions) || 0), 0);
      main.innerHTML =
        listHead({}, f) +
        blankHtml(
          n ? `${plural(n, 'session')} counted from usage ${inPeriod(f.days)}` : `No sessions ${inPeriod(f.days)}`,
          ...(h.connected?.()
            ? [n ? 'Each one’s details come with the ClaudeQL plugin.' : '']
            : [
                'Each one’s details come with the ClaudeQL plugin.',
                '<a class="btn primary" href="#/settings/machines">Connect</a>',
              ]),
        );
      bindFilterBar(main, (patch) => {
        const days = periodOf(patch.days) ?? f.days;
        if (patch.days) saveDays(days);
        location.hash = runsHref({ ...f, ...patch, days });
      });
      return;
    }
    const search = `<input id="rn-q" class="search" type="search" placeholder="Search" value="${esc(f.q)}" aria-label="Search skills or projects (press /)" maxlength="80" autocomplete="off">`;
    main.ask = listAsk(d, f);
    main.innerHTML = `${listHead(d, f)}<div class="lq-filters">${search}${bar}<button type="button" class="btn ghost small rn-show" id="rn-show" aria-expanded="false" aria-controls="rn-top">Charts</button></div>
      <div id="rn-top" hidden></div>
      <div id="rn-list"><div id="rn-log"></div></div>`;
    const log = $(main, '#rn-log');
    const top = $(main, '#rn-top');
    let data0 = d;
    const show = (data) => {
      data0 = data;
      const none = !data.total;
      const filtered = FILTERS.some(([k]) => f[k]) || f.q;
      top.innerHTML = none ? '' : topHtml(data, f);
      $(main, '#rn-show').hidden = none;
      mountLog(log, f, data, {
        empty: filtered
          ? blankHtml(
              `Nothing matches these filters ${inPeriod(f.days)}`,
              'Try a longer period or fewer filters.',
              `<a class="btn" href="${esc(runsHref({ days: f.days }))}">Clear the filters</a>`,
            )
          : blankHtml(
              `No sessions ${inPeriod(f.days)}`,
              '',
              h.connected?.() ? '' : '<a class="btn primary" href="#/settings/machines">Connect</a>',
            ),
      });
      if (!top.hidden) drawChart(main, data, f, 'cost');
      $$(main, '[data-m]').forEach((b) => {
        b.onclick = () => {
          $$(main, '[data-m]').forEach((x) => {
            x.classList.toggle('on', x === b);
            x.setAttribute('aria-pressed', String(x === b));
          });
          drawChart(main, data, f, b.dataset.m);
        };
      });
    };
    show(d);
    // The list comes first; what the sessions add up to is one press away.
    $(main, '#rn-show').onclick = (e) => {
      top.hidden = !top.hidden;
      e.currentTarget.setAttribute('aria-expanded', String(!top.hidden));
      if (!top.hidden) drawChart(main, data0, f, 'cost');
    };
    const bindBars = () =>
      bindFilterBar(main, (patch) => {
        const days = periodOf(patch.days) ?? f.days;
        if (patch.days) saveDays(days);
        location.hash = runsHref({ ...f, ...patch, days });
      });
    bindBars();
    // Typing narrows the list in place: the address follows, and the page is not drawn again under the cursor.
    const q = $(main, '#rn-q');
    let timer = 0;
    let turn = 0;
    q.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        if (!main.isConnected) return;
        f.q = q.value.trim();
        history.replaceState(history.state, '', runsHref(f));
        const mine = (turn += 1);
        try {
          const next = await api(listPath(f));
          if (mine === turn && main.isConnected) {
            $(main, '.lq-head').outerHTML = listHead(next, f);
            bindBars();
            show(next);
          }
        } catch (e) {
          toast(e.message, true);
        }
      }, 220);
    };
  }

  // ---------- one session ----------

  /** A short list of names with a bar each, the biggest first. */
  const barRows = (list, { link = false, fmtV = count, unit = '' } = {}) => {
    if (!list.length) return '<p class="rn-none faint">None</p>';
    const max = Math.max(...list.map(([, n]) => n)) || 1;
    return (
      `<ul class="rn-bars">${list
        .slice(0, 8)
        .map(
          ([name, n, label = name]) =>
            `<li><span class="rn-bars-n ellipsis">${link ? `<a href="${esc(skillHref(name))}">${esc(label)}</a>` : esc(label)}</span><b class="num"${unit ? ` title="${esc(fmtExact(n, unit))}"` : ''}>${fmtV(n)}</b>` +
            `<svg class="rn-bars-b" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect class="rn-cbar-t" width="100" height="4" rx="2"/><rect class="rn-cbar-f" width="${((n / max) * 100).toFixed(1)}" height="4" rx="2"/></svg></li>`,
        )
        .join('')}</ul>` + (list.length > 8 ? `<p class="faint small">and ${list.length - 8} more</p>` : '')
    );
  };
  async function runPage(main, id) {
    const r = await api(`/api/app/runs/${encodeURIComponent(id)}`);
    const name = r.skill ? labelOf('skill', r.skill) : labelOf('project', r.project);
    const when = runTime(r.start);
    title(`${name} · ${when}`);
    // A typical session of the same skill (or of the same project, with no skill) over 30 days: what this one is set against.
    const same = r.skill ? { skill: r.skill } : { skill: '-', project: r.project };
    const like = await api(listPath({ ...same, days: 30 }, { limit: 1 })).catch(() => null);
    const typ = like?.summary?.runs >= 3 ? like.summary : null;
    const sub = share(r.sub_tokens, r.tokens);
    const wall = wallMinutes(r.start, r.end);
    const models = modelRows(r.models);
    const tasks = r.tasks ?? [];
    const kind = r.skill ?? r.project;
    const tiles = `<div class="kpis three">${[
      kpi({
        label: 'Active time',
        now: r.minutes,
        unit: 'minutes',
        sub: `<span class="kpi-was">${[
          typ && r.minutes != null
            ? `<span title="${esc(`Half of the ${kind} sessions of the last 30 days took less`)}">typical <b class="num">${mins(typ.median_minutes)}</b></span>`
            : '',
          wall != null && wall > (r.minutes ?? 0) ? `<span class="num">${mins(wall)}</span> start to end` : '',
        ]
          .filter(Boolean)
          .join(' · ')}</span>`,
      }),
      kpi({
        label: 'Tokens',
        now: r.tokens,
        unit: 'tokens',
        sub: `<span class="kpi-was">${plural(r.turns, 'prompt')}${r.sub_tokens && sub != null ? ` · <span class="num">${sub}%</span> by sub-agents` : ''}</span>`,
      }),
      kpi({
        label: 'Failed calls',
        now: r.errors ?? 0,
        unit: 'count',
        hint: 'Tool calls that failed',
        sub: `<span class="kpi-was">${[r.interrupts ? plural(r.interrupts, 'interrupt') : '', r.compactions ? plural(r.compactions, 'compaction') : ''].filter(Boolean).join(' · ')}</span>`,
      }),
    ].join('')}</div>`;
    // What it used: a block only for what it did use.
    const steps = sumCounts([r], 'steps');
    const mcps = sumCounts([r], 'mcps');
    const usedParts = [
      models.length
        ? `<section><h2 class="h2">Models</h2>${barRows(
            models.map((m) => [m.model, m.tokens, labelOf('model', m.model)]),
            { fmtV: (v) => fmt(v, 'tokens'), unit: 'tokens' },
          )}</section>`
        : '',
      steps.length ? `<section><h2 class="h2">Skills used inside</h2>${barRows(steps, { link: true })}</section>` : '',
      mcps.length ? `<section><h2 class="h2">MCP servers</h2>${barRows(mcps)}</section>` : '',
    ].filter(Boolean);
    const used = usedParts.length ? `<div class="rn-used">${usedParts.join('')}</div>` : '';
    const maxTurn = Math.max(0, ...tasks.map((t) => t.cost ?? 0)) || 1;
    const answers = (t) =>
      (t.answers ?? [])
        .map(
          (a) =>
            `<div class="rn-qa2"><span class="rn-q">${esc(a.question)}</span><b class="rn-a">${esc({ yes: 'Yes', no: 'No' }[a.answer] ?? a.answer ?? '')}</b>${a.reason ? `<span class="rn-why2">${esc(a.reason)}</span>` : ''}${a.theme_label ? `<span class="cchip">${esc(a.theme_label)}</span>` : ''}</div>`,
        )
        .join('');
    const turns = tasks.length
      ? `<section class="rn-turns2"><div class="sec"><h2 class="h2">Turns</h2></div><ol class="rn-tl">${tasks
          .map(
            (t) => `<li class="rn-turn">
        <span class="rn-tl-t num">${esc(clock(t.at))}</span>
        <div class="rn-tl-b">
          <div class="rn-tl-figs"><span title="${esc(fmtExact(t.cost, 'usd'))}"><b class="num">${usd(t.cost)}</b>${costBar(t.cost, maxTurn)}</span><span><b class="num">${mins(t.minutes)}</b> active</span><span><b class="num">${count(t.tool_calls)}</b> tool calls</span>${t.errors ? `<span class="rn-err">${plural(t.errors, 'failed call')}</span>` : ''}
            ${(t.skills ?? []).map((s) => `<a class="cchip" href="${esc(skillHref(s))}">${esc(s)}</a>`).join('')}</div>
          ${t.answers?.length ? `<div class="rn-ans2">${answers(t)}</div>` : ''}
        </div></li>`,
          )
          .join('')}</ol></section>`
      : '';
    const act = sessionAction(r, typ?.median_cost ?? null);
    main.ask = {
      about: 'this session',
      context: `the session of ${when}, ${quoted(name)}, ${fmtExact(r.cost, 'usd')}, run ${r.id}`,
      suggestions: act ? [{ text: act.label, prompt: act.prompt }] : [],
    };
    // Its cost against a typical session of the same kind; then when, who, where, each a link to more of the same.
    const cost = { ...headFigure(r.cost ?? 0, null), text: costWords(r) };
    if (typ?.median_cost > 0) {
      cost.was = `a typical one costs ${usd(typ.median_cost)}`;
      cost.exact = `${fmtExact(r.cost, 'usd')} here, ${fmtExact(typ.median_cost, 'usd')} in a typical ${kind} session`;
    }
    const says = [
      `${esc(dayHeading(r.start))}, ${esc(clock(r.start))} – ${esc(clock(r.end))}`,
      ...(LOCAL || !r.person
        ? []
        : [`<a href="#/person/${encodeURIComponent(r.person.id)}">${esc(r.person.name)}</a>`]),
      `<a href="${esc(runsHref({ project: r.project }))}" title="${esc(r.project)}">${esc(labelOf('project', r.project))}</a>`,
      r.skill ? `<a href="${esc(skillHref(r.skill))}" title="The skill's page">${esc(r.skill)}</a>` : '',
      r.routine
        ? `<a href="${esc(runsHref({ routine: r.routine }))}" title="Sessions of this routine">${esc(r.routine)}</a>`
        : '',
    ]
      .filter(Boolean)
      .join(' · ');
    main.innerHTML = `${headHtml({ path: [{ label: 'Usage', href: '#/home/usage' }, { label: 'Sessions', href: '#/sessions' }, { label: name }], figure: cost, saysHtml: says, toolsHtml: openHtml(r) })}
      ${tiles}${used}${turns}`;
  }

  return { runsPage, runPage };
}
