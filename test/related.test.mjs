// A view shows the campaigns that belong to it: which ones, what the board route returns for each, and how the page and the agent read it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workspace, client, mcp, until } from './helpers.mjs';
import { namedIn, sameName, campaignsOfView } from '../server/related.mjs';
import { unitWords, ynCounts, measureWords, campaignCard, campaignsSection } from '../web/results.mjs';

test('a campaign belongs to a view when a slide names it, or when it watches what a line filters on', () => {
  assert.deepEqual(
    namedIn([
      'SHOW cost BY day WHERE skill = "deploy" AND project = "app"',
      'SHOW uses WHERE mcp = linear',
      'SHOW nonsense',
      null,
      'SHOW cost WHERE skill = "Deploy"',
    ]),
    [
      { f: 'skill', v: 'deploy' },
      { f: 'mcp', v: 'linear' },
    ],
  );
  assert.ok(
    sameName('skill', 'team:deploy', 'deploy') &&
      sameName('skill', 'deploy', 'team:deploy') &&
      sameName('skill', 'Deploy', 'deploy'),
  );
  assert.ok(!sameName('skill', 'deploy-all', 'deploy') && !sameName('skill', '', 'deploy'));
  assert.ok(
    sameName('skill', 'team:ship-change', 'ship*') &&
      sameName('mcp', 'Linear', 'lin*') &&
      !sameName('mcp', 'notion', 'lin*'),
  );
  assert.ok(sameName('routine', 'Nightly', 'nightly') && !sameName('mcp', 'team:linear', 'linear'));

  const camp = (id, ...conditions) => ({ id, items: [{ conditions: [] }, { conditions }] });
  const campaigns = [
    camp('c_skill', { f: 'skill', v: 'team:deploy' }),
    camp('c_any', { f: 'skill', v: '' }),
    camp('c_mcp', { f: 'errors', v: 1 }, { f: 'mcp', v: 'linear' }),
    camp('c_other', { f: 'skill', v: 'review' }),
    camp('c_named'),
    camp('c_routine', { f: 'routine', v: 'Nightly' }),
  ];
  const of = (board) => campaignsOfView(board, campaigns);
  assert.deepEqual(
    of({ blocks: [{ ql: 'SHOW cost BY day WHERE skill = "deploy"' }, { type: 'text', text: 'hi' }], brief: null }),
    ['c_skill'],
  );
  assert.deepEqual(of({ blocks: [{ ql: 'SHOW cost BY skill' }], brief: null }), [], 'a split names nothing');
  assert.deepEqual(
    of({ blocks: [{ ql: 'SHOW cost WHERE project = "deploy"' }], brief: null }),
    [],
    'a project is not a skill',
  );
  assert.deepEqual(
    of({
      blocks: [{ ql: 'SHOW uses WHERE mcp = "linear"' }],
      brief: {
        slides: [
          { title: 'a', campaign: 'c_named' },
          { title: 'b', ql: 'SHOW runs WHERE routine = "nightly"' },
          { title: 'c', campaign: 'c_gone' },
        ],
      },
    }),
    ['c_named', 'c_mcp', 'c_routine'],
    'the ones a slide names come first; one that is gone is left out',
  );
});

test('the words of a view: a unit after a count, a share in a list, the headline of a question and of a measure', () => {
  assert.deepEqual(
    [
      unitWords('errors', 181),
      unitWords('errors', 1),
      unitWords('tokens', 5),
      unitWords('cost', 3),
      unitWords('minutes', 3),
    ],
    ['failed calls', 'failed call', 'tokens', '', ''],
  );
  assert.deepEqual(
    [
      ynCounts({ yes: 0, no: 2, good: 'yes' }),
      ynCounts({ yes: 3, no: 1, good: 'no' }),
      ynCounts({ yes: 1, no: 1, good: 'no' }),
      ynCounts({ yes: 1, no: 1, good: 'yes' }),
    ],
    ['No 2 · Yes 0', 'Yes 3 · No 1', 'No 1 · Yes 1', 'Yes 1 · No 1'],
  );
  const fmt = (v, it) => (it.metric === 'minutes' ? `${v} min` : `${v / 1e6}M`);
  assert.equal(measureWords({ metric: 'tokens', n: 18, median: 12400000, p90: 31000000 }, fmt), '12.4M · 18 tasks');
  assert.equal(measureWords({ metric: 'interrupted', flag: true, n: 1, avg: 0.25 }, fmt), '25% · 1 task');
});

