// One thing, one figure, one word. What a sum is, how it moved and because of what is asked in every place that says it: the note, the dot of the
// graph, the row of a list, the page of the thing, Team, Do next, the price question and the picture to share. For the companies ClaudeQL has to be
// right about, in every period one can stand on. It fails when two places disagree.
import './london.mjs';
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { hashToken } from '../server/db.mjs';
import { fillDemo } from '../scripts/demo-data.mjs';
import { createStore } from '../web/store.mjs';
import { indexWorld, stateOf, viewOf } from '../web/world.mjs';
import { idOf, saysOf } from '../web/graph-data.mjs';
import { moreOf, noteOf } from '../web/notes.mjs';
import { evolutionIn, thingTable } from '../web/rank.mjs';
import { explorePages } from '../web/explore.mjs';
import { routinePages } from '../web/routines.mjs';
import { dollars, moveWords, story } from '../web/story.mjs';
import { splitList, splitOf, together } from '../web/split.mjs';
import { doNext } from '../web/next-steps.mjs';
import { answerOf } from '../web/what-if.mjs';
import { factsOf, wordsOf } from '../web/share.mjs';
import { dayPlus, lastWeek, periodQuery, setFirstDay, setLastDay, thisWeek, weekOf } from '../web/period.mjs';
import { fmt } from '../web/compare.mjs';
import { startServer, client, tempDir } from './helpers.mjs';

const DAY = 86400000;
const FRIDAY = Date.parse('2026-12-25T15:00:00Z');
const MONDAY = Date.parse('2026-12-21T09:00:00Z');
before(() => mock.timers.enable({ apis: ['Date'], now: FRIDAY }));
after(() => mock.timers.reset());
/** The day n days ago, by the clock of this computer, as the made-up company counts it. */
const day = (n, now = Date.now()) =>
  new Date(now - new Date(now).getTimezoneOffset() * 60000 - n * DAY).toISOString().slice(0, 10);

// ---------- the companies ----------

const TOKENS = ['input', 'output', 'cache_read', 'cache_write', 'cache_write_1h'];
const tables = (db, column) =>
  db
    .all("SELECT name FROM sqlite_master WHERE type = 'table'")
    .map((t) => t.name)
    .filter((t) => db.all(`SELECT name FROM pragma_table_info('${t}')`).some((c) => c.name === column));
