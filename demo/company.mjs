// The made-up company of the demo: its projects, people and teams, what fills the context of its sessions, what its agents are asked and
// answered, and its views. Nobody and nothing in it is real. scripts/demo-data.mjs writes it into a database, as thirteen whole weeks of
// work and the running one.

// What 30 days cost: now, before, and earlier. A thing is [name, dollars now, before, earlier], then for a skill its uses now, and for a routine its
// runs now, before and earlier. A project costs more than its things: the rest is work without a skill. by: dollars per person for all but the
// routines. servers: [name, calls]. Now and before are exact on every day. Earlier is the level of the weeks before those 60 days: they are quiet,
// about what the 30 days before cost. One thing changed in all these weeks: nightly-review ran 8 times a night, and since the first of the last
// 30 days it runs every hour. data-pipeline had one busy month, which is no change that lasts.
export const PROJECTS = [
  {
    name: 'checkout',
    now: 2104,
    before: 1180,
    earlier: 1180,
    by: [
      ['sara', 396, 422, 420],
      ['adam', 292, 237, 236],
      ['john', 158, 79, 82],
    ],
    skills: [
      ['fix-flaky-tests', 236, 198, 222, 41],
      ['write-migration', 148, 131, 130, 12],
      ['review-pr', 132, 120, 122, 63],
      ['release-notes', 61, 58, 58, 8],
      ['refactor', 38, 44, 40, 6],
      ['changelog', 17, 15, 15, 9],
    ],
    routines: [
      ['nightly-review', 1214, 402, 402, 720, 240, 240],
      ['triage-bugs', 44, 40, 40, 30, 30, 30],
    ],
    owner: 'sara',
    models: [
      ['opus', 1388, 610, 608],
      ['sonnet', 602, 476, 477],
      ['haiku', 114, 94, 95],
    ],
    servers: [
      ['github', 3860],
      ['linear', 1204],
      ['browser', 640],
      ['slack', 214],
    ],
  },
  {
    name: 'mobile-app',
    now: 1046,
    before: 980,
    earlier: 1004,
    by: [
      ['adam', 728, 683, 700],
      ['lina', 230, 217, 222],
    ],
    skills: [
      ['fix-flaky-tests', 282, 260, 278, 52],
      ['screenshot-tests', 174, 151, 160, 33],
      ['ship-build', 131, 140, 136, 21],
      ['translate-strings', 52, 49, 50, 11],
      ['review-pr', 47, 52, 50, 24],
    ],
    routines: [['crash-digest', 88, 80, 82, 30, 30, 30]],
    owner: 'adam',
    models: [
      ['opus', 498, 470, 481],
      ['sonnet', 461, 430, 441],
      ['haiku', 87, 80, 82],
    ],
    servers: [
      ['github', 1920],
      ['browser', 804],
      ['linear', 331],
    ],
  },
  {
    name: 'data-pipeline',
    now: 688,
    before: 902,
    earlier: 770,
    by: [['john', 624, 840, 708]],
    skills: [
      ['write-migration', 206, 330, 250, 18],
      ['backfill', 118, 171, 134, 7],
      ['explain-query', 41, 38, 38, 29],
      ['review-pr', 22, 25, 24, 13],
    ],
    routines: [['check-schema', 64, 62, 62, 30, 30, 30]],
    owner: 'john',
    models: [
      ['sonnet', 402, 510, 436],
      ['opus', 251, 352, 300],
      ['haiku', 35, 40, 34],
    ],
    servers: [
      ['postgres', 2210],
      ['github', 702],
    ],
  },
  {
    name: 'docs-site',
    now: 392,
    before: 356,
    earlier: 384,
    by: [['lina', 335, 301, 329]],
    skills: [
      ['write-docs', 148, 126, 142, 26],
      ['release-notes', 33, 30, 31, 5],
      ['fix-typos', 19, 22, 21, 14],
    ],
    routines: [['link-check', 57, 55, 55, 30, 30, 30]],
    owner: 'lina',
    models: [
      ['sonnet', 288, 262, 283],
      ['haiku', 104, 94, 101],
    ],
    servers: [
      ['browser', 412],
      ['github', 260],
    ],
  },
  {
    name: 'design-system',
    now: 214,
    before: 240,
    earlier: 230,
    by: [['adam', 188, 216, 206]],
    skills: [
      ['audit-colors', 62, 70, 66, 4],
      ['write-story', 44, 51, 48, 17],
      ['rename-tokens', 9, 12, 11, 2],
    ],
    routines: [['bump-deps', 26, 24, 24, 4, 4, 4]],
    owner: 'adam',
    models: [
      ['sonnet', 160, 181, 173],
      ['haiku', 54, 59, 57],
    ],
    servers: [
      ['figma', 318],
      ['github', 190],
    ],
  },
  {
    name: 'infra',
    now: 156,
    before: 148,
    earlier: 150,
    by: [['sara', 118, 112, 114]],
    skills: [
      ['read-logs', 35, 31, 33, 19],
      ['restart-job', 12, 14, 14, 6],
    ],
    routines: [['cost-report', 38, 36, 36, 4, 4, 4]],
    owner: 'sara',
    models: [
      ['sonnet', 121, 112, 114],
      ['haiku', 35, 36, 36],
    ],
    servers: [
      ['github', 144],
      ['slack', 36],
    ],
  },
];
export const PEOPLE = ['sara', 'adam', 'john', 'lina'];
export const TEAMS = [
  ['Product', '🛒', ['sara', 'adam', 'lina']],
  ['Data', '🧪', ['john', 'sara']],
];
export const CLOUD = new Set(['nightly-review']); // the others are scheduled tasks of someone's desktop app

