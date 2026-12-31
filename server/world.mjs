// The world of Home: every project, skill, MCP server, model, routine, person and theme of a
// workspace, each with its value in this period and in the period before, and the same two values inside every project.
// Nothing is capped and nothing is left out, so what the screen adds up is what the total says: the projects, the models and
// the people each add up to the cost of the workspace, and inside a project its models and its people add up to the project.
// Skills and routines do not (a session may run none, and a skill may run inside another), and MCP servers count calls.
import { costSqlOf, isPriced, priceOf } from './prices.mjs';
import { costRows } from './cost.mjs';
import { routinesReport, NEEDS_LOOK } from './routines.mjs';
import { sessionsTwice } from './runs.mjs';
import { enoughKnown, newComputers, rowsOf } from './computers.mjs';

const DAY = 86400000;
const dayAgo = (n, today) => new Date(today - n * DAY).toISOString().slice(0, 10);
const r4 = (v) => Math.round((v ?? 0) * 1e4) / 1e4;
const pair = (v) => ({ now: r4(v?.[0]), before: r4(v?.[1]) });
/** What else is counted for a kind, in the order of its two places in a row of `in`: active minutes, sessions, uses, seconds, tokens, runs. */
export const MORE = {
  project: ['minutes', 'sessions'],
  person: ['minutes', 'sessions'],
  skill: ['uses', 'seconds'],
  model: ['tokens'],
  routine: ['runs', 'minutes'],
};

/** What runs with no skill cost is said of a project when its recorded runs hold this much of its cost: not every computer sends them. */
const NEARLY_ALL = 0.9;

/** The first day with usage, a session or an answer, or null: a period that ended before it is not one to compare with. */
export function firstDayOf(db, ws) {
  const usage = db.get(
    `SELECT MIN((SELECT MIN(m.day) FROM usage_models m WHERE m.workspace_id = u.workspace_id AND m.user_id = u.id)) AS d
    FROM users u WHERE u.workspace_id = ?`,
    ws,
  ).d;
  const run = db.get('SELECT MIN(start_at) AS d FROM runs WHERE workspace_id = ?', ws).d;
  const said = db.get('SELECT MIN(at) AS d FROM answers WHERE workspace_id = ?', ws).d;
  return {
    usage,
    any:
      [usage, run, said]
        .filter(Boolean)
        .map((d) => d.slice(0, 10))
        .sort()[0] ?? null,
  };
}
/**
 * Whether a period can be set against the one before it: only when usage starts on or before `prev`, the first day of that earlier
 * period, and when most of this one comes from computers known since then (enoughKnown). Known for a part of it, every figure would seem to
 * rise. This is the one rule of every page. now: the period itself, { from, to, zone }, to excluded.
 */
export const comparable = (db, ws, prev, now = null) => {
  const { usage } = firstDayOf(db, ws);
  return Boolean(usage) && usage <= prev && (!now || enoughKnown(db, ws, prev, now));
};

