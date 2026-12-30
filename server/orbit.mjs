// The map of a workspace as nodes and links: the workspace, its projects, and the skills, MCP servers and routines each
// project uses. It feeds the suggestions of Campaigns; the drops of Home read server/world.mjs.
// Every node carries its value in this period and in the period before, so the reader can say how it moved. Only what weighs
// most is kept (a few projects, about fourteen satellites); the rest is counted in `more`.
import { costSql, isPriced } from './prices.mjs';
import { costRows } from './cost.mjs';
import { comparable } from './world.mjs';
import { routinesReport, NEEDS_LOOK } from './routines.mjs';
import { sessionsOnce } from './runs.mjs';

const DAY = 86400000;
const dayAgo = (n, today) => new Date(today - n * DAY).toISOString().slice(0, 10);
const r4 = (v) => Math.round((v ?? 0) * 1e4) / 1e4;
/** A series summed into at most `n` equal steps (the last step takes what is left): a tier-2 trend of 90 days in 30 points. */
export function squash(series, n = 30) {
  if (!(series?.length > n)) return series ?? [];
  const k = Math.ceil(series.length / n);
  const out = [];
  for (let i = 0; i < series.length; i += k) out.push(series.slice(i, i + k).reduce((a, v) => a + v, 0));
  return out;
}

/** How many of each kind the orbit shows at most. */
export const ORBIT_CAPS = { projects: 4, satellites: 14, skill: 8, server: 4, routine: 3 };
/**
 * With detail: how many of each kind the constellation sends at most, and the overview
 * (tier 1) it keeps inside them: the same pick as the orbit, with up to 6 projects.
 */
export const DETAIL_CAPS = { projects: 24, skill: 60, server: 24, routine: 16, model: 8, person: 24, total: 150 };
export const TIER1_CAPS = { ...ORBIT_CAPS, projects: 6 };

/** A change as the page shows it: { abs, pct, isNew, gone }. pct is null with nothing before. */
export function changeOf(now, before) {
  const abs = r4(now - before);
  return {
    abs,
    pct: before > 0 ? Math.round((abs / before) * 100) : null,
    isNew: !(before > 0) && now > 0,
    gone: before > 0 && !(now > 0),
  };
}

/**
 * Which satellites the orbit shows, out of every candidate: the ones that weigh most within their kind, a big move counting
 * too, with a cap per kind; a routine that needs a look always gets in. Deterministic: ties go by name.
 * cands: [{ id, kind, value, before, alert }]. Answers the ids kept, in the order they were picked.
 */
export function pickSatellites(cands, caps = ORBIT_CAPS) {
  const max = {};
  const moved = {};
  for (const c of cands) {
    max[c.kind] = Math.max(max[c.kind] ?? 0, c.value);
    moved[c.kind] = Math.max(moved[c.kind] ?? 0, Math.abs(c.value - c.before));
  }
  const weight = { skill: 1, server: 0.8, routine: 0.8 };
  const score = (c) =>
    (c.alert ? 10 : 0) +
    (weight[c.kind] ?? 0.7) *
      ((max[c.kind] ? c.value / max[c.kind] : 0) +
        0.5 * (moved[c.kind] ? Math.abs(c.value - c.before) / moved[c.kind] : 0));
  const ranked = [...cands].sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
  const out = [];
  const per = {};
  for (const c of ranked) {
    if (out.length >= caps.satellites) break;
    if ((per[c.kind] ?? 0) >= (caps[c.kind] ?? caps.satellites)) continue;
    per[c.kind] = (per[c.kind] ?? 0) + 1;
    out.push(c.id);
  }
  return out;
}

/**
 * The orbit of the last `days` days (today included) against the `days` before. compare: false when there is no period before.
 * before is null, here and in every figure below, when usage does not cover the whole period before (world.mjs comparable).
 * Answers { days, from, before: { from, to }, core, totals, nodes, links, more }:
 * - core: { name, value, before, unit: 'usd' } the whole workspace;
 * - totals: { cost, minutes, sessions, people }, each { now, before };
 * - nodes: [{ id, kind: project | skill | server | routine, name, value, before, unit: usd | calls, change, series, beforeSeries,
 *   parent (the project it sits by), projects: [{ name, value }], alert, extra, upIs: bad (cost) | none (calls) }], projects first,
 *   then satellites; a project adds inside (its biggest things) and riser / faller (what moved most inside it);
 * - links: [{ from: project id, to: satellite id, value }], one per project a satellite is used in;
 * - more: how many of each kind are left out.
 */
