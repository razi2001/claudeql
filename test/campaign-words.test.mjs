// Where a campaign stands, who answered it and when, and what its note says (web/campaign-words.mjs, web/campaign-note.mjs): counts, dates, no verdict on a person.
import './london.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  askWords,
  ruleOf,
  costWords,
  hasSaid,
  isResult,
  isUnread,
  moreWords,
  namedOf,
  noneWords,
  standWords,
  whenAsked,
  wordsWith,
  unitOf,
  yesOf,
} from '../web/campaign-words.mjs';
import {
  barHtml,
  moreCauses,
  resultHtml,
  resultLines,
  splitAsk,
  themeName,
  turnWords,
} from '../web/campaign-results.mjs';
import { answerRow, campaignFound, campaignMore } from '../web/campaign-note.mjs';
import { FEW, partOf, saidParts, share, timeOf, timeParts } from '../web/question-time.mjs';
import { dayPlus } from '../web/period.mjs';
import { resultOf, saysOf } from '../server/said.mjs';
import { esc, plural } from '../web/compare.mjs';
import { webSource, flat } from './source.mjs';

const ASK = { type: 'question', id: 'q1', text: 'Did you run the tests?', kind: 'yes_no', good: 'yes' };
const stand = (o = {}) =>
  standWords({
    campaign: { goal: 20, active: false, startedAt: '2026-12-08T12:00:00Z', ...o.campaign },
    status: { state: 'reached', collected: 20 },
    collected: 20,
    cost: { usd: 0.92, of: 20, measured: 20 },
    items: [ASK],
    span: ['2026-12-09', '2026-12-22'],
    ...o,
    ...(o.campaign ? { campaign: { goal: 20, active: false, ...o.campaign } } : {}),
  });

test('one line says where it stands: over, on its way, off, or nothing while nothing came', () => {
  assert.equal(stand(), 'Done. 20 of 20 tasks answered, 9 – 22 Dec, $0.92');
  assert.equal(
    stand({ campaign: { active: true }, collected: 12, cost: { usd: 0.42, of: 12, measured: 12 } }),
    '12 of 20 tasks answered since 9 Dec, $0.42 so far',
  );
  assert.equal(
    stand({ campaign: { offSince: '2026-12-23T12:00:00Z' }, collected: 6, cost: null }),
    'Off since 23 Dec. 6 of 20 tasks answered, 9 – 22 Dec',
  );
  // It went on past a goal that was set later: "169 of 60" is no count of anything.
  assert.match(stand({ collected: 169, campaign: { goal: 60 } }), /^Done\. 169 tasks answered, /);
  assert.equal(
    stand({ campaign: { goal: null, active: true }, collected: 34, cost: null }),
    '34 tasks answered since 9 Dec',
  );
  assert.match(
    stand({ items: [{ type: 'measure' }] }),
    /^Done\. 20 of 20 tasks, /,
    'one that only measures asks nothing',
  );
  assert.equal(stand({ collected: 0 }), '');
  assert.equal(moreWords([{ type: 'measure' }, ASK]), 'Ask 20 more');
  assert.equal(moreWords([{ type: 'measure' }]), 'Measure 20 more');
});

test('what the asking cost is said as sure as it is known', () => {
  assert.equal(costWords({ usd: 0.92, of: 20, measured: 20 }), '$0.92');
  assert.equal(costWords({ usd: 0.9, of: 20, measured: 18 }), 'about $1.00');
  assert.equal(costWords({ usd: 0.1, of: 20, measured: 2 }), '', 'two of twenty say nothing about the rest');
  assert.equal(costWords(null), '');
});

test('a campaign keeps its days for ever: since its first answer while it is live, from the first to the last once it is over', () => {
  const c = { span: ['2026-11-30', '2026-12-07'], startedAt: '2026-11-28T12:00:00Z' };
  assert.equal(whenAsked({ ...c, active: true }), 'since 30 Nov');
  assert.equal(whenAsked({ ...c, active: false }), '30 Nov – 7 Dec');
  assert.equal(whenAsked({ startedAt: '2026-11-28T12:00:00Z', lastData: '2026-12-02T12:00:00Z' }), '28 Nov – 2 Dec');
  assert.equal(whenAsked({}), '');
});

