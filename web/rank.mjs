// The one list of things that every page uses, and what it says of each: its weeks, how much, what moved. Plain functions, data in and HTML text out.
import { fmt, esc, fmtExact, stripTags } from './compare.mjs';
import { cameFrom, weekOf } from './period.mjs';
import { barSource, movesAt, moveWords, sinceWords, story } from './story.mjs';
import { weekBars } from './week-bars.mjs';

// ---------- the list of things: a name, its weeks, how much, what moved ----------

/**
 * What a list says of a thing beside how much it costs, from story.mjs, so that a list and a note say the same. Answers a function
 * (kind, name) => { bars, delta, since }: its weeks as small bars (weekBars), what it costs more or less than before where it really moved, and
 * what lasts, for the line under its name. world, weeks: as the server answers them (weeks null where they are not known).
 * project: the one all of it is looked at in, or null for all of them; period: 30, 90 or a week.
 */
export function evolutionIn({ world, weeks = null, project = null, period = 30 }) {
  const week = weekOf(period);
  const days = week ? (cameFrom(period) ?? undefined) : period;
  const moves = movesAt({ world, weeks, project, period });
  // Every row has the weeks of the place, so that a bar stands under the bar of the same week.
  const {
    weeks: shown,
    part,
    running,
    at: on,
  } = (weeks && story(project == null ? null : { kind: 'project', name: project }, { weeks, week, days })?.bars) ?? {};
  const all = shown && barSource(weeks, days);
  const from = all ? all.weeks.indexOf(shown[0]) : 0;
  const q = project == null ? null : (all?.projects.indexOf(project) ?? -1);
  return (kind, name) => {
    const t = world.byKind[kind]?.find((x) => x.name === name);
    const w = all && all.things.find((x) => x.kind === kind && x.name === name);
    const values = (q == null ? w?.w : w?.in?.[q])?.slice(from);
    return {
      bars: values
        ? { weeks: shown, part, running, at: on, unit: w.unit, values, ...(all.by ? { by: all.by } : {}) }
        : null,
      delta: moves(t)?.delta ?? null,
      since: sinceWords({ kind, name, project }, { weeks, week }),
    };
  };
}

/** How many rows of a list show before "Show all": a single one is not worth a fold. */
const roomOf = (list, top) => (list.length === top + 1 ? list.length : top);

/** The rows of a list of things in the order asked: 'now', the largest first; 'change', what moved most first; 'name', A to Z. */
export function thingSort(rows, sort = 'now', dir = null) {
  const name = (r) => String(r.text ?? stripTags(r.name)).toLowerCase();
  const size = (r) => r.now || 0;
  const by =
    sort === 'name'
      ? (a, b) => name(a).localeCompare(name(b))
      : (a, b) =>
          (sort === 'change' ? Math.abs(a.delta ?? 0) - Math.abs(b.delta ?? 0) : 0) ||
          size(a) - size(b) ||
          name(b).localeCompare(name(a));
  const asc = (dir ?? (sort === 'name' ? 'asc' : 'desc')) === 'asc';
  return [...rows].sort((a, b) => (asc ? by(a, b) : -by(a, b)));
}

/**
 * The one list of things: a name and what lasts under it, its weeks as small bars on one scale for the whole list, how much, and what it costs more
 * or less where it really moved. The whole row is its link. '' without a row.
 * rows: [{ key, name (HTML: escape what you pass), text (plain, for titles), href, now, ran, priced, bars, delta, since }], the last three as
 * evolutionIn() says them; bars 'wait' while they are on their way. sub: HTML in place of since; cls: a class of the row.
 * opts: { kind (its colour), unit, noun ('uses' | ['call', 'calls']), nameLabel, nowLabel, pick (HTML beside nowLabel: what else the list can count),
 *   extra (columns of one page alone: [{ id, label, cell: (row) => HTML, end }], before the amount, or at the end of the row),
 *   sort ('now' | 'change' | 'name'), dir ('desc' | 'asc'), sortHref ((column, dir) => href: the heads sort), top (rows before "Show all"), label (for
 *   who listens) }
 * A row with nothing now stays where it moved, has a line under its name, or was used at no cost of its own (ran); the others fold away. priced
 * false: ClaudeQL has no price for it, which is not $0. The columns of the weeks and of the change are there when a row has something in them.
 */
