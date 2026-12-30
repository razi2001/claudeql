// What is known of each computer. One that connects brings its last days along: its figures begin in the middle of a period, and would read as
// a rise of the whole team. Every comparison asks here first, computer by computer.
import { costSqlOf } from './prices.mjs';

const DAY = 86400000;
const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
const earlier = (...days) => days.filter(Boolean).sort()[0] ?? null;
/** How many days the first message of a computer holds, the day itself with them (plugin/scripts/usage.mjs). */
const FIRST_SENT = 30;
/** A cloud session runs on a machine that is thrown away after it, c-…: it is no computer of its own, it follows its person. */
const isCloud = (machine) => machine.startsWith('c-');

/**
 * What is known since when, for the reader: a map of user id → { uid, from, day, here, computers: [{ machine, from, day, here }] }.
 * from: the first day known: 29 days before the one on which the computer connected, or its first day with usage if that is earlier. One that
 * takes the place of another, whose last day is not after the first day of the new one, is known as long as that one. day: when it connected.
 * here: false once its connection was taken back. Of somebody without any connection nothing says since when: from is null, known all along.
 * The person's own from, day and here are those of their first computer: they are for the cloud runs, and for days from before computers were
 * told apart.
 */
export function computersOf(db, ws, zone = 0) {
  const local = (iso) => dayOf(Date.parse(iso) + zone * 60000);
  const people = new Map(
    db
      .all(
        `SELECT u.id AS uid, MIN(c.created_at) AS at, COUNT(c.id) AS n, SUM(c.revoked_at IS NULL) AS live,
        (SELECT MIN(m.day) FROM usage_models m WHERE m.workspace_id = u.workspace_id AND m.user_id = u.id) AS used
        FROM users u LEFT JOIN connections c ON c.user_id = u.id AND c.workspace_id = u.workspace_id
        WHERE u.workspace_id = ? GROUP BY u.id`,
        ws,
      )
      .map((u) => [u.uid, { ...u, computers: [] }]),
  );
  const since = (at, used) => at && earlier(used, dayOf(Date.parse(`${local(at)}T00:00:00Z`) - (FIRST_SENT - 1) * DAY));
  // Every machine once, by one look into the index for each: of the cloud ones, only the first.
  const of = 'FROM usage_models m WHERE m.workspace_id = $ws AND m.user_id = i.uid AND m.machine';
  for (const c of db.all(
    `WITH RECURSIVE ids(uid, machine) AS (
      SELECT i.id, (SELECT MIN(m.machine) FROM usage_models m WHERE m.workspace_id = $ws AND m.user_id = i.id)
      FROM users i WHERE i.workspace_id = $ws
      UNION ALL SELECT i.uid, (SELECT MIN(m.machine) ${of} > CASE WHEN i.machine GLOB 'c-*' THEN 'c-~' ELSE i.machine END)
      FROM ids i WHERE i.machine IS NOT NULL
    )
    SELECT i.uid, i.machine, (SELECT MIN(m.day) ${of} = i.machine) AS first, (SELECT MAX(m.day) ${of} = i.machine) AS last,
      c.created_at AS at, c.revoked_at AS gone
    FROM ids i LEFT JOIN usage_sent s ON s.workspace_id = $ws AND s.user_id = i.uid AND s.machine = i.machine
    LEFT JOIN connections c ON c.id = s.connection_id
    WHERE i.machine IS NOT NULL ORDER BY first`,
    { ws },
  )) {
    if (isCloud(c.machine)) continue;
    const u = people.get(c.uid);
    const at = c.at ?? u.at;
    // A new laptop, a month later at most: each computer has one that comes after it.
    const old = u.computers.filter(
      (o) => !o.next && o.last <= c.first && dayOf(Date.parse(o.last) + FIRST_SENT * DAY) >= c.first,
    );
    for (const o of old) o.next = true;
    u.computers.push({
      ...{ uid: c.uid, machine: c.machine, last: c.last },
      from: earlier(since(at, c.first), ...old.map((o) => o.from)),
      day: at && local(at),
      here: c.at ? !c.gone : !u.n || u.live > 0,
    });
  }
  for (const [uid, u] of people)
    people.set(uid, {
      uid,
      from: earlier(...(u.computers.length ? u.computers.map((c) => c.from) : [since(u.at, u.used)])),
      day: earlier(...(u.computers.length ? u.computers.map((c) => c.day) : [u.at && local(u.at)])),
      here: !u.n || u.live > 0,
      computers: u.computers,
    });
  return people;
}

/**
 * The computers that were not known yet on a day: [{ uid, machine, day }]. machine is null for what has no computer of its own: the cloud runs of
 * a person of whom nothing was known yet.
 */
export function newComputers(db, ws, day, zone = 0) {
  return [...computersOf(db, ws, zone).values()].flatMap((u) => [
    ...u.computers.filter((c) => c.from > day).map((c) => ({ uid: u.uid, machine: c.machine, day: c.day })),
    ...(u.from > day ? [{ uid: u.uid, machine: null, day: u.day }] : []),
  ]);
}
/** What tells in SQL whether a row of usage is of one of these computers: { sql: (alias with its dot) → condition, arg } for its one `?`. */
export function rowsOf(computers) {
  return {
    sql: (a) =>
      `(CASE WHEN ${a}machine GLOB 'c-*' THEN ${a}user_id ELSE ${a}user_id || ' ' || ${a}machine END IN (SELECT value FROM json_each(?)))`,
    arg: JSON.stringify(
      // What has no row of its own, such as dollars reported without any usage, has no machine either: it goes with the cloud runs.
      computers.flatMap((c) => (c.machine == null ? [c.uid, `${c.uid} `] : [`${c.uid} ${c.machine}`])),
    ),
  };
}

/**
 * Whether enough is known to set a period against the one before it, which begins on `prev`: at least two thirds of what the days from..to
 * (to excluded) cost come from computers known since then. With less, what is new would hide what changed. This is the one rule of every page.
 */
export function enoughKnown(db, ws, prev, { from, to, zone = 0 }) {
  const fresh = newComputers(db, ws, prev, zone);
  if (!fresh.length) return true;
  const is = rowsOf(fresh);
  const span = [ws, from, to];
  const models = db.all(
    'SELECT DISTINCT model FROM usage_models WHERE workspace_id = ? AND day >= ? AND day < ?',
    ...span,
  );
  const price = costSqlOf(models.map((r) => r.model))('m.');
  const cost = db.get(
    `SELECT SUM(${price}) AS whole, SUM(CASE WHEN ${is.sql('m.')} THEN ${price} ELSE 0 END) AS fresh
    FROM usage_models m WHERE workspace_id = ? AND day >= ? AND day < ?`,
    is.arg,
    ...span,
  );
  return !(cost.whole > 0) || cost.fresh <= cost.whole / 3 + 1e-9;
}
