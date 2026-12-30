// New campaign, what lies behind its page (web/newcampaign-page.mjs): one question, What do you want to ask your agents? Then one review that says
// what agents are asked, what is recorded, when and who, in plain words, each changed in place.
// Every step has its own address, so the browser's Back works by itself:
//   #/new                              what do you want to ask: Claude sets it up, or one of four answers
//   #/new?ask=fails&from=every         the review, about every task until one says what it is about
//   #/new?ask=fails                    about what, as a list of its own (ask: an id of ASKS, or a kind: skill, mcp, …)
//   #/new?ask=fails&from=skill&v=x     the review (from: a preset of presets.mjs; v: the name it watches; ask may be left out)
//   …&in=checkout                      only in this project
//   #/new?start=all                    every ready-made start
//   …&edit=1                           the full form (web/campaign-form.mjs) on the same draft
// Plain functions, no page: tested in test/newcampaign.test.mjs.
import { WHENS, PRESETS, BASE_FIELDS, baseConditions, sharedBase, guessTone } from './presets.mjs';
import { shortSkill, displayName } from './compare.mjs';

const m = (metric, when = 'always') => ({ type: 'measure', metric, when });
const q = (text, kind, when = 'always', problems = false, good = 'yes') => ({
  type: 'question',
  text,
  kind,
  when,
  problems,
  good,
});

/**
 * The four answers to "What do you want to ask your agents?". name(x): the campaign's name about one thing; all: its name about everything.
 * items(all, kind): what it collects. About everything it asks only after the tasks that matter, never after every task.
 */
export const ASKS = [
  {
    id: 'fails',
    label: 'Why does something fail?',
    icon: 'alert',
    name: (x) => `Why ${x} fails`,
    all: 'Why tasks fail',
    items: () => [
      q('What failed, and why?', 'text', 'errors', true),
      q('What would have prevented it?', 'text', 'errors'),
      m('errors'),
      m('retries'),
    ],
  },
  {
    id: 'cost',
    label: 'What costs too much?',
    icon: 'chart',
    name: (x) => `What ${x} costs`,
    all: 'What costs the most',
    // What an agent can tell of its own run. A routine first says if there was anything to do: most of the ones that cost had nothing.
    items: (all, kind) => [
      ...(kind === 'routine'
        ? [
            q('Did this run have anything new to do?', 'yes_no'),
            q('What used the most tokens in this run, and was it needed?', 'text', 'always', true),
          ]
        : [
            q('What used the most tokens in this task, and was it needed?', 'text', all ? 'big' : 'always', true),
            q('Would a smaller model have done this task as well?', 'yes_no', all ? 'big' : 'always', false, 'no'),
          ]),
      m('tokens'),
      m('tool_calls'),
    ],
  },
  {
    id: 'slow',
    label: 'What slows us down?',
    icon: 'clock',
    name: (x) => `What slows ${x}`,
    all: 'What slows us down',
    items: (all) => [
      q('What slowed you down the most?', 'text', all ? 'long' : 'always', true),
      q('What would have made this shorter?', 'text', all ? 'long' : 'always'),
      m('minutes'),
      m('retries'),
    ],
  },
  {
    id: 'used',
    label: 'How is a skill used?',
    icon: 'wand',
    kind: 'skill',
    name: (x) => `How ${x} is used`,
    all: 'How skills are used',
    items: () => [
      q('What did you use the skill for?', 'text'),
      q('Did the skill have everything it needed?', 'yes_no'),
      m('tokens'),
      m('minutes'),
    ],
  },
];
/** What a campaign can be about, in the order the list takes them: [field, its word, any of them, the word for several]. */
export const KINDS = [
  ['skill', 'Skill', 'Any skill', 'Skills'],
  ['project', 'Project', 'Any project', 'Projects'],
  ['mcp', 'Server', 'Any server', 'Servers'],
  ['routine', 'Routine', 'Any routine', 'Routines'],
  ['model', 'Model', 'Any model', 'Models'],
];
export const KIND = Object.fromEntries(KINDS.map((k) => [k[0], k]));
export const askOf = (id) => ASKS.find((a) => a.id === id);