// What fills the context of a session before any work, in tokens. The parts of a session add up to its start.
/** What Claude Code brings by itself, in every project, and what nobody can tell apart. */
export const OWN = { system: 5200, tools: 9000, agents: 600 };
export const REST = 1310;
export const SERVER_TOKENS = {
  github: 3900,
  linear: 2600,
  figma: 2200,
  slack: 1800,
  sentry: 900,
  browser: 1500,
  postgres: 1200,
};
/** Two servers that every project loads, beside its own: only design-system calls figma, and nobody calls sentry. */
export const EVERYWHERE = ['figma', 'sentry'];
/** What a listed skill takes, and three that are listed in every session and never ran. */
export const SKILL_TOKENS = 260;
export const UNUSED_SKILLS = { 'write-adr': 310, 'seed-database': 310, 'generate-client': 310 };
export const MEMORY = { 'User: CLAUDE.md': 900, 'Memory: MEMORY.md': 1400 };
/**
 * The CLAUDE.md of each project: [days ago, tokens from then on], the oldest first. checkout's tripled on one day and stayed: it is the one
 * that is too large. data-pipeline's was cut, and the start with it.
 */
export const CLAUDE_MD = {
  checkout: [
    [Infinity, 2100],
    [19, 6100],
  ],
  'mobile-app': [[Infinity, 2900]],
  'data-pipeline': [
    [Infinity, 7400],
    [9, 2600],
  ],
  'docs-site': [[Infinity, 1800]],
  'design-system': [[Infinity, 2300]],
  infra: [[Infinity, 1200]],
};
/** A server that was added to a project some days ago, and that nobody there has called: { project: [server, days ago] }. */
export const ADDED = { 'mobile-app': ['slack', 12] };

// ---------- the campaigns, and what agents answered ----------