/** What is different in each, from the made-up one. now: the moment one looks. alone: one person, whose own it all is. */
const COMPANIES = {
  'the made-up company': {},
  'after a cut': {
    make(db) {
      db.run('UPDATE usage_routine_runs SET runs = 1 WHERE routine = ? AND day >= ?', 'nightly-review', day(14));
      for (const t of ['usage_routines', 'usage_models'])
        db.run(
          `UPDATE ${t} SET ${TOKENS.map((c) => `${c} = ${c} / 24`)} WHERE machine LIKE 'c-%' AND day >= ?`,
          day(14),
        );
    },
  },
  'the first day of a team': {
    make(db) {
      for (const t of tables(db, 'day')) db.run(`DELETE FROM ${t} WHERE day < ?`, day(29));
      db.run('UPDATE connections SET created_at = ?', new Date().toISOString());
    },
  },
  'a runaway since yesterday': {
    make(db) {
      const one = db.get("SELECT * FROM usage_routines WHERE routine = 'bump-deps' ORDER BY day DESC LIMIT 1");
      const put = (t, row, sums) =>
        db.run(
          `INSERT INTO ${t} (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})
          ON CONFLICT DO UPDATE SET ${sums.map((c) => `${c} = ${c} + excluded.${c}`)}`,
          ...Object.values(row),
        );
      const { routine, model, workspace_id, user_id, machine, project } = one;
      for (const [ago, runs] of [
        [1, 60],
        [0, 77],
      ]) {
        const spent = Object.fromEntries(TOKENS.map((c) => [c, one[c] * runs]));
        const at = { workspace_id, user_id, machine, day: day(ago), project };
        put('usage_routine_runs', { ...at, routine, runs, minutes: runs }, ['runs', 'minutes']);
        put('usage_routines', { ...at, routine, model, ...spent }, TOKENS);
        put('usage_models', { ...at, model, ...spent }, TOKENS);
      }
    },
  },
  'a Monday morning': { now: MONDAY },
  'names hidden': {
    hidden: true,
    make: (db) => db.run('UPDATE workspaces SET names_hidden_at = ?', new Date().toISOString()),
  },
  'one person alone': {
    alone: true,
    make(db) {
      const me = db.get("SELECT id FROM users WHERE name LIKE 'sara%'").id;
      for (const t of tables(db, 'user_id')) db.run(`DELETE FROM ${t} WHERE user_id <> ?`, me);
    },
  },
};
/** A server with one of them, asked as one of its people, and what the app keeps of its answers. */
async function open(t, { make = () => {}, now = FRIDAY }) {
  mock.timers.setTime(now);
  const dbFile = path.join(tempDir(), 'company.db');
  await fillDemo(dbFile);
  const s = await startServer({ dbFile });
  t.after(s.close);
  const { db } = s.app;
  db.tx(() => make(db));
  const me = db.get("SELECT id FROM users WHERE name LIKE 'sara%'").id;
  db.run(
    "INSERT OR REPLACE INTO web_sessions (token_hash, user_id, expires_at) VALUES (?, ?, '2099-01-01')",
    ...[hashToken('t'), me],
  );
  const c = client(s.origin);
  const headers = { cookie: 'ai_session=t', 'x-claudeql-tz': String(-new Date(now).getTimezoneOffset()) };
  const api = async (p, body) => {
    const r = await (body ? c.post(p, body, headers) : c.get(p, headers));
    assert.equal(r.status, 200, `${p}: ${r.text.slice(0, 200)}`);
    return r.data;
  };
  setLastDay(day(0));
  t.after(() => (setLastDay(''), setFirstDay('')));
  return { api, me, store: createStore({ api, teams: () => [] }) };
}

// ---------- what each place says ----------

const text = (html) =>
  String(html)
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replaceAll(' ,', ',')
    .trim();
const usd = (s) => Number(String(s).replace(/[^\d.]/g, ''));
/** Draws a page into a stand-in for the browser and gives its HTML. */
async function drawn(draw) {
  const was = { document: globalThis.document, location: globalThis.location, localStorage: globalThis.localStorage };
  const el = () => {
    const x = { innerHTML: '', dataset: {}, querySelector: () => null, querySelectorAll: () => [] };
    return Object.assign(x, { contains: () => false, setAttribute() {}, ownerDocument: { createElement: () => el() } });
  };
  try {
    globalThis.document = { title: '', activeElement: null };
    globalThis.location = { hash: '' };
    globalThis.localStorage = { getItem: () => null, setItem() {} };
    const main = el();
    await draw(main, { api: async () => null, $: () => null, $$: () => [], people: () => [], chartBox: () => '' });
    return main.innerHTML;
  } finally {
    Object.assign(globalThis, was);
  }
}
/** The page of a thing: what stands under its name. */
async function pageOf(kind, name, o) {
  const html = await drawn((main, h) => explorePages(h).thingPage(main, kind, name, o));
  return text(html.match(/<div class="xi-sum">([\s\S]*?)<\/div>/)[1]);
}
/** The page of all routines: its sum, and how that moved. */
async function schedulesOf({ api, store }, period) {
  const html = await drawn((main, h) => {
    globalThis.location.hash = `#/routines?${periodQuery(period)}`;
    const more = { api, store, esc: String, ago: String, runsHref: () => '#', claudeLink: () => '#' };
    return routinePages({ ...h, ...more }).routinesPage(main);
  });
  return text(html.match(/<div class="lq-fig">([\s\S]*?)<\/div>/)[1]);
}
/** What the line under a sum comes to, in one form: "+$812", "−$54", or '' where it says no difference. */
function moveIn([ink, plain], sum) {
  if (/^[+−]\$/.test(ink) || ink === '') {
    if (ink) return ink;
    if (plain === 'none before') return `+${dollars(usd(sum))}`;
    if (/^was /.test(plain) && usd(sum) === 0) return `−${plain.slice(4)}`;
  }
  return '';
}
/** Whether a sentence begins with these words, whatever its first letter is. */
const begins = (sentence, words) => String(sentence).toLowerCase().startsWith(words.toLowerCase());
/** The difference that "Last week $28, was $53" comes to. */
const lastWeekIn = ([, plain]) => {
  const [now, was = 0] = plain.startsWith('Last week') ? plain.match(/\$[\d,.]+/g).map(usd) : [];
  return now == null ? '' : moveWords(now - was);
};
/** Every place says the same, or it is said which one does not. */
function same(what, places) {
  const all = Object.entries(places).filter(([, v]) => v !== undefined);
  const [first] = all;
  for (const x of all) assert.equal(x[1], first[1], `${what}: ${x[0]} against ${first[0]}`);
}

