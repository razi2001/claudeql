// The names a query filters by, found in the workspace as a campaign finds them: case ignored, a skill with or without its
// plugin, a model with or without its prefix and date. A name nobody knows is said, with the closest one: it is not a zero.
import { sameSkill, sameModel } from './pick.mjs';
import { plainModel } from './prices.mjs';
import { NO_PROJECT } from './cost.mjs';

const LABEL = {
  skill: 'skill',
  mcp: 'MCP server',
  project: 'project',
  model: 'model',
  routine: 'routine',
  person: 'person',
  team: 'team',
};
/** Where the names of each kind are, the short lists first. */
const FROM = {
  skill: [
    'SELECT name FROM skills_seen WHERE workspace_id = ?',
    'SELECT DISTINCT skill AS name FROM usage_skills WHERE workspace_id = ?',
    'SELECT DISTINCT skill AS name FROM runs WHERE workspace_id = ? AND skill IS NOT NULL',
    "SELECT DISTINCT name FROM usage_tools WHERE workspace_id = ? AND kind = 'skill'",
  ],
  mcp: [
    'SELECT name FROM mcps_seen WHERE workspace_id = ?',
    "SELECT DISTINCT name FROM usage_tools WHERE workspace_id = ? AND kind = 'mcp'",
  ],
  project: [
    'SELECT DISTINCT project AS name FROM usage_days WHERE workspace_id = ?',
    'SELECT DISTINCT project AS name FROM usage_models WHERE workspace_id = ?',
    'SELECT DISTINCT project AS name FROM runs WHERE workspace_id = ?',
  ],
  model: [
    'SELECT DISTINCT model AS name FROM usage_models WHERE workspace_id = ?',
    'SELECT DISTINCT model AS name FROM otel_cost WHERE workspace_id = ?',
    'SELECT DISTINCT model AS name FROM usage_hours WHERE workspace_id = ?',
  ],
  routine: [
    'SELECT name FROM routines_known WHERE workspace_id = ?',
    'SELECT DISTINCT routine AS name FROM usage_routine_runs WHERE workspace_id = ?',
    'SELECT DISTINCT routine AS name FROM usage_routines WHERE workspace_id = ?',
    'SELECT DISTINCT routine AS name FROM runs WHERE workspace_id = ? AND routine IS NOT NULL',
  ],
  person: ['SELECT name FROM users WHERE workspace_id = ?'],
  team: ['SELECT name FROM teams WHERE workspace_id = ?'],
};
const glob = (v) =>
  new RegExp(
    `^${v
      .split('*')
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
    'i',
  );

/**
 * Which of these names a filter's value means. The very name comes first: "deploy" is "team:deploy" only when no skill is called deploy.
 * A model's name means its requests that cost more too, which have a name of their own (prices.mjs). alone: true leaves those out.
 */
export function sameNames(f, names, v, alone = false) {
  const own = (n) => (f === 'model' && !alone ? plainModel(n) : n);
  if (v.includes('*')) {
    const re = glob(v);
    return names.filter((n) => re.test(n) || re.test(own(n)));
  }
  const very = names.filter((n) => n === v || own(n) === v);
  if (very.length) return very;
  const low = v.toLowerCase();
  const same = names.filter((n) => n.toLowerCase() === low || own(n).toLowerCase() === low);
  if (same.length) return same;
  if (f === 'skill') return names.filter((n) => sameSkill(n, v.replace(/^\//, '')));
  if (f === 'model') return names.filter((n) => sameModel(n, v));
  return [];
}

/** How many letters to change, add or take out to make one word of the other. */
function apart(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** The name closest to a word, or null when none looks like it. */
export function closestName(names, v) {
  const low = v.toLowerCase().replace(/\*/g, '');
  if (!low) return null;
  // A skill of a plugin is read with and without its plugin: people write the short name.
  const score = (n) => Math.min(...[n, n.slice(n.indexOf(':') + 1)].map((s) => like(s.toLowerCase())));
  const like = (x) => {
    if (!x) return Infinity;
    return x.includes(low) || low.includes(x) ? Math.abs(x.length - low.length) / 100 : apart(x.slice(0, 80), low);
  };
  const best = names
    .filter(Boolean)
    .map((n) => [score(n), n])
    .sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]))[0];
  return best && best[0] <= Math.max(2, low.length * 0.4) ? best[1] : null;
}

/** Every name of a kind in this workspace. */
export const namesOf = (db, ws, f) =>
  [...new Set(FROM[f].flatMap((sql) => db.all(sql, ws).map((r) => r.name)))].filter(Boolean);
/** The names a value means here: [] when there is none. alone: see sameNames. */
export function findNames(db, ws, f, v, alone = false) {
  if (v.includes('*')) return sameNames(f, namesOf(db, ws, f), v, alone);
  // The project of dollars that came without one is in no table: cost.mjs makes its rows.
  const names = new Set(f === 'project' ? [NO_PROJECT] : []);
  for (const sql of FROM[f]) {
    for (const r of db.all(sql, ws)) if (r.name) names.add(r.name);
    if (names.has(v)) break;
  }
  return sameNames(f, [...names], v, alone);
}
/** "No skill is called "ship-change". Closest: team:ship-change." */
export function unknownName(db, ws, f, v) {
  const near = closestName(namesOf(db, ws, f), v);
  return `No ${LABEL[f]} is called "${v}".${near ? ` Closest: ${near}.` : ''}`;
}