export function orbitData(
  db,
  ws,
  days,
  {
    today = Date.now(),
    name = 'Workspace',
    caps = ORBIT_CAPS,
    detail = false,
    detailCaps = DETAIL_CAPS,
    compare = true,
    week = null,
  } = {},
) {
  const from = dayAgo(days - 1, today);
  const prev = compare ? dayAgo(2 * days - 1, today) : from;
  const to = dayAgo(0, today);
  const end = dayAgo(-1, today);
  // Nothing is said of a period before that is not wholly known: no before, no change, nothing new.
  const known = compare && comparable(db, ws, prev, { from, to: end });
  const dayList = Array.from({ length: days }, (_, i) => dayAgo(days - 1 - i, today));
  const at = new Map(dayList.map((d, i) => [d, i]));
  const ago = new Map(dayList.map((d, i) => [dayAgo(days, Date.parse(`${d}T12:00:00Z`)), i]));

  /** One thing, by kind and name: what it did each day, now and before, and in which project. */
  const things = new Map();
  const get = (kind, nm) => {
    const id = `${kind}:${nm}`;
    if (!things.has(id))
      things.set(id, {
        id,
        kind,
        name: nm,
        value: 0,
        before: 0,
        series: dayList.map(() => 0),
        beforeSeries: dayList.map(() => 0),
        by: new Map(),
        byBefore: new Map(),
        extra: {},
      });
    return things.get(id);
  };
  const add = (kind, rows) => {
    for (const r of rows) {
      if (!r.name) continue;
      const t = get(kind, r.name);
      const v = r.v ?? 0;
      if (r.day >= from) {
        t.value += v;
        if (at.has(r.day)) t.series[at.get(r.day)] += v;
        if (r.project != null) t.by.set(r.project, (t.by.get(r.project) ?? 0) + v);
      } else {
        t.before += v;
        if (ago.has(r.day)) t.beforeSeries[ago.get(r.day)] += v;
        if (r.project != null) t.byBefore.set(r.project, (t.byBefore.get(r.project) ?? 0) + v);
      }
    }
  };
  const u = costRows(ws, { from: prev, to: end });
  const spent = db.all(
    `SELECT project, model, user_id AS uid, day, SUM(cost) AS v, SUM(input + output + cache_read + cache_write) AS n
    FROM ${u.sql} m GROUP BY project, model, user_id, day`,
    ...u.args,
  );
  const by = (k) => spent.map((r) => ({ name: r[k], project: r.project, day: r.day, v: r.v, n: r.n }));
  const unpriced = [
    ...new Set(spent.filter((r) => r.day >= from && !r.v && r.n > 0 && !isPriced(r.model)).map((r) => r.model)),
  ].sort();
  add('project', by('project'));
  add(
    'skill',
    db.all(
      `SELECT k.skill AS name, k.project AS project, k.day AS day, SUM(${costSql('k.')}) AS v FROM usage_skills k
      WHERE k.workspace_id = ? AND k.day >= ? AND day < ? GROUP BY k.skill, k.project, k.day`,
      ws,
      prev,
      end,
    ),
  );
  add(
    'server',
    db.all(
      `SELECT name, project, day, SUM(uses) AS v FROM usage_tools
      WHERE workspace_id = ? AND kind = 'mcp' AND day >= ? AND day < ? GROUP BY name, project, day`,
      ws,
      prev,
      end,
    ),
  );
  add(
    'routine',
    db.all(
      `SELECT x.routine AS name, x.project AS project, x.day AS day, SUM(${costSql('x.')}) AS v FROM usage_routines x
      WHERE x.workspace_id = ? AND x.day >= ? AND day < ? GROUP BY x.routine, x.project, x.day`,
      ws,
      prev,
      end,
    ),
  );
  const names = new Map(db.all('SELECT id, name FROM users WHERE workspace_id = ?', ws).map((u) => [u.id, u.name]));
  if (detail) {
    // The constellation's detail adds the models (cost by model and project) and the people (cost by person and project).
    add('model', by('model'));
    add('person', by('uid'));
  }

  // What the side panel says besides the value: uses of a skill, sessions of a project, runs and failed calls of a routine.
  const half = (rows, key, set) => {
    for (const r of rows) {
      const t = things.get(`${key}:${r.name}`);
      if (t) set(t, r.day >= from ? 'now' : 'before', r);
    }
  };
  const bump = (t, k, w, v) => {
    t.extra[k] ??= { now: 0, before: 0 };
    t.extra[k][w] += v ?? 0;
  };
  half(
    db.all(
      "SELECT name, day, SUM(uses) AS n FROM usage_tools WHERE workspace_id = ? AND kind = 'skill' AND day >= ? AND day < ? GROUP BY name, day",
      ws,
      prev,
      end,
    ),
    'skill',
    (t, w, r) => bump(t, 'uses', w, r.n),
  );
  half(
    db.all(
      `SELECT project AS name, day, SUM(sessions) AS s, SUM(minutes) AS m, SUM(errors) AS e, SUM(tool_calls) AS c
      FROM usage_days WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY project, day`,
      ws,
      prev,
      end,
    ),
    'project',
    (t, w, r) => {
      bump(t, 'sessions', w, r.s);
      bump(t, 'minutes', w, r.m);
      bump(t, 'errors', w, r.e);
      bump(t, 'calls', w, r.c);
    },
  );
  if (detail) {
    half(by('model'), 'model', (t, w, r) => bump(t, 'tokens', w, r.n));
    half(
      db.all(
        `SELECT user_id AS name, day, SUM(sessions) AS s, SUM(minutes) AS m FROM usage_days
        WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY user_id, day`,
        ws,
        prev,
        end,
      ),
      'person',
      (t, w, r) => {
        bump(t, 'sessions', w, r.s);
        bump(t, 'minutes', w, r.m);
      },
    );
  }
  half(
    db.all(
      'SELECT routine AS name, day, SUM(runs) AS n FROM usage_routine_runs WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY routine, day',
      ws,
      prev,
      end,
    ),
    'routine',
    (t, w, r) => bump(t, 'runs', w, r.n),
  );
  half(
    db.all(
      `SELECT routine AS name, day, SUM(errors) AS n FROM runs
      WHERE workspace_id = ? AND routine IS NOT NULL AND day >= ? AND day < ? GROUP BY routine, day`,
      ws,
      prev,
      end,
    ),
    'routine',
    (t, w, r) => bump(t, 'errors', w, r.n),
  );
  // Who used it: the people behind a project, a skill or a server, most active first.
  const people = (rows, kind) => {
    for (const r of rows) {
      const t = things.get(`${kind}:${r.name}`);
      if (t) (t.people ??= []).push(names.get(r.uid) ?? 'Someone');
    }
  };
  people(
    db.all(
      `SELECT project AS name, user_id AS uid, SUM(minutes) AS n FROM usage_days WHERE workspace_id = ? AND day >= ? AND day < ?
      GROUP BY project, user_id ORDER BY n DESC`,
      ws,
      from,
      end,
    ),
    'project',
  );
  for (const [k, kind] of [
    ['skill', 'skill'],
    ['mcp', 'server'],
  ])
    people(
      db.all(
        `SELECT name, user_id AS uid, SUM(uses) AS n FROM usage_tools
        WHERE workspace_id = ? AND kind = ? AND day >= ? AND day < ? GROUP BY name, user_id ORDER BY n DESC`,
        ws,
        k,
        from,
        end,
      ),
      kind,
    );

  // A routine needs a look when it stopped, is off or waits for its first run (world.mjs).
  const report = routinesReport(db, ws, days, { week }, today);
  for (const r of report.routines) {
    const t =
      things.get(`routine:${r.name}`) ??
      [...things.values()].find((x) => x.kind === 'routine' && x.name.toLowerCase() === r.name.toLowerCase());
    if (!t) continue;
    t.state = r.state;
    t.alert = NEEDS_LOOK.has(r.state);
  }

  const unit = (kind) => (kind === 'server' ? 'calls' : 'usd');
  /** What a rise means: more cost is worse (red); more calls is plain volume (grey). */
  const upIs = (kind) => (kind === 'server' ? 'none' : 'bad');
  const all = [...things.values()].map((t) => ({ ...t, value: r4(t.value), before: r4(t.before) }));
  const projects = all
    .filter((t) => t.kind === 'project' && t.value > 0)
    .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
  const shown = projects.slice(0, detail ? detailCaps.projects : caps.projects);
  const shownSet = new Set(shown.map((p) => p.name));
  // A satellite is a candidate when it was used in a shown project in this period (or, for a routine that needs a look, before).
  const usedIn = (t) =>
    [...shownSet].filter((p) => (t.by.get(p) ?? 0) > 0 || (t.alert && (t.byBefore.get(p) ?? 0) > 0));
  const sats = all.filter(
    (t) =>
      t.kind !== 'project' && t.kind !== 'model' && t.kind !== 'person' && (t.value > 0 || t.alert) && usedIn(t).length,
  );
  /** Tier 1: what the overview shows (and all the orbit sends without detail). */
  let tier1;
  let kept;
  if (!detail) {
    const keep = new Set(pickSatellites(sats, caps));
    kept = sats.filter((t) => keep.has(t.id)).sort((a, b) => b.value - a.value || a.id.localeCompare(b.id));
    tier1 = new Set([...shown, ...kept].map((t) => t.id));
  } else {
    const top = new Set(shown.slice(0, TIER1_CAPS.projects).map((p) => p.name));
    const inTop = (t) => [...top].some((p) => (t.by.get(p) ?? 0) > 0 || (t.alert && (t.byBefore.get(p) ?? 0) > 0));
    tier1 = new Set([
      ...shown.slice(0, TIER1_CAPS.projects).map((p) => p.id),
      ...pickSatellites(sats.filter(inTop), TIER1_CAPS),
    ]);
    // Every kind up to its cap, the tier 1 ones first, then by value; models and people that cost in a shown project.
    const byValue = (a, b) =>
      Number(tier1.has(b.id)) - Number(tier1.has(a.id)) ||
      Number(b.alert) - Number(a.alert) ||
      b.value - a.value ||
      a.id.localeCompare(b.id);
    const ofKind = (kind, list) =>
      list
        .filter((t) => t.kind === kind)
        .sort(byValue)
        .slice(0, detailCaps[kind]);
    const extra = all.filter((t) => (t.kind === 'model' || t.kind === 'person') && t.value > 0 && usedIn(t).length);
    kept = [
      ...ofKind('skill', sats),
      ...ofKind('server', sats),
      ...ofKind('routine', sats),
      ...ofKind('model', extra),
      ...ofKind('person', extra),
    ];
    // At most `total` nodes in all: the smallest of tier 2 go first.
    const room = detailCaps.total - shown.length;
    if (kept.length > room) {
      const max = {};
      for (const t of kept) max[unit(t.kind)] = Math.max(max[unit(t.kind)] ?? 0, t.value);
      const share = (t) => (max[unit(t.kind)] ? t.value / max[unit(t.kind)] : 0);
      const t2 = kept.filter((t) => !tier1.has(t.id)).sort((a, b) => share(b) - share(a) || a.id.localeCompare(b.id));
      const cut = new Set(t2.slice(Math.max(0, room - (kept.length - t2.length))).map((t) => t.id));
      kept = kept.filter((t) => !cut.has(t.id));
    }
    kept.sort(
      (a, b) => Number(tier1.has(b.id)) - Number(tier1.has(a.id)) || b.value - a.value || a.id.localeCompare(b.id),
    );
  }

  /** Rounded for the wire: a series of tier 2 to the cent (the panel draws it 260px wide). */
  const r2 = (v) => Math.round((v ?? 0) * 100) / 100;
  const was = (v) => (known ? r4(v ?? 0) : null);
  const node = (t) => {
    const ps = [...t.by.entries()]
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([p, v]) => ({ name: p, value: r4(v) }));
    const extra = Object.fromEntries(
      Object.entries(t.extra).map(([k, v]) => [k, { now: r4(v.now), before: was(v.before) }]),
    );
    const inShown = usedIn(t);
    const parent =
      t.kind === 'project'
        ? null
        : [...inShown].sort(
            (a, b) =>
              (t.by.get(b) ?? 0) - (t.by.get(a) ?? 0) ||
              (t.byBefore.get(b) ?? 0) - (t.byBefore.get(a) ?? 0) ||
              a.localeCompare(b),
          )[0];
    const out = {
      id: t.id,
      kind: t.kind,
      name: t.kind === 'person' ? (names.get(t.name) ?? 'Someone') : t.name,
      value: t.value,
      before: known ? t.before : null,
      unit: unit(t.kind),
      upIs: upIs(t.kind),
      change: known ? changeOf(t.value, t.before) : null,
      series: t.series.map(r4),
      beforeSeries: t.beforeSeries.map(r4),
      parent: parent ? `project:${parent}` : null,
      projects: ps.slice(0, 6),
      people: [...new Set(t.people ?? [])].slice(0, 4),
      alert: Boolean(t.alert),
      state: t.state ?? null,
      extra,
      errors: { now: r4(t.extra.errors?.now ?? 0), before: was(t.extra.errors?.before) },
    };
    if (t.kind === 'person') out.uid = t.name;
    if (detail) {
      out.tier = tier1.has(t.id) ? 1 : 2;
      if (out.tier === 2) {
        out.series = squash(t.series).map(r2);
        out.beforeSeries = squash(t.beforeSeries).map(r2);
        out.projects = out.projects.slice(0, 4);
      }
    }
    return out;
  };
  // What a project holds: its biggest skills, servers and routines this period, shown or not.
  const inside = (p) =>
    all
      .filter((t) => t.kind !== 'project' && t.kind !== 'person' && (t.by.get(p.name) ?? 0) > 0)
      .map((t) => ({
        id: t.id,
        kind: t.kind,
        name: t.name,
        value: r4(t.by.get(p.name)),
        before: was(t.byBefore.get(p.name)),
        unit: unit(t.kind),
        upIs: upIs(t.kind),
      }))
      .sort(
        (a, b) => (a.unit === b.unit ? b.value - a.value : a.unit === 'usd' ? -1 : 1) || a.name.localeCompare(b.name),
      )
      .slice(0, 5);
  /**
   * The skill or routine whose cost moved most inside one project, up (riser) and down (faller), counted inside that project
   * only: what Home's sentence names after the project. null when nothing moved by a cent.
   */
  const movers = (p) => {
    if (!known) return { riser: null, faller: null };
    const moves = all
      .filter((t) => t.kind === 'skill' || t.kind === 'routine')
      .map((t) => ({
        id: t.id,
        kind: t.kind,
        name: t.name,
        now: r4(t.by.get(p.name) ?? 0),
        before: r4(t.byBefore.get(p.name) ?? 0),
      }))
      .map((m) => ({ ...m, abs: r4(m.now - m.before) }))
      .filter((m) => Math.abs(m.abs) >= 0.01)
      .sort((a, b) => Math.abs(b.abs) - Math.abs(a.abs) || a.id.localeCompare(b.id));
    return { riser: moves.find((m) => m.abs > 0) ?? null, faller: moves.find((m) => m.abs < 0) ?? null };
  };
  const nodes = [...shown.map((p) => ({ ...node(p), inside: inside(p), ...movers(p) })), ...kept.map(node)];
  const links = kept.flatMap((t) =>
    usedIn(t).map((p) => ({ from: `project:${p}`, to: t.id, value: r4(t.by.get(p) ?? t.byBefore.get(p) ?? 0) })),
  );
  const sum = (list, k) => r4(list.reduce((a, t) => a + t[k], 0));
  const allProjects = all.filter((t) => t.kind === 'project');
  const count = (kind) => all.filter((t) => t.kind === kind && t.value > 0).length;
  const work = (lo, hi) =>
    db.get(
      `SELECT COALESCE(SUM(minutes), 0) AS minutes, COALESCE(SUM(sessions), 0) AS sessions, COUNT(DISTINCT user_id) AS people
      FROM usage_days WHERE workspace_id = ? AND day >= ? AND day < ?`,
      ws,
      lo,
      hi,
    );
  const [wn, wb] = [work(from, end), work(prev, from)];
  // A session over two days is one session of the period.
  wn.sessions = sessionsOnce(db, ws, { from, to: end }).get('all') ?? 0;
  wb.sessions = sessionsOnce(db, ws, { from: prev, to: from }).get('all') ?? 0;
  const cost = { now: sum(allProjects, 'value'), before: sum(allProjects, 'before') };
  return {
    days,
    from,
    to,
    detail: Boolean(detail),
    before: known ? { from: prev, to: dayAgo(days, today) } : null,
    core: {
      name,
      value: cost.now,
      before: was(cost.before),
      unit: 'usd',
      change: known ? changeOf(cost.now, cost.before) : null,
    },
    totals: {
      cost: { now: cost.now, before: was(cost.before) },
      minutes: { now: wn.minutes, before: was(wb.minutes) },
      sessions: { now: wn.sessions, before: was(wb.sessions) },
      people: { now: wn.people, before: was(wb.people) },
      ...(unpriced.length ? { unpriced } : {}),
    },
    nodes,
    links,
    more: {
      projects: Math.max(0, projects.length - shown.length),
      skill: Math.max(0, count('skill') - kept.filter((t) => t.kind === 'skill').length),
      server: Math.max(0, count('server') - kept.filter((t) => t.kind === 'server').length),
      routine: Math.max(0, count('routine') - kept.filter((t) => t.kind === 'routine').length),
      ...(detail
        ? {
            model: Math.max(0, count('model') - kept.filter((t) => t.kind === 'model').length),
            person: Math.max(0, count('person') - kept.filter((t) => t.kind === 'person').length),
          }
        : {}),
    },
  };
}