const storyAt = ({ world, weeks }, period) => ({
  world,
  weeks,
  ...(weekOf(period) ? { week: period } : { days: period }),
});
/** Every thing with a sum, in every place that says it, in one period. */
async function agree(where, { api, me, store }, period, { alone = false, hidden = false } = {}) {
  const map = await store.mapOf(period);
  const { world: w, weeks, graph: g } = map;
  const cost = w.totals.cost.now;
  const ctx = (o) => ({
    g,
    map,
    me,
    s: viewOf(w, { ...stateOf([], new URLSearchParams(), period), show: 'cost', days: period, ...o }).state,
  });
  const near = (a, b, why) => assert.ok(Math.abs(a - b) < 0.05, `${where}, ${why}: ${a} is not ${b}`);

  // ---------- the whole ----------
  const usage = g.byId.get('usage');
  const head = noteOf(usage, ctx({ at: 'home', all: false }));
  const cuts = await api(`/api/app/cuts?${periodQuery(period)}`);
  const today = answerOf(w, cuts, { price: 1, cut: [] });
  const picture = wordsOf(factsOf(map, { me }), { names: true, amounts: true });
  const people = w.byKind.person.map((t) => ({ t, ...splitOf(t) }));
  const team = together(people);
  same(`${where}, the sum`, {
    note: head.figure.text,
    graph: saysOf(usage).text,
    'price question': fmt(today.today, 'usd'),
    picture: picture.numbers.find((n) => /API prices/.test(n[1]))[0],
  });
  for (const kind of ['project', 'model'])
    near(
      w.byKind[kind].reduce((a, t) => a + (t.now || 0), 0),
      cost,
      `the ${kind}s add up`,
    );
  const routines = w.byKind.routine.reduce((a, t) => a + t.now, 0);
  if (hidden)
    // One finds oneself in the list of people and nobody else, and the sums are still of everybody.
    assert.deepEqual([w.byKind.person.map((t) => t.uid), team.own + team.runs < cost], [[me], true], where);
  else {
    near(team.own + team.runs, cost, 'own work and routines add up');
    near(routines, team.runs, 'the routines of the people are the routines');
    const said = text(splitList([], { total: team, label: 'People' }));
    assert.ok(said.includes(dollars(team.own)) && said.includes(dollars(team.runs)), `${where}: Team says ${said}`);
  }
  same(`${where}, the difference of the sum`, { note: head.line[0], graph: saysOf(usage).plus });
  assert.equal(/not a bill/.test(head.figure.aside), alone, `${where}: ${head.figure.aside}`);

  // ---------- all routines: their page, and their dot over all projects ----------
  let allRoutines = null;
  if (w.byKind.routine.length) {
    const all = story({ kind: 'group', of: 'routine' }, storyAt(map, period));
    same(`${where}, all routines`, {
      story: [fmt(routines, 'usd'), ...all.line].filter(Boolean).join(' '),
      page: await schedulesOf({ api, store }, period),
    });
    allRoutines = all.line;
  }

  // ---------- each thing, over all of them and in each project ----------
  /** Whether anything is known of the time before, of a week that is over or of days. */
  const compared = w.before !== null;
  /** What the note says of a thing, over all or in one project. */
  const noteAt = (kind, name, project) => {
    const node =
      (kind === 'project' ? g.byId.get(idOf.project(name)) : project && g.byId.get(idOf.thing(project, kind, name))) ||
      g.nodes.filter((n) => n.kind === kind && n.name === name).sort((a, b) => b.now - a.now)[0];
    return (
      node &&
      noteOf(node, ctx(kind === 'project' ? { at: 'project', project: name } : { at: 'thing', kind, name, project }))
    );
  };
  /** A cause against what the thing says of itself in the same place. line: that of the place that names it. */
  const holds = (at, n, project) => {
    const c = n.cause;
    if (!c) return;
    const it = noteAt(c.kind, c.full, project);
    const why = `${at}, because of ${c.label} ${c.first}`;
    if (/^[+−]/.test(c.first)) {
      const own = moveIn(it.line, it.figure.text) || lastWeekIn(it.line);
      if (!/^new on/.test(c.words)) same(why, { cause: c.first, 'the thing itself': own });
      if (/^[+−]/.test(n.line[0])) same(why, { cause: c.first[0], 'the sum': n.line[0][0] });
    } else if (/ a week, was /.test(c.first) && / a week$/.test(it.line[0]))
      same(why, { cause: c.first, 'the thing itself': it.line.join(', ') });
    // A project whose routine was cut in the days one compares does not read as a rise, nor as a fall when it runs more often since then.
    const shift = weeks.shifts.findLast((x) => x.kind === c.kind && x.name === c.full && x.day > w.before?.from);
    if (project && shift && / a week, was /.test(c.first) && /^[+−]/.test(n.line[0]))
      same(why, { cause: shift.now > shift.before ? '+' : '−', 'the project': n.line[0][0] });
    const since = evolutionIn({ world: w, weeks, project, period })(c.kind, c.full).since;
    // With nothing to compare it has its own sum, of the first days with how often it runs.
    if (/^\$[\d,.]+$/.test(c.first))
      same(why, { cause: c.first, 'the thing itself': dollars(Number(it.figure.text.replace(/[$,]/g, ''))) });
    if (c.kind === 'routine' && !compared && !since && !weekOf(period))
      same(`${why}, ${c.words}`, { cause: c.words, 'the thing itself': (it.own ?? '').toLowerCase() });
    if (since) {
      assert.ok(`${c.first}, ${c.words}`.includes(since), `${why}, ${c.words}: the list says ${since}`);
      assert.ok(begins(it.own, since), `${why}, ${c.words}: of itself ${it.own}`);
    }
  };
  holds(`${where}, Usage`, head, null);
  assert.equal(
    await pageOf('project', w.byKind.project[0].name, { days: period, world: w, weeks, me }).then((s) => s.length > 0),
    true,
  );
  let moves = 0;
  for (const kind of ['project', 'routine', 'skill'])
    for (const t of w.byKind[kind]) {
      const places = kind === 'project' ? [null] : [null, ...Object.keys(t.in).map((i) => w.projects[i])];
      for (const project of places) {
        const n = noteAt(kind, t.name, project);
        if (!n) continue;
        const at = `${where}, ${kind} ${t.name}${project ? ` in ${project}` : ''}`;
        const dot = g.byId.get(kind === 'project' ? idOf.project(t.name) : idOf.thing(project ?? '', kind, t.name));
        const now = project ? (t.in[w.index.get(project)]?.[0] ?? 0) : t.now;
        const tells = evolutionIn({ world: w, weeks, project, period })(kind, t.name);
        const row = text(
          thingTable([{ name: t.name, now, ran: true, ...tells, bars: null }], { kind }).match(
            /<tbody>([\s\S]*?)<\/tbody>/,
          )[1],
        );
        const [change = ''] = row.match(/(?<= )[+−]\$[\d,.]+$/) ?? [];
        const own = moveIn(n.line, n.figure.text);
        if (now > 0)
          same(`${at}, the sum`, {
            note: n.figure.text,
            graph: dot && saysOf(dot).text,
            list: row.includes(` ${n.figure.text}`) ? n.figure.text : row,
          });
        // A list and a dot say only what really moved. What they say, the thing says too, with the same figure.
        if (dot)
          same(`${at}, how it moved`, { list: change, graph: saysOf(dot).plus === 'new' ? change : saysOf(dot).plus });
        if (change)
          same(`${at}, how it moved`, {
            note: own || n.own?.match(/^New/)?.[0] || n.line.join(' '),
            list: /^New/.test(n.own ?? '') ? 'New' : change,
          });
        if (change) moves += 1;
        if (tells.since) assert.ok(begins(n.own, tells.since), `${at}: ${n.own} / ${tells.since}`);
        // How often a routine runs, without a day, or that it ran away this week, stands only where nothing is known of the time before.
        const rhythm =
          kind === 'routine' && !compared && /^(Every|Once|\d+ times|Ran [\d,]+ times) [a-z\d ,]+$/.test(n.own ?? '');
        if (rhythm) assert.ok(!n.own.includes('since'), `${at}: ${n.own}`);
        else
          assert.ok(kind === 'project' || Boolean(tells.since) === Boolean(n.own), `${at}: ${n.own} / ${tells.since}`);
        if (!(now > 0)) continue;
        holds(at, n, kind === 'project' ? t.name : project);
        if (kind === 'project' || (kind === 'routine' && !project)) {
          const page = await pageOf(kind, t.name, { days: period, world: w, weeks, me, project });
          const cause = n.cause ? [n.cause.label, [n.cause.first, n.cause.words].filter(Boolean).join(', ')] : [];
          const lines = [n.figure.text, ...n.line, n.own, ...cause].filter(Boolean).join(' ');
          assert.ok(page.startsWith(lines), `${at}: the page says ${page}, the note ${lines}`);
        }
      }
    }

  // ---------- what one could cut ----------
  for (const l of today.lines) {
    const t = w.byKind[l.kind]?.find((x) => x.name === l.name);
    if (!t || l.why.of === 'since') continue; // of what was cut already it says what it costs since
    same(`${where}, the price question, ${l.name}`, { line: fmt(l.usd, 'usd'), sum: fmt(t.now, 'usd') });
    const { since } = evolutionIn({ world: w, weeks, period })(l.kind, l.name);
    if (since && l.often) assert.ok(since.startsWith(l.often), `${where}: ${l.name} runs ${l.often}, ${since}`);
  }
  const advice = weekOf(period) ? [] : doNext(w, cuts, { days: period, weeks }); // of a week nothing is asked
  const cutting = advice.filter((x) => x.cut);
  // Of what runs away it says what happened, and promises nothing.
  for (const x of advice.filter((x) => !x.cut)) {
    const [, n, was] = /^\S+ ran ([\d,]+) times.*, was ([\d,]+)$/.exec(x.fact).map(usd);
    const { since, delta } = evolutionIn({ world: w, weeks, period })(x.kind, x.name);
    assert.ok(n >= 3 * was && !since && delta > 0, `${where}: ${x.fact} runs away`);
    assert.match(x.win, /^\$[\d,.]+, was \$[\d,.]+$/, where);
  }
  const saved = cutting.map(
    (_, i) => answerOf(w, cuts, { price: 1, cut: cutting.slice(0, i + 1).map((x) => x.cut) }).now,
  );
  for (const [i, next] of cutting.entries()) {
    // Each after the ones above it: no dollar goes twice. All of them together are the sum of the price question, which is written in whole dollars.
    const wins = saved[i] - (saved[i - 1] ?? 0);
    assert.ok(
      i ? Math.abs(next.sum - wins) <= 1 : dollars(next.sum) === dollars(wins),
      `${where}, ${next.fact}: ${next.win}, and the price question ${wins}`,
    );
    assert.ok(next.win.includes(` ${dollars(next.sum)}`), next.win);
    const { since } = evolutionIn({ world: w, weeks, period })(next.kind, next.name);
    assert.ok(next.sum >= Math.min(cost / 10, (100 * period) / 30), `${where}: ${next.win} for ${cost}`);
    assert.ok(next.sum >= 5, `${where}: ${next.win}`);
    if (since) assert.equal(next.fact, `${next.name} runs ${since.replace(/ since .*/, '')}`, where);
  }

  // ---------- the picture ----------
  let daily = null;
  const [, name, times] = picture.line[0]?.match(/^(\S+) ran ([\d,]+) times\.$/) ?? [];
  if (name) {
    const node = g.nodes.find((n) => n.kind === 'routine' && n.name === name);
    const look = ctx({ at: 'thing', kind: 'routine', name, project: null });
    const facts = noteOf(node, look).lists.flatMap((l) => l.rows);
    same(`${where}, how often ${name} ran`, { picture: times, note: facts.find((r) => r.label === 'Runs').text });
    const more = await moreOf(node, look, api);
    const once = more?.facts?.find((r) => r.label === 'Once a day instead');
    // It is of the last 30 days, whatever period one looks at, and leads to the price question of those.
    const [{ world: month }, now] = await Promise.all([store.mapOf(30), api('/api/app/cuts?days=30')]);
    const { lines } = answerOf(month, now, { price: 1, cut: [] });
    const line = lines.find((l) => l.kind === 'routine' && l.name === name);
    daily = once?.text ?? null;
    if (once) {
      same(`${where}, once a day`, { note: daily, 'price question': `about ${dollars(line.daily)} a month` });
      assert.match(once.href, /days=30&price=1/);
    }
  }
  const [, on, now] = picture.line[1]?.match(/^Since (.*) it runs (.*)\.$/) ?? [];
  if (on) {
    const { since } = evolutionIn({ world: w, weeks, period })('routine', picture.line[0].split(' ran ')[0]);
    assert.equal(since, `${now} since ${on}`, where);
  }
  return { head, moves, cause: head.cause, next: advice, picture, daily, routines: allRoutines };
}