/**
 * The world of the last `days` days (today included) against the `days` before.
 * Answers { days, from, to, before: { from, to } | null (too little is known of it), firstDay, lastDay, name, machines, connected, totals,
 * projects, things }:
 * - totals: { cost, errors, answers, minutes, sessions, people }, each { now, before }, and unpriced: the models without a known price,
 *   which the cost leaves out;
 * - projects: the names of the projects, in the order `in` counts them;
 * - things: [{ kind, name, label?, uid?, byItself?, price?, unit, now, before, more?, errors?, answers?, alert?, state?, in }]
 *   kind: project | skill | server | model | routine | person | theme. unit: usd, calls (servers) or answers (themes).
 *   errors: failed tool calls { now, before }: of a project from its days, of a skill or a routine from its recorded runs;
 *   absent for a kind they are not counted for. priced: false when its cost is 0 only because its models have no known price, with
 *   tokens: { now, before }, what those models used. answers: what agents answered { now, before }.
 *   price: of a model on the price list, { input, output }, in dollars per million tokens.
 *   more: { <what>: { now, before } }, the other figures of its kind (MORE). Sessions are each counted once, so those of the projects
 *   can add up to more than the total: a session can work in two.
 *   byItself: of a person, what their routines cost: { now, before, top: { name, now } | null }, top the largest of them.
 *   in: { <index of the project>: [now, before, errors now, errors before, answers now, answers before, then the pairs of `more`] },
 *   zeros at the end left out. The sessions of a person are not split by project.
 * - answered: { skill, server }, each { now, before, in: { <project>: [now, before] } }: how many answers came from a task that
 *   used one. A task can use several, so the answers of the skills add up to more than this.
 * - placed: { <project>: [now, before] }: how many of its failed calls were in a skill or a routine.
 * - unnamed: { <project>: dollars }: what the runs with no skill and no routine cost in this period, where the recorded runs hold nearly all of
 *   what the project cost. Without it a list of its skills reads as if it were all.
 * - connected: { n, day, cost } | null, the computers that are not known over both periods (computers.mjs) and did something in this one: a
 *   computer that connects brings its last days along, so its figures would read as a rise. day: when the first of them connected; cost:
 *   their part of the total. The cloud runs of somebody new are no computer of their own beside one of theirs.
 *   fresh and freshBefore, on totals.cost and on a thing, are the part of now and of before by them, freshIn the same inside each project:
 *   { <project>: [now, before] }. Absent when 0. What the others did is (now - fresh) against (before - freshBefore).
 * - since, on a thing used now and not in the period before: its first day ever. Later than `before.to` it is new; earlier, it rested.
 * A thing used only in the period before is there too, with now at 0.
 */
