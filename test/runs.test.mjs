// The runs pages: what they work out from the data, with no page under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  costWords,
  clock,
  runTime,
  parseRunQuery,
  runQuery,
  runsHref,
  runHref,
  skillHref,
  sumCounts,
  modelRows,
  wallMinutes,
  share,
  qlName,
  runsPages,
} from '../web/runs.mjs';
import { lastWeek } from '../web/period.mjs';
import { workspace, client } from './helpers.mjs';

test("a run shows its start in the reader's time: 17 Dec 14:21", () => {
  const at = new Date(2026, 11, 17, 14, 21, 40).toISOString();
  assert.equal(runTime(at), '17 Dec 14:21');
  assert.equal(clock(at), '14:21');
  assert.equal(runTime(new Date(2026, 0, 5, 9, 3).toISOString()), '5 Jan 09:03');
  assert.deepEqual([runTime('yesterday'), clock('never')], ['', '']);
  assert.equal(runTime(undefined), '');
});

test('the filters of the runs page live in the address', () => {
  assert.deepEqual(parseRunQuery('#/runs?skill=ship-change-v2&days=7'), {
    skill: 'ship-change-v2',
    project: '',
    person: '',
    routine: '',
    q: '',
    sort: '',
    days: 7,
  });
  const none = { skill: '', project: '', person: '', routine: '', q: '', sort: '', days: 30 };
  assert.deepEqual(parseRunQuery('#/runs'), none);
  assert.deepEqual(parseRunQuery('#/runs?sort=cost'), { ...none, sort: 'cost' });
  assert.deepEqual(parseRunQuery('#/runs?sort=name'), none, 'only what the list can be sorted by');
  assert.equal(runsHref({ skill: 'deploy', sort: 'cost', days: 30 }), '#/sessions?skill=deploy&sort=cost');
  assert.deepEqual(parseRunQuery('#/skill/team%3Adeploy?days=90').days, 90);
  for (const bad of ['0', '-3', '2.5', 'week', '900']) assert.equal(parseRunQuery(`#/runs?days=${bad}`).days, 30);
  assert.equal(parseRunQuery('#/runs?skill=-&week=2026-11-18').days, '2026-11-16', 'a week, by its Monday');
  assert.equal(parseRunQuery('#/runs?week=last').days, lastWeek());
  assert.equal(runsHref({ skill: 'deploy', days: '2026-11-16' }), '#/sessions?skill=deploy&week=2026-11-16');
  assert.equal(parseRunQuery('#/runs?skill=-&q=%20my%20app%20').q, 'my app');
  assert.equal(
    runQuery({ skill: 'deploy', project: '', person: 'usr_1', q: 'a b', days: 30 }),
    'skill=deploy&person=usr_1&q=a+b',
  );
  assert.equal(runsHref(), '#/sessions');
  assert.equal(runsHref({ skill: 'ship-change-v2', days: 7 }), '#/sessions?skill=ship-change-v2&days=7');
  assert.equal(runsHref({ skill: '-', days: 30 }), '#/sessions?skill=-');
  assert.deepEqual(parseRunQuery(runsHref({ skill: 'a&b=c', project: 'my app', q: '50%', days: 90 })), {
    skill: 'a&b=c',
    project: 'my app',
    person: '',
    routine: '',
    q: '50%',
    sort: '',
    days: 90,
  });
  assert.equal(runHref('s2:0'), '#/run/s2%3A0');
  assert.equal(skillHref('team:deploy'), '#/home/skill/team%3Adeploy');
  assert.equal(skillHref('a/b?c', 7), '#/home/skill/a%2Fb%3Fc?days=7');
  assert.equal(skillHref('deploy', 30), '#/home/skill/deploy');
  assert.equal(
    skillHref('deploy', 7, { project: 'checkout', person: 'u1' }),
    '#/home/skill/deploy?in=checkout&who=u1&days=7',
  );
});