/** A name in its short form: a skill without its plugin, a project as people know it. */
export const shortName = (kind, name) =>
  kind === 'skill' ? shortSkill(name).short : kind === 'project' ? displayName(name) : String(name ?? '');

/** The address of a step: { ask, from, v, in, draft, start, edit } → "#/new?…". */
export function newHref(p = {}) {
  const s = ['ask', 'from', 'v', 'in', 'draft', 'start', 'edit']
    .filter((k) => p[k])
    .map((k) => `${k}=${encodeURIComponent(p[k])}`)
    .join('&');
  return `#/new${s ? `?${s}` : ''}`;
}
/**
 * From a number to asking about it: the review of a new campaign that asks the agents of one thing about its cost, ready to turn on.
 * kind: skill | routine | project | server | model, any other or none is about everything. project: only there.
 */
export function askAgentsHref({ kind = '', name = '', project = '' } = {}) {
  const from = kind === 'server' ? 'mcp' : kind;
  if (!KIND[from] || !name) return newHref({ ask: 'cost', from: 'every' });
  return newHref({ ask: 'cost', from, v: name, in: from === 'project' ? '' : project });
}
/** Which step an address is: { step: 'ask' | 'about' | 'all' | 'review', edit, ask, from, v, in, draft, via }. via: the address of its draft. */
export function parseNew(hash = '') {
  const s = new URLSearchParams(String(hash).split('?')[1] ?? '');
  const from = PRESETS.some((p) => p.id === s.get('from')) ? s.get('from') : '';
  const ask = askOf(s.get('ask')) || KIND[s.get('ask')] ? s.get('ask') : '';
  const draft = s.get('draft') ?? '';
  const v = (s.get('v') ?? '').trim();
  const place = v && KIND[from] && from !== 'project' ? (s.get('in') ?? '').trim() : '';
  if (draft || from) {
    const at = draft ? { draft } : { ask: askOf(ask) ? ask : '', from, v, in: place };
    return {
      step: 'review',
      edit: Boolean(s.get('edit')),
      ask: '',
      from: '',
      v: '',
      in: '',
      draft: '',
      ...at,
      via: newHref(at),
    };
  }
  return {
    step: ask ? 'about' : s.get('start') === 'all' ? 'all' : 'ask',
    edit: false,
    ask,
    from: '',
    v: '',
    in: '',
    draft: '',
    via: '',
  };
}
/** The step before an address, for a page opened straight on it (else the browser's own history says it). */
export function parentOf(hash) {
  const p = parseNew(hash);
  if (p.edit) return p.via;
  if (p.step === 'review') return p.ask ? newHref({ ask: p.ask }) : '#/new';
  return p.step === 'ask' ? '#/campaigns' : p.step === 'about' && KIND[p.ask] ? newHref({ start: 'all' }) : '#/new';
}

export const NAME_MAX = 40;
/** A question as the name of its campaign: cut after a whole word. */
export const nameFrom = (text) =>
  text.length > NAME_MAX
    ? `${text
        .slice(0, NAME_MAX)
        .replace(/\s+\S*$/, '')
        .slice(0, NAME_MAX - 1)}…`
    : text;
/** The campaign's name from what it asks and what it is about: the thing's name is cut before the sentence is, and the project is left out first. */
export function nameOf({ ask = '', from = '', v = '', in: place = '' } = {}) {
  const whole = place && v ? `${nameOf({ ask, from, v })} in ${shortName('project', place)}` : '';
  if (whole && whole.length <= NAME_MAX && !whole.includes('…')) return whole;
  const a = askOf(ask);
  const x = shortName(from, v);
  const say = a ? a.name : KIND[from] ? (n) => `${n} ${KIND[from][1].toLowerCase()}` : null;
  if (!x || !say) return a?.all ?? KIND[from]?.[3] ?? '';
  const room = NAME_MAX - say('').length;
  return say(x.length > room ? `${x.slice(0, room - 1).trimEnd()}…` : x);
}

