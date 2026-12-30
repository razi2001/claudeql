// The data the tree, the graph and the notes share: one answer per period, kept a minute, read again after a change.
// No document here: tested in test/store.test.mjs.
import { byMonth, periodQuery, setFirstDay } from './period.mjs';
import { indexWorld } from './world.mjs';
import { graphOf } from './graph-data.mjs';

/** The app's fetch, asking for what one person alone did (whose= of server/hidden.mjs); who null: as it is. */
export const onlyOf = (api, who) =>
  !who
    ? api
    : (url, body, ...rest) =>
        body
          ? api(url, { ...body, whose: who }, ...rest)
          : api(`${url}${url.includes('?') ? '&' : '?'}whose=${encodeURIComponent(who)}`, body, ...rest);

const MINUTE = 60000;
/** So long the rest waits for the weeks, in ms: most often they come with it, and nothing is drawn twice. */
const PATIENCE = 250;
/** Which part of the map a write to the server changes, by the first word of its address after /api/app/. */
const TOUCHES = {
  campaigns: ['campaigns'],
  questions: ['campaigns'],
  measures: ['campaigns'],
  items: ['campaigns'],
  boards: ['boards'],
  teams: ['people'],
  people: ['people'],
  invite: ['people'],
  themes: ['world'],
  workspace: ['world', 'people'],
  names: ['world', 'campaigns', 'people', 'boards'],
};
/** The parts a POST to `path` changes; none for a question that only reads (query, blocks, …). */
export const touchedBy = (path) =>
  TOUCHES[
    String(path)
      .replace(/^\/api\/app\//, '')
      .split(/[/?]/)[0]
  ] ?? [];

/**
 * days, here and wherever a period is handed on: a number of days, or a week by its Monday (web/period.mjs).
 * api(path): the app's fetch; teams(): the teams of the workspace as /api/app/me lists them; now(): the clock. only(): the id of the one person the
 * map shows, who looks at it, where names are hidden; null: everybody.
 * Answers { mapOf, worldOf, weeksOf, peek, young, refresh, forget, again, put, sync, onMap }.
 *   mapOf(days, { fresh, who })  a promise of { days, world, weeks, coming, campaigns, people, boards, teams, only, graph, failed }. The usage may fail: failed
 *                           is then its error and world null. A list that fails is null. Nothing else rejects. weeks: week by week, one answer
 *                           for all periods (/api/app/weeks); coming: they are on their way still, and onMap tells when they are here.
 *                           who: the id of the one person whose usage it is (map.who); then map.whole is the world of everybody, for the team, and world.one is who. null: everybody.
 *   weeksOf(days)           the weeks alone, with the months of a long period, for a page without the map; rejects when they do not come.
 *   peek(days)              the same, now, or null when nothing was read yet for that period. It may be old.
 *   refresh(...parts)       'world', 'campaigns', 'people', 'boards' (none: all): what is kept of them is old. When somebody listens, the
 *                           last period is read again at once and they are told.
 *   put('boards', list)     what somebody else read already.
 *   onMap(fn)               fn(map) after every change; answers a function that stops it.
 */
export function createStore({ api, teams = () => [], only = () => null, now = Date.now }) {
  /** part|days → { at, p, v }. The weeks and the views are the same in every period. */
  const kept = new Map();
  const subs = new Set();
  let last = null; // the period somebody looked at last
  let lastWho = null; // and the person whose usage it was, or null
  const PARTS = {
    world: {
      url: (d) => `/api/app/world?${periodQuery(d)}`,
      read: (w) => {
        setFirstDay(w.firstDay); // the menu of periods offers what is there
        return indexWorld(w);
      },
    },
    weeks: { url: () => '/api/app/weeks', read: (r) => r },
    // The months stand beside the weeks (weeks.months), and are asked for where a period is long enough to have bars of them.
    months: { url: () => '/api/app/months', read: (r) => r },
    campaigns: { url: (d) => `/api/app/campaigns?${periodQuery(d)}`, read: (r) => r.campaigns },
    people: { url: (d) => `/api/app/people?${periodQuery(d)}`, read: (r) => r.people },
    boards: {
      url: () => '/api/app/boards',
      read: (r) => [...r.boards].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
    },
  };
  /** A list that says what it said before stays the same list, so nobody draws again for nothing. */
  const same = (had, v) => (Array.isArray(had) && JSON.stringify(had) === JSON.stringify(v) ? had : v);
  /** These are counted for one person alone too. */
  const COUNTED = ['world', 'weeks', 'months'];
  const keyOf = (part, days, who = null) =>
    `${['boards', 'weeks', 'months'].includes(part) ? part : `${part}|${days}`}${who && COUNTED.includes(part) ? `|who ${who}` : ''}`;
  function part(name, days, fresh, who = null) {
    const key = keyOf(name, days, who);
    const mineOnly = who && COUNTED.includes(name) ? who : null;
    const had = kept.get(key);
    if (had && !fresh && !had.old && now() - had.at < MINUTE) return had.p;
    const mine = { at: now(), old: false, v: had?.v ?? null, coming: true };
    mine.p = onlyOf(
      api,
      mineOnly,
    )(PARTS[name].url(days)).then(
      (r) => {
        // The first day of one person says nothing of the periods there are.
        mine.v = same(had?.v, mineOnly && name === 'world' ? { ...indexWorld(r), one: who } : PARTS[name].read(r));
        mine.coming = false;
        return mine.v;
      },
      (e) => {
        if (kept.get(key) === mine) mine.old = true;
        mine.coming = false;
        throw e;
      },
    );
    mine.p.catch(() => {});
    kept.set(key, mine);
    return mine.p;
  }
  let whole = { weeks: null, months: null, both: null };
  /** The weeks with the months of a long period, 'wait' while these are on their way: the same object for the same parts. */
  function weeksAt(days, who = null) {
    const weeks = kept.get(keyOf('weeks', days, who))?.v ?? null;
    if (!weeks || !byMonth(days)) return weeks;
    const m = kept.get(keyOf('months', days, who));
    const months = m?.v ?? (m?.coming ? 'wait' : null);
    if (whole.weeks !== weeks || whole.months !== months) whole = { weeks, months, both: { ...weeks, months } };
    return whole.both;
  }
  /** The weeks, and the months where the period needs them. Weeks without their months are better than nothing. */
  const readWeeks = (days, fresh, who = null) => {
    const weeks = part('weeks', days, fresh, who);
    return byMonth(days) ? Promise.all([weeks, part('months', days, fresh, who).catch(() => null)]) : weeks;
  };
  // The graph of the same parts is the same graph, so who draws it can tell that nothing changed.
  const made = new Map();
  const madeKey = (days, who) => (who ? `${days}|${who}` : days);
  function build(days, failed = null, who = null) {
    const v = (name) => kept.get(keyOf(name, days, who))?.v ?? null;
    const got = {
      world: v('world'),
      weeks: weeksAt(days, who),
      coming: isComing(days, who),
      ...(who ? { who, whole: kept.get(keyOf('world', days))?.v ?? null } : {}),
      campaigns: v('campaigns'),
      people: v('people'),
      boards: v('boards'),
      teams: teams() ?? [],
      only: only() ?? null,
    };
    const had = made.get(madeKey(days, who));
    if (
      had &&
      had.failed === failed &&
      ['world', 'whole', 'weeks', 'coming', 'campaigns', 'people', 'boards', 'only'].every((k) => had[k] === got[k]) &&
      JSON.stringify(had.teams) === JSON.stringify(got.teams)
    )
      return had;
    const map = { days, ...got, failed, graph: graphOf({ ...got, days }) };
    made.set(madeKey(days, who), map);
    return map;
  }
  const isComing = (days, who = null) =>
    ['weeks', ...(byMonth(days) ? ['months'] : [])]
      .map((n) => kept.get(keyOf(n, days, who)))
      .some((k) => !k?.v && Boolean(k?.coming));
  /** Until the weeks are here, or did not come, or it takes too long. */
  const soon = (weeks) =>
    new Promise((ok) => {
      const timer = setTimeout(ok, PATIENCE);
      const done = () => {
        clearTimeout(timer);
        ok();
      };
      weeks.then(done, done);
    });
  const tell = (map) => {
    for (const fn of [...subs]) fn(map);
    return map;
  };
  const store = {
    async mapOf(days, { fresh = false, who = null } = {}) {
      [last, lastWho] = [days, who];
      const here = () => days === last && who === lastWho;
      const before = made.get(madeKey(days, who));
      const weeks = readWeeks(days, fresh, who);
      const whole = who ? part('world', days, fresh).catch(() => null) : null;
      const got = await Promise.allSettled(
        Object.keys(PARTS)
          .filter((n) => !['weeks', 'months'].includes(n))
          .map((n) => part(n, days, fresh, who)),
      );
      await whole;
      await soon(weeks);
      const why = got[0].status === 'rejected' ? got[0].reason : null;
      // Older figures stay when a reading does not get through: better than none.
      const world = () => (kept.get(keyOf('world', days, who))?.v ? null : why);
      const map = build(days, world(), who);
      if (map !== before && here()) tell(map);
      // Weeks that take longer come to the place one is at then.
      const late = () => {
        if (!here() || !made.has(madeKey(days, who))) return;
        const next = build(days, world(), who);
        if (next !== map) tell(next);
      };
      const coming = (n) => kept.get(keyOf(n, days, who))?.coming;
      if (coming('weeks') || (byMonth(days) && coming('months'))) weeks.then(late, late);
      return map;
    },
    weeksOf: (days = null) => readWeeks(days, false).then(() => weeksAt(days)),
    /** The usage of another period alone, for its names: who draws the place one is on is not told. */
    worldOf: (days) => part('world', days, false),
    peek: (days, who = null) => (kept.get(keyOf('world', days, who))?.v ? build(days, null, who) : null),
    /** Whether what is kept for a period is young enough to show without asking again. */
    young: (days, who = null) =>
      Object.keys(PARTS).every((n) => {
        if (n === 'months' && !byMonth(days)) return true;
        const k = kept.get(keyOf(n, days, who));
        return k && !k.old && now() - k.at < MINUTE;
      }),
    refresh(...parts) {
      const which = parts.length ? parts : Object.keys(PARTS);
      if (which.includes('world')) which.push('weeks', 'months'); // they count the same
      for (const [key, k] of kept) if (which.includes(key.split('|')[0])) k.old = true;
      if (subs.size && last != null) return store.mapOf(last, { who: lastWho });
      return Promise.resolve(null);
    },
    /** Nothing that was read stands any more (a first machine just sent its month): the next page waits for the new figures. */
    forget() {
      kept.clear();
      made.clear();
    },
    /** One comes back to the window: what is older than a minute is read again, and who listens is told when it changed. */
    again: () =>
      last != null && !store.young(last, lastWho) ? store.mapOf(last, { who: lastWho }) : Promise.resolve(null),
    put(name, v) {
      const key = keyOf(name, last);
      const had = kept.get(key)?.v;
      const next = same(had, v);
      kept.set(key, { at: now(), old: false, v: next, p: Promise.resolve(next) });
      if (next === had) return;
      if (last != null && made.has(madeKey(last, lastWho))) tell(build(last, null, lastWho));
    },
    /** The teams come with who one is, not from here: draws again when they are others now. */
    sync() {
      if (last != null && made.has(madeKey(last, lastWho))) {
        const had = made.get(madeKey(last, lastWho));
        const map = build(last, had.failed, lastWho);
        if (map !== had) tell(map);
      }
    },
    onMap(fn) {
      subs.add(fn);
      return () => subs.delete(fn);
    },
  };
  return store;
}