test('steps and servers add up over runs; models come with their tokens', () => {
  const runs = [
    { steps: { tidy: 2, review: 1 }, mcps: { linear: 1 } },
    { steps: { review: 4, '': 3, lint: 0 }, mcps: {} },
    { steps: null },
    {},
  ];
  assert.deepEqual(sumCounts(runs), [
    ['review', 5],
    ['tidy', 2],
  ]);
  assert.deepEqual(sumCounts(runs, 'mcps'), [['linear', 1]]);
  assert.deepEqual(sumCounts([{ steps: { b: 1, a: 1 } }]), [
    ['a', 1],
    ['b', 1],
  ]);
  assert.deepEqual(sumCounts([]), []);
  assert.deepEqual(
    modelRows({
      'claude-opus-5-5': { in: 1, out: 150000, cr: 2, cw: 3 },
      'claude-haiku-5-5': { in: 0, out: 2000000, cr: 0, cw: 0 },
      odd: null,
    }),
    [
      { model: 'claude-haiku-5-5', in: 0, out: 2000000, cr: 0, cw: 0, tokens: 2000000 },
      { model: 'claude-opus-5-5', in: 1, out: 150000, cr: 2, cw: 3, tokens: 150006 },
      { model: 'odd', in: 0, out: 0, cr: 0, cw: 0, tokens: 0 },
    ],
  );
  assert.deepEqual(modelRows(null), []);
});

test('wall time, the share of sub-agents, a name in a query', () => {
  assert.equal(wallMinutes('2026-12-17T14:00:00Z', '2026-12-17T15:31:20Z'), 91);
  assert.deepEqual(
    [
      wallMinutes('2026-12-17T14:00:00Z', '2026-12-17T14:00:00Z'),
      wallMinutes('2026-12-17T14:00:00Z', '2026-12-17T13:00:00Z'),
      wallMinutes('x', null),
    ],
    [0, null, null],
  );
  assert.deepEqual(
    [share(700, 2000), share(0, 10), share(undefined, 10), share(5, 0), share(1, 3)],
    [35, 0, 0, null, 33],
  );
  assert.equal(qlName('my "odd\\" skill'), 'my odd skill');
});

test("the pages are made from the app's helpers, and nothing runs until one opens", () => {
  const pages = runsPages({});
  assert.deepEqual(Object.keys(pages), ['runsPage', 'runPage']);
});

