// What Home says about lists and things: the pure parts, then the sheet of one thing drawn from a real server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitRows,
  totalOf,
  countOf,
  listActions,
  kindOf,
  THING_KINDS,
  RANKED,
  qlName,
  explorePages,
} from '../web/explore.mjs';
import { indexWorld } from '../web/world.mjs';
import { latelyWords } from '../web/runs.mjs';
import { worldOf, weeksOf, firstMonth, firstWeeks, weekOf } from './small-story.mjs';
import { setLastDay } from '../web/period.mjs';
import { workspace } from './helpers.mjs';

test('split rows carry the period before, the ones that left included, and add up', () => {
  const data = {
    rows: [
      { skill: 'a', cost: 5 },
      { skill: 'b', cost: 1 },
    ],
    before: {
      rows: [
        { skill: 'a', cost: 2 },
        { skill: 'gone', cost: 3 },
      ],
    },
  };
  const rows = splitRows(data, 'skill', 'cost');
  assert.deepEqual(rows, [
    { key: 'a', now: 5, before: 2 },
    { key: 'b', now: 1, before: 0 },
    { key: 'gone', now: 0, before: 3 },
  ]);
  assert.deepEqual(totalOf(rows), { now: 6, before: 5 });
  assert.deepEqual(splitRows(null, 'skill', 'cost'), []);
  assert.equal(qlName('my "odd\\" skill'), 'my \\"odd\\\\\\" skill', 'the name stays whole: the line reads it back');
});

test('the count on a tab is the count of the rows with something in them', () => {
  const rows = splitRows(
    {
      rows: [
        { skill: 'a', cost: 5 },
        { skill: 'b', cost: 0 },
      ],
      before: { rows: [{ skill: 'gone', cost: 3 }] },
    },
    'skill',
    'cost',
  );
  assert.equal(countOf(rows), 1, 'a row with nothing now is not counted');
});

test('the last sessions say when they ran as one says it: today, yesterday, then the day', () => {
  const at = (d, h, m) => new Date(2026, 11, d, h, m);
  const now = at(25, 0, 5);
  assert.equal(latelyWords(at(25, 0, 1), now), 'today 00:01');
  assert.equal(latelyWords(at(24, 23, 58), now), 'yesterday 23:58', 'five minutes after midnight it is yesterday');
  assert.equal(latelyWords(at(23, 9, 30), now), '23 Dec 09:30');
  assert.equal(latelyWords('nothing', now), '');
});

test('what to do about a list: one question by its state, and a view, a review and a campaign behind More', () => {
  const rows = [
    { text: 'deploy', now: 90, before: 10 },
    { text: 'lint', now: 5, before: 5 },
  ];
  const a = listActions('skill', { now: 95, before: 15, days: 30, rows });
  assert.ok(a.act.label && a.act.prompt.startsWith('/claudeql:why'));
  assert.match(a.act.prompt, /deploy/);
  assert.match(a.board.prompt, /SHOW cost BY skill TOP 10/);
  assert.equal(a.viewHref, '#/vnew?ql=SHOW%20cost%20BY%20skill%20TOP%2010');
  assert.equal(a.campaignHref, '#/new?from=skill');
  assert.equal(listActions('skill', { rows: [] }).act, null, 'nothing used: nothing to ask');
  const one = listActions('model', { m: 'tokens', now: 5, before: 1, project: 'app', rows });
  assert.match(decodeURIComponent(one.viewHref), /SHOW tokens BY model WHERE project = "app" TOP 10/);
  assert.match(one.review.prompt, /in the project "app" by tokens/);
  assert.equal(listActions('person', { now: 5, before: 1, rows }).collect, null, 'people are not a campaign');
  assert.equal(listActions('theme', { rows }), null);
});