export function thingTable(
  rows,
  {
    kind = null,
    unit = 'usd',
    noun = null,
    nameLabel = 'Name',
    nowLabel = 'Cost',
    pick = '',
    sort = 'now',
    dir = null,
    sortHref = null,
    top = 25,
    label = 'List',
    extra = [],
  } = {},
) {
  const all = rows ?? [];
  const says = (r) => r.now > 0 || r.ran || r.priced === false || r.delta || r.since;
  const list = thingSort(all.filter(says), sort, dir);
  const still = thingSort(all.filter((r) => !says(r)));
  if (!all.length) return '';
  const [one, many] = Array.isArray(noun) ? noun : noun ? [noun.replace(/s$/, ''), noun] : [null, null];
  const exact = (v) => `${fmtExact(v, unit)}${unit === 'count' && many ? ` ${v === 1 ? one : many}` : ''}`;
  const peak = Math.max(0, ...all.flatMap((r) => r.bars?.values ?? []));
  const n = all.find((r) => r.bars?.weeks)?.bars.weeks.length;
  // The server leaves out the weeks of what is small in every one of them (server/weeks.mjs). Beside the bars of something large nothing would be
  // seen of it; beside bars as small as its own its empty place would say that nothing happened: then no row has bars.
  const weeks = all.some((r) => r.bars) && all.every((r) => r.bars || !(r.now > peak / 2));
  const cols = [
    'name',
    ...(weeks ? ['weeks'] : []),
    ...extra.filter((x) => !x.end).map((x) => x.id),
    'now',
    ...(all.some((r) => r.delta) ? ['change'] : []),
    ...extra.filter((x) => x.end).map((x) => x.id),
  ];
  const cell = {
    name: (r) => {
      const text = esc(String(r.text ?? stripTags(r.name)));
      return (
        `<td class="rt-name">${r.href ? `<a class="rt-a" href="${esc(r.href)}" title="${text}">${r.name}</a>` : `<span class="rt-a" title="${text}">${r.name}</span>`}` +
        `${r.sub || r.since ? `<small class="rt-since">${r.sub || esc(r.since)}</small>` : ''}</td>`
      );
    },
    weeks: (r) =>
      `<td class="rt-weeks">${r.bars && r.bars !== 'wait' ? weekBars({ ...r.bars, peak }, { size: 'list', tone: kind }) : ''}</td>`,
    now: (r) =>
      r.now > 0
        ? `<td class="rt-now num" title="${esc(exact(r.now))}">${fmt(r.now, unit)}</td>`
        : `<td class="rt-now none">${r.priced === false ? 'no price' : '–'}</td>`,
    change: (r) => `<td class="rt-change num">${r.delta ? moveWords(r.delta) : ''}</td>`,
    ...Object.fromEntries(extra.map((x) => [x.id, (r) => `<td class="rt-${x.id}">${x.cell(r)}</td>`])),
  };
  const heads = {
    name: [nameLabel],
    weeks: [all.some((r) => r.bars?.by) ? 'Each month' : 'Each week', false],
    now: [nowLabel],
    change: ['Change'],
    ...Object.fromEntries(extra.map((x) => [x.id, [x.label, false]])),
  };
  const th = (c) => {
    const [text, sorts = true] = heads[c];
    const on = sorts && sortHref && sort === c;
    const down = (dir ?? (c === 'name' ? 'asc' : 'desc')) === 'desc';
    const next = on ? (down ? 'asc' : 'desc') : c === 'name' ? 'asc' : 'desc';
    // The order a list opens in needs no sign: the numbers say it.
    const arrow =
      on && !(c === 'now' && down) ? `<span class="rt-arr" aria-hidden="true">${down ? '↓' : '↑'}</span>` : '';
    const words =
      sorts && sortHref ? `<a class="rt-sort" href="${esc(sortHref(c, next))}">${esc(text)}${arrow}</a>` : esc(text);
    return `<th scope="col" class="rt-h-${c}"${on ? ` aria-sort="${down ? 'descending' : 'ascending'}"` : ''}>${words}${c === 'now' ? pick : ''}</th>`;
  };
  const table = (body, aria, head = true) =>
    `<table class="rt things${head ? '' : ' rt-cont'}" aria-label="${esc(aria)}"><colgroup>${cols.map((c) => `<col class="rt-c-${c}${c === 'weeks' && n ? ` wb-n${n}` : ''}">`).join('')}</colgroup>` +
    `${head ? `<thead><tr>${cols.map(th).join('')}</tr></thead>` : ''}<tbody>${body
      .map(
        (r) =>
          `<tr class="rt-row${r.href ? ' go' : ''}${r.cls ? ` ${r.cls}` : ''}">${cols.map((c) => cell[c](r)).join('')}</tr>`,
      )
      .join('')}</tbody></table>`;
  const shown = list.slice(0, roomOf(list, top));
  const rest = list.slice(shown.length);
  const fold = (cls, words, body, aria) =>
    `<details class="rt-fold ${cls}"><summary>${words}</summary>${table(body, `${label}, ${aria}`, false)}</details>`;
  return (
    `<div class="rtw${kind ? ` k-${esc(kind)}` : ''}">${shown.length ? table(shown, label) : table(still, label)}` +
    `${rest.length ? fold('rt-more', `<span class="rt-all">Show all ${list.length}</span><span class="rt-less">Show the first ${top}</span>`, rest, 'the rest') : ''}` +
    `${shown.length && still.length ? fold('rt-still', `${still.length} with nothing in this period`, still, 'nothing in this period') : ''}</div>`
  );
}