/** So many answers are asked for at first: enough to say more than chance, few enough to be there in days. */
export const GOAL = 20;
export const GOALS = [10, 20, 50, 100, 200];
/** What asking after one task costs until it was measured here: the session is read once more from the cache, and a few lines are written. */
const ASK_USD = 0.05;
const usd = (v) => (v < 0.995 ? `$${Math.max(v, 0.01).toFixed(2)}` : `$${Math.round(v)}`);
/** When a campaign will have its answers, from how many tasks it could ask after in the last 30 days: "about 2 weeks", or '' when none came up. */
export function waitWords(goal, tasks) {
  if (!goal || !(tasks > 0)) return '';
  const days = (goal * 30) / tasks;
  if (days < 1.5) return days < 0.75 ? 'less than a day' : 'about a day';
  if (days < 11.5) return `about ${Math.round(days)} days`;
  if (days < 60) return `about ${Math.round(days / 7)} weeks`;
  return days < 365 ? `about ${Math.round(days / 30)} months` : 'more than a year';
}
/** The rest of the line "Until 20 tasks answered, about 2 weeks, about $1". cost: what one task costs here, as measured, or null. asks: does it ask anything. */
export const untilWords = ({ goal, tasks = 0, cost = null, asks = true }) =>
  [waitWords(goal, tasks), goal && asks ? `about ${usd(goal * (cost ?? ASK_USD))}` : ''].filter(Boolean).join(', ');

/**
 * What a typed sentence is about, when it names something agents worked with: { f, v, in? }, or null. "Why does fix-flaky-tests cost so much in
 * checkout?" is about one skill in one project, not about every agent of the company. A name that is also a plain word counts only where the
 * sentence says what it is: "the deploy skill", "in web". d: { skill: [...], routine: [...], mcp: [...], project: [...] }.
 */
export function namedIn(text, d = {}) {
  const said = ` ${String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}/:._-]+/gu, ' ')
    .replace(/[/:._-]+(?=\s|$)/g, '')
    .trim()} `;
  const at = (kind, name) => {
    const n = name.toLowerCase();
    if (n.length < 2 || !said.includes(` ${n} `)) return false;
    if (/[-_:./\d]/.test(n)) return true;
    const word = { skill: 'skill', routine: 'routine', mcp: '(?:mcp )?server', project: 'project' }[kind];
    const its = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(
      ` ${its} ${word}s? | ${word} ${its} ${kind === 'project' ? `| (?:in|on|for|inside|from) (?:the )?${its} ` : ''}`,
    ).test(said);
  };
  const find = (kind) =>
    (d[kind] ?? [])
      .filter((name) => name && [name, shortName(kind, name)].some((x) => at(kind, x)))
      .sort((a, b) => shortName(kind, b).length - shortName(kind, a).length)[0];
  const place = find('project');
  for (const f of ['routine', 'skill', 'mcp']) {
    const v = find(f);
    if (v) return { f, v, ...(place && place.toLowerCase() !== v.toLowerCase() ? { in: place } : {}) };
  }
  return place ? { f: 'project', v: place } : null;
}

const whenOf = (id) => (WHENS.find((w) => w.id === id) ?? WHENS[0]).conditions;
/**
 * A new campaign's draft, the shape the full form (FORM of web/campaign-form.mjs) edits too. text: the question somebody typed, for a blank one.
 * in: the project it keeps to.
 */