test('one default measure per kind: cost for projects, skills and models, calls for servers', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(RANKED).map(([k, L]) => [k, L.measures[0].id])), {
    projects: 'cost',
    skills: 'cost',
    servers: 'uses',
    models: 'cost',
    routines: 'cost',
  });
  assert.deepEqual(
    RANKED.models.measures.map((m) => m.id),
    ['cost', 'tokens'],
  );
  assert.deepEqual(Object.keys(THING_KINDS), ['skill', 'project', 'server', 'model', 'routine', 'person']);
  assert.equal(THING_KINDS.routine.measure, 'cost');
  for (const k of Object.keys(THING_KINDS).filter((x) => THING_KINDS[x].lens))
    assert.equal(
      THING_KINDS[k].measure,
      RANKED[THING_KINDS[k].lens].measures[0].id,
      `${k}: its sheet leads with what its list leads with`,
    );
  assert.equal(kindOf('model'), 'model');
  assert.equal(kindOf('nope'), 'skill');
  assert.deepEqual(Object.keys(explorePages({})), ['thingPage']);
});

// The pages themselves, drawn from a real server into a stand-in for the page: enough to read the HTML they make.
test('the sheet of one thing draws what the server sends, against the period before', async () => {
  const { srv, web, send } = await workspace();
  const was = { document: globalThis.document, location: globalThis.location, localStorage: globalThis.localStorage };
  try {
    const dayAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    const opus = (out) => ({ 'claude-opus-5-5': { in: 0, out, cr: 0, cw: 0 } });
    const row = (day, project, extra = {}) => ({
      day,
      project,
      sessions: 2,
      minutes: 30,
      tool_calls: 4,
      edits: 0,
      commands: 0,
      errors: 0,
      models: opus(100000),
      skills: { 'team:deploy': 2 },
      skill_models: { 'team:deploy': opus(50000) },
      mcps: { tracker: 3 },
      ...extra,
    });
    // This period: two projects; the period before (40 days ago): one, smaller.
    const sent = await send({
      machine: 'm',
      from: dayAgo(45),
      rows: [row(dayAgo(2), 'app'), row(dayAgo(3), 'si<te'), row(dayAgo(40), 'app', { models: opus(10000) })],
    });
    assert.equal(sent.status, 200);
    const me = (await web.get('/api/app/me')).data;

    const page = () => {
      const els = new Map();
      const el = {
        innerHTML: '',
        isConnected: true,
        dataset: {},
        insertAdjacentHTML() {},
        append() {},
        querySelectorAll: () => [],
        els,
        get: (sel) => {
          if (!els.has(sel)) els.set(sel, page());
          return els.get(sel);
        },
      };
      el.querySelector = (sel) => (sel.startsWith('.wb') ? null : el.get(sel));
      el.ownerDocument = { createElement: () => page() };
      return el;
    };
    const h = {
      api: async (path, body) => {
        const r = await (body === undefined ? web.get(path) : web.post(path, body));
        if (r.status !== 200) throw new Error(r.data.error);
        return r.data;
      },
      esc: (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
      $: (root, sel) => root.get(sel),
      $$: () => [],
      icon: () => '',
      claudeLink: (t) => `claude://code/new?q=${encodeURIComponent(t)}`,
      chartBox: () => '<chart>',
      mountCharts: () => {},
      toast: (m) => {
        throw new Error(m);
      },
      blank: (t, o = {}) => `<blank>${t}${o.action ?? ''}</blank>`,
      people: () => me.people,
    };
    const open = async (hash, fn) => {
      globalThis.document = { title: '' };
      globalThis.location = { hash };
      globalThis.localStorage = { getItem: () => null, setItem() {} };
      const main = page();
      await fn(explorePages(h), main);
      return main;
    };
    const text = (html) =>
      html
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    // The figures and the weeks come from Home, as the server answers them; the page asks for the rest.
    const world = indexWorld((await web.get('/api/app/world?days=30')).data);
    const weeks = (await web.get('/api/app/weeks')).data;
    const sheet = async (kind, name, opts = {}) =>
      (
        await open(`#/home/${kind}/${encodeURIComponent(name)}?days=30`, (p, m) =>
          p.thingPage(m, kind, name, { days: 30, world, weeks, ...opts }),
        )
      ).innerHTML;
    let html = await sheet('skill', 'team:deploy');
    assert.match(text(html), /^\$[\d.,]+ .*4 uses, \$[\d.,]+ each/, 'what it costs comes first, then how often');
    assert.match(html, /class="wb wb-page/, 'its weeks');
    assert.match(html, /href="#\/new\?ask=cost&(amp|#38);from=skill&(amp|#38);v=team%3Adeploy"[^>]*>Ask its agents</);
    assert.match(html, /href="#\/vnew\?ql=SHOW%20cost%20BY%20day%20WHERE%20skill%20%3D%20%22team%3Adeploy%22"/);
    assert.match(html, /href="claude:\/\/code\/new\?q=[^"]+"[^>]*>(<svg.*?<\/svg>)?Ask Claude why</);
    assert.match(html, /role="tab" id="xi-t-project"[^>]*>Projects/);
    assert.match(html, /role="tab" id="xi-t-model"[^>]*>Models/);
    assert.match(html, /si&#60;te/, 'names are escaped');
    assert.doesNotMatch(html, /si<te/);
    assert.match(html, /href="#\/home\/skill\/team%3Adeploy\?in=si%3Cte&(amp|#38);days=30"/, 'links encoded');
    assert.match(text(html), /Sessions show here once the ClaudeQL hook runs/);
    assert.doesNotMatch(html, /Latest sessions/, 'no session: no empty block');
    // The same skill inside one project: where it runs is known, and one step leads to all of them.
    html = await sheet('skill', 'team:deploy', { project: 'app' });
    assert.match(text(html), /^\$1\.00 .*2 uses, /);
    assert.doesNotMatch(html, /xi-t-project/);
    assert.match(html, /href="#\/home\/skill\/team%3Adeploy\?days=30"[^>]*>See it in every project/);

    // A project: what runs in it stays in it.
    html = await sheet('project', 'app');
    assert.match(html, /href="#\/home\/skill\/team%3Adeploy\?in=app&(amp|#38);days=30"/);
    assert.doesNotMatch(text(html), /Active time|per active hour|Most of the/);

    // One model, one server, one person: the same layout.
    html = await sheet('model', 'claude-opus-5-5');
    assert.match(html, /id="xi-t-person"[^>]*>People/);
    html = await sheet('server', 'tracker');
    assert.match(text(html), /^6 calls/);
    assert.match(html, /href="#\/new\?ask=cost&(amp|#38);from=mcp&(amp|#38);v=tracker"/);
    assert.match(html, /id="xi-t-person"[^>]*>People/);
    html = await sheet('person', me.people[0].id);
    assert.match(html, new RegExp(`href="#/person/${me.people[0].id}\\?days=30"[^>]*>Open their page`));
    assert.match(html, /id="xi-t-skill"/);
    assert.doesNotMatch(html, /Ask its agents/, 'a person is not a campaign');

    // What does not load is said so, never drawn as nothing; what Home knows stands.
    const broken = {
      ...h,
      api: async (path, b) => {
        if (path === '/api/app/query') throw new Error('down');
        return h.api(path, b);
      },
    };
    globalThis.location = { hash: '#/home/skill/a' };
    const half = page();
    await explorePages(broken).thingPage(half, 'skill', 'team:deploy', { days: 30, world, weeks });
    assert.match(half.innerHTML, /id="xi-p-model"[^>]*><p class="xi-none faint">This did not load/);
    await assert.rejects(
      explorePages(h).thingPage(page(), 'skill', 'nobody', { days: 30, world, weeks }),
      /did not load/,
    );
  } finally {
    Object.assign(globalThis, was);
    await srv.close();
  }
});

// The page over the made-up company of the story: what it says is what the note says.
test('the page of a thing says the sum, the change, the cause and the weeks as the story has them', async () => {
  const was = { document: globalThis.document, location: globalThis.location, localStorage: globalThis.localStorage };
  setLastDay('2026-12-25');
  try {
    globalThis.document = { title: '', activeElement: null };
    globalThis.location = { hash: '' };
    globalThis.localStorage = { getItem: () => null, setItem() {} };
    const el = () => {
      const x = {
        innerHTML: '',
        dataset: {},
        querySelector: () => null,
        querySelectorAll: () => [],
        contains: () => false,
        setAttribute() {},
      };
      x.ownerDocument = { createElement: () => el() };
      return x;
    };
    const pages = explorePages({
      api: async () => null,
      $: () => null,
      $$: () => [],
      people: () => [],
      chartBox: () => '',
    });
    const read = async (kind, name, o = {}) => {
      const main = el();
      await pages.thingPage(main, kind, name, { days: 30, world: indexWorld(worldOf()), weeks: weeksOf(), ...o });
      return main.innerHTML;
    };
    const text = (html) =>
      html
        .replace(/<svg[\s\S]*?<\/svg>/g, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const top = (html) => text(html.match(/<div class="xi-sum">([\s\S]*?)<\/div>/)[1]).replaceAll(' ,', ',');
    let html = await read('project', 'checkout');
    assert.equal(top(html), '$2,104 +$924 was $1,180 nightly-review +$812, every hour since 26 Nov');
    assert.deepEqual(
      [...html.matchAll(/role="tab" id="xi-t-(\w+)"/g)].map((m) => m[1]),
      ['routine', 'skill', 'server', 'model'],
      'always in this order',
    );
    assert.match(html, /wb-page[^"]*"/);
    assert.equal([...html.matchAll(/data-week=/g)].length || [...html.matchAll(/class="wb-c/g)].length, 9);
    // Of itself a routine says what the change came to in the days one looks at, as the day lies in them, and how often it ran.
    html = await read('routine', 'nightly-review');
    assert.equal(top(html), '$1,214 +$812 was $402 Every hour since 26 Nov, was 8 times a day 720 runs, $1.69 each');
    // On a week: the sum of that week, its bar marked, and the way back only for who came from the days.
    html = await read('project', 'checkout', {
      days: '2026-12-14',
      world: indexWorld(weekOf('2026-12-14', '2026-12-20', { from: '2026-12-07', to: '2026-12-13' })),
    });
    assert.match(html, /wb-page[^"]* on\b|wb [^"]*on[^"]*wb-page/);
    // The first month: nothing is compared, no change, no "was".
    html = await read('project', 'checkout', { world: indexWorld(firstMonth()), weeks: firstWeeks() });
    assert.doesNotMatch(top(html), /[+−]\$/);
    assert.doesNotMatch(html, /rt-h-change/);
    // While the weeks come their room is there; without them the page still stands.
    assert.match(await read('project', 'checkout', { weeks: 'wait' }), /wb-wait/);
    assert.doesNotMatch(await read('project', 'checkout', { weeks: null }), /class="wb /);
    // Through the failed calls one sees them, and no cause of a cost.
    const failing = worldOf();
    failing.things.find((t) => t.name === 'nightly-review').in[0][2] = 140;
    html = await read('project', 'checkout', {
      world: indexWorld(failing),
      first: 'failures',
      total: { text: '235 failed', now: 235, was: 'was 221' },
    });
    assert.equal(top(html), '235 failed was 221');
    assert.doesNotMatch(html, /wb-page|Each week|rt-h-change/);
    assert.match(text(html), /Routine Failed calls nightly-review 140/, 'the lists count what one came to see');
    assert.match(decodeURIComponent(html), /failed 235 tool calls/, 'and so does the question for Claude');
    assert.doesNotMatch(html, /title="\$2,104/, 'a count is not a cost');
  } finally {
    setLastDay('');
    Object.assign(globalThis, was);
  }
});