export function worldData(db, ws, days, { today = Date.now(), zone = 0, name = 'Workspace', week = null } = {}) {
  const from = dayAgo(days - 1, today);
  // In the running week there is no period before: nothing of it is read.
  const prev = week?.running ? from : dayAgo(2 * days - 1, today);
  const end = dayAgo(-1, today); // a day after the reader's own waits for them
  const compared = !week?.running && comparable(db, ws, prev, { from, to: end, zone });
  /** The computers that are not known over both periods, and what tells their rows in SQL. */
  const newer = compared ? newComputers(db, ws, prev, zone) : [];
  const theirs = newer.length ? rowsOf(newer) : null;
  const things = new Map();
  const projects = [];
  const at = new Map();
  const place = (p) => {
    if (!at.has(p)) {
      at.set(p, projects.length);
      projects.push(p);
    }
    return at.get(p);
  };
  const get = (kind, nm) => {
    const id = `${kind}:${nm}`;
    if (!things.has(id)) things.set(id, { kind, name: nm, v: {}, in: new Map() });
    return things.get(id);
  };
  /** Adds `value` to one figure (0 value, 2 errors, 4 answers, 6 and 8 the pairs of MORE) of a thing, whole and inside its project. */
  const put = (kind, nm, project, slot, day, value) => {
    if (nm == null || nm === '' || !value) return;
    const t = get(kind, nm);
    const w = day >= from ? 0 : 1;
    (t.v[slot] ??= [0, 0])[w] += value;
    if (project == null || project === '') return;
    const p = place(project);
    if (!t.in.has(p)) t.in.set(p, new Array(10).fill(0));
    t.in.get(p)[slot + w] += value;
  };
  /** The part of a thing by computers that are new. */
  const fresh = (kind, nm, project, day, value) => {
    if (nm == null || nm === '' || !value) return;
    const t = get(kind, nm);
    const w = day >= from ? 0 : 1;
    (t.fresh ??= [0, 0])[w] += value;
    if (project) ((t.freshIn ??= {})[place(project)] ??= [0, 0])[w] += value;
  };
  // The models by their names: walking down the whole price list for every row of a year takes longer than reading it.
  const price = costSqlOf(
    db
      .all('SELECT DISTINCT model FROM usage_models WHERE workspace_id = ? AND day >= ? AND day < ?', ws, prev, end)
      .map((r) => r.model),
  );
  // One query for the dollars of projects, models and people, so the three can only add up to the same total.
  const half = `CASE WHEN day >= '${from}' THEN '${from}' ELSE '${prev}' END`;
  let lastDay = null;
  const cost = [0, 0];
  const costFresh = [0, 0];
  const rows = costRows(ws, { from: prev, to: end, price });
  const unpriced = new Set();
  /** Tokens of models without a known price, by thing: what its cost leaves out. */
  const untold = new Map();
  const leaveOut = (kind, nm, day, n) => {
    const id = `${kind}:${nm}`;
    if (!untold.has(id)) untold.set(id, [0, 0]);
    untold.get(id)[day >= from ? 0 : 1] += n;
  };
  for (const r of db.all(
    `SELECT project, model, user_id AS uid, ${half} AS day, ${theirs ? theirs.sql('') : 0} AS fresh, MAX(day) AS last, SUM(cost) AS v,
    SUM(input + output + cache_read + cache_write) AS tokens FROM ${rows.sql} m GROUP BY project, model, user_id, 4, 5`,
    ...(theirs ? [theirs.arg] : []),
    ...rows.args,
  )) {
    if (r.last > (lastDay ?? '')) lastDay = r.last;
    if (!r.v && r.tokens > 0 && !isPriced(r.model)) {
      if (r.day >= from) unpriced.add(r.model);
      for (const [kind, nm] of [
        ['project', r.project],
        ['model', r.model],
        ['person', r.uid],
      ])
        leaveOut(kind, nm, r.day, r.tokens);
    }
    cost[r.day >= from ? 0 : 1] += r.v ?? 0;
    put('project', r.project, r.project, 0, r.day, r.v);
    put('model', r.model, r.project, 0, r.day, r.v);
    put('model', r.model, r.project, 6, r.day, r.tokens);
    put('person', r.uid, r.project, 0, r.day, r.v);
    if (r.fresh) {
      costFresh[r.day >= from ? 0 : 1] += r.v ?? 0;
      fresh('project', r.project, r.project, r.day, r.v);
      fresh('model', r.model, r.project, r.day, r.v);
      fresh('person', r.uid, r.project, r.day, r.v);
    }
  }
  for (const r of db.all(
    `SELECT skill AS name, project, ${half} AS day, SUM(${price('k.')}) AS v FROM usage_skills k
    WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY skill, project, 3`,
    ws,
    prev,
    end,
  ))
    put('skill', r.name, r.project, 0, r.day, r.v);
  for (const r of db.all(
    `SELECT kind = 'mcp' AS mcp, name, project, ${half} AS day, SUM(uses) AS v FROM usage_tools
    WHERE workspace_id = ? AND kind IN ('mcp', 'skill') AND day >= ? AND day < ? GROUP BY kind, name, project, 4`,
    ws,
    prev,
    end,
  ))
    put(r.mcp ? 'server' : 'skill', r.name, r.project, r.mcp ? 0 : 6, r.day, r.v);
  /** What ran by itself on a person's account: a map of their id → { <routine>: [now, before] }. */
  const byItself = new Map();
  for (const r of db.all(
    `SELECT routine AS name, project, user_id AS uid, ${half} AS day, SUM(${price('x.')}) AS v FROM usage_routines x
    WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY routine, project, user_id, 4`,
    ws,
    prev,
    end,
  )) {
    put('routine', r.name, r.project, 0, r.day, r.v);
    if (!byItself.has(r.uid)) byItself.set(r.uid, {});
    (byItself.get(r.uid)[r.name] ??= [0, 0])[r.day >= from ? 0 : 1] += r.v;
  }
  if (theirs)
    for (const [kind, table, col, value, only] of [
      ['skill', 'usage_skills', 'skill', price('x.'), ''],
      ['routine', 'usage_routines', 'routine', price('x.'), ''],
      ['server', 'usage_tools', 'name', 'uses', " AND kind = 'mcp'"],
    ])
      for (const r of db.all(
        `SELECT ${col} AS name, project, ${half} AS day, SUM(${value}) AS v FROM ${table} x WHERE workspace_id = ?
        AND ${theirs.sql('x.')} AND day >= ? AND day < ?${only} GROUP BY ${col}, project, 3`,
        ws,
        theirs.arg,
        prev,
        end,
      ))
        fresh(kind, r.name, r.project, r.day, r.v);

  if (untold.size) {
    for (const [kind, table, col] of [
      ['skill', 'usage_skills', 'skill'],
      ['routine', 'usage_routines', 'routine'],
    ]) {
      for (const r of db.all(
        `SELECT ${col} AS name, model, ${half} AS day, SUM(input + output + cache_read + cache_write) AS tokens FROM ${table}
        WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY ${col}, model, 3`,
        ws,
        prev,
        end,
      ))
        if (r.tokens > 0 && !isPriced(r.model)) leaveOut(kind, r.name, r.day, r.tokens);
    }
  }

  // The other figures of each kind: how long a skill and how often and how long a routine ran, how long agents worked, in how many sessions.
  for (const r of db.all(
    `SELECT skill AS name, project, ${half} AS day, SUM(seconds) AS v FROM usage_skill_time
    WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY skill, project, 3`,
    ws,
    prev,
    end,
  ))
    put('skill', r.name, r.project, 8, r.day, r.v);
  for (const r of db.all(
    `SELECT routine AS name, project, ${half} AS day, SUM(runs) AS runs, SUM(minutes) AS minutes FROM usage_routine_runs
    WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY routine, project, 3`,
    ws,
    prev,
    end,
  )) {
    put('routine', r.name, r.project, 6, r.day, r.runs);
    put('routine', r.name, r.project, 8, r.day, r.minutes);
  }
  for (const r of db.all(
    `SELECT project, user_id AS uid, ${half} AS day, SUM(minutes) AS v FROM usage_days
    WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY project, user_id, 3`,
    ws,
    prev,
    end,
  )) {
    put('project', r.project, r.project, 6, r.day, r.v);
    put('person', r.uid, r.project, 6, r.day, r.v);
  }
  const sessions = sessionsTwice(db, ws, { prev, from, to: end });
  for (const [i, day] of [from, prev].entries()) {
    for (const [k, n] of sessions[i].project) put('project', k, k, 8, day, n);
    for (const [k, n] of sessions[i].user_id) put('person', k, null, 8, day, n);
  }

  // Failed tool calls. A project's come from its days; a skill's and a routine's only from the runs the hook recorded.
  const errors = [0, 0];
  const placed = {}; // those known to be in a skill or a routine, by project: one that was in both counts once
  for (const r of db.all(
    `SELECT project, ${half} AS day, SUM(errors) AS v FROM usage_days WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY project, 2`,
    ws,
    prev,
    end,
  )) {
    errors[r.day >= from ? 0 : 1] += r.v ?? 0;
    put('project', r.project, r.project, 2, r.day, r.v);
  }
  for (const r of db.all(
    `SELECT project, skill, routine, ${half} AS day, SUM(errors) AS v FROM runs
    WHERE workspace_id = ? AND day >= ? AND day < ? AND errors > 0 GROUP BY project, skill, routine, 4`,
    ws,
    prev,
    end,
  )) {
    put('skill', r.skill, r.project, 2, r.day, r.v);
    put('routine', r.routine, r.project, 2, r.day, r.v);
    if (r.project && (r.skill || r.routine)) (placed[place(r.project)] ??= [0, 0])[r.day >= from ? 0 : 1] += r.v;
  }

  const unnamed = {};
  for (const r of db.all(
    `SELECT project, SUM(cost) AS v, SUM(CASE WHEN skill IS NULL AND routine IS NULL THEN cost ELSE 0 END) AS own FROM runs
    WHERE workspace_id = ? AND day >= ? AND day < ? AND project IS NOT NULL GROUP BY project`,
    ws,
    from,
    end,
  )) {
    const all = things.get(`project:${r.project}`)?.v[0]?.[0] ?? 0;
    if (r.own > 0 && r.v >= NEARLY_ALL * all) unnamed[place(r.project)] = r4(Math.min(r.own, all));
  }

  // What agents answered: per project, per person, per theme they named, and per skill and server of the task it was about.
  const answers = [0, 0];
  const answered = { skill: { sum: [0, 0], in: {} }, server: { sum: [0, 0], in: {} } };
  const count = (kind, project, day, n) => {
    const w = day >= from ? 0 : 1;
    answered[kind].sum[w] += n;
    if (project) (answered[kind].in[place(project)] ??= [0, 0])[w] += n;
  };
  const labels = new Map(
    db.all('SELECT slug, label FROM themes WHERE workspace_id = ?', ws).map((t) => [t.slug, t.label]),
  );
  // A task's skills and servers: names with commas between, as the plugin's tasks are stored; a JSON list is read too.
  const list = (text) => {
    let l = null;
    try {
      l = JSON.parse(text || '[]');
    } catch {
      /* names with commas between */
    }
    return [
      ...new Set(
        l && typeof l === 'object'
          ? Array.isArray(l)
            ? l
            : Object.keys(l)
          : String(text ?? '')
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean),
      ),
    ];
  };
  // The day of an answer is the reader's.
  const real = (day) => new Date(Date.parse(`${day}T00:00:00Z`) - zone * 60000).toISOString();
  const said = zone
    ? `strftime('%Y-%m-%d', a.at, '${zone > 0 ? '+' : ''}${Math.trunc(zone)} minutes')`
    : 'substr(a.at, 1, 10)';
  // An answer does not say its computer: it is new where all of its person is.
  const newPeople = new Set(newer.filter((c) => c.machine == null).map((c) => c.uid));
  // Answers alike in all of this are one row: a large team has too many to hold one by one.
  for (const r of db.all(
    `SELECT COALESCE(a.project, t.project) AS project, a.user_id AS uid, a.theme AS theme, MAX(${said}) AS day,
    t.skills AS skills, t.mcps AS mcps, COUNT(*) AS n
    FROM answers a LEFT JOIN tasks t ON t.workspace_id = a.workspace_id AND t.task_id = a.task_id
    WHERE a.workspace_id = ? AND a.at >= ? AND a.at < ? GROUP BY 1, 2, 3, ${said} >= '${from}', 5, 6`,
    ws,
    zone ? real(prev) : prev,
    real(end),
  )) {
    answers[r.day >= from ? 0 : 1] += r.n;
    put('project', r.project, r.project, 4, r.day, r.n);
    put('person', r.uid, r.project, 4, r.day, r.n);
    if (r.theme !== 'none') {
      // 'none': the agent named no theme
      put('theme', r.theme, r.project, 4, r.day, r.n);
      if (newPeople.has(r.uid)) fresh('theme', r.theme, r.project, r.day, r.n);
    }
    for (const [kind, used] of [
      ['skill', list(r.skills)],
      ['server', list(r.mcps)],
    ]) {
      for (const s of used) put(kind, s, r.project, 4, r.day, r.n);
      if (used.length) count(kind, r.project, r.day, r.n);
    }
  }

  // A routine that stopped, is off or waits for its first run says so. A failed call is no reason to look: 3 of 30 runs have one, and Failures counts them.
  for (const r of routinesReport(db, ws, days, { week }, today).routines) {
    const t =
      things.get(`routine:${r.name}`) ??
      [...things.values()].find((x) => x.kind === 'routine' && x.name.toLowerCase() === r.name.toLowerCase());
    if (!t) continue;
    t.state = r.state;
    t.alert = NEEDS_LOOK.has(r.state);
  }

  const names = new Map(db.all('SELECT id, name FROM users WHERE workspace_id = ?', ws).map((u) => [u.id, u.name]));
  const since = compared ? firstDays(db, ws, [...things.values()], zone) : new Map();
  const UNIT = { server: 'calls', theme: 'answers' };
  const COUNTS_ERRORS = new Set(['project', 'skill', 'routine']);
  const trim = (row) => {
    const out = row.map(r4);
    while (out.length > 1 && !out[out.length - 1]) out.pop();
    return out;
  };
  /**
   * What cost a person without a hand of theirs. What a person cost can be what Claude Code reported, and a routine is counted at list prices:
   * it is never more than all of it.
   */
  const alone = (t) => {
    const list = Object.entries(byItself.get(t.name) ?? {});
    const all = [0, 1].map((w) =>
      Math.min(
        list.reduce((a, [, v]) => a + v[w], 0),
        t.v[0]?.[w] ?? 0,
      ),
    );
    const [top] = list.filter(([, v]) => v[0] > 0).sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0]));
    return { ...pair(all), top: top && r4(all[0]) ? { name: top[0], now: r4(Math.min(top[1][0], all[0])) } : null };
  };
  const silent = (t) => {
    const n = untold.get(`${t.kind}:${t.name}`);
    return n && !t.v[0]?.[0] && (n[0] || !t.v[0]?.[1]) ? { priced: false, tokens: pair(n) } : {};
  };
  const listed = (t) => {
    const p = t.kind === 'model' ? priceOf(t.name) : null;
    return p ? { price: { input: p[1], output: p[2] } } : {};
  };
  const out = [...things.values()]
    .map((t) => ({
      kind: t.kind,
      name: t.kind === 'person' ? (names.get(t.name) ?? 'Someone') : t.name,
      ...(t.kind === 'person' ? { uid: t.name, byItself: alone(t) } : {}),
      ...(t.kind === 'theme' ? { label: labels.get(t.name) ?? t.name.replace(/[-_]+/g, ' ') } : {}),
      unit: UNIT[t.kind] ?? 'usd',
      ...pair(t.kind === 'theme' ? t.v[4] : t.v[0]),
      ...freshOf(t.fresh),
      ...(t.freshIn ? { freshIn: Object.fromEntries(Object.entries(t.freshIn).map(([p, v]) => [p, v.map(r4)])) } : {}),
      ...(since.has(t) ? { since: since.get(t) } : {}),
      ...silent(t),
      ...listed(t),
      ...(MORE[t.kind] ? { more: Object.fromEntries(MORE[t.kind].map((k, i) => [k, pair(t.v[6 + 2 * i])])) } : {}),
      ...(COUNTS_ERRORS.has(t.kind) ? { errors: pair(t.v[2]) } : {}),
      ...(t.kind === 'model' || t.kind === 'routine' ? {} : { answers: pair(t.v[4]) }),
      ...(t.state ? { state: t.state, alert: Boolean(t.alert) } : {}),
      in: Object.fromEntries([...t.in].map(([p, row]) => [p, trim(row)])),
    }))
    .sort((a, b) => b.now - a.now || b.before - a.before || a.name.localeCompare(b.name));

  const work = (lo, hi) =>
    db.get(
      `SELECT COALESCE(SUM(minutes), 0) AS minutes, COUNT(DISTINCT user_id) AS people FROM usage_days
      WHERE workspace_id = ? AND day >= ? AND day < ?`,
      ws,
      lo,
      hi,
    );
  const [wn, wb] = [work(from, end), work(prev, from)];
  // Of the new computers those that did something in this period. The cloud runs of a person count where none of their computers does.
  const worked = (c, cond) =>
    db.get(
      `SELECT 1 AS x FROM usage_models WHERE workspace_id = ? AND user_id = ? AND machine ${cond} AND day >= ? AND day < ? LIMIT 1`,
      ws,
      c.uid,
      ...(c.machine == null ? [] : [c.machine]),
      from,
      end,
    );
  const used = newer.filter((c) => c.machine != null && worked(c, '= ?'));
  used.push(...newer.filter((c) => c.machine == null && !used.some((o) => o.uid === c.uid) && worked(c, "GLOB 'c-*'")));
  return {
    days,
    from,
    to: dayAgo(0, today),
    before: compared ? { from: prev, to: dayAgo(days, today) } : null,
    firstDay: firstDayOf(db, ws).usage,
    lastDay,
    name,
    machines: db.get('SELECT COUNT(*) AS n FROM connections WHERE workspace_id = ? AND revoked_at IS NULL', ws).n,
    totals: {
      cost: { ...pair(cost), ...freshOf(costFresh) },
      errors: pair(errors),
      answers: pair(answers),
      minutes: { now: wn.minutes, before: wb.minutes },
      sessions: { now: sessions[0].all, before: sessions[1].all },
      people: { now: wn.people, before: wb.people },
      ...(unpriced.size ? { unpriced: [...unpriced].sort() } : {}),
    },
    answered: Object.fromEntries(Object.entries(answered).map(([k, v]) => [k, { ...pair(v.sum), in: v.in }])),
    placed,
    unnamed,
    connected: used.length ? { n: used.length, day: used.map((c) => c.day).sort()[0], cost: r4(costFresh[0]) } : null,
    projects,
    things: out,
  };
}
/** What new computers add to a figure, of now and of before: absent when 0. */
const freshOf = ([now, before] = [0, 0]) => ({
  ...(r4(now) ? { fresh: r4(now) } : {}),
  ...(r4(before) ? { freshBefore: r4(before) } : {}),
});
/** Where the first day of each kind is found: [table, its column, a condition]. */
const FIRST = {
  project: [
    ['usage_days', 'project'],
    ['usage_models', 'project'],
  ],
  skill: [
    ['usage_skills', 'skill'],
    ['usage_tools', 'name', " AND kind = 'skill'"],
  ],
  server: [['usage_tools', 'name', " AND kind = 'mcp'"]],
  model: [['usage_models', 'model']],
  routine: [
    ['usage_routines', 'routine'],
    ['usage_routine_runs', 'routine'],
  ],
  person: [['usage_models', 'user_id']],
  theme: [['answers', 'theme']],
};
/** The first day ever of the things of a world that were used now and not in the period before: a map of thing → day. Mostly none is. */
function firstDays(db, ws, things, zone) {
  const out = new Map();
  for (const [kind, places] of Object.entries(FIRST)) {
    const ask = new Map();
    for (const t of things) {
      const v = t.kind === kind ? t.v[kind === 'theme' ? 4 : 0] : null;
      if (v?.[0] > 0 && !v[1]) ask.set(t.name, t);
    }
    if (!ask.size) continue;
    for (const [table, col, only = ''] of places)
      for (const r of db.all(
        `SELECT ${col} AS name, MIN(${table === 'answers' ? 'at' : 'day'}) AS d FROM ${table}
        WHERE workspace_id = ?${only} AND ${col} IN (SELECT value FROM json_each(?)) GROUP BY ${col}`,
        ws,
        JSON.stringify([...ask.keys()]),
      )) {
        const [t, d] = [ask.get(r.name), table === 'answers' ? dayAgo(0, Date.parse(r.d) + zone * 60000) : r.d];
        if (!out.has(t) || d < out.get(t)) out.set(t, d);
      }
  }
  return out;
}