export const ASKED = [
  {
    key: 'tests',
    days: 12,
    take: 40,
    on: (r) => r.project === 'checkout' && !r.routine,
    body: {
      name: 'tests before done',
      base: 'project',
      baseValue: 'checkout',
      goal: 40,
      items: [
        { type: 'question', text: 'Did you run the tests before you stopped?', kind: 'yes_no', good: 'yes' },
        { type: 'question', text: 'What stopped you from running them?', kind: 'text', problems: true },
        { type: 'measure', metric: 'errors' },
        { type: 'measure', metric: 'minutes' },
      ],
    },
    // [yes or no, theme, words, times]
    answers: [
      [1, null, 'All green on the second run.', 9],
      [1, null, 'Ran the checkout suite, it passed.', 10],
      [1, null, 'Ran only the files I touched, they pass.', 8],
      [0, 'suite-needs-a-database', 'The suite needs a database and none was running.', 6],
      [0, 'no-tests-here', 'This part of checkout has no tests.', 3],
      [0, 'slow-tests', 'The suite takes over ten minutes, so I ran only the linter.', 2],
      [0, 'nothing-to-test', 'I only changed the copy of the page.', 2],
    ],
  },
  {
    key: 'nightly',
    days: 5,
    take: 30,
    on: (r) => r.routine === 'nightly-review',
    body: {
      name: 'anything new to review?',
      base: 'routine',
      baseValue: 'nightly-review',
      goal: 30,
      items: [
        {
          type: 'question',
          text: 'Was there anything new to review since your last run?',
          kind: 'yes_no',
          good: 'yes',
        },
        { type: 'question', text: 'What did you spend this run on?', kind: 'text', problems: true },
        { type: 'measure', metric: 'tokens' },
      ],
    },
    answers: [
      [1, 'none', 'Two changes since my last run. I left one comment.', 4],
      [0, 'read-everything-again', 'Nothing new. I read everything again, to be sure.', 19],
      [0, 'read-everything-again', 'Nothing new since the last hour. I wrote the same summary again.', 7],
    ],
  },
  {
    key: 'migrations',
    days: 24,
    take: 20,
    on: (r) => r.project === 'data-pipeline' && r.skill === 'write-migration',
    body: {
      name: 'migrations',
      base: 'skill',
      baseValue: 'write-migration',
      goal: 20,
      items: [
        { type: 'question', text: 'Did you test the change on a copy of the data?', kind: 'yes_no', good: 'yes' },
        { type: 'question', text: 'What could this change break?', kind: 'text' },
        { type: 'measure', metric: 'edits' },
      ],
    },
    answers: [
      [1, 'locks-a-table', 'It locks the orders table for a moment.', 5],
      [1, 'nothing', 'It only adds a column that may be empty.', 6],
      [0, 'old-readers', 'Jobs that still read the old column.', 4],
      [1, 'long-backfill', 'The backfill is long. It runs in steps.', 5],
    ],
  },
];
export const THEMES = {
  'suite-needs-a-database': 'Suite needs a database',
  'no-tests-here': 'No tests here',
  'slow-tests': 'Slow tests',
  'nothing-to-test': 'Nothing to test',
  'read-everything-again': 'Read everything again',
  'locks-a-table': 'Locks a table',
  'old-readers': 'Old readers',
  'long-backfill': 'Long backfill',
  nothing: 'Nothing',
};

export const VIEWS = [
  {
    name: 'monday review',
    days: 7,
    blocks: [
      { type: 'number', title: 'Cost', ql: 'SHOW cost' },
      { type: 'number', title: 'Sessions', ql: 'SHOW sessions' },
      { type: 'number', title: 'Active time', ql: 'SHOW minutes' },
      { type: 'number', title: 'Failed calls', ql: 'SHOW errors' },
      { type: 'bars', title: 'Cost each week', ql: 'SHOW cost BY week', w: 12 },
      { type: 'drops', title: 'Cost by project', ql: 'SHOW cost BY project' },
      { type: 'bars', title: 'Cost by routine', ql: 'SHOW cost BY routine TOP 8' },
    ],
  },
  {
    name: 'cost by skill',
    days: 30,
    blocks: [
      { type: 'drops', title: 'Cost by skill', ql: 'SHOW cost BY skill', w: 6 },
      { type: 'bars', title: 'Time in each skill', ql: 'SHOW seconds BY skill TOP 10' },
      { type: 'table', title: 'Every skill', ql: 'SHOW cost, uses, seconds BY skill TOP 30' },
    ],
  },
  {
    name: 'unused servers',
    days: 30,
    blocks: [
      { type: 'bars', title: 'Calls by server', ql: 'SHOW uses BY mcp TOP 10', w: 12 },
      { type: 'text', title: 'Not in this list', text: 'sentry is loaded in every session, and no agent called it.' },
    ],
  },
];

export const ANALYSIS = {
  slides: [
    {
      title: '13 of 40 tasks stopped without running the tests',
      text: 'In 6 of them the reason was the same: the suite needs a database and none was running.',
      ask: 'Add a step to the checkout CLAUDE.md that starts the test database.',
    },
    {
      title: 'fix-flaky-tests costs the most of the checkout skills',
      text: 'It is the skill that pays for a suite that does not start.',
      type: 'bars',
      ql: 'SHOW cost BY skill WHERE project = "checkout" TOP 6',
    },
  ],
};
