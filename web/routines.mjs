// Routines: every scheduled task and cloud routine, what it did in the period next to the period before, and which ones stopped.
// The first half is plain functions over the data, with no page under them. The page takes the app's helpers as `h`.
import { ROUTINES_URL } from './open.mjs';
import { headFigure, headHtml } from './surfaces.mjs';
import { routinesAction } from './actions.mjs';
import { quoted } from './claude.mjs';
import { dateWords } from './chart.mjs';
import { fmtExact, plural } from './compare.mjs';
import { inPeriod, isOver, periodOf, periodParams, putPeriod, savedDays, saveDays, weekOf } from './period.mjs';
import { evolutionIn, thingTable } from './rank.mjs';
import { story } from './story.mjs';
import { filterBar, periodFilter, bindFilterBar, withQuery } from './filter-bar.mjs';

/** What Claude is asked, to list every cloud routine in ClaudeQL. It reads, sends names and settings, and changes nothing. */
export const ROUTINES_PROMPT = `List my Claude Code cloud routines in ClaudeQL. Work quietly: no tables, no ids, no narration.

Read them with the RemoteTrigger tool, action list (load it with ToolSearch). Send them with the ClaudeQL save_routines tool, one object per routine: name, schedule (its cron line), enabled, id, last_run_at (last_run.fired_at), prompt (the message content of its first event). The prompts stay on this machine: ClaudeQL keeps only a fingerprint. Change no routine.

Then reply in one line: "ClaudeQL now lists your N cloud routines: <names>."`;

/** What Claude is asked, to take ClaudeQL off a computer: the command that undoes connect, then the cloud copy, which no command can reach. */
export const removePrompt = (command) => `Remove ClaudeQL from this computer. Work quietly.

1. Run this command: ${command.replace(/^npx (?!-y )/, 'npx -y ')} disconnect
2. On claude.ai, remove the plugin claudeql-cloud from my account if it is there, with a tool that removes plugins (look with ToolSearch). If you have none, tell me to remove it on claude.ai, in Settings, Plugins.

Then reply in one or two sentences: what is gone, and what is left for me to do.`;

/**
 * The cloud part of a setup, numbered from n. src: the GitHub repository of the plugin, as owner/name. Claude builds a private
 * copy of the plugin that holds this machine's token and saves it to the person's claude.ai account, which every cloud session
 * loads, then lists the routines. An older download is moved to the newest version whatever its history or address was. ClaudeQL keeps only a fingerprint of each routine's prompt: it names their cloud runs.
 * Each command is one plain call, with no redirect and no `||`: Claude Code may run it in PowerShell, where `2>/dev/null` and
 * `||` fail (Windows PowerShell 5.1 does not parse `||`).
 */
export function cloudSteps(n, src) {
  return `${n}. Cloud: look for the SavePlugin tool with ToolSearch. If there is none, skip steps ${n} to ${n + 2}. Else get the ClaudeQL plugin and make its cloud copy. Use the Bash tool if you have it; in PowerShell, write ~ as $HOME. Run each command on its own:
   - If the folder ~/.claudeql/plugin-src exists: git -C ~/.claudeql/plugin-src fetch --depth 1 https://github.com/${src} main
     and after it: git -C ~/.claudeql/plugin-src checkout --detach FETCH_HEAD
   - If it does not: git clone --depth 1 https://github.com/${src} ~/.claudeql/plugin-src
   - Then: node ~/.claudeql/plugin-src/plugin/scripts/cloud-copy.mjs
   It prints the folder of the copy. It reads the server and token from my Claude Code settings: never print the token.
${n + 1}. Save that folder to my claude.ai account with the SavePlugin tool. It asks me once. Every cloud session then loads it.
${n + 2}. Read my cloud routines with the RemoteTrigger tool (load it with ToolSearch), action list. Write them to ~/.claudeql/routines.json as {"cloud": [...], "cloudSetupAt": "<now, ISO 8601>"}, one object per routine: name, schedule (its cron line), enabled, id, last_run_at (last_run.fired_at), prompt (the message content of its first event). Put cloudSetupAt only if step ${n + 1} saved the plugin. The prompts stay on this machine: ClaudeQL keeps only a fingerprint. Change no routine.`;
}

