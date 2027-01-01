// What the note of each kind of node says. noteOf() answers at once from what the tree and the graph already know, in the words of web/story.mjs;
// moreOf() asks the server for the rest and answers a patch: what agents said of a thing, what a routine would cost once a day, the weeks of failed
// calls, what agents say in a campaign. Plain objects for web/note.mjs, no HTML and no document: tested in test/note.test.mjs.
import { fmt, plural } from './compare.mjs';
import {
  byMonth,
  cameFrom,
  datesOf,
  dayPlus,
  inPeriod,
  isOver,
  isRunning,
  linkQuery,
  monthOf,
  monthPlus,
  periodParams,
  periodQuery,
  thisMonth,
  thisWeek,
  weekOf,
  widest,
  widestWords,
} from './period.mjs';
import {
  KINDS,
  FIELD,
  figureOf,
  viewOf,
  hrefOf,
  whoseAt,
  blockOf,
  amount,
  exactly,
  noPrice,
  nowWords,
  withoutWords,
  unpricedIn,
} from './world.mjs';
import { GROUPS, figure, sizeOf, kidsOf, linksOf, hrefAt, idOf } from './graph-data.mjs';
import { RUNAWAY, countedBars, dollars, movesAt, moveWords, sinceWords, story, sumWords } from './story.mjs';
import { fmtDay } from './chart.mjs';
import { quoted } from './claude.mjs';
import { accountActions, thingAction } from './actions.mjs';
import { splitOf } from './split.mjs';
import { runsHref, qlName } from './runs.mjs';
import { LOCAL } from './local.mjs';
import { question } from './what-if.mjs';
import { overWords } from './next-steps.mjs';
import { askAgentsHref } from './newcampaign.mjs';
import { campaignFound, campaignMore } from './campaign-note.mjs';
import { stateWord } from './campaign-words.mjs';
import { HIDDEN, titleOfOne } from './names.mjs';
import { nameIn } from './whose.mjs';
import { contextLine, contextNote } from './context.mjs';
import { contextId } from './context-graph.mjs';

/** Rows in a list; the rest is one click away. */
const MOST = 5;
/** How many of n rows show: nothing hides one row alone behind "1 more". */
const room = (n) => (n === MOST + 1 ? n : MOST);
/** The small projects stand together so that one finds them here: more of them than of any other list. */
const SMALL_ONES = 25;
/** From so many runs a day on a routine could run once a day instead. */
const OFTEN = 1.5;
const enc = encodeURIComponent;
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '');
/** "6,253 failed" under the head "Failed calls" is "6,253": the head says the unit once. */
const bare = (t) => String(t).replace(/^(\S*\d\S*) (calls?|failed|answers?|tasks?)$/, '$1');
/** The last day with data, when that is not today or yesterday. Not of a week that is over: its figures do not know what came in since. */
export function dataTo(world, period = null) {
  if (isOver(period) || !world?.lastDay || !world.to) return '';
  const [last, to] = [world.lastDay, world.to].map((d) => String(d).slice(0, 10));
  if ((Date.parse(to) - Date.parse(last)) / 86400000 < 2) return '';
  return `Data to ${fmtDay(last)}`;
}
/** Why a figure is what it is: Claude Code opens with the question and what the note says (told). Failures are asked about where one looks at them. */
function whyOf(about, { days, lens, told, mine = null }) {
  if (lens === 'answers')
    return {
      label: 'Ask Claude to sum up',
      prompt: `/claudeql:why What did my agents answer${about.kind === 'workspace' ? '' : ` about the ${KINDS[about.kind]?.word ?? 'item'} ${quoted(about.name)}`} ${inPeriod(days)}, and what should I change first?`,
    };
  // Of one's own sessions the page of the person asks the same (web/people.mjs): what the routines bring, or how the work is set up.
  if (mine && lens === 'cost')
    return {
      label: 'Ask Claude why',
      prompt: accountActions({ ...mine, who: 'I', whose: 'on my account', days })[0]?.prompt,
    };
  const it = lens === 'failures' ? about : { ...about, errors: null, alert: false };
  return { label: 'Ask Claude why', prompt: thingAction(it, { days, told: lens === 'cost' ? told : null }).prompt };
}
/** The words of the note, for a chat (noteText() of web/note.mjs). Not where they would name a person. */
const COPY = { label: 'Copy as text', do: 'copy' };

// ---------- the story of a node ----------

/** The period the figures are of: while those of another one are on their way, still the one before. */
const periodOf = ({ map, s }) => map.days ?? s.days;
/**
 * What web/story.mjs says at a node, looked at in the project of the state, with its bars: 'wait' while the weeks are on their way. While the figures of
 * another period are on their way too, its words stay as they are, and only the week one goes to is marked.
 */