export function newForm({ ask = '', from = 'every', v = '', in: place = '', text = '' } = {}) {
  const p = PRESETS.find((x) => x.id === from) ?? PRESETS.find((x) => x.id === 'every');
  const a = askOf(ask);
  const base = [
    ...baseConditions(p.base, v || (KIND[p.base] ? '' : (p.pattern ?? ''))),
    ...(place && p.base !== 'project' ? [{ f: 'project', v: place }] : []),
  ];
  const items = (a ? a.items(!v, p.base) : p.items.filter((x) => !x.rec)).map((x) => {
    const conditions = [...base, ...whenOf(x.when)].map((c) => ({ ...c }));
    return x.type === 'measure'
      ? { type: 'measure', metric: x.metric, conditions }
      : {
          type: 'question',
          text: x.text,
          kind: x.kind,
          good: x.good ?? 'yes',
          problems: Boolean(x.problems),
          told: true,
          conditions,
        };
  });
  const blank = !items.length;
  if (blank)
    items.push(guessTone({ type: 'question', text, kind: 'yes_no', good: 'yes', problems: false, conditions: [] }));
  return {
    key: 'new',
    id: null,
    name: blank ? '' : nameOf({ ask, from, v, in: place }) || p.name,
    autoName: !blank,
    ask,
    from: p.id,
    topic: blank ? PRESETS[0].id : p.id,
    open: blank ? 0 : null,
    fresh: false,
    focus: blank,
    targets: { everyone: true, teams: [], people: [] },
    goal: GOAL,
    items,
  };
}

/**
 * What the whole campaign is about: { f, v } (f '' for every task), with in when it keeps to one project, or null when its pieces do not
 * share one thing, which only the full form can change.
 */
export function targetOf(items = []) {
  const base = sharedBase(items);
  const loose = items.some((it) =>
    (it.conditions ?? []).some((c) => BASE_FIELDS.includes(c.f) && !base.some((b) => b.f === c.f)),
  );
  const place = base.length === 2 ? base.find((b) => b.f === 'project' && b.v) : null;
  const thing = base.find((b) => b !== place);
  if (loose || base.length > (place ? 2 : 1) || (place && !KIND[thing.f])) return null;
  return thing ? { f: thing.f, v: thing.v ?? '', ...(place ? { in: place.v } : {}) } : { f: '', v: '' };
}
/** Points every question and measure at something else, each keeping its own condition. place: the project it keeps to, '' for all of them. */
export function setTarget(items, f, v = '', place = '') {
  const was = targetOf(items);
  for (const it of items)
    it.conditions = [
      ...(f ? [{ f, v: v || (KIND[f] ? null : '') }] : []),
      ...(place && KIND[f] && f !== 'project' ? [{ f: 'project', v: place }] : []),
      ...it.conditions.filter((c) => !was || (c.f !== was.f && !(was.in && c.f === 'project'))),
    ];
}
const key = (cs) =>
  cs
    .map((c) => `${c.f}=${c.v ?? ''}`)
    .sort()
    .join('&');
const ownOf = (it, base) =>
  (it.conditions ?? []).filter(
    (c) => !base.some((b) => b.f === c.f && String(b.v ?? '').toLowerCase() === String(c.v ?? '').toLowerCase()),
  );
/** When one question or measure fires, as an id of WHENS, or '' for a condition of its own. */
export const whenIdOf = (it, base = []) => WHENS.find((w) => key(w.conditions) === key(ownOf(it, base)))?.id ?? '';
/**
 * What to ask the server for how often a campaign would have come up in the last 30 days (/api/app/ask-pace), or null where nobody knows: how often
 * something fails, or takes long.
 */
export function paceQuery({ items, targets }) {
  const t = targetOf(items);
  const asks = items.filter((it) => it.type === 'question');
  const base = sharedBase(items);
  if (!t || (asks.length && !asks.some((it) => whenIdOf(it, base) === 'always'))) return null;
  const q = new URLSearchParams();
  for (const k of ['f', 'v', 'in']) if (t[k]) q.set(k, t[k]);
  for (const k of ['teams', 'people']) if (!targets.everyone && targets[k].length) q.set(k, targets[k].join(','));
  if (asks.length) q.set('asks', asks.length);
  return q.toString();
}
/** Sets when one question fires, keeping what the whole campaign is about. */
export function setWhen(it, id, base = []) {
  it.conditions = [...base.map((c) => ({ ...c })), ...whenOf(id).map((c) => ({ ...c }))];
}