/** The filter a hash carries after its "?", beside the period (savedDays): #/routines?person=u_1. */
export const parseRoutineQuery = (hash) => ({
  person: new URLSearchParams(String(hash ?? '').split('?')[1] ?? '').get('person')?.trim() || '',
});
export function routinesHref(f = {}) {
  const p = new URLSearchParams();
  if (f.person) p.set('person', f.person);
  if (f.days && f.days !== 30) putPeriod(p, f.days);
  const qs = p.toString();
  return qs ? `#/routines?${qs}` : '#/routines';
}

const DAYS_OF_WEEK = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const SHORT = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const NAMED = {
  '@hourly': '0 * * * *',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@weekly': '0 0 * * 0',
  '@monthly': '0 0 1 * *',
};
const listed = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]);
/** The numbers a field of a cron line stands for, "1-5", "0,6", "9,17", or null when it says more than a list and ranges. */
function numbersOf(field, max) {
  const out = new Set();
  for (const part of field.split(',')) {
    const m = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(part);
    if (!m) return null;
    const [a, b] = [Number(m[1]), Number(m[2] ?? m[1])];
    if (a > b || b > max) return null;
    for (let i = a; i <= b; i++) out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}
/**
 * A cron line in words, for the common shapes: "every hour", "weekdays at 9:00", "Mondays at 9:00", "7 times a day", "every 15 minutes", "on the
 * 1st at 9:00". Anything else stays as it is. A CRON_TZ= prefix is dropped: the hours are in that zone.
 */
export function cronWords(cron) {
  const raw = String(cron ?? '').trim();
  const line = raw.replace(/^CRON_TZ=\S+\s+/, '');
  const parts = (NAMED[line.toLowerCase()] ?? line).split(/\s+/);
  if (parts.length !== 5) return raw;
  const [min, hour, dom, mon] = parts;
  const dow = parts[4].toLowerCase().replace(/[a-z]{3}/g, (d) => SHORT[d] ?? d);
  if (mon !== '*' || (dom !== '*' && dow !== '*')) return raw;

  // On which days, as it stands before "at 9:00" and before how often.
  let days = '';
  if (dom !== '*') {
    const l = numbersOf(dom, 31);
    if (!l || l.length > 2) return raw;
    const th = (n) => `${n}${n > 10 && n < 14 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] ?? 'th')}`;
    days = `on the ${listed(l.map(th))}`;
  } else if (dow !== '*') {
    const l = numbersOf(dow, 7);
    if (!l) return raw;
    const set = [...new Set(l.map((d) => d % 7))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
    const key = [...set].sort().join('');
    days =
      key === '12345'
        ? 'weekdays'
        : key === '06'
          ? 'weekends'
          : key === '0123456'
            ? ''
            : listed(set.map((d) => DAYS_OF_WEEK[d]));
  }
  const often = (words) => (days ? `${days}, ${words}` : words);
  const every = (n, one) => (n === 1 ? `every ${one}` : `every ${n} ${one}s`);

  const step = /^\*\/(\d{1,2})$/;
  if ((min === '*' || step.test(min)) && hour === '*') return often(every(Number(step.exec(min)?.[1] ?? 1), 'minute'));
  const mins = numbersOf(min, 59);
  if (!mins) return raw;
  const at = `:${String(mins[0]).padStart(2, '0')}`;
  if (hour === '*')
    return often(mins.length > 1 ? `${mins.length} times an hour` : `every hour${mins[0] ? ` at ${at}` : ''}`);
  if (mins.length > 1) return raw;
  if (step.test(hour)) return often(every(Number(step.exec(hour)[1]), 'hour'));
  const hours = numbersOf(hour, 23);
  if (!hours) return raw;
  if (hours.length > 3) return days ? `${days}, ${hours.length} times` : `${hours.length} times a day`;
  return `${days || 'every day'} at ${hours.map((h) => `${h}${at}`).join(', ')}`;
}

/** What a routine's state says when it does not run as it should; '' for one that does. */
export const STATE = {
  ok: '',
  stopped: 'Stopped',
  off: 'Sends no data',
  waiting: 'Waits for its next run',
  paused: 'Paused',
  quiet: '',
};

/** Why a routine needs a look, in a few words, or null. Failed calls alone are no reason. */
export function attention(r) {
  const on = (day) => ` on ${dateWords(day.slice(0, 10))}`;
  if (r.state === 'stopped') return `Stopped${r.lastDay ? `, last ran${on(r.lastDay)}` : ''}`;
  if (r.state === 'off') return `Runs on claude.ai${r.ranAt ? `, last${on(r.ranAt)}` : ''}, and sends no data yet`;
  if (r.state === 'waiting')
    return r.setUp
      ? 'Set up, sends data from its next run'
      : r.connected
        ? 'Connected, no run yet'
        : 'No run since it was listed';
  return null;
}

/** Which group of the filter a state is in. */
export const GROUP = { stopped: 'look', off: 'look', waiting: 'look', ok: 'ok', paused: 'rest', quiet: 'rest' };

export function routinePages(h) {
  const { api, esc, $$, ago, runsHref } = h;
  const icon = h.icon ?? (() => '');
  const count = (n) => Number(n ?? 0).toLocaleString('en-US');
  const listButton = (cls = '') =>
    `<a class="btn${cls}" href="${esc(h.claudeLink(ROUTINES_PROMPT))}" title="Claude reads your cloud routines on claude.ai and lists them here">${icon('bot')}<span>List my cloud routines</span></a>`;
  /** What to do about a routine that needs a look: finish its setup, or ask Claude why it stopped. */
  const fix = (r, days) => {
    if (r.state === 'off')
      return h.cloudLink
        ? `<a href="${esc(h.cloudLink())}" title="Claude saves the plugin to your claude.ai account">Finish setup in Claude</a>`
        : '';
    if (r.state !== 'stopped') return '';
    const id = r.mine?.session ? ` Its last run on this machine is the session ${r.mine.session}.` : '';
    return `<a href="${esc(h.claudeLink(`/claudeql:why The routine ${quoted(r.name)}${r.schedule ? ` (${cronWords(r.schedule)})` : ''} stopped${r.lastDay ? `: it last ran on ${dateWords(r.lastDay)}` : ''}, ${inPeriod(days)}.${id} Why, and what do I change?`))}">Ask Claude why</a>`;
  };
  /** The rest of what one can do with a routine: open or find its last run, and its page on claude.ai. */
  const rowMenu = (r) => {
    const items = [
      r.mine?.open
        ? `<a href="${esc(r.mine.open)}" target="_blank" rel="noopener">Open last run ↗</a>`
        : r.mine?.session
          ? `<button type="button" data-copy-session="${esc(r.mine.session)}">Copy session id</button>`
          : '',
      r.kind === 'cloud'
        ? `<a href="${ROUTINES_URL}" target="_blank" rel="noopener" title="Run, pause or change it on claude.ai">Manage on claude.ai ↗</a>`
        : '',
    ].join('');
    return items && h.menu ? h.menu(icon('dots'), items, 'small ghost') : '';
  };

  /** Routines: what each one costs, the ones that need a look first. */
  async function routinesPage(main) {
    const f = { ...parseRoutineQuery(location.hash), days: savedDays(location.hash) };
    const q = new URLSearchParams(periodParams(f.days));
    if (f.person) q.set('person', f.person);
    // The same weeks and changes as in every list; they are of everybody, so one person's routines go without.
    const [d, map, weeks] = await Promise.all([
      api(`/api/app/routines?${q}`),
      f.person ? null : h.store?.mapOf(f.days).catch(() => null),
      f.person ? null : h.store?.weeksOf(f.days).catch(() => null),
    ]);
    const people = h.people();
    const personF = {
      key: 'person',
      label: 'Person',
      value: f.person,
      def: '',
      options: [
        ['', 'All'],
        ...people.map((p) => [p.id, p.name]),
        ...(f.person && !people.some((p) => p.id === f.person) ? [[f.person, f.person]] : []),
      ],
    };
    // Under the header: the person and, with routines, which ones to show (a filter of the table, drawn in place).
    let showF = null;
    const bar = () => filterBar([people.length > 1 || f.person ? personF : null, showF]);
    const head = (more = {}) =>
      headHtml({
        path: [{ label: 'Usage', href: '#/home/usage' }, { label: 'Routine schedules' }],
        ...more,
        toolsHtml: `${filterBar([periodFilter(f.days)])}${more.toolsHtml ?? ''}`,
      });
    let show = () => {};
    const bind = () =>
      bindFilterBar(main, (patch) => {
        if ('show' in patch && Object.keys(patch).length === 1) {
          show(patch.show);
          return;
        }
        const days = periodOf(patch.days) ?? f.days;
        if (patch.days) saveDays(days);
        location.hash = routinesHref({ ...f, ...patch, days });
      });
    const nothing = !d.routines.length && !f.person ? (h.nothing?.() ?? '') : '';
    if (nothing) {
      main.innerHTML = head() + nothing;
      bind();
    } else if (!d.routines.length) {
      // Empty: one line and the one button (not a second one in the head).
      main.innerHTML = `${head()}${f.person ? `<div class="lq-filters">${bar()}</div>` : ''}<div class="blank"><span class="blank-i">${icon('clock')}</span><b class="blank-t">No routines yet</b>
        <p class="blank-s">Scheduled tasks show once the plugin is on your machine; cloud routines once Claude lists them.</p>
        <div class="blank-a">${listButton()}</div></div>`;
      bind();
    } else {
      const t = d.totals;
      const days = f.days;
      const look = d.routines.map((r) => [r, attention(r)]).filter(([, a]) => a);
      const n = d.counted ?? d.routines.length;
      const says = `${plural(t.now.runs, 'run')}${t.before?.runs ? `, was ${count(t.before.runs)}` : ''}`;
      // A routine needs a look whenever there is something to say of it: that reason stands under its name.
      const needs = new Map(look);
      const groupOf = (r) => (needs.has(r) ? 'look' : GROUP[r.state] === 'look' ? 'ok' : (GROUP[r.state] ?? 'rest'));
      const groups = {
        look: look.length,
        ok: d.routines.filter((r) => groupOf(r) === 'ok').length,
        rest: d.routines.filter((r) => groupOf(r) === 'rest').length,
      };
      const kinds = [
        ['all', 'All', d.routines.length],
        ['look', 'Needs a look', groups.look],
        ['ok', 'On', groups.ok],
        ['rest', 'Paused or quiet', groups.rest],
      ].filter(([k, , c]) => k === 'all' || c);
      const asked = new URLSearchParams(location.hash.split('?')[1] ?? '').get('show');
      showF = {
        key: 'show',
        label: 'Show',
        value: kinds.some(([k]) => k === asked) ? asked : 'all',
        def: 'all',
        options: kinds.map(([k, l, c]) => [k, `${l} · ${c}`]),
      };
      const many = people.length > 1;
      const tell = map?.world ? evolutionIn({ world: map.world, weeks, period: days }) : null;
      /** Under its name: what needs a look and what to do about it, else how often it runs, where and for whom. */
      const under = (r, since) => {
        if (needs.has(r)) return `<span class="ro-why">${esc(needs.get(r))}</span> ${fix(r, days)}`;
        const often = since || cronWords(r.schedule);
        const first = [STATE[r.state], often].filter(Boolean).join(', ');
        const more = [r.kind === 'cloud' ? 'cloud' : '', many ? r.people.join(', ') : ''].filter(Boolean).join(', ');
        // Where it runs and for whom has no room on a phone.
        const rest = more ? `<span${first ? ' class="ro-more"' : ''}>${first ? ', ' : ''}${esc(more)}</span>` : '';
        return `<span${r.schedule ? ` title="${esc(r.schedule)}"` : ''}>${esc(first)}${rest}</span>`;
      };
      const rowOf = (r) => {
        const { since = '', ...told } = tell?.('routine', r.name) ?? {};
        return {
          ...told,
          name: esc(r.name),
          text: r.name,
          href: runsHref({ routine: r.name, days }),
          now: r.now.cost,
          ran: true,
          sub: under(r, since),
          cls: `ro-${groupOf(r)}`,
          r,
        };
      };
      const lastOf = (r) => (r.lastRun ? ago(r.lastRun) : r.lastDay ? dateWords(r.lastDay) : '');
      const tableOf = (list, label) =>
        thingTable(list.map(rowOf), {
          kind: 'routine',
          nameLabel: 'Routine',
          label,
          top: 100,
          extra: [
            {
              id: 'runs',
              label: 'Runs',
              cell: ({ r }) =>
                r.now.runs
                  ? `<span title="${esc(`${fmtExact(r.now.minutes, 'minutes')} in all`)}">${count(r.now.runs)}</span>`
                  : '',
            },
            // In a week that is over it would be the last run of that week, and read as if every routine had stopped.
            ...(isOver(days) ? [] : [{ id: 'last', label: 'Last run', end: true, cell: ({ r }) => esc(lastOf(r)) }]),
            { id: 'more', label: '', end: true, cell: ({ r }) => rowMenu(r) },
          ],
        });
      // What needs a look has a list of its own, before the others; what did not run and is fine is folded away.
      const parts = [
        look.map(([r]) => r),
        d.routines.filter((r) => !needs.has(r) && r.now.runs),
        d.routines.filter((r) => !needs.has(r) && !r.now.runs),
      ];
      const [first, awake, still] = parts;
      // The one Claude action: fix the routines that stopped or fail (not the ones waiting for their first run), else the cost.
      const largest = d.routines.reduce((a, r) => ((r.now.cost ?? 0) > (a?.now.cost ?? 0) ? r : a), null);
      const act = routinesAction({
        look: look.filter(([r]) => r.state !== 'waiting').map(([r, a]) => ({ name: r.name, why: a })),
        now: t.now.cost,
        top: largest && { name: largest.name, now: largest.now.cost, since: tell?.('routine', largest.name).since },
        runs: t.now.runs,
        count: n,
        days,
      });
      main.ask = {
        about: 'your routines',
        context: `${plural(n, 'routine')}, ${plural(t.now.runs, 'run')}, ${fmtExact(t.now.cost, 'usd')} ${inPeriod(days)}`,
        suggestions: act ? [{ text: act.label, prompt: act.prompt }] : [],
      };
      const figure = headFigure(t.now.cost, t.before?.cost ?? null);
      // How it moved, as the note of all routines says it: one that was cut makes no plus of the days before it was.
      if (map?.world) {
        const week = weekOf(days);
        const at = { world: map.world, weeks, week, days: week ? null : days };
        const [ink, was] = story({ kind: 'group', of: 'routine' }, at).line;
        Object.assign(figure, { change: ink ? { text: ink } : null, was });
      }
      main.innerHTML = `${head({ figure, says, toolsHtml: listButton(' small ghost') })}<div class="lq-filters">${bar()}</div>
        <section class="ro-all" aria-label="Your routines">
        ${first.length ? `<div data-part="look"><h2 class="ro-h">Needs a look</h2>${tableOf(first, 'Routines that need a look')}</div>` : ''}
        ${awake.length ? `<div data-part="ok">${tableOf(awake, 'Routines')}</div>` : ''}
        ${still.length ? `<details class="rt-fold ro-still" data-part="rest"${first.length || awake.length ? '' : ' open'}><summary>${plural(still.length, 'routine')} with no run in this period</summary>${tableOf(still, 'Routines with no run')}</details>` : ''}</section>`;
      // Which routines one sees: drawn in place, the bar drawn again to say it, the address kept for Back and links.
      show = (k) => {
        if (!showF.options.some(([v]) => v === k)) k = 'all';
        showF.value = k;
        $$(main, '[data-part]').forEach((x) => {
          x.hidden = k !== 'all' && x.dataset.part !== k;
          if (k === 'rest' && x.dataset.part === k) x.open = true;
        });
        const old = main.querySelector?.('.lq-filters .fbar');
        if (old) {
          old.outerHTML = bar();
          bind();
        }
        if (typeof history !== 'undefined' && history.replaceState)
          history.replaceState(history.state, '', withQuery(location.hash, { show: k }, { show: 'all' }));
      };
      if (showF.value !== 'all') show(showF.value);
      h.wireMenus?.(main);
      bind();
    }
  }
  return { routinesPage };
}