function storyAt(node, s, { map, me }) {
  const at =
    node.kind === 'region'
      ? { kind: 'all' }
      : node.kind === 'group'
        ? { kind: 'group', of: node.of }
        : { kind: node.kind, name: node.name, uid: node.key };
  const period = map.days ?? s.days;
  const said = story(at, {
    world: map.world,
    weeks: map.weeks ?? null,
    week: weekOf(period),
    place: node.kind === 'project' ? null : (s.project ?? null),
    days: monthOf(period) ?? cameFrom(period) ?? (weekOf(period) ? null : period),
    me,
  });
  if (!said.bars) return { ...said, bars: map.coming ? 'wait' : null };
  if (s.days === period) return said;
  const here = said.bars.weeks.indexOf(weekOf(s.days) ?? monthOf(s.days));
  return { ...said, bars: { ...said.bars, at: here < 0 ? null : here } };
}
/** What of the cost of people they started and what ran by itself: two lines, or none where nothing runs by itself. */
function partsOf(people) {
  const all = people.reduce((a, t) => a + (t.now > 0 ? t.now : 0), 0);
  const own = people.map((t) => t.byItself).filter((x) => x?.now > 0);
  const alone = own.reduce((a, x) => a + x.now, 0);
  if (!(alone > 0)) return null;
  const top = own.map((x) => x.top).sort((a, b) => (b?.now ?? 0) - (a?.now ?? 0))[0];
  // One routine that is all of it needs no second amount.
  const most = !top ? '' : dollars(top.now) === dollars(alone) ? top.name : `${top.name} ${dollars(top.now)}`;
  const whole = (v) => (v >= 9.995 ? Math.round(v) : v);
  return [
    {
      tone: 'project',
      label: people.length > 1 ? 'People' : 'Own work',
      text: dollars(Math.max(0, whole(all) - whole(alone))),
    },
    { tone: 'routine', label: 'Routines', text: dollars(alone), words: most },
  ];
}

// ---------- the notes ----------

/**
 * node: of graph-data.mjs; ctx: { g, map (store.mjs), s (the state, with its lens as shown), me (the id of the reader), setup (of /api/app/me, when it is
 * known), noInvite }. Answers a note (web/note.mjs) with `key`: which node it is of.
 */