test('the server counts the good answers: where no is the good one, a yes is the rest', () => {
  assert.equal(yesOf({ n: 10, pos: 7 }, { good: 'yes' }), 7);
  assert.equal(yesOf({ n: 10, pos: 7 }, { good: 'no' }), 3);
});

/** nightly-review as the made-up company has it: 26 of 30 had nothing new, and each said to the open question beside it what it did. */
const NIGHTLY = (() => {
  const q = { id: 'q1', text: 'Was there anything new to review since your last run?', kind: 'yes_no', good: 'yes' };
  const said = ['Two changes since my last run.', 'Nothing new. I read everything again, to be sure.', 'Nothing new.'];
  const rows = Array.from({ length: 30 }, (_, i) => ({
    task_id: `t${i}`,
    run: `r${i}`,
    at: `2026-12-${25 - Math.floor(i / 10)}T10:00:00.000Z`,
    which: i % 10 === 1 ? 0 : i % 4 === 2 ? 2 : 1,
  }));
  const of = (i) => rows.filter((r) => r.which === i).length;
  const days = [{ day: '2026-12-25', n: 30, yes: of(0) }];
  const asked = { ...q, n: 30, themes: [], days };
  const closed = {
    ...q,
    type: 'question',
    says: resultOf(asked).text,
    time: timeOf(days, '2026-12-25'),
    data: { n: 30, rows: rows.map((r) => ({ ...r, yes: r.which === 0 ? 1 : 0, text: null, reason: null })) },
  };
  const open = {
    type: 'question',
    id: 'q2',
    text: 'What did you spend this run on?',
    kind: 'text',
    data: {
      n: 30,
      themes: [{ slug: 'none' }, { slug: 'read-everything-again' }],
      rows: rows.map((r) => ({ ...r, text: said[r.which], theme: r.which ? 'read-everything-again' : 'none' })),
    },
  };
  return { asked, closed, open };
})();

test('the page says what the list says, "Nothing new, 27 of 30", and never the other way round', () => {
  const { asked, closed } = NIGHTLY;
  const says = saysOf({ state: 'reached', collected: 30, goal: 30 }, [asked], { label: String });
  assert.equal(says.text, 'Nothing new, 27 of 30');
  assert.equal(closed.says, says.text, 'the question itself has the same words');
  assert.deepEqual(saidParts(closed.time, closed.says, 'yes'), ['Nothing new, 27 of 30', '']);
  // Without words of its own a question says its share, with what is beside it.
  assert.deepEqual(saidParts(time, '86% yes', 'yes'), ['86% yes', ' since 6 Dec, 48% before']);
  assert.deepEqual(saidParts(time, undefined, 'yes'), ['86% yes', ' since 6 Dec, 48% before']);
  // Since a day more had nothing new: before is counted in the same way, whichever answer is the good one.
  const days = [...even('2026-11-02', 34, 0.48), ...even('2026-12-06', 19, 0.14)];
  const turned = timeOf(days, '2026-12-25');
  const { now, before } = turned.turn;
  const words = resultOf({ ...asked, n: turned.n, days }).text;
  assert.equal(words, `Nothing new, ${now.n - now.yes} of ${now.n}`);
  assert.deepEqual(saidParts(turned, words, 'yes'), [
    words,
    ` since 6 Dec, ${before.n - before.yes} of ${before.n} before`,
  ]);
  assert.match(saidParts(turned, 'Blocked, 65 of 76', 'no')[1], new RegExp(`, ${before.yes} of ${before.n} before$`));
});

test('the words of an answer are its own: a reason, or what was said; "none", "no" and an empty one are no words', () => {
  const { closed, open } = NIGHTLY;
  assert.equal(wordsWith(closed)({ yes: 0, reason: ' The suite was red. ' }), 'The suite was red.');
  for (const reason of ['none', 'No.', null]) assert.equal(wordsWith(closed)({ yes: 0, reason }), '');
  assert.equal(wordsWith(open)(open.data.rows[0]), 'Nothing new. I read everything again, to be sure.');
  assert.ok(
    isResult({ says: { text: 'Nothing new, 27 of 30', n: 27 } }) && isResult({ says: { text: '0 of 3 yes', n: 0 } }),
  );
  for (const text of ['12 of 20 tasks answered', '1 task answered', '2 runs answered', '3 tasks', 'No answer', 'Draft'])
    assert.ok(!isResult({ says: { text, n: /\d/.test(text) ? 3 : 0 } }), text);
});