// The pages themselves, drawn from a real server into a stand-in for the page: enough to read the HTML they make.
test('the pages draw what the server sends: the log with its links, and one run', async () => {
  const { srv, web, send } = await workspace();
  const was = { document: globalThis.document, location: globalThis.location, history: globalThis.history };
  try {
    const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
    const opus = (out) => ({ 'claude-opus-5-5': { in: 0, out, cr: 0, cw: 0 } });
    const base = {
      project: 'app',
      minutes: 0,
      turns: 0,
      tool_calls: 0,
      edits: 0,
      commands: 0,
      errors: 0,
      interrupts: 0,
      subagents: 0,
      compactions: 0,
      sub_tokens: 0,
      steps: {},
      mcps: {},
      routine: null,
    };
    const runs = [
      {
        ...base,
        id: 's1:0',
        session: 's1',
        skill: 'team:deploy',
        start: ago(300),
        end: ago(200),
        minutes: 30,
        turns: 3,
        tool_calls: 12,
        errors: 2,
        subagents: 1,
        interrupts: 1,
        compactions: 1,
        sub_tokens: 50000,
        models: opus(200000),
        steps: { tidy: 2, '<b>': 1 },
        mcps: { linear: 3 },
      },
      {
        ...base,
        id: 's2:0',
        session: 's2',
        skill: null,
        project: 'si<te',
        start: ago(100),
        end: ago(90),
        minutes: 4,
        turns: 1,
        models: opus(50000),
      },
      {
        ...base,
        id: 's3:0',
        session: 's3',
        skill: 'team:deploy',
        start: ago(10 * 1440),
        end: ago(10 * 1440 - 5),
        minutes: 5,
        turns: 4,
        models: opus(100000),
        steps: { tidy: 1 },
      },
    ];
    for (const r of runs) r.day = r.start.slice(0, 10);
    assert.equal((await send({ machine: 'm', from: ago(0).slice(0, 10), rows: [], runs })).data.runs, 3);
    const me = (await web.get('/api/app/me')).data;

    // A stand-in page: it keeps the HTML, and hands back buttons that can be clicked.
    const page = () => {
      const els = new Map();
      return {
        innerHTML: '',
        isConnected: true,
        dataset: {},
        value: '',
        parentElement: { remove() {} },
        insertAdjacentHTML() {},
        querySelectorAll: () => [],
        els,
        get: (sel) => {
          if (!els.has(sel)) els.set(sel, page());
          return els.get(sel);
        },
      };
    };
    /** The path of a page's header: where each step leads, and the name at its end. */
    const pathOf = (html) => [
      [...html.matchAll(/<li><a href="([^"]+)" title="[^"]*">([^<]*)</g)].map((m) => m.slice(1)),
      html.match(/<h1[^>]*>([^<]*)</)[1],
    ];
    let charts = [];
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
      avatar: () => '',
      fmtUsd: (v) => (v == null ? '–' : `$${v.toFixed(2)}`),
      fmtBig: (v) => String(v),
      hoursWords: (m) => `${m} min`,
      stat: (label, value, sub = '') => `<stat>${label}|${value}|${sub}</stat>`,
      claudeLink: (t) => `claude://code/new?q=${encodeURIComponent(t)}`,
      chartBox: (spec) => {
        charts.push(spec);
        return '<chart>';
      },
      mountCharts: () => {},
      dateLabel: (iso) => iso.slice(5, 10),
      toast: (m) => {
        throw new Error(m);
      },
      people: () => me.people,
      projects: () => me.projects,
    };
    const open = async (name, hash, arg) => {
      globalThis.document = { title: '' };
      globalThis.location = { hash };
      const main = page();
      charts = [];
      await runsPages(h)[name](main, arg);
      return main;
    };
    // The figures of the KPI tiles: [label, value].
    const tiles = (html) =>
      [
        ...html.matchAll(/<span class="kpi-label">(.*?)<\/span>[\s\S]*?<span class="kpi-v num"[^>]*>(.*?)<\/span>/g),
      ].map((m) => [m[1], m[2].replace(/<[^>]+>/g, '')]);
    const text = (html) =>
      html
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const rowsOf = (html) => [...html.matchAll(/<tr data-href="([^"]+)"/g)].map((m) => m[1]);

    // Sessions: how many and one line in the header, two figures against the period before under it, then the log, newest first and by day.
    let main = await open('runsPage', '#/runs');
    let log = main.get('#rn-log').innerHTML;
    let top = main.get('#rn-top').innerHTML;
    assert.deepEqual(rowsOf(log), ['#/run/s2%3A0', '#/run/s1%3A0', '#/run/s3%3A0']);
    assert.match(
      text(main.innerHTML),
      /^Usage Sessions .* 3 sessions .*2 failed calls (?!, was)/,
      'the line says only what the figures do not',
    );
    assert.equal(main.innerHTML.match(/<h1/g).length, 1);
    assert.match(text(top), /^Cost Sessions each day Cost \$7\.00 Typical session \$2\.00 Skill Cost deploy /);
    assert.ok(!/was|%/.test(text(top)), 'nothing is known of the 30 days before: nothing is said of them');
    assert.equal(main.ask.about, 'these sessions');
    assert.deepEqual(
      main.ask.suggestions.map((x) => [x.text, x.prompt.startsWith('/claudeql:')]),
      [['Find savings', true]],
      'the Claude line offers the one action, and a call that failed is no reason for it',
    );
    assert.match(text(log), /^When Who What Active Cost Failed /);
    assert.equal(
      [...log.matchAll(/(\d+) sessions? · /g)].reduce((a, m) => a + Number(m[1]), 0),
      3,
      'every day says its sessions, and they add up',
    );
    assert.match(log, new RegExp(`href="#/person/${me.user.id}"`));
    assert.match(
      log,
      /<a class="rn-skill" href="#\/home\/skill\/team%3Adeploy"><span title="team:deploy">deploy<\/span><\/a>/,
    );
    assert.match(log, /<div class="rn-what-l"><span class="rn-proj" title="si&#60;te">/, 'no skill: the project alone');
    assert.match(
      log,
      /rn-cost" title="[^"]*"><span class="num">\$4\.00<\/span><\/td>/,
      'the cost, and no bar beside it',
    );
    assert.deepEqual(
      [...log.matchAll(/rn-fail">(.*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, '')),
      ['', '2', ''],
      'where nothing failed nothing is written',
    );
    assert.ok(log.includes('si&#60;te') && !log.includes('si<te'), 'names are escaped');
    assert.ok(!log.includes('data-more'));
    assert.match(top, /aria-label="Cost by skill"/);
    assert.match(top, /href="#\/sessions\?skill=team%3Adeploy"/, 'a skill of the list filters the log');
    assert.match(
      main.innerHTML,
      /data-fb-v="-" tabindex="-1"><span class="fb-opt-t">No skill<\/span><\/button><button type="button" role="menuitemradio" class="fb-opt" aria-checked="false" data-fb-v="team:deploy"/,
    );
    assert.match(
      main.innerHTML,
      /<button type="button" role="menuitemradio" class="fb-opt on" aria-checked="true" data-fb-v="30" data-days="30"/,
    );
    assert.deepEqual(
      charts.map((c) => [c.series[0].name, c.bars, c.times.length, c.before, c.partial]),
      [['Cost', true, 30, undefined, [29]]],
      'cost per day, no line of the 30 days before, and today is not over',
    );
    const day = (n) => charts[0].series[0].values[29 - n];
    assert.deepEqual([day(29), day(11), day(9)], [null, null, 0], 'before the first day known there is no $0');
    assert.equal(day(10), 2);
    assert.deepEqual(pathOf(main.innerHTML), [[['#/home/usage', 'Usage']], 'Sessions']);

    // Filters come from the address and show as set filters of the bar, with a link to the skill; the period before follows them.
    main = await open('runsPage', '#/runs?skill=team%3Adeploy&days=90');
    log = main.get('#rn-log').innerHTML;
    top = main.get('#rn-top').innerHTML;
    assert.deepEqual(rowsOf(log), ['#/run/s1%3A0', '#/run/s3%3A0'], 'not s2, which has no skill');
    assert.match(log, /href="#\/home\/skill\/team%3Adeploy\?days=90"/);
    assert.match(
      main.innerHTML,
      /<div class="fb set" data-fb="skill" data-fb-def=""><button type="button" class="fb-btn" aria-haspopup="menu" aria-expanded="false" aria-label="Skill: team:deploy">/,
    );
    assert.match(main.innerHTML, /data-fb-clear>Clear<\/button>/);
    assert.match(main.innerHTML, /<a class="link" href="#\/home\/skill\/team%3Adeploy\?days=90">team:deploy page/);
    assert.ok(!/Cost: /.test(text(main.innerHTML)), 'the line does not say the Cost figure again');
    assert.ok(!top.includes('Cost by skill'), 'one skill: no list of skills');
    assert.deepEqual(
      charts.map((c) => [c.bars, c.times.length]),
      [[true, 90]],
    );
    main = await open('runsPage', '#/runs?skill=-&q=nothing');
    assert.match(text(main.get('#rn-log').innerHTML), /^Nothing matches these filters in the last 30 days/);
    assert.equal(main.get('#rn-top').innerHTML, '');
    assert.match(main.innerHTML, /id="rn-q"[^>]* value="nothing"/);

    // More runs than a page: the button asks for the runs before the last one shown.
    const many = Array.from({ length: 101 }, (_, i) => ({
      ...base,
      id: `m${i}:0`,
      session: `m${i}`,
      skill: 'bulk',
      day: ago(2000 + i).slice(0, 10),
      start: ago(2000 + i),
      end: ago(2000 + i),
      models: opus(1),
    }));
    assert.equal((await send({ machine: 'm', from: ago(0).slice(0, 10), rows: [], runs: many })).data.runs, 101);
    main = await open('runsPage', '#/runs?skill=bulk');
    const box = main.get('#rn-log');
    assert.equal(box.innerHTML.match(/<tr data-href/g).length, 30, 'the first 30 rows, the rest one click away');
    assert.match(box.innerHTML, /data-more>Show more <span class="faint num">· 30 of 101 sessions/);
    const body = box.get('tbody');
    const more = box.get('[data-more]');
    let gone = false;
    more.parentElement = {
      remove: () => {
        gone = true;
      },
    };
    // The page wired the button it was handed when it drew: twice from the rows it has, then it asks for the page after.
    assert.equal(typeof more.onclick, 'function');
    await more.onclick();
    assert.equal(body.innerHTML.match(/<tr data-href/g).length, 80);
    await more.onclick();
    assert.deepEqual([body.innerHTML.match(/<tr data-href/g).length, gone], [100, false]);
    await more.onclick();
    assert.deepEqual(
      [body.innerHTML.match(/<tr data-href/g).length, rowsOf(body.innerHTML).at(-1), gone],
      [101, '#/run/m100%3A0', true],
    );

    // Sorted by a press on a head, the dearest first: one list, each row with its day, asked for again when it grows.
    assert.match(
      main.innerHTML + box.innerHTML,
      /<th class="r"><a class="rt-sort" href="#\/sessions\?skill=bulk&#38;sort=cost">Cost<\/a><\/th>/,
    );
    main = await open('runsPage', '#/runs?sort=cost');
    const sorted = main.get('#rn-log');
    assert.deepEqual(rowsOf(sorted.innerHTML).slice(0, 3), ['#/run/s1%3A0', '#/run/s3%3A0', '#/run/s2%3A0']);
    assert.ok(!sorted.innerHTML.includes('rn-day'), 'no days between the rows');
    assert.ok(sorted.innerHTML.includes(`>${runTime(runs[0].start)}</a>`), 'the row says its day itself');
    assert.match(sorted.innerHTML, /<th class="r" aria-sort="descending"><a class="rt-sort"[^>]*>Cost</);
    assert.match(sorted.innerHTML, /<a class="rt-sort" href="#\/sessions">When</, 'back to the newest first');
    const grow = sorted.get('[data-more]');
    grow.parentElement = { remove() {} };
    for (let i = 0; i < 3; i += 1) await grow.onclick();
    const all = rowsOf(sorted.get('tbody').innerHTML);
    assert.deepEqual([all.length, new Set(all).size], [104, 104], 'every session once');

    // A model without a price costs an unknown sum, not nothing.
    assert.equal(costWords({ cost: 0, tokens: 1200 }), 'no price');
    assert.equal(costWords({ cost: 0, tokens: 0 }), '$0.00');
    assert.equal(costWords({ cost: 4, tokens: 1200 }), '$4.00');

    // One session: its cost in the header, three figures, what it used, and no turns when none was reported.
    main = await open('runPage', '#/run/s1%3A0', 's1:0');
    assert.deepEqual(tiles(main.innerHTML), [
      ['Active time', '30 min'],
      ['Tokens', '200K'],
      ['Failed calls', '2'],
    ]);
    assert.match(main.innerHTML, /<b class="lq-num num" title="[^"]*">\$4\.00<\/b>/);
    assert.ok(!main.innerHTML.includes('This session cost'), 'no sentence that repeats the tiles');
    assert.match(text(main.innerHTML), /3 prompts · 25% by sub-agents .*1 interrupt · 1 compaction/);
    assert.match(
      text(main.innerHTML),
      /Models opus-5-5 200K Skills used inside tidy 2 &#60;b&#62; 1 MCP servers linear 3$/,
    );
    assert.ok(!main.innerHTML.includes('Turns'));
    assert.deepEqual(pathOf(main.innerHTML), [
      [
        ['#/home/usage', 'Usage'],
        ['#/sessions', 'Sessions'],
      ],
      'deploy',
    ]);
    assert.match(
      main.innerHTML,
      /<a href="#\/home\/skill\/team%3Adeploy" title="The skill's page">team:deploy<\/a>/,
      'the line under the figure leads to its skill',
    );
    assert.equal(globalThis.document.title, `deploy · ${runTime(runs[0].start)} · ClaudeQL`);
    main = await open('runPage', '#/run/s2%3A0', 's2:0');
    assert.deepEqual(
      [
        pathOf(main.innerHTML)[1],
        main.innerHTML.includes('<a href="#/sessions?project=si%3Cte"'),
        tiles(main.innerHTML)[1],
      ],
      ['si&lt;te', true, ['Tokens', '50K']],
    );
    await assert.rejects(open('runPage', '#/run/nope', 'nope'), /Run not found/);

    assert.equal((await client(srv.origin).get('/runs.mjs')).status, 200);
  } finally {
    Object.assign(globalThis, was);
    await srv.close();
  }
});

test('a run with turns shows them as a timeline: time, figures, skills and what the agent answered', async () => {
  const was = { document: globalThis.document, location: globalThis.location };
  try {
    globalThis.document = { title: '' };
    globalThis.location = { hash: '#/run/s2%3A0' };
    const at = new Date(2026, 11, 17, 14, 21).toISOString();
    const run = {
      id: 's2:0',
      session: 's2',
      person: { id: 'usr_1', name: 'Adam' },
      project: 'site',
      skill: null,
      routine: 'Nightly',
      start: at,
      end: at,
      minutes: 3,
      turns: 1,
      tool_calls: 3,
      edits: 1,
      commands: 0,
      errors: 0,
      interrupts: 0,
      subagents: 0,
      compactions: 0,
      tokens: 900,
      sub_tokens: 0,
      cost: 0.02,
      models: {},
      steps: {},
      mcps: {},
      tasks: [
        {
          id: 's2:1',
          at,
          minutes: 3,
          tokens: 900,
          cost: 0.02,
          tool_calls: 3,
          edits: 1,
          commands: 0,
          errors: 1,
          retries: 0,
          interrupts: 0,
          skills: ['tidy'],
          mcps: [],
          answers: [
            {
              question: 'Did the tests pass?',
              kind: 'yes_no',
              answer: 'no',
              reason: 'They failed <twice>',
              theme_label: null,
            },
            { question: 'What was missing?', kind: 'text', answer: 'The <runbook>', theme_label: 'Missing docs' },
          ],
        },
      ],
    };
    const main = { innerHTML: '' };
    const esc = (v) => String(v ?? '').replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
    await runsPages({
      api: async () => run,
      esc,
      $: () => null,
      $$: () => [],
      icon: () => '',
      avatar: () => '',
      fmtUsd: (v) => `$${v.toFixed(2)}`,
      fmtBig: String,
      hoursWords: (m) => `${m} min`,
      stat: () => '',
      setCrumbs: () => {},
      claudeLink: String,
      chartBox: () => '',
      mountCharts: () => {},
      dateLabel: String,
      toast: () => {},
      people: () => [],
      projects: () => [],
    }).runPage(main, 's2:0');
    const text = main.innerHTML
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    assert.match(
      text,
      /Turns 14:21 \$0\.02 3 min active 3 tool calls 1 failed call tidy Did the tests pass\? No They failed &#60;twice&#62; What was missing\? The &#60;runbook&#62; Missing docs$/,
    );
    assert.match(text, /^Usage Sessions site \$0\.02 .*14:21 – 14:21 · Adam · site · Nightly Active time/);
    assert.ok(!/Models|MCP servers|None/.test(text), 'nothing used: no empty blocks');
    assert.match(main.innerHTML, /<a class="cchip" href="#\/home\/skill\/tidy">tidy<\/a>/);
    assert.equal(globalThis.document.title, 'site · 17 Dec 14:21 · ClaudeQL');
  } finally {
    Object.assign(globalThis, was);
  }
});

test('the first page of runs carries the period before, both day by day, and the skills that moved', async () => {
  const { srv, web, send } = await workspace();
  try {
    const ago = (days, min = 60) => new Date(Date.now() - days * 86400000 - min * 60000).toISOString();
    const base = {
      project: 'app',
      minutes: 5,
      turns: 1,
      tool_calls: 0,
      edits: 0,
      commands: 0,
      errors: 0,
      interrupts: 0,
      subagents: 0,
      compactions: 0,
      sub_tokens: 0,
      steps: {},
      mcps: {},
      routine: null,
      models: { 'claude-opus-5-5': { in: 0, out: 100000, cr: 0, cw: 0 } },
    };
    const run = (id, skill, at, errors = 0) => ({
      ...base,
      id: `${id}:0`,
      session: id,
      skill,
      start: at,
      end: at,
      day: at.slice(0, 10),
      errors,
    });
    // This week: two deploy runs and one with no skill. The week before: one deploy run and one review run, with a failed call.
    const runs = [
      run('a', 'deploy', ago(0)),
      run('b', 'deploy', ago(2)),
      run('c', null, ago(3)),
      run('d', 'deploy', ago(8)),
      run('e', 'review', ago(9), 1),
      run('f', 'old', ago(20)),
    ];
    assert.equal((await send({ machine: 'm', from: ago(0).slice(0, 10), rows: [], runs })).data.runs, 6);
    const d = (await web.get('/api/app/runs?days=7')).data;
    assert.deepEqual([d.summary.runs, d.before.runs, d.before.errors], [3, 2, 1]);
    assert.equal(d.summary.cost, 3 * d.runs[0].cost);
    assert.equal(d.before.cost, 2 * d.runs[0].cost);
    assert.equal(d.daily.days.length, 7, 'the seven days the page names, and no part of another');
    assert.deepEqual([d.summary.sessions, d.before.sessions, d.daily.sessions.reduce((a, b) => a + b, 0)], [3, 2, 3]);
    assert.equal(d.daily.days.at(-1), new Date().toISOString().slice(0, 10));
    assert.deepEqual([d.daily.runs.reduce((a, b) => a + b, 0), d.daily.beforeRuns.reduce((a, b) => a + b, 0)], [3, 2]);
    assert.equal(
      d.daily.runs.at(-1 - Math.round((Date.parse(d.daily.days.at(-1)) - Date.parse(ago(2).slice(0, 10))) / 86400000)),
      1,
      'a run counts on its day',
    );
    assert.deepEqual(
      d.bySkill.map((s) => [s.skill, s.runs, s.before.runs]),
      [
        ['deploy', 2, 1],
        ['-', 1, 0],
        ['review', 0, 1],
      ],
    );
    // A page after the first is only runs.
    const next = (await web.get(`/api/app/runs?days=7&before=${encodeURIComponent(ago(1))}`)).data;
    assert.deepEqual([next.before, next.daily, next.runs.length], [undefined, undefined, 2]);
    // The filters hold for the period before too.
    assert.deepEqual((await web.get('/api/app/runs?days=7&skill=review')).data.before.runs, 1);
  } finally {
    await srv.close();
  }
});

test('Sessions with no hook session says how many usage counted, and how to see each one', async () => {
  const was = { document: globalThis.document, location: globalThis.location };
  try {
    globalThis.document = { title: '' };
    globalThis.location = { hash: '#/sessions?days=30' };
    const main = { innerHTML: '', querySelectorAll: () => [] };
    const api = async (path, body) =>
      body?.ql === 'SHOW sessions BY project'
        ? {
            rows: [
              { project: 'a', sessions: 200 },
              { project: 'b', sessions: 3 },
            ],
          }
        : body
          ? { rows: [] }
          : { runs: [], total: 0, summary: { runs: 0 } };
    const esc = (v) => String(v ?? '');
    await runsPages({
      api,
      esc,
      $: () => null,
      $$: () => [],
      icon: () => '',
      setCrumbs: () => {},
      people: () => [],
      projects: () => [],
    }).runsPage(main);
    assert.match(main.innerHTML, /203 sessions counted from usage in the last 30 days/);
    assert.match(main.innerHTML, /<a class="btn primary" href="#\/settings\/machines">Connect<\/a>/);
    assert.equal(main.innerHTML.match(/<h1/g).length, 1);
  } finally {
    Object.assign(globalThis, was);
  }
});

test('a session is written in one way: what ran first, a routine as a skill, then where', async () => {
  const { latestHtml, whatRan } = await import('../web/runs.mjs');
  const run = { id: 'r1', project: 'checkout', cost: 1.95, minutes: 7, errors: 2 };
  assert.equal(whatRan({ ...run, routine: 'nightly-review', skill: 'team:review-pr' }), 'nightly-review');
  assert.equal(whatRan({ ...run, skill: 'team:review-pr' }), 'review-pr');
  assert.equal(whatRan(run), 'No skill');
  const plain = (html) =>
    html
      .replace(/<\/?(small|b)>/g, ' ')
      .replace(/<[^>]+>/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  const row = { r: run, what: '<x>', by: ['checkout', '', '7 min'] };
  assert.equal(plain(latestHtml('Latest', '', [row])), 'Latest&lt;x&gt; checkout, 7 min $1.95');
  assert.match(plain(latestHtml('Latest', '', [{ ...row, failed: true }])), /\$1\.95 2 failed calls$/);
});