export function noteOf(node, ctx) {
  if (['context', 'part'].includes(node.kind)) return contextNote(node, ctx);
  const { g, map, s } = ctx;
  const look = { show: s.show, days: s.days, who: s.who };
  const rows = (nodes, value) =>
    nodes.map((n) => {
      const v = value ? value(n) : { text: amount(n.now, n.unit) };
      return {
        id: n.id,
        label: n.label,
        full: n.name,
        text: v.whole ? v.text : bare(v.text),
        chg: '',
        part: v.part ?? 0,
        tone: v.tone,
        href: v.href ?? hrefAt(n, look),
        off: Boolean(n.off),
      };
    });
  const some = (nodes, title, more, value) => ({
    title,
    rows: rows(nodes.slice(0, room(nodes.length)), value),
    more: nodes.length > room(nodes.length) && more ? { text: `${nodes.length - MOST} more`, href: more } : null,
  });
  /** Nobody is ranked: where not all people fit, the first five of the alphabet say nothing, so there is only the way to all of them. */
  const crowd = (n, href) => ({ title: '', people: true, rows: [], more: { text: `All ${n} people`, href } });
  const everybody = (people, title, href, value) =>
    people.length > room(people.length) ? crowd(people.length, href) : some(people, title, href, value);
  const base = {
    key: node.id,
    tone: node.kind === 'group' ? node.of : node.kind,
    scope: scopeOf(node, ctx),
    title: s.who ? titleOfOne(nameIn(g, s.who), s, node.id === 'usage' ? node.name : node.label) : node.label,
    full: node.name,
    off: node.off,
    when: datesOf(periodOf(ctx)),
  };

  if (['campaigns', 'team', 'views'].includes(node.id) && node.missing)
    return {
      ...base,
      kind: '',
      empty: { title: `${node.label} did not load`, action: { label: 'Try again', do: 'again' } },
    };
  if (node.id === 'campaigns') {
    const list = kidsOf(g, node.id);
    return {
      ...base,
      kind: ['Live', 'Done', 'Off', 'Draft']
        .map((s) => [list.filter((n) => stateWord(n.data) === s).length, s.toLowerCase()])
        .filter(([n], i) => n || !i)
        .map((x) => x.join(' '))
        .join(', '),
      empty: list.length ? null : { title: 'No campaign yet', text: 'Ask your agents a question after their tasks.' },
      lists: [some(list, 'What agents say', '#/campaigns', (n) => ({ text: n.data?.says?.text ?? '', chg: null }))],
      buttons: [
        { label: 'All campaigns', href: '#/campaigns' },
        { label: 'New campaign', href: '#/new' },
      ],
    };
  }
  if (node.kind === 'campaign') {
    const c = node.data;
    const to = `#/c/${enc(c.id)}`;
    const watched = linksOf(g, node.id)
      .filter((l) => l.kind === 'covers')
      .map((l) => l.node);
    const { asked, measured, ...found } = campaignFound(c, campaignLine(c));
    return {
      ...base,
      kind: c.status?.state === 'draft' ? 'Campaign, draft' : 'Campaign',
      ...found,
      // By name only: an amount would be of a period, and a campaign has none.
      lists: [
        asked,
        measured,
        some(watched, 'Watches', to, (n) => ({ text: '', href: inAll(n, map.world, look).href })),
      ].filter(Boolean),
      buttons: [
        { label: stateWord(c), do: 'live', on: !node.off },
        { label: 'Details', href: to, main: true },
      ],
      menu: [
        { label: 'Edit', href: `#/edit/${enc(c.id)}` },
        { label: 'Add a question or a measure', href: `#/add/${enc(c.id)}` },
        { label: 'Analyze with Claude', do: 'analyze' },
      ],
    };
  }
  // The people are named in the order of their names: nobody is ranked, and nobody has a change.
  if (node.id === 'team' || node.kind === 'team') {
    const inside =
      node.id === 'team'
        ? [...g.byId.values()].filter((n) => n.kind === 'person' || n.kind === 'team') // the people stand under their teams
        : linksOf(g, node.id)
            .filter((l) => l.kind === 'in')
            .map((l) => l.node);
    const byName = (list) => [...list].sort((a, b) => a.label.localeCompare(b.label));
    const people = byName(inside.filter((n) => n.kind === 'person'));
    const used = (n) => map.world?.byKind.person.find((t) => t.uid === n.key);
    const most = Math.max(0, ...people.map((n) => n.now));
    const value = (n) => {
      const alone = Math.min(n.now, used(n)?.byItself?.now ?? 0);
      return n.now > 0
        ? { text: amount(n.now, 'usd'), part: [(n.now - alone) / most, alone / most], tone: 'project' }
        : { text: '–' };
    };
    const count = plural(node.people, 'person', 'people');
    const parts = map.only ? null : partsOf(people.map(used).filter(Boolean));
    const add = (href) => (ctx.noInvite ? [] : [{ label: 'Add people', href, main: true }]);
    if (node.kind === 'team')
      return {
        ...base,
        kind: 'Team',
        parts,
        empty: people.length ? null : { title: 'Nobody yet' },
        lists: people.length ? [everybody(people, count, `#/team/${enc(node.key)}`, value)] : [],
        buttons: [...add(`#/team/${enc(node.key)}?add=1`), { label: 'Open', href: `#/team/${enc(node.key)}` }],
      };
    return {
      ...base,
      kind: count,
      parts,
      text: map.only ? HIDDEN : '',
      lists: map.only
        ? []
        : [
            everybody(people, 'People', '#/team', value),
            // Who is in two teams would count twice in their amounts.
            some(byName(inside.filter((n) => n.kind === 'team')), 'Teams', '#/team', (n) => ({
              text: plural(n.people, 'person', 'people'),
            })),
          ],
      buttons: [...add('#/team?invite=1'), { label: 'Manage', href: '#/team' }],
    };
  }
  if (node.id === 'views') {
    const list = kidsOf(g, node.id);
    return {
      ...base,
      kind: plural(list.length, 'view'),
      empty: list.length ? null : { title: 'No view yet', text: 'A view keeps the numbers you check together.' },
      lists: [some(list, 'Last changed', '#/views')],
      buttons: [
        { label: 'All views', href: '#/views' },
        { label: 'New view', href: '#/vnew' },
      ],
    };
  }

  if (node.kind === 'others') {
    const lens = ['failures', 'answers'].includes(s.show) ? s.show : 'cost';
    const f = figure(node, lens);
    const list = kidsOf(g, node.id, lens);
    const top = Math.max(1e-9, ...list.map((n) => sizeOf(n, lens) || 0));
    const some = list.filter((n) => figure(n, lens).now > 0 || noPrice(figure(n, lens)));
    return {
      ...base,
      kind: plural(some.length, 'project'),
      figure: { text: nowWords(f), exact: exactly(f.now, f.unit) },
      line: sumWords(f.now, f.before, f.unit),
      lists: [
        {
          title: lens === 'cost' ? 'Costs most' : lens === 'failures' ? 'Failed calls' : 'Answers',
          rows: rows(some.slice(0, SMALL_ONES), (n) => ({
            text: nowWords(figure(n, lens)),
            part: (sizeOf(n, lens) || 0) / top,
          })),
        },
      ],
      buttons: [{ label: 'All projects', href: hrefOf({ at: 'home', all: false, list: true, ...look }) }],
    };
  }

  // ---------- the usage: its figures are of the view (world.mjs viewOf), its words of the story ----------
  if (!map.world)
    return {
      ...base,
      kind: '',
      empty: { title: 'Your usage did not load', action: { label: 'Try again', do: 'again' } },
    };
  const v = viewOf(map.world, s);
  const lens = ['failures', 'answers'].includes(v.state.show) ? v.state.show : 'cost';
  const card = blockOf(v) ? { label: 'Add to view', do: 'add' } : null;
  const listHref = hrefOf(v.state, { list: true });
  /** Everything of a kind. All routines are the page that also has their schedules. */
  const at = (k) => ({
    label: `All ${KINDS[k].title.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())}`,
    href: `#/${k === 'routine' ? 'routines' : `home/${KINDS[k].many}`}?${linkQuery(s.days)}${s.who ? `&${k === 'routine' ? 'person' : 'who'}=${enc(s.who)}` : ''}`,
  });
  const person = node.kind === 'person';
  const tells = storyAt(node, v.state, ctx);
  const mine = person && node.key === ctx.me ? splitOf(map.world.byKind.person.find((t) => t.uid === ctx.me)) : null;
  const why = whyOf(v.about, {
    days: s.days,
    lens: v.first === 'cost' ? 'cost' : lens,
    told: tells,
    mine: mine && {
      ...mine,
      since: mine.top
        ? sinceWords({ kind: 'routine', name: mine.top.name }, { weeks: map.weeks, week: weekOf(s.days) })
        : '',
    },
  });
  /** The menu: what one asks and takes along, then what was there. */
  const mineOnly = s.who ? { person: s.who } : {};
  const menu = (rest, asked = [why, COPY]) => {
    const first = s.who ? [] : asked; // Claude would be asked about everybody
    const l = rest.filter((b, i) => b !== undefined && (b || rest[i + 1]));
    return [...first, ...(first.length && l.length ? [null] : []), ...l];
  };

  // Failed calls and answers have no story: a line of the same words, and weeks of their own (moreOf).
  const cost = !v.total || ['usd', 'calls'].includes(v.total.unit);
  const own = barsQl(node, v);
  const onWeek = Boolean(weekOf(s.days));
  const text = [
    dataTo(map.world, s.days),
    lens === 'cost' && v.total?.priced !== false && ['region', 'project'].includes(node.kind)
      ? withoutWords(unpricedIn(map.world, node.kind === 'project' ? node.name : null))
      : '',
    // The name server/cost.mjs gives (NO_PROJECT): nobody has such a project, so the note says what it is.
    node.kind === 'project' && node.name === 'unknown' ? 'Claude Code reported this cost without its project' : '',
  ]
    .filter(Boolean)
    .join('. ');
  const says = {
    ...base,
    figure:
      v.missing || !v.total
        ? null
        : { text: v.total.text, exact: person && node.key !== ctx.me ? exactly(v.total.now, 'usd') : v.total.exact },
    line: cost
      ? tells.line
      : isRunning(periodOf(ctx))
        ? ['', `this ${monthOf(periodOf(ctx)) ? 'month' : 'week'} so far`]
        : sumWords(v.total.now, v.total.before, v.total.unit),
    cause: cost && tells.cause ? causeRow(tells.cause, g, s) : null,
    own: cost ? tells.own : null,
    connected: cost ? tells.connected : null,
    bars: own ? 'wait' : lens === 'answers' && !cost ? null : tells.bars,
    legend: !own && tells.splits,
    text,
  };

  // ---------- its lists ----------
  const indexAt = (project) => (project == null ? null : (map.world.index.get(project) ?? null));
  /** What a thing cost more or less than before, where it really moved in the place one stands in: "+$924", or ''. */
  const change = (kind, name, p) => {
    if (lens !== 'cost' || map.coming) return '';
    const project = p == null ? null : map.world.projects[p];
    const x = movesAt({ world: map.world, weeks: map.weeks, project, period: periodOf(ctx) })(
      map.world.byKind[kind]?.find((t) => t.name === name),
    );
    return x ? moveWords(x.delta) : '';
  };
  // A theme has no dot, and a person the team list does not know has none either.
  const dotOf = (i, project) => {
    if (!i.kind) return null; // work without a skill
    const id =
      i.kind === 'person'
        ? idOf.person(i.name)
        : i.kind === 'project'
          ? idOf.project(i.name)
          : project
            ? idOf.thing(project, i.kind, i.name)
            : null;
    return g.byId.has(id) ? id : null;
  };
  /** Items of world.mjs as rows; each is joined to its dot. One row alone says the sum again: then there is no list. project: where they are. */
  const items = (l, title, { project = v.state.project ?? null, more = listHref } = {}) => {
    const ls = l.filter((i) => i.area > 0 || i.priced === false);
    if (ls.length < 2) return null;
    const people = ls[0].kind === 'person';
    if (people && ls.length > room(ls.length)) return crowd(ls.length, more);
    if (people) ls.sort((a, b) => a.label.localeCompare(b.label));
    const most = Math.max(...ls.map((i) => i.area), 0);
    return {
      title,
      people,
      moves: !people && lens === 'cost' && onWeek, // from week to week the amounts stay under each other
      rows: ls
        .slice(0, room(ls.length))
        .map((i) => ({
          part: most > 0 ? i.area / most : 0,
          id: dotOf(i, project),
          label: i.label,
          full: i.full,
          text: bare(i.text),
          chg: people ? '' : change(i.kind, i.name, indexAt(project)),
          href: i.href,
        })),
      more: ls.length > room(ls.length) ? { text: `${ls.length - MOST} more`, href: more } : null,
    };
  };
  const byPeople = v.state.show === 'people';
  const head = { cost: 'Costs most', failures: 'Failed calls', answers: 'Answers' }[lens];

  if (node.id === 'usage') {
    // With no machine connected there is one thing to do.
    const none = map.world.machines === 0 && !map.world.lastDay;
    const first = v.empty && ctx.setup && ctx.setup.usage === false; // there is no usage at all yet: what the middle of Home says
    const waits = first && (ctx.setup.called || ctx.setup.connected);
    const wider =
      none && !LOCAL
        ? { label: 'Connect', href: '#/welcome' }
        : v.state.days !== widest()
          ? { label: widestWords(), href: hrefOf(v.state, { days: widest() }) }
          : LOCAL
            ? null
            : { label: 'Check the connection', href: '#/settings/machines' };
    // An empty week among others has its $0 and the way on; without any week around it one is told what to do.
    const empty = v.empty && !(onWeek && tells.bars);
    const all = v.all[0]?.items ?? [];
    // When one project is all of it, what is in that project says more than its name.
    const only = lens === 'cost' && !byPeople && all.filter((i) => i.area > 0).length === 1 ? all[0].name : null;
    const inside = only ? viewOf(map.world, { ...v.state, at: 'project', project: only }) : null;
    return {
      ...says,
      kind: map.world.hidden?.alone ? 'Only your own work' : '', // names are hidden, and too few others are at work
      figure: says.figure && {
        ...says.figure,
        aside: lens === 'cost' && v.total?.now > 0 ? priceWords(map.world) : '',
      },
      ask:
        v.state.show === 'cost' && !onWeek && !s.who && v.total?.now > 0
          ? { label: question(2), href: hrefOf(v.state, { price: 2, cut: [] }) }
          : null,
      lists: [
        inside
          ? items(withUnnamed(insideOf(inside), inside, map.world), head, {
              project: only,
              more: hrefOf(inside.state, { list: true }),
            })
          : items(all, byPeople ? 'People' : head, byPeople ? { more: '#/team' } : {}),
      ].filter(Boolean),
      ...(empty
        ? {
            figure: v.total?.before > 0 ? says.figure : null,
            text: '',
            empty: first
              ? waits
                ? { title: 'Waiting for your first session' }
                : { title: 'Connect Claude Code', action: { label: 'Connect', href: '#/welcome' } }
              : {
                  title: none ? 'No machine connected' : 'No usage in this period',
                  text: map.world.lastDay || none ? '' : 'Use Claude Code once, then it shows here.',
                  action: wider,
                },
          }
        : {}),
      buttons: [...(none || first || s.who ? [] : [{ label: 'Ask your agents', href: askAgentsHref() }])],
      menu: menu(
        [
          ...['model', 'skill', 'server', 'routine'].map(at),
          null,
          { label: 'Sessions', href: runsHref({ ...mineOnly, days: s.days }) },
          ...(s.who ? [] : [{ label: 'Follow-ups', do: 'followups' }]),
          ...(card ? [null, card] : []),
        ],
        v.empty ? [] : [why, COPY],
      ),
    };
  }
  const word = cap(KINDS[node.kind]?.word ?? '');
  if (v.missing)
    return {
      ...base,
      kind: word,
      text: person ? 'No usage in this period' : '',
      bars: tells.bars,
      ...personRest(node, ctx, some),
    };
  const details = v.detailsHref ? [{ label: 'Details', href: v.detailsHref }] : [];
  const ask = (kind, name, project) => ({ label: 'Ask its agents', href: askAgentsHref({ kind, name, project }) });
  if (node.kind === 'project') {
    const inside = withUnnamed(insideOf(v), v, map.world);
    const loads = !s.who && contextLine(g.byId.get(contextId(node.name))?.head, node.name, s.days);
    return {
      ...says,
      kind: word,
      lists: [
        loads && { title: '', rows: [{ ...loads, id: contextId(node.name) }] },
        items(
          inside.filter((i) => i.unit === inside[0]?.unit),
          byPeople ? 'People' : lens === 'answers' ? 'Answers about' : head,
          { project: node.name },
        ),
      ].filter(Boolean),
      buttons: [...details, ...(s.who ? [] : [ask('project', node.name)])],
      menu: menu([
        { label: 'Sessions', href: runsHref({ project: node.name, ...mineOnly, days: s.days }) },
        card ?? undefined,
      ]),
    };
  }
  if (node.kind === 'group') {
    const project = g.byId.get(node.parent);
    return {
      ...says,
      kind: 'In',
      where: { label: project.label, href: hrefAt(project, look) },
      lists: [items(v.all[0]?.items ?? [], node.of === 'server' && lens === 'cost' ? 'Calls' : head)].filter(Boolean),
      buttons: [at(node.of)],
      menu: menu([card ?? undefined]),
    };
  }

  // ---------- one thing: in a project, or over all of them ----------
  const { kind } = node;
  if (person) {
    const self = node.key === ctx.me;
    return {
      ...says,
      kind: word,
      line: self ? says.line : null, // of somebody else nothing is compared
      ...personRest(node, ctx, some),
      menu: menu(
        [...details, { label: 'Sessions', href: runsHref({ person: node.key, days: s.days }) }, card ?? undefined],
        self ? [why] : [],
      ),
    };
  }
  const spots = g.nodes.filter((n) => n.kind === kind && n.name === node.name);
  const others = (s.project ? spots.filter((n) => n.id !== node.id) : spots).filter((n) => {
    const x = figure(n, v.first);
    return x && (x.now > 0 || noPrice(x));
  });
  const size = (n) => sizeOf(n, v.first) ?? 0;
  const sorted = [...others].sort((a, b) => size(b) - size(a) || a.project.localeCompare(b.project));
  const labelOf = (project) => g.byId.get(idOf.project(project))?.label ?? project;
  // In one project alone: that is said with its kind, and a list with one row would say the sum again.
  const home = s.project ?? (spots.length === 1 ? spots[0].project : null);
  const asks = ['routine', 'skill'].includes(kind);
  return {
    ...says,
    kind: word,
    ...(home ? { where: { label: labelOf(home), href: hrefAt(g.byId.get(idOf.project(home)), look) } } : {}),
    lists: [
      factsOf(node, v, ctx, spots, Boolean(tells.own)),
      sorted.length > (s.project ? 0 : 1)
        ? {
            title: s.project ? 'Also in' : 'In',
            moves: v.first === 'cost' && onWeek,
            rows: sorted
              .slice(0, room(sorted.length))
              .map((n) => ({
                id: n.id,
                label: labelOf(n.project),
                full: n.project,
                text: bare(nowWords(figure(n, v.first))),
                chg: v.first === 'cost' ? change(kind, node.name, indexAt(n.project)) : '',
                href: hrefAt(n, look),
              })),
            more:
              sorted.length > room(sorted.length) && v.detailsHref
                ? { text: `${sorted.length - MOST} more`, href: v.detailsHref }
                : null,
          }
        : null,
    ].filter(Boolean),
    buttons: [...details, ...(asks && !s.who ? [ask(kind, node.name, s.project ?? '')] : [])],
    menu: menu([
      asks
        ? {
            label: 'Sessions',
            href: runsHref({
              [kind]: node.name,
              ...(s.project ? { project: s.project } : {}),
              ...mineOnly,
              days: s.days,
            }),
          }
        : undefined,
      s.project && spots.length > 1
        ? { label: 'Over all projects', href: hrefOf(v.state, { project: null }) }
        : undefined,
      card ?? undefined,
    ]),
  };
}
/** What the amounts are: list prices, which are not the bill of a person with a plan. */
const priceWords = (world) =>
  LOCAL || (world.byKind.person.length === 1 && (!world.hidden || world.hidden.alone || world.one))
    ? 'at API prices, not a bill'
    : 'at API prices';