/** Four answers a day, the same share every day. */
const even = (from, n, p) =>
  Array.from({ length: n }, (_, i) => ({
    day: dayPlus(from, i),
    n: 4,
    yes: Math.round((i + 1) * 4 * p) - Math.round(i * 4 * p),
  }));
const time = timeOf([...even('2026-11-02', 34, 0.48), ...even('2026-12-06', 19, 0.86)], '2026-12-25');
const camp = {
  active: false,
  questions: 2,
  says: { text: '86% yes', n: 65, of: 76, done: true },
  lead: { id: 'q1', text: ASK.text },
  time,
  span: ['2026-11-02', '2026-12-24'],
};

test('the note of a campaign: what it found, since when, the question, the weeks, and each answer once', async () => {
  const f = campaignFound(camp);
  assert.deepEqual([f.figure, f.line], [{ text: '86% yes' }, ['', 'since 6 Dec, 48% before']]);
  assert.equal(f.over, ASK.text, 'the question stands over its figure');
  assert.match(f.chart.html, /class="qw in-note two"/);
  assert.equal(f.asked.wait, 1, 'the question it leads with is not said again');
  const items = [
    { ...ASK, time, data: { n: 212 } },
    {
      type: 'question',
      id: 'q2',
      kind: 'text',
      text: 'What stopped you?',
      data: {
        n: 40,
        themes: [
          { slug: 'none', label: 'none', count: 20 },
          { slug: 'slow-ci', label: 'Slow ci', count: 12 },
        ],
      },
    },
    {
      ...{ type: 'question', id: 'q3', kind: 'yes_no', text: 'Did you do it twice?', data: { n: 0, asked: 0 } },
      conditions: [
        { f: 'skill', v: 'team:ship' },
        { f: 'tool_calls', v: 20 },
      ],
    },
    {
      type: 'measure',
      id: 'm1',
      text: 'Tool calls per task',
      metric: 'tool_calls',
      data: { n: 1, median: 421, avg: 421 },
    },
  ];
  const asked = [];
  const api = async (url) => {
    asked.push(url);
    return { items };
  };
  const more = await campaignMore({ key: 'c_1', data: camp }, { s: { days: 7 } }, api);
  assert.deepEqual(asked, ['/api/app/campaigns/c_1?days=all'], 'its own time, whatever the graph shows');
  assert.deepEqual(
    more.asked.map((r) => [r.no, r.label, r.text, r.href, r.chg]),
    [
      [2, 'What stopped you?', 'Slow CI, 12 of 40', '#/c/c_1?q=q2', null],
      [3, 'Did you do it twice?', 'Not asked', '#/c/c_1?q=q3', null],
    ],
  );
  // One without an answer says what it waits for, and what the tasks measured is there too.
  assert.equal(more.asked[1].sub, 'Only this one needs ship and 20+ tool calls');
  assert.equal(more.asked[0].sub, '40 answers', 'a share says of how many');
  assert.deepEqual(more.measured, {
    title: 'Measured in 1 task',
    rows: [{ label: 'Tool calls per task', text: '421', chg: null }],
  });
  assert.deepEqual(splitAsk('What took the most steps: tests, review or another cause?'), {
    ask: 'What took the most steps?',
    choices: 'tests, review or another cause',
    brief: 'What took the most steps?',
  });
  assert.equal(splitAsk('If the tests failed, what stopped you?').ask, 'If the tests failed, what stopped you?');
  // On its way to its goal the number says how far it is: then each question says what it was answered so far.
  const going = {
    ...camp,
    active: true,
    says: { text: '12 of 20 tasks answered', n: 12, of: 20, done: false },
    time: null,
  };
  assert.deepEqual(
    [campaignFound(going).figure.text, campaignFound(going).line[1]],
    ['12 of 20 tasks', 'answered since 2 Nov'],
  );
  assert.equal(campaignFound(going).over, '');
  const six = campaignFound({ ...going, id: 'c 1', questions: 6 }).asked;
  assert.deepEqual([six.wait, six.more], [5, { href: '#/c/c%201', text: '1 more question' }]);
  assert.equal((await campaignMore({ key: 'c_1', data: going }, {}, api)).asked.length, 3);
  // Nothing came: no figure, only why.
  assert.deepEqual(
    campaignFound({ says: { text: 'No answer yet', n: 0 } }, 'Waiting for the first task in a new Claude Code session'),
    { figure: null, text: 'Waiting for the first task in a new Claude Code session', asked: null, measured: null },
  );
  const waits = campaignFound({ questions: 3, measures: 2, says: { text: 'No answer yet', n: 0 } }, 'Waiting');
  assert.deepEqual([waits.asked.title, waits.asked.wait, waits.measured.wait], ['What it asks', 3, 2]);
  assert.equal(answerRow({ ...ASK, time, data: { n: 212 } }, 'c_1').text, '86% yes since 6 Dec, 48% before');
});