for (const [name, company] of Object.entries(COMPANIES))
  test(`one thing, one figure, one word: ${name}`, async (t) => {
    const it = await open(t, company);
    const last = lastWeek();
    const periods = {
      '30 days': 30,
      'last week': last,
      'a pressed week': dayPlus(last, -7),
      'the week after its day': dayPlus(last, -14),
      'the week of its day': '2026-11-23',
      'this week': thisWeek(),
      '90 days': 90,
    };
    const seen = {};
    for (const [words, period] of Object.entries(periods))
      seen[words] = await agree(`${name}, ${words}`, it, period, company);
    // It is not silent everywhere, or there would be nothing to compare.
    assert.ok(seen['30 days'].head.cause, `${name} has a cause`);
    if (name !== 'the first day of a team') assert.ok(seen['the week of its day'].moves > 0, 'things that moved');
    assert.match(seen['this week'].head.line[1], /^this week so far$/);
    if (name === 'after a cut') {
      assert.match(seen['30 days'].cause.words, /^once a day since 11 Dec$/);
      for (const { next } of Object.values(seen))
        assert.ok(!next.some((x) => x.name === 'nightly-review'), 'what was cut is not advised again');
      assert.equal(seen['30 days'].picture.line[1], 'Since 11 Dec it runs once a day.');
      assert.equal(seen['30 days'].routines[0], '', 'the days before the cut make no plus');
    } else if (name === 'a runaway since yesterday')
      assert.match(
        seen['30 days'].next[0].fact,
        /^bump-deps ran \d+ times (this|last) week, was 1$/,
        'it burns now, so it is said first',
      );
    else if (!company.alone) assert.match(seen['30 days'].next[0].fact, /^nightly-review runs every hour$/);
    if (seen['30 days'].daily) assert.equal(seen['90 days'].daily, seen['30 days'].daily, 'once a day is one figure');
    assert.equal(weekOf(last), last);
  });

test('two places that disagree are found', () => {
  assert.throws(() => same('checkout', { note: '+$924', list: '+$812' }), /checkout: list against note/);
  assert.doesNotThrow(() => same('checkout', { note: '+$924', graph: undefined, list: '+$924' }));
  assert.deepEqual(
    [
      moveIn(['+$924', 'was $1,180'], '$2,104'),
      moveIn(['', 'none before'], '$18.20'),
      moveIn(['', 'was $28'], '$0'),
      moveIn(['', 'was $1,180'], '$1,541'),
      moveIn(['$12 a week', 'was $294'], '$651'),
      lastWeekIn(['', 'Last week $28, was $53']),
    ],
    ['+$924', '+$18', '−$28', '', '', '−$25'],
  );
  assert.ok(indexWorld({ things: [], projects: [], before: null, totals: {} }));
});