/** The one thing behind a change, as the note names it, and where it leads. Without a dot: under it stand the bars, and it is no part of them. */
function causeRow(c, g, s) {
  const dot = c.project
    ? g.byId.get(c.kind === 'project' ? idOf.project(c.name) : idOf.thing(c.project, c.kind, c.name))
    : g.nodes.find((n) => n.kind === c.kind && n.name === c.name);
  const place =
    c.kind === 'project'
      ? { at: 'project', project: c.name }
      : { at: 'thing', kind: c.kind, name: c.name, project: c.project };
  return {
    kind: c.kind,
    bare: true,
    id: dot?.id ?? null,
    label: c.label,
    full: c.name,
    first: c.first,
    words: c.words,
    href: hrefOf({ ...place, show: 'cost', days: s.days, who: s.who }),
  };
}
/** What a project is made of, the largest first: what one can do something about. Its models are a group of the graph; they stand here where nothing else does. */
function insideOf(v) {
  const cost = v.state.show === 'cost';
  const all = v.all
    .flatMap((x) => (cost && x.kind === 'model' ? [] : x.items))
    .filter((i) => i.unit !== 'calls')
    .sort((a, b) => b.area - a.area);
  return all.length ? all : v.all.flatMap((x) => x.items);
}
/** The same with what no skill and no routine did, in its place by size: it can be the largest part, and then the list must not hide it. Only among the rows one sees. */
function withUnnamed(list, v, world) {
  const p = world.index.get(v.state.project);
  const now = v.state.show === 'cost' ? (world.unnamed?.[p] ?? 0) : 0;
  const at = list.filter((i) => i.area > now).length;
  if (now < 0.005 || at >= room(list.length + 1)) return list;
  // Its sessions have a list of their own only where no routine is among them: a routine can run without a skill too.
  const alone = !world.byKind.routine.some((t) => t.in?.[p]?.[0] > 0);
  const href = alone
    ? runsHref({
        project: v.state.project,
        skill: '-',
        ...(v.state.who ? { person: v.state.who } : {}),
        days: v.state.days,
      })
    : null;
  const own = {
    kind: null,
    name: '',
    label: 'No skill',
    full: 'Work without a skill',
    area: now,
    text: amount(now, 'usd'),
  };
  return [...list.slice(0, at), { ...own, unit: 'usd', href }, ...list.slice(at)];
}
/** A person who may have used nothing: their projects, with what they cost there, and teams, their page. */
function personRest(node, { g, map, s: { days } }, some) {
  if (node.kind !== 'person') return {};
  const l = linksOf(g, node.id);
  const me = map.world?.byKind.person.find((t) => t.uid === node.key);
  const at = (p) => (me ? figureOf(me, 'cost', map.world.index.get(p.name)).now : 0);
  const works = l
    .filter((x) => x.kind === 'works' && at(x.node) > 0)
    .map((x) => x.node)
    .sort((a, b) => at(b) - at(a));
  const teams = l.filter((x) => x.kind === 'in').map((x) => x.node);
  return {
    lists: [
      // Each opens with what this person used there.
      some(works, 'Works in', `#/person/${enc(node.key)}`, (p) => ({
        text: amount(at(p), 'usd'),
        href: hrefAt(p, { days, who: node.key }),
      })),
      some(teams, 'Teams', '#/team', () => ({ text: '' })), // what a whole team costs says nothing of one person
    ],
    buttons: [{ label: 'Profile', href: `#/person/${enc(node.key)}` }],
  };
}
/** How often a routine ran each day in its last whole week, or 0. */
function paceOf(name, weeks) {
  const n = (weeks?.weeks?.length ?? 0) - (weeks?.running ? 1 : 0);
  return (weeks?.things.find((t) => t.kind === 'routine' && t.name === name)?.runs?.[n - 1] ?? 0) / 7;
}
/** What is asked for when a note opens: whether its agents were asked, and what it would cost once a day. That is a question of the price, so not of one week. */
const asksFor = (node, s, { g, map }, spots) => ({
  said:
    !LOCAL &&
    ['routine', 'skill'].includes(node.kind) &&
    spots.some((n) => linksOf(g, n.id).some((l) => l.kind === 'covers' && l.node.now > 0)),
  once:
    node.kind === 'routine' &&
    !s.who && // the server counts it for everybody
    !weekOf(s.days) &&
    (!s.project || spots.length === 1) &&
    paceOf(node.name, map.weeks) >= OFTEN,
});
/**
 * What the figures of a place are of, as switches: one person or everyone, where one looks at one person or just did; one project or all of them, of a thing that
 * several projects used. One stays at the same place and only turns the figures.
 */