test('every answer is no: that is a result, in the list as in the note, and never "No answer"', async () => {
  const says = saysOf(
    { state: 'reached', collected: 3, goal: 3 },
    [
      {
        id: 'q1',
        text: 'Was it needed?',
        kind: 'yes_no',
        good: 'yes',
        n: 3,
        themes: [],
        days: [{ day: '2026-12-25', n: 3, yes: 0 }],
      },
    ],
    { label: String },
  );
  assert.deepEqual([says.text, says.n], ['0 of 3 yes', 0]);
  const c = {
    active: false,
    questions: 2,
    says,
    lead: { id: 'q1', text: 'Was it needed?' },
    span: ['2026-12-25', '2026-12-25'],
  };
  assert.ok(hasSaid(c));
  const f = campaignFound(c, 'No answer');
  assert.deepEqual([f.figure, f.line, f.over], [{ text: '0 of 3 yes' }, ['', '25 Dec'], 'Was it needed?']);
  const api = async () => ({
    items: [{ type: 'question', id: 'q2', kind: 'text', text: 'What was it for?', data: { n: 3 } }],
  });
  assert.equal((await campaignMore({ key: 'c_1', data: c }, {}, api)).asked.length, 1);
  for (const text of ['No answer yet', 'No task yet', 'Draft']) assert.ok(!hasSaid({ says: { text, n: 0 } }), text);
  assert.ok(!hasSaid({}));
  for (const f of ['campaign-list.mjs', 'campaign-note.mjs', 'graph-page.mjs'])
    assert.ok(
      !/says\??\.n\b(?! of)/.test(webSource(f).replace(/\$\{[^}]*\}/g, '')),
      `${f} reads the number of yes as the number of answers`,
    );
});

