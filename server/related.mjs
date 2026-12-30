// Which campaigns belong to a view: the ones its brief names, and the ones that watch a skill, an MCP server
// or a routine its lines filter on. Pure functions, so the rule is easy to test.
import { parseShow } from '../web/show.mjs';
import { sameSkill } from './pick.mjs';

/** What a campaign watches by name and a view filters by name. */
const NAMED = ['skill', 'mcp', 'routine'];

/** The skills, MCP servers and routines a list of SHOW lines filters on: [{ f, v }]. A line that does not read names nothing. */
export function namedIn(lines) {
  const out = [];
  for (const ql of lines) {
    if (!ql) continue;
    let q;
    try {
      q = parseShow(ql);
    } catch {
      continue;
    }
    for (const w of q.where)
      if (NAMED.includes(w.f) && !out.some((x) => x.f === w.f && x.v.toLowerCase() === w.v.toLowerCase()))
        out.push({ f: w.f, v: w.v });
  }
  return out;
}

const glob = (pattern) =>
  new RegExp(
    `^${pattern
      .split('*')
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
    'i',
  );

/**
 * Does a campaign that watches `watched` belong with a line that filters on `named`?
 * A skill matches with or without its plugin ("deploy" and "team:deploy"); a filter may hold * as it does in SHOW.
 */
export function sameName(f, watched, named) {
  if (!watched || !named) return false;
  if (named.includes('*')) {
    const re = glob(named);
    return re.test(watched) || (f === 'skill' && re.test(watched.slice(watched.indexOf(':') + 1)));
  }
  if (f === 'skill') return sameSkill(watched, named) || sameSkill(named, watched);
  return watched.toLowerCase() === named.toLowerCase();
}

/**
 * The campaigns of a view, as ids: those a slide of its brief names first, then those with an item whose conditions
 * name something the view filters on, in the campaigns' own order.
 * board: { blocks: [{ ql }], brief: { slides: [{ ql, campaign }] } | null }. campaigns: [{ id, items: [{ conditions: [{ f, v }] }] }].
 */
export function campaignsOfView(board, campaigns) {
  const slides = board.brief?.slides ?? [];
  const known = new Set(campaigns.map((c) => c.id));
  const ids = [];
  for (const s of slides) if (s.campaign && known.has(s.campaign) && !ids.includes(s.campaign)) ids.push(s.campaign);
  const named = namedIn([...(board.blocks ?? []), ...slides].map((x) => x.ql));
  if (!named.length) return ids;
  for (const c of campaigns) {
    if (ids.includes(c.id)) continue;
    const watches = c.items.some((it) =>
      (it.conditions ?? []).some((k) => named.some((n) => n.f === k.f && sameName(k.f, String(k.v ?? ''), n.v))),
    );
    if (watches) ids.push(c.id);
  }
  return ids;
}