function scopeOf(node, { g, s }) {
  const out = [];
  const whose = whoseAt(s);
  if (whose)
    out.push({
      label: 'Whose',
      items: [
        { label: nameIn(g, whose.id), href: whose.person, on: Boolean(s.who) },
        { label: 'Everyone', href: whose.everyone, on: !s.who },
      ],
    });
  if (GROUPS.includes(node.kind) && g.nodes.filter((n) => n.kind === node.kind && n.name === node.name).length > 1) {
    const project = g.byId.get(idOf.project(node.project));
    out.push({
      label: 'Where',
      items: [
        {
          label: project?.label ?? node.project,
          full: node.project,
          href: hrefOf(s, { project: node.project, from: null }),
          on: Boolean(s.project),
        },
        { label: 'All projects', href: hrefOf(s, { project: null, from: node.project }), on: !s.project },
      ],
    });
  }
  return out;
}
/** A price of the list: $4, $0.50. */
const perMillion = (x) => `$${Number.isInteger(x) ? x : x.toFixed(2)}`;
/**
 * The rows of a routine and a skill: how often it ran and what one run cost. What its agents said, and once a day instead, come
 * with moreOf(). Of a model: its list price, or its tokens where no price is known.
 */
function factsOf(node, v, ctx, spots, told) {
  const { state: s, thing: t } = v;
  if (v.first !== 'cost') return null;
  const p = s.project ? ctx.map.world.index.get(s.project) : null;
  if (node.kind === 'model' && v.total.priced === false) {
    const { now } = figureOf(t, 'cost', p, 'tokens');
    return { title: '', rows: [{ label: 'Tokens', text: fmt(now, 'tokens') }] };
  }
  if (node.kind === 'model' && t.price) {
    const { input, output } = t.price;
    const text = `${perMillion(input)} in, ${perMillion(output)} out for a million tokens`;
    return { title: '', rows: [{ label: 'List price', text }] };
  }
  if (!['routine', 'skill'].includes(node.kind)) return null;
  const { now: runs, before: was } = figureOf(t, 'cost', p, node.kind === 'skill' ? 'uses' : 'runs');
  if (!(runs > 0)) return null;
  const { said, once } = asksFor(node, s, ctx, spots);
  return {
    title: '',
    more: null,
    wait: Number(said) + Number(once),
    rows: [
      {
        label: 'Runs',
        text: `${fmt(runs)}${!told && was > 0 && runs >= RUNAWAY * was ? `, was ${fmt(was)}` : ''}`,
        href: runsHref({
          [node.kind]: node.name,
          ...(s.project ? { project: s.project } : {}),
          ...(s.who ? { person: s.who } : {}),
          days: s.days,
        }),
      },
      ...(v.total.now > 0 ? [{ label: 'Each', text: fmt(v.total.now / runs, 'usd') }] : []),
    ],
  };
}
/** Where a campaign stands, less the count its number already says: "Live since 20 Oct · about 1 a day". */
const campaignLine = (c) =>
  String(c.status?.line ?? '')
    .split(' · ')
    .filter((x) => !/^[\d,]+ tasks?$/.test(x))
    .map((x) => x.replace(/^([\d,]+ of [\d,]+) tasks?$/, '$1 answered'))
    .join(' · '); // the number counts the tasks heard, the goal those that answered