/**
 * Everything a campaign can be about, one list: the most used of each kind first, the kinds taking turns so each shows early.
 * d: { skill: [...], project: [...], … } names in order of use. Machine-made names are marked hidden: only a search finds them.
 * Two skills with one short name show their plugin too (hint).
 */
export function thingsOf(d = {}, kinds = KINDS.map((k) => k[0])) {
  const lists = kinds.map((k) => {
    const seen = new Set();
    return (d[k] ?? [])
      .filter((n) => n && !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()))
      .map((name) => ({ kind: k, name, label: shortName(k, name), hint: '', hidden: /^(local_|_)/.test(name) }));
  });
  const out = [];
  for (let i = 0; lists.some((l) => i < l.length); i += 1) for (const l of lists) if (l[i]) out.push(l[i]);
  const count = new Map();
  for (const x of out) count.set(`${x.kind}:${x.label}`, (count.get(`${x.kind}:${x.label}`) ?? 0) + 1);
  for (const x of out)
    if (count.get(`${x.kind}:${x.label}`) > 1 && x.label !== x.name)
      x.hint = x.kind === 'skill' ? shortSkill(x.name).plugin : x.name;
  return out;
}
/** The things a search finds, best first: the name starts with it, a word of it does, it is somewhere in it. */
export function findThings(things, text) {
  const t = String(text ?? '')
    .trim()
    .toLowerCase();
  if (!t) return things.filter((x) => !x.hidden);
  const score = (x) => {
    const l = x.label.toLowerCase();
    if (l === t) return 0;
    if (l.startsWith(t)) return 1;
    if (l.split(/[^a-z0-9]+/).some((w) => w.startsWith(t))) return 2;
    return l.includes(t) || x.name.toLowerCase().includes(t) ? 3 : KIND[x.kind][1].toLowerCase().startsWith(t) ? 4 : -1;
  };
  return things
    .map((x, i) => [score(x), i, x])
    .filter(([s]) => s >= 0)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([, , x]) => x);
}

// ---------- where Back goes ----------

/** The addresses of this tab's history, by their number, as far as this page load saw them. */
export const STACK = [];
/** Numbers each entry of the browser's history (state.nc), so a page knows if there is one of ours to go back to. Call once. */
export function trackDepth(win = globalThis.window) {
  if (!win?.history?.replaceState) return;
  const put = (nc) => win.history.replaceState({ ...(win.history.state ?? {}), nc }, '');
  if (win.history.state?.nc == null) put(0);
  let last = win.history.state?.nc ?? 0;
  STACK[last] = win.location.hash;
  win.addEventListener('hashchange', () => {
    if (win.history.state?.nc == null) {
      put(last + 1);
      STACK.length = last + 1;
    }
    last = win.history.state?.nc ?? last + 1;
    STACK[last] = win.location.hash;
  });
}
/** The address Back goes to, '' when it is not one of ours. */
export const cameFrom = () => STACK[(globalThis.history?.state?.nc ?? 0) - 1] ?? '';
/**
 * How many entries Back goes from entry `at`. A draft's own pages (its form, "Add a question", the campaign it became before
 * an Undo) are one step: from the form it goes to the review, from the review to what came before all of them.
 */
export function stepsBack(stack, at) {
  const here = parseNew(stack[at]);
  if (here.step !== 'review') return 1;
  let i = at - 1;
  for (; i >= 0 && stack[i]; i -= 1) {
    const p = /^#\/new(\?|$)/.test(stack[i]) ? parseNew(stack[i]) : null;
    if (here.edit && p?.via === here.via && !p.edit) return at - i;
    if (p?.via === here.via || stack[i] === '#/add/new') continue;
    if (stack[i].startsWith('#/c/') && i > 0 && stack[i - 1]?.startsWith(here.via)) continue;
    break;
  }
  return i < 0 ? 0 : here.edit ? (stack[i] ? 0 : 1) : at - i;
}