test('the page of a campaign: its whole time, no period, every answer a way to its session, and nobody counted', () => {
  const page = flat(webSource('campaign-page.mjs'));
  assert.match(page, /campaigns\/\$\{u\(id\)\}\?days=all/);
  for (const f of ['campaign-page.mjs', 'campaign-list.mjs', 'campaign-note.mjs'])
    assert.ok(!/periodFilter|savedDays|periodQuery|CAMPAIGN_PERIODS/.test(webSource(f)), `${f} has a menu of periods`);
  assert.match(page, /r\.run \? `<a class="cc-a" href="\$\{esc\(runHref\(r\.run\)\)\}"/);
  assert.match(page, /ccResults\(d\)/);
  // Why it changed is asked where both sides have twenty answers.
  assert.match(page, /const ENOUGH = 20;/);
  assert.match(page, /Math\.min\(t\.turn\.now\.n, t\.turn\.before\.n\) >= ENOUGH/);
  // Nobody is counted: how often whose agents said yes is a list of who behaves well. And a person never has a colour, no good and no bad on an answer.
  assert.ok(
    !/Who answered|data\??\.(people|projects)|\.pos\b/.test(
      page + webSource('campaign-words.mjs').replace(/export const yesOf[^\n]*/, ''),
    ),
  );
  const css = webSource('css/campaigns.css');
  const who = css.split('\n').filter((l) => /^\.cc-(a|al)\b/.test(l));
  assert.ok(who.length > 5);
  assert.ok(!who.some((l) => /--(good|bad|warn)\b/.test(l)));
});

test('every question is a block of its own: its result, its newest three answers and the way to all of them', () => {
  const src = webSource('campaign-page.mjs');
  const code = src.slice(src.indexOf('const [FIRST,'), src.indexOf('/** What it asks and records'));
  const names =
    'esc,plural,quoted,claudeButton,FEW,partOf,timeParts,share,questionWeeks,u,barHtml,moreCauses,askWords,ruleOf,noneWords,resultHtml,resultLines,splitAsk,themeName,turnWords,namedOf,wordsWith,yesOf,ago,icon,runHref,CC_FOLD';
  const deps = {
    ...{ esc, plural, quoted: String, claudeButton: (o) => `<a>${o.label}</a>`, FEW, partOf, timeParts },
    ...{
      share,
      questionWeeks: (t) => (t.weeks.length > 1 ? '<svg class="weeks"></svg>' : ''),
      namedOf,
      wordsWith,
      yesOf,
    },
    ...{
      u: encodeURIComponent,
      barHtml,
      moreCauses,
      askWords,
      ruleOf,
      noneWords,
      resultHtml,
      resultLines,
      splitAsk,
      themeName,
      turnWords,
    },
    ...{ ago: () => 'now', icon: () => '', runHref: (r) => `#/run/${r}`, CC_FOLD: new Set() },
  };
  const page = new Function(
    ...names.split(','),
    `${code}; return { ccQuestion, ccResults, ccAnswers, onlyOf, view: () => CVIEW };`,
  )(...names.split(',').map((n) => deps[n]));
  const d = { campaign: { id: 'c1', name: 'x', active: true }, asks: [ASK, ASK] };
  const alone = { ...d, asks: [ASK] };
  const rows = (n, of) =>
    Array.from({ length: n }, (_, i) => ({ run: `r${i}`, project: 'checkout', person: 'lina', ...of(i) }));
  const yn = (n, yes) => {
    const days = [{ day: '2026-12-25', n, yes }];
    const data = { n, pos: yes, rows: rows(n, (i) => ({ yes: i < yes ? 1 : 0, reason: `why <${i}>` })) };
    return { ...ASK, data, time: timeOf(days, '2026-12-25'), says: `${yes} of ${n} yes` };
  };
  const lines = (html) => html.match(/<li>/g)?.length ?? 0;

  const few = page.ccQuestion(yn(3, 2), d);
  assert.match(few, /<h3 class="cc-q-t" id="q-q1" tabindex="-1">Did you run the tests\?<\/h3>.*cc-al/);
  assert.ok(!/2 of 3|3 answers/.test(few), 'the overview above has the figure');
  assert.match(page.ccQuestion(yn(3, 2), alone), /2 of 3 yes.*rs-b.*cc-al/, 'one question alone has no overview');
  assert.match(
    page.ccQuestion({ ...yn(2, 1), data: { ...yn(2, 1).data, rows: rows(2, () => ({ yes: 1, reason: 'None' })) } }, d),
    /No reason given/,
  );
  assert.match(few, /href="#\/run\/r0".*Yes.*why &lt;0&gt;.*checkout · lina · now/);
  assert.equal(lines(few), 3);
  assert.ok(!/Show|data-only/.test(few), 'all of them are there: nothing to open or to filter');

  // Under the question itself stands the figure, though the lists say it in words.
  const said = page.ccQuestion({ ...yn(40, 8), says: 'Did not run the tests, 32 of 40' }, alone);
  assert.match(said, /20% yes/);
  assert.ok(!/Did not run/.test(said));

  const many = yn(200, 140);
  const html = page.ccQuestion(many, d);
  assert.equal(lines(html), 3);
  assert.match(html, /All 200<.*Yes 140<.*No 60<.*Show all 200 answers/);
  page.view().only.set('q1', page.onlyOf(many, new URLSearchParams('answer=no')));
  const no = page.ccAnswers(many, d.campaign);
  assert.equal(lines(no), 3);
  assert.ok(!/>Yes</.test(no));
  assert.match(no, /Show all 60 answers/);
  page.view().rows.set('q1', 500);
  assert.match(page.ccAnswers(many, d.campaign), /Show fewer/);
  // The server gives the newest 500: the button does not promise more.
  const huge = { ...many, id: 'q9', data: { ...many.data, n: 1200 } };
  assert.match(page.ccAnswers(huge, d.campaign), /Show the newest 200 of 1,200 answers/);

  const themes = [
    { slug: 'slow-ci', label: 'slow CI', count: 4 },
    { slug: 'none', label: 'none', count: 1 },
  ];
  const open = { type: 'question', id: 'q2', text: 'What stopped you?', kind: 'text', problems: 1 };
  open.data = { n: 5, themes, rows: rows(5, (i) => ({ text: `said ${i}`, theme: i < 4 ? 'slow-ci' : 'none' })) };
  assert.match(page.ccQuestion(open, d), /slow CI.*4 of 5.*None.*1 of 5.*5 answers.*cc-a-c">slow CI<\/b> said 0/);
  // Of many the share is the figure, as in the overview, and the count stands beside it.
  const big = { ...open, id: 'q8', data: { ...open.data, n: 50, themes: [{ ...themes[0], count: 40 }] } };
  assert.match(page.ccQuestion(big, d), /cc-c-n num">80%<\/b><span class="cc-c-c num">40 of 50</);
  page.view().only.set('q2', page.onlyOf(open, new URLSearchParams('theme=slow-ci')));
  const one = page.ccQuestion(open, d);
  assert.match(one, /data-v="slow-ci" aria-pressed="true"/);
  assert.ok(!/>5 answers<|cc-a-c/.test(one), 'one count, and the cause is said once');
  assert.match(one, /4 answers<.*Clear filter.*Fix this with Claude.*Rename/);
  assert.equal(lines(one.slice(one.indexOf('cc-al'))), 4, 'one more than a few is there too, with no button for it');
  assert.ok(!/Show all/.test(one));
  assert.deepEqual(
    page.onlyOf(open, new URLSearchParams('theme=gone&answer=no')),
    {},
    'a theme that is gone filters nothing',
  );

  const bare = { ...ASK, id: 'q3', conditions: [{ f: 'skill', v: 'ship' }], data: { n: 0, asked: 0 } };
  // The overview: a row leads to its answers; one without an answer says there what it waits for.
  const over = (campaign, when = '') => page.ccResults({ campaign, asks: [open, bare], when });
  assert.match(over(d.campaign), /href="#\/c\/c1\?q=q2".*slow CI.*4 of 5.*Not asked yet.*Only this one needs ship/);
  assert.match(
    over(d.campaign, 'After a task with ship'),
    /Not asked yet<\/span><\/span>/,
    'not where the top says it for all',
  );
  assert.match(over({ active: false }), />Not asked</);
  assert.ok(!/data-go="q3"/.test(over(d.campaign)), 'no answers to lead to');
  const rare = { ...open, id: 'q4', data: { ...open.data, n: 1 }, reach: { matched: 1, asked: 1, answered: 1 } };
  assert.match(page.ccResults({ ...d, asks: [many, rare] }), /Only 1 task so far/);
  assert.ok(!/<select id="cc|opts\(\s*asks/.test(src), 'no menu of questions');
});

test('a campaign that watches a routine counts its runs, every other one tasks', () => {
  const asked = (...f) => ({ ...ASK, conditions: f.map((k) => ({ f: k, v: 'x' })) });
  assert.equal(unitOf([asked('routine'), asked('project', 'routine')]), 'run');
  assert.equal(
    unitOf([asked('routine'), { type: 'measure', conditions: [] }]),
    'run',
    'the word is about who is asked',
  );
  assert.equal(unitOf([asked('routine'), asked('skill')]), 'task');
  assert.equal(unitOf([ASK]), 'task');
  assert.equal(unitOf([]), 'task');
  const items = [asked('routine')];
  assert.match(stand({ collected: 169, campaign: { goal: 60 }, items }), /^Done\. 169 runs answered, /);
  // The list and the note count the same thing in the same words.
  const said = saysOf({ state: 'collecting', collected: 7, goal: 20 }, items, { label: String });
  assert.equal(said.text, '7 of 20 runs answered');
  assert.equal(saysOf({ collected: 7, goal: 20 }, [ASK], { label: String }).text, '7 of 20 tasks answered');
  assert.equal(saysOf({ collected: 7, goal: 20 }, [], { label: String }).text, '7 of 20 tasks');
});

test('up to twelve answers are counted, piece by piece, and more are a share: in words, bars and lists', () => {
  const of = (n, yes) => {
    const days = [{ day: '2026-12-25', n, yes }];
    return { ...ASK, data: { n, pos: yes }, days, n, time: timeOf(days, '2026-12-25') };
  };
  for (const [n, yes, text, parts] of [
    [1, 1, '1 of 1', 1],
    [12, 8, '8 of 12', 12],
    [13, 8, '62%', 2],
  ]) {
    const it = of(n, yes);
    assert.equal(partOf({ n, yes }), text);
    assert.equal(resultOf(it).text, `${text} yes`);
    assert.equal(timeParts(it.time)[0], `${text} yes`);
    assert.equal(resultLines(it)[0].text, text);
    assert.equal(barHtml(yes, n).match(/<rect/g).length, parts);
  }
  // A no is an answer too, and is seen as one: also where all said no, or nobody did.
  const said = (n, yes) => resultLines(of(n, yes)).map((l) => `${l.label} ${l.text}`);
  assert.deepEqual(said(1, 0), ['Yes 0 of 1', 'No 1 of 1']);
  assert.deepEqual(said(12, 12), ['Yes 12 of 12', 'No 0 of 12']);
  assert.deepEqual(said(40, 25), ['Yes 63%', 'No 37%'], '100% together');
  assert.match(resultHtml(resultLines(of(1, 0))), /rs-l"><span class="rs-t">Yes.*rs-l top no"><span class="rs-t">No/);
  assert.equal(turnWords({ time }), 'The last 76 answers, since 6 Dec. 48% before');
  assert.equal(turnWords({ sinceDay: { day: '2026-12-06', n: 9 } }), 'The last 9 answers, since 6 Dec');
  assert.equal(turnWords(of(12, 8)), '');
  // Causes named as often as the last one there is room for: none of them is third.
  const named = (...counts) => ({
    ...{ kind: 'text', data: { n: 40, themes: counts.map((count, i) => ({ slug: `c${i}`, label: `c${i}`, count })) } },
  });
  for (const [it, shown, more] of [
    [named(9, 5, 1), 3, 0],
    [named(9, 5, 2, 1), 3, 1],
    [named(9, 5, 1, 1, 1), 2, 3],
    [named(3, 3, 3, 3), 3, 1],
  ]) {
    const lines = resultLines(it);
    assert.deepEqual([lines.length, moreCauses(it, lines)], [shown, more]);
  }
  assert.match(resultHtml(resultLines(named(9, 5, 1, 1)), 2), /2 more/);
});

test('the note says each thing once: off, the number of a question, and nothing twice before the first answer', async () => {
  const items = [
    { ...ASK, conditions: [{ f: 'skill', v: 'ship' }], data: { n: 0, asked: 0 } },
    { ...ASK, id: 'q2', conditions: [{ f: 'skill', v: 'ship' }], data: { n: 0, asked: 0 }, active: false },
    { ...ASK, id: 'q3', conditions: [{ f: 'skill', v: 'ship' }], data: { n: 0, asked: 3 } },
  ];
  const c = { active: true, questions: 3, says: { text: 'No answer yet', n: 0 } };
  const of = async (list) =>
    (await campaignMore({ key: 'c_1', data: c }, {}, async () => ({ items: list }))).asked.map((r) => [r.text, r.sub]);
  assert.deepEqual(await of(items), [
    ['', ''],
    ['Off', ''],
    ['Asked 3 times, no answer yet', ''],
  ]);
  assert.equal((await of([items[0], { ...items[2], conditions: [] }]))[0][1], 'After a task with ship');
  // Weeks that stand under a list say of which question they are.
  const lead = { ...camp.lead, no: 2 };
  assert.equal(campaignFound({ ...camp, lead }).overNo, 2);
  const going = { ...camp, lead, says: { text: '12 of 20 tasks answered', n: 12, of: 20 } };
  assert.equal(campaignFound(going).chartLabel, 'Question 2, yes each week');
});

test('what the dot on Campaigns counts stands first on their page, and a switch there moves no row and no head', () => {
  const c = (ready, analysis = null) => ({ status: { ready, analysis } });
  assert.deepEqual([c(true), c(false), c(true, { newRuns: 0 }), c(true, { newRuns: 2 }), {}].map(isUnread), [
    true,
    false,
    false,
    true,
    false,
  ]);
  const list = flat(webSource('campaign-list.mjs'));
  assert.match(list, /if \(!was\) CL_FIRST = groups\.done\.some\(isUnread\) \? 'done' : 'on';/);
  assert.match(list, /\.sort\(\(a, b\) => \(b\[0\] === CL_FIRST\) - \(a\[0\] === CL_FIRST\)\)/);
});

test('its states are Live, Draft, Off and Done, on every screen', () => {
  const words = webSource().replace(/\/\/.*$/gm, '');
  for (const old of ['Not deployed', 'Deploying', 'Goal reached', '>paused<'])
    assert.ok(!words.includes(old), `"${old}" is still said`);
});