/** A thing over all projects, as its own note says it: its dot is only its biggest place. */
function inAll(n, world, look) {
  const t = GROUPS.includes(n.kind) ? world?.byKind[n.kind].find((x) => x.name === n.name) : null;
  if (!t) return { text: amount(n.now, n.unit) };
  return {
    whole: true,
    text: nowWords(figureOf(t, 'cost')),
    href: hrefOf({ at: 'thing', kind: n.kind, name: n.name, project: null, show: 'cost', days: look.days }),
  };
}
// ---------- what comes later ----------

/** The SHOW line of weeks that /api/app/weeks does not count: failed calls, and the tokens of what has no price. '' where the story has them. */
export function barsQl(node, v) {
  const s = v.state;
  if (v.missing || !v.total) return '';
  const m =
    v.total.unit === 'failed' && ['region', 'project', 'skill'].includes(node.kind)
      ? 'errors'
      : v.total.priced === false && ['region', 'project', 'model'].includes(node.kind)
        ? 'tokens'
        : '';
  if (!m) return '';
  const only = [
    ...(['region', 'project'].includes(node.kind) ? [] : [[FIELD[node.kind], node.name]]),
    ...(node.kind === 'project' ? [['project', node.name]] : s.project ? [['project', s.project]] : []),
  ]
    .map(([f, n]) => `${f} = "${qlName(n)}"`)
    .join(' AND ');
  return `SHOW ${m} BY week${only ? ` WHERE ${only}` : ''}`;
}
const barLook = (node, ql) => ({
  unit: ql.startsWith('SHOW errors') ? 'failed' : 'tokens',
  tone: node.kind === 'region' ? 'project' : node.kind,
});
/** The same by month, from the first whole month that had any; null where there are too few of them for bars of months. */
async function countedMonths(ql, api) {
  const d = await api('/api/app/query', { ql: ql.replace('BY week', 'BY day'), ...periodParams(365), alone: true });
  const m = ql.split(' ')[1];
  const by = new Map();
  for (const r of d.rows) by.set(String(r.day).slice(0, 7), (by.get(String(r.day).slice(0, 7)) ?? 0) + (r[m] ?? 0));
  const first = [...by.keys()].filter((k) => by.get(k) > 0 && `${k}-01` >= d.from).sort()[0];
  const weeks = [];
  for (let k = first; k && k <= thisMonth(); k = monthPlus(k, 1)) weeks.push(k);
  return weeks.length > 3 ? { by: 'month', weeks, values: weeks.map((k) => by.get(k) ?? 0), running: true } : null;
}
/** Those weeks as bars, a week without a row being one with nothing. */
async function countedOf(node, v, { s }, api) {
  const ql = barsQl(node, v);
  if (!ql) return {};
  const long = monthOf(s.days) ?? cameFrom(s.days) ?? s.days;
  // By month they are added up from the days: a year of them has 365 rows.
  if (byMonth(long)) {
    const all = await countedMonths(ql, api);
    if (all) return { bars: countedBars(all, { ...barLook(node, ql), days: long }) };
  }
  const d = await api('/api/app/query', { ql, ...periodParams(90), alone: true }); // alone: a model as its dot counts it
  const m = ql.split(' ')[1];
  const by = new Map(d.rows.map((r) => [String(r.week).slice(0, 10), r[m] ?? 0]));
  const weeks = [];
  // From the first week that had any: what was before it is not known, and no bar is no claim.
  for (let day = [...by.keys()].filter((w) => by.get(w) > 0).sort()[0]; day && day <= thisWeek(); day = dayPlus(day, 7))
    weeks.push(day);
  const all = { weeks, values: weeks.map((w) => by.get(w) ?? 0), running: weeks.at(-1) === thisWeek() };
  return {
    bars: countedBars(all, {
      ...barLook(node, ql),
      week: weekOf(s.days),
      days: cameFrom(s.days) ?? (weekOf(s.days) ? 30 : s.days),
    }),
  };
}
/** What its agents said when they were asked, and what it would cost once a day: the last rows of a routine or a skill, for as long as they hold. */
async function saidOf(node, v, ctx, api) {
  const { days, project } = v.state;
  const spots = ctx.g.nodes.filter((n) => n.kind === node.kind && n.name === node.name);
  const { said, once } = v.first === 'cost' ? asksFor(node, v.state, ctx, spots) : {};
  if (!said && !once) return {};
  const quiet = (p) => p.catch(() => null); // a row that does not come is not there
  const place = { kind: node.kind, name: node.name, ...(project ? { project } : {}) };
  const [answers, cuts] = await Promise.all([
    said ? quiet(api(`/api/app/said?${new URLSearchParams({ ...place, ...periodParams(days) })}`)) : null,
    once ? quiet(api(`/api/app/cuts?${periodQuery(30)}`)) : null, // whatever period one looks at, it is one figure
  ]);
  const { top } = answers ?? {};
  // Said before it last changed for good, it is said of something else.
  const since = ctx.map.weeks?.shifts
    ?.filter((x) => x.kind === node.kind && x.name === node.name && (!project || x.project === project))
    .map((x) => x.day)
    .sort()
    .at(-1);
  const line = cuts?.lines?.find((l) => l.kind === 'routine' && l.name === node.name && l.daily != null);
  return {
    facts: [
      top && !(since && String(top.at ?? '').slice(0, 10) < since)
        ? {
            label: top.words,
            full: top.question,
            text: `${fmt(top.n)} of ${fmt(top.m)} asked`,
            ...(top.campaign ? { href: `#/c/${enc(top.campaign.id)}?${linkQuery(days)}` } : {}),
          }
        : null,
      line
        ? {
            label: 'Once a day instead',
            text: `about ${dollars(line.daily)} ${overWords(ctx.map.world)}`,
            href: hrefOf({ at: 'home', all: false, show: 'cost', days: 30, price: 1, cut: [`daily.${node.name}`] }),
          }
        : null,
    ].filter(Boolean),
  };
}
/** What a node says once the server answered: { bars, facts, … }, or null when there is nothing to add. api: the app's fetch. */
export async function moreOf(node, ctx, api) {
  if (node.kind === 'campaign') return campaignMore(node, ctx, api);
  if (['context', 'part'].includes(node.kind)) return null; // all of it came with its figures
  if (!ctx.map.world || ['team', 'others'].includes(node.kind) || ['team', 'views', 'campaigns'].includes(node.id))
    return null;
  const v = viewOf(ctx.map.world, ctx.s);
  if (v.missing || v.empty) return null;
  const [weeks, facts] = await Promise.all([
    countedOf(node, v, ctx, api).catch(() => ({ bars: null })),
    saidOf(node, v, ctx, api),
  ]);
  const patch = { ...weeks, ...facts };
  return Object.keys(patch).length ? patch : null;
}