test('the board routes return the campaigns of a view with what each item collected; the page and the agent read the same', async () => {
  const { srv, web, auth, connection } = await workspace();
  const tool = mcp({ CLAUDEQL_URL: srv.origin, CLAUDEQL_TOKEN: auth.authorization.slice(7) });
  try {
    const skill = [{ f: 'skill', v: 'deploy' }];
    const camp = (
      await web.post('/api/app/campaigns', {
        name: 'Deploy skill',
        goal: 20,
        items: [
          { type: 'measure', metric: 'tokens', conditions: skill },
          { type: 'question', text: 'Did the deploy pass on the first try?', kind: 'yes_no', conditions: skill },
          { type: 'question', text: 'What did the deploy lack?', kind: 'text', conditions: skill },
        ],
      })
    ).data;
    const other = (
      await web.post('/api/app/campaigns', {
        name: 'Review skill',
        items: [{ type: 'measure', metric: 'tokens', conditions: [{ f: 'skill', v: 'review' }] }],
      })
    ).data;
    const quiet = (
      await web.post('/api/app/campaigns', {
        name: 'Linear server',
        items: [
          { type: 'question', text: 'Did linear answer?', kind: 'yes_no', conditions: [{ f: 'mcp', v: 'linear' }] },
        ],
      })
    ).data;
    const [tokens, yn, txt] = (await web.get(`/api/app/campaigns/${camp.id}`)).data.items;
    assert.deepEqual([tokens.type, yn.kind, txt.kind], ['measure', 'yes_no', 'text']);
    const run = async (n, tok) => {
      const last = Date.now();
      await until(() => Date.now() > last, 'the next millisecond');
      return (
        await fetch(
          `${srv.origin}/api/v1/questions?${new URLSearchParams({ project: 'api', edits: '1', commands: '1', skills: 'team:deploy', tokens: String(tok), task: `v${n}:1` })}`,
          { headers: auth },
        )
      ).json();
    };
    const answer = (n, answers) =>
      client(srv.origin).post(
        '/api/v1/answers',
        { task_id: `v${n}:1`, project: 'api', at: new Date(Date.now() - (9 - n) * 1000).toISOString(), answers },
        auth,
      );
    await run(1, 1000000);
    await run(2, 3000000);
    await run(3, 2000000);
    await answer(1, [
      { question_id: yn.id, answer: 'no', reason: 'The migration step failed twice' },
      { question_id: txt.id, answer: `A rollback step ${'x'.repeat(300)}`, theme: 'missing-docs' },
    ]);
    await answer(2, [
      { question_id: yn.id, answer: 'yes' },
      { question_id: txt.id, answer: 'none' },
    ]);
    await answer(3, [
      { question_id: yn.id, answer: 'no', reason: 'Health check timed out after 90 s' },
      { question_id: txt.id, answer: 'The staging URL', theme: 'missing-docs' },
    ]);

    const view = (
      await web.post('/api/app/boards', {
        name: 'Deploy',
        days: 7,
        blocks: [
          { type: 'number', title: 'Cost', ql: 'SHOW cost WHERE skill = "deploy"' },
          { type: 'bars', title: 'By person', ql: 'SHOW cost BY person' },
        ],
        brief: [{ title: 'The linear server is not watched yet', text: 'A campaign asks.', campaign: quiet.id }],
      })
    ).data;
    const b = (await web.get(`/api/app/boards/${view.id}`)).data;
    assert.deepEqual(
      b.campaigns.map((c) => c.name),
      ['Linear server', 'Deploy skill'],
      `${other.id} watches another skill`,
    );
    const [lina, dep] = b.campaigns;
    assert.deepEqual(
      [
        lina.id,
        lina.status.state,
        lina.status.collected,
        lina.items.map((x) => [x.kind, x.asked, x.answers, x.yes, x.no, x.reasons]),
      ],
      [quiet.id, 'waiting', 0, [['yes_no', 0, 0, 0, 0, []]]],
    );
    assert.deepEqual(
      [dep.id, dep.active, dep.url, dep.status.state, dep.status.collected, dep.status.goal, dep.status.answers],
      [camp.id, true, `${srv.origin}/#/c/${camp.id}`, 'collecting', 3, 20, 6],
    );
    assert.match(dep.status.line, /^Live since \d+ \w+ · 3 of 20 tasks/);
    assert.deepEqual(dep.items[0], {
      id: tokens.id,
      type: 'measure',
      metric: 'tokens',
      text: tokens.text,
      unit: tokens.unit,
      flag: false,
      n: 3,
      median: 2000000,
      p90: 3000000,
      avg: 2000000,
    });
    assert.deepEqual(dep.items[1], {
      id: yn.id,
      type: 'question',
      kind: 'yes_no',
      text: 'Did the deploy pass on the first try?',
      asked: dep.items[1].asked,
      answers: 3,
      good: 'yes',
      yes: 1,
      no: 2,
      reasons: [
        { answer: 'no', good: false, reason: 'Health check timed out after 90 s', at: dep.items[1].reasons[0].at },
        { answer: 'no', good: false, reason: 'The migration step failed twice', at: dep.items[1].reasons[1].at },
      ],
    });
    const t = dep.items[2];
    // Up to three questions go to a task, picked at random: how often each was asked is not fixed here, and can be zero.
    assert.ok(
      Number.isInteger(dep.items[1].asked) &&
        dep.items[1].asked >= 0 &&
        dep.items[1].asked <= 3 &&
        Number.isInteger(t.asked),
    );
    assert.deepEqual(
      [t.kind, t.answers, t.themes, t.latest.map((a) => [a.text.length, a.theme])],
      [
        'text',
        3,
        [
          { slug: 'missing-docs', label: 'Missing docs', count: 2 },
          { slug: 'none', label: t.themes[1].label, count: 1 },
        ],
        [
          [15, 'Missing docs'],
          [200, 'Missing docs'],
        ],
      ],
      'an answer of "none" is not one to read',
    );
    assert.equal(
      (await web.get(`/api/app/campaigns/${camp.id}`)).data.items[2].data.rows.at(-1).text.length,
      316,
      'the campaign page keeps the whole answer; the view cuts it to 200',
    );
    // A view that names nothing has no campaigns; the period of the view does not narrow them.
    const plain = (
      await web.post('/api/app/boards', {
        name: 'Plain',
        blocks: [{ type: 'bars', title: 'By skill', ql: 'SHOW cost BY skill' }],
      })
    ).data;
    assert.deepEqual((await web.get(`/api/app/boards/${plain.id}`)).data.campaigns, []);
    assert.equal((await web.get(`/api/app/boards/${view.id}?days=1`)).data.campaigns[1].items[0].n, 3);

    // The page: a card per campaign, rows only where something was collected, and the slide carries its campaign's card.
    const esc = (v) => String(v ?? '').replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
    const h = { esc, fmtVal: (v) => `${v / 1e6}M`, tz: 'UTC' };
    const words = (html) =>
      html
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const card = campaignCard(dep, h);
    assert.match(
      words(card),
      /^Deploy skill Live since \d+ \w+ · 3 of 20 tasks.* Measured Tokens[^·]* 2M · 3 tasks Question Did the deploy pass on the first try\? No 2 · Yes 1 No Health check timed out after 90 s No The migration step failed twice Question What did the deploy lack\? Missing docs 2 .*“The staging URL”/,
    );
    assert.match(card, new RegExp(`<a class="wcard-title" href="#/c/${camp.id}">Deploy skill</a>`));
    assert.doesNotMatch(card, /data-deploy/);
    const empty = campaignCard(lina, h);
    assert.match(words(empty), /^Linear server Live since \d+ \w+ · 0 tasks · linear .* 1 machine connected$/);
    assert.doesNotMatch(empty, /vc-row/);
    assert.match(
      campaignCard({ ...lina, status: { ...lina.status, state: 'draft' } }, h),
      new RegExp(`Draft</span><button type="button" class="btn primary" data-deploy="${quiet.id}">Turn on</button>`),
    );
    assert.match(campaignsSection(b.campaigns, h), /^<div class="sec"><h2>Campaigns<\/h2><\/div>/);
    assert.equal(campaignsSection([], h), '');

    // The agent: the same campaigns after the blocks, before the brief.
    assert.equal((await web.post(`/api/app/connections/${connection}/agent`, { on: true })).status, 200);
    assert.deepEqual(
      (await client(srv.origin).get(`/api/v1/boards/${view.id}`, auth)).data.campaigns,
      (await web.get(`/api/app/boards/${view.id}`)).data.campaigns,
    );
    const said = (await tool.tool('boards', { id: view.id })).content[0].text;
    assert.match(said, /SHOW cost BY person[\s\S]*\nCampaigns of this view:\n/);
    assert.match(
      said,
      new RegExp(
        `\\n${camp.id}  Deploy skill  \\(Live since \\d+ \\w+ · 3 of 20 tasks[^)]*\\)  ${srv.origin}/#/c/${camp.id}\\n  Measured  Tokens[^:]*: median 2000000 · p90 3000000 \\S+ · 3 runs\\n  Question  Did the deploy pass on the first try\\?: yes 1 · no 2 \\(yes is the good answer\\)\\n    - no: Health check timed out after 90 s\\n    - no: The migration step failed twice\\n  Question  What did the deploy lack\\?: 3 answers\\. Themes: Missing docs \\(2\\), [^\\n]*\\n    - The staging URL\\n`,
      ),
    );
    assert.match(
      said,
      new RegExp(`\\n${quiet.id}  Linear server  \\(Live since[^\\n]*\\n${camp.id}  `),
      'a campaign with nothing collected is one line',
    );
    assert.doesNotMatch((await tool.tool('boards', { id: plain.id })).content[0].text, /Campaigns of this view/);
  } finally {
    tool.close();
    await srv.close();
  }
});