/**
 * What agents answered about one thing in the last `days` days, the latest first, and what was said again and again once: { total, rows }, each row
 * { text, yes, theme, times (how often it was said), person (null where several said it), uid, project, at, run (the id of the run it was last said in,
 * or null), question, campaign: { id, name } | null }; total: how many different ones there are.
 * kind: project | skill | routine | server | theme | person. project: only the answers from there. Answers of a deleted question are left out, and
 * a yes or a no without a word: it says nothing where its question is not beside it, and its count stands in the campaign.
 */
export function saidData(db, ws, days, { kind, name, project = null, limit = 6, today = Date.now(), zone = 0 }) {
  const midnight = (n) => new Date(Date.parse(`${dayAgo(n, today)}T00:00:00Z`) - zone * 60000).toISOString();
  const [from, to] = [midnight(days - 1), midnight(-1)];
  // As list() above: names with commas between, or JSON.
  const used = (col) =>
    `EXISTS (SELECT 1
    FROM json_each(CASE WHEN json_valid(t.${col}) THEN t.${col} ELSE '["' || replace(replace(replace(COALESCE(t.${col}, ''),
    '\\', ''), '"', ''), ',', '","') || '"]' END) j WHERE ? IN (trim(j.value), j.key))`;
  const by = new Map([
    ['project', 'COALESCE(a.project, t.project) = ?'],
    ['theme', 'a.theme = ?'],
    ['person', 'a.user_id = ?'],
    ['skill', used('skills')],
    ['server', used('mcps')],
    [
      'routine',
      'EXISTS (SELECT 1 FROM runs r WHERE r.workspace_id = a.workspace_id AND r.id = t.run AND r.routine = ?)',
    ],
  ]).get(kind);
  if (!by || !name) return { total: 0, rows: [] };
  const args = [ws, from, to, name, ...(project ? [project] : [])];
  const sql = `FROM answers a LEFT JOIN tasks t ON t.workspace_id = a.workspace_id AND t.task_id = a.task_id
    JOIN questions q ON q.id = a.question_id AND q.workspace_id = a.workspace_id
    LEFT JOIN campaigns c ON c.id = q.campaign_id AND c.workspace_id = a.workspace_id
    LEFT JOIN users u ON u.id = a.user_id WHERE a.workspace_id = ? AND a.at >= ? AND a.at < ? AND TRIM(COALESCE(a.text, '')) != ''
    AND ${by}${project ? ' AND COALESCE(a.project, t.project) = ?' : ''}`;
  const labels = new Map(
    db.all('SELECT slug, label FROM themes WHERE workspace_id = ?', ws).map((t) => [t.slug, t.label]),
  );
  const once = 'GROUP BY a.question_id, a.yes, TRIM(a.text)';
  return {
    total: db.get(`SELECT COUNT(*) AS n FROM (SELECT 1 ${sql} ${once})`, ...args).n,
    // Beside MAX() the other columns are those of its row (sqlite.org/lang_select.html, "bare columns"): the last time it was said.
    rows: db
      .all(
        `SELECT a.text, a.yes, a.theme, MAX(a.at) AS at, a.user_id AS uid, u.name AS person, COALESCE(a.project, t.project) AS project, t.run,
        COUNT(*) AS times, COUNT(DISTINCT a.user_id) AS people,
        q.text AS question, c.id AS cid, c.name AS cname ${sql} ${once} ORDER BY MAX(a.at) DESC LIMIT ?`,
        ...args,
        limit,
      )
      .map((r) => ({
        text: r.text,
        yes: r.yes == null ? null : Boolean(r.yes),
        theme: r.theme && r.theme !== 'none' ? (labels.get(r.theme) ?? r.theme.replace(/[-_]+/g, ' ')) : null,
        at: r.at,
        times: r.times,
        uid: r.people > 1 ? null : r.uid,
        person: r.people > 1 ? null : (r.person ?? 'Someone'),
        project: r.project,
        run: r.run,
        question: r.question,
        campaign: r.cid ? { id: r.cid, name: r.cname } : null,
      })),
  };
}
