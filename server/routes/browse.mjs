// Explore: the list of one kind of thing, one thing, and the campaigns that go with it.
import { costSql } from '../prices.mjs';
import { costRows } from '../cost.mjs';
import { sessionsOnce } from '../runs.mjs';
import { fail, str, filters, period } from '../http.mjs';
import { targetsOf, asCampaign, inPeriod } from '../campaign-store.mjs';
import { unitOf } from '../../web/campaign-words.mjs';

const marks = (n) => Array.from({ length: n }, () => '?').join(',');

export function browseRoutes(app) {
  const {
    db,
    on,
    requireUser,
    firstDay,
    endDay,
    startOf,
    endOf,
    known: knownBefore,
    campaignsOf,
    itemsOf,
    talliesOf,
  } = app;

  /**
   * The campaigns of a person, a team or a project: the ones that reach them, and the ones with data from them.
   * A project is not a target, so for a project it is the campaigns with data from it.
   */
  on('GET', '/api/app/related', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const days = period(url, 30);
    const f = filters(url);
    const [from, to] = [startOf(ws, days), endOf(ws)];
    const members = f.team
      ? db.all('SELECT user_id FROM team_members WHERE team_id = ?', f.team).map((r) => r.user_id)
      : null;
    const teamsOf = f.person
      ? db.all('SELECT team_id FROM team_members WHERE user_id = ?', f.person).map((r) => r.team_id)
      : [];
    const campaigns = campaignsOf(ws)
      .flatMap((c) => {
        const items = itemsOf(ws, c.id);
        const parts = [];
        const args = [];
        const add = (table, col, ids, project) => {
          if (!ids.length) return;
          const where = [`${col} IN (${marks(ids.length)})`];
          args.push(...ids);
          if (f.person) {
            where.push('user_id = ?');
            args.push(f.person);
          }
          if (members) {
            where.push(`user_id IN (${marks(members.length) || "''"})`);
            args.push(...members);
          }
          if (f.project && project) {
            where.push('project = ?');
            args.push(f.project);
          }
          // One task once, however many figures and questions it had, as runsOf counts it. An answer names its task, not its run.
          parts.push(
            table === 'answers'
              ? `SELECT user_id, COALESCE((SELECT t.run FROM tasks t
                WHERE t.workspace_id = answers.workspace_id AND t.task_id = answers.task_id AND t.user_id = answers.user_id),
                task_id) AS k, at FROM answers WHERE ${where.join(' AND ')}`
              : `SELECT user_id, COALESCE(run, at) AS k, at FROM ${table} WHERE ${where.join(' AND ')}`,
          );
        };
        add(
          'samples',
          'measure_id',
          items.filter((x) => x.type === 'measure').map((x) => x.id),
          true,
        );
        // Asks carry no project: for a project, the answers stand for the runs.
        add(
          f.project ? 'answers' : 'asks',
          'question_id',
          items.filter((x) => x.type === 'question').map((x) => x.id),
          true,
        );
        const r = parts.length
          ? db.get(
              `SELECT COALESCE(SUM(at >= ? AND at < ?), 0) AS n, MAX(at) AS last
              FROM (SELECT user_id, k, MAX(at) AS at FROM (${parts.join(' UNION ALL ')}) GROUP BY user_id, k)`,
              from,
              to,
              ...args,
            )
          : { n: 0, last: null };
        const t = targetsOf(c);
        const reaches = f.project
          ? false
          : t.everyone ||
            (f.person
              ? t.people.includes(f.person) || t.teams.some((id) => teamsOf.includes(id))
              : f.team
                ? t.teams.includes(f.team)
                : true);
        if (!r.n && !(reaches && c.active)) return [];
        return [
          {
            ...asCampaign(c),
            runs: r.n,
            lastData: r.last,
            reaches,
            measures: items.filter((x) => x.type === 'measure').length,
            questions: items.filter((x) => x.type === 'question').length,
            unit: unitOf(items),
          },
        ];
      })
      .sort((a, b) => b.runs - a.runs);
    return { days, campaigns };
  });

  /**
   * The tables to browse by: every person, project, skill or MCP server, with the same numbers.
   * Skills and servers seen before but not used in the period are listed too, with no use.
   */
  on('GET', '/api/app/browse', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const kind =
      ['people', 'teams', 'projects', 'skills', 'mcp'].find((k) => k === url.searchParams.get('kind')) ?? 'skills';
    const days = period(url, 30);
    const [from, prev, end] = [firstDay(ws, days), firstDay(ws, 2 * days), endDay(ws)];
    const known = knownBefore(ws, days);
    const was = (n) => (known ? (n ?? 0) : null);
    const dayList = Array.from({ length: days }, (_, i) => firstDay(ws, days - i));
    const at = new Map(dayList.map((d, i) => [d, i]));
    /** rows of (k, day, v) -> k -> one value per day */
    const perDay = (rows) => {
      const out = new Map();
      for (const r of rows) {
        if (!at.has(r.day)) continue;
        if (!out.has(r.k))
          out.set(
            r.k,
            dayList.map(() => 0),
          );
        out.get(r.k)[at.get(r.day)] += r.v;
      }
      return out;
    };
    const now = costRows(ws, { from, to: end });
    const then = costRows(ws, { from: prev, to: from });
    const sum = (list) => list.reduce((a, b) => a + b, 0);
    const byKey = (rows) => new Map(rows.map((r) => [r.k, r]));
    const live = campaignsOf(ws).map((c) => ({
      c,
      t: targetsOf(c),
      conds: itemsOf(ws, c.id).flatMap((x) => x.conditions),
    }));
    if (kind === 'skills' || kind === 'mcp') {
      const f = kind === 'skills' ? 'skill' : 'mcp';
      const uses = perDay(
        db.all(
          'SELECT name AS k, day, SUM(uses) AS v FROM usage_tools WHERE workspace_id = ? AND kind = ? AND day >= ? AND day < ? GROUP BY name, day',
          ws,
          f,
          from,
          end,
        ),
      );
      const people = byKey(
        db.all(
          `SELECT name AS k, COUNT(DISTINCT user_id) AS n FROM usage_tools
          WHERE workspace_id = ? AND kind = ? AND day >= ? AND day < ? GROUP BY name`,
          ws,
          f,
          from,
          end,
        ),
      );
      const before = byKey(
        db.all(
          'SELECT name AS k, SUM(uses) AS n FROM usage_tools WHERE workspace_id = ? AND kind = ? AND day >= ? AND day < ? GROUP BY name',
          ws,
          f,
          prev,
          from,
        ),
      );
      const cost =
        f === 'skill'
          ? byKey(
              db.all(
                `SELECT k.skill AS k, SUM(k.input + k.output + k.cache_read + k.cache_write) AS tokens,
                SUM(${costSql('k.')}) AS cost FROM usage_skills k WHERE k.workspace_id = ? AND k.day >= ? AND k.day < ?
                GROUP BY k.skill`,
                ws,
                from,
                end,
              ),
            )
          : new Map();
      const time =
        f === 'skill'
          ? byKey(
              db.all(
                'SELECT skill AS k, SUM(seconds) AS s FROM usage_skill_time WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY skill',
                ws,
                from,
                end,
              ),
            )
          : new Map();
      const seen = byKey(
        db.all(
          `SELECT name AS k, last_at FROM ${f === 'skill' ? 'skills_seen' : 'mcps_seen'} WHERE workspace_id = ? ORDER BY last_at DESC LIMIT 300`,
          ws,
        ),
      );
      const cons =
        f === 'mcp'
          ? new Map(
              db.all('SELECT raw, name FROM mcp_names WHERE workspace_id = ?', ws).map((r) => [r.name ?? r.raw, r]),
            )
          : new Map();
      const same = (v, name) => {
        const [a, b] = [String(v).toLowerCase(), name.toLowerCase()];
        return a === b || b.endsWith(`:${a}`);
      };
      const rows = [...new Set([...uses.keys(), ...seen.keys()])]
        .map((name) => {
          const n = sum(uses.get(name) ?? []);
          return {
            name,
            uses: n,
            before: was(before.get(name)?.n),
            people: people.get(name)?.n ?? 0,
            spark: uses.get(name) ?? null,
            cost: cost.get(name)?.cost ?? 0,
            tokens: cost.get(name)?.tokens ?? 0,
            seconds: time.get(name)?.s ?? 0,
            lastAt: seen.get(name)?.last_at ?? null,
            campaigns: live
              .filter((x) => x.conds.some((k) => k.f === f && k.v && same(k.v, name)))
              .map((x) => ({ id: x.c.id, name: x.c.name })),
            unnamed: cons.has(name) && !cons.get(name).name,
          };
        })
        .sort((a, b) => b.uses - a.uses || String(b.lastAt).localeCompare(String(a.lastAt)));
      return { kind, days, rows };
    }
    if (kind === 'teams') {
      const rows = db
        .all('SELECT id, name, emoji FROM teams WHERE workspace_id = ? ORDER BY created_at', ws)
        .map((t) => {
          const ids = db.all('SELECT user_id FROM team_members WHERE team_id = ?', t.id).map((r) => r.user_id);
          const zero = { cost: 0, before: was(0), tokens: 0, sessions: 0, minutes: 0, spark: null, topSkill: null };
          const campaigns = live.filter((x) => x.c.active && (x.t.everyone || x.t.teams.includes(t.id))).length;
          if (!ids.length) return { ...t, members: 0, ...zero, campaigns };
          const inq = `user_id IN (${marks(ids.length)})`;
          const spark =
            perDay(
              db.all(
                `SELECT 'k' AS k, day, SUM(cost) AS v FROM ${now.sql} m WHERE ${inq} GROUP BY day`,
                ...now.args,
                ...ids,
              ),
            ).get('k') ?? null;
          const work = db.get(
            `SELECT COALESCE(SUM(sessions), 0) AS sessions, COALESCE(SUM(minutes), 0) AS minutes FROM usage_days
            WHERE workspace_id = ? AND day >= ? AND day < ? AND ${inq}`,
            ws,
            from,
            end,
            ...ids,
          );
          work.sessions = sessionsOnce(db, ws, { from, to: end, where: inq, args: ids }).get('all') ?? 0;
          return {
            ...t,
            members: ids.length,
            cost: sum(spark ?? []),
            spark,
            ...work,
            campaigns,
            before: known
              ? db.get(`SELECT COALESCE(SUM(cost), 0) AS n FROM ${then.sql} m WHERE ${inq}`, ...then.args, ...ids).n
              : null,
            tokens: db.get(
              `SELECT COALESCE(SUM(input + output + cache_read + cache_write), 0) AS n FROM usage_models
              WHERE workspace_id = ? AND day >= ? AND day < ? AND ${inq}`,
              ws,
              from,
              end,
              ...ids,
            ).n,
            topSkill:
              db.get(
                `SELECT name FROM usage_tools WHERE workspace_id = ? AND kind = 'skill' AND day >= ? AND day < ? AND ${inq}
                GROUP BY name ORDER BY SUM(uses) DESC LIMIT 1`,
                ws,
                from,
                end,
                ...ids,
              )?.name ?? null,
          };
        })
        .sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
      return { kind, days, rows };
    }
    const col = kind === 'people' ? 'user_id' : 'project';
    const cost = perDay(
      db.all(`SELECT ${col} AS k, day, SUM(cost) AS v FROM ${now.sql} m GROUP BY ${col}, day`, ...now.args),
    );
    const tokens = byKey(
      db.all(
        `SELECT ${col} AS k, SUM(input + output + cache_read + cache_write) AS n FROM usage_models
        WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY ${col}`,
        ws,
        from,
        end,
      ),
    );
    const before = byKey(db.all(`SELECT ${col} AS k, SUM(cost) AS n FROM ${then.sql} m GROUP BY ${col}`, ...then.args));
    const work = byKey(
      db.all(
        `SELECT ${col} AS k, SUM(sessions) AS sessions, SUM(minutes) AS minutes, COUNT(DISTINCT user_id) AS people
        FROM usage_days WHERE workspace_id = ? AND day >= ? AND day < ? GROUP BY ${col}`,
        ws,
        from,
        end,
      ),
    );
    for (const [k, n] of sessionsOnce(db, ws, { from, to: end, col })) if (work.has(k)) work.get(k).sessions = n;
    // The skill each one uses most.
    const top = new Map();
    for (const r of db.all(
      `SELECT ${col} AS k, name, SUM(uses) AS n FROM usage_tools
      WHERE workspace_id = ? AND kind = 'skill' AND day >= ? AND day < ? GROUP BY ${col}, name ORDER BY n DESC`,
      ws,
      from,
      end,
    ))
      if (!top.has(r.k)) top.set(r.k, r.name);
    const line = (k) => ({
      ...(tokens.get(k)?.n > 0 && !sum(cost.get(k) ?? []) ? { priced: false } : {}),
      cost: sum(cost.get(k) ?? []),
      before: was(before.get(k)?.n),
      tokens: tokens.get(k)?.n ?? 0,
      sessions: work.get(k)?.sessions ?? 0,
      minutes: work.get(k)?.minutes ?? 0,
      spark: cost.get(k) ?? null,
      topSkill: top.get(k) ?? null,
    });
    if (kind === 'projects') {
      return {
        kind,
        days,
        rows: [...new Set([...cost.keys(), ...work.keys()])]
          .map((name) => ({ name, ...line(name), people: work.get(name)?.people ?? 0 }))
          .sort((a, b) => b.cost - a.cost || b.sessions - a.sessions),
      };
    }
    const teams = new Map();
    for (const r of db.all(
      'SELECT m.user_id, m.team_id FROM team_members m JOIN teams t ON t.id = m.team_id WHERE t.workspace_id = ?',
      ws,
    ))
      teams.set(r.user_id, [...(teams.get(r.user_id) ?? []), r.team_id]);
    const rows = db
      .all('SELECT id, name FROM users WHERE workspace_id = ?', ws)
      .map((p) => ({
        id: p.id,
        name: p.name,
        ...line(p.id),
        teams: teams.get(p.id) ?? [],
        campaigns: live.filter(
          (x) =>
            x.c.active &&
            (x.t.everyone || x.t.people.includes(p.id) || x.t.teams.some((id) => (teams.get(p.id) ?? []).includes(id))),
        ).length,
      }))
      .sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
    return { kind, days, rows };
  });

  /** One skill or MCP server: how much it is used and by whom, what a skill cost, and the campaigns that watch it. */
  on('GET', '/api/app/tool', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const kind = url.searchParams.get('kind') === 'mcp' ? 'mcp' : 'skill';
    const name = str(url.searchParams.get('name'), 80) || fail(400, 'name is required');
    const days = period(url, 30);
    const f = filters(url);
    const [from, prev, end] = [firstDay(ws, days), firstDay(ws, 2 * days), endDay(ws)];
    const scope = (a, lo, hi) => {
      const where = [`${a}.workspace_id = ?`, `${a}.day >= ?`, `${a}.day < ?`];
      const args = [ws, lo, hi];
      if (f.team) {
        where.push(`${a}.user_id IN (SELECT user_id FROM team_members WHERE team_id = ?)`);
        args.push(f.team);
      }
      if (f.person) {
        where.push(`${a}.user_id = ?`);
        args.push(f.person);
      }
      if (f.project) {
        where.push(`${a}.project = ?`);
        args.push(f.project);
      }
      return [where.join(' AND '), args];
    };
    const COST = `SUM(${costSql('k.')})`;
    const TOK = 'SUM(k.input + k.output + k.cache_read + k.cache_write)';
    const used = (group, lo = from, hi = end) => {
      const [w, a] = scope('t', lo, hi);
      return db.all(
        `SELECT ${group} AS k, SUM(t.uses) AS uses FROM usage_tools t WHERE ${w} AND t.kind = ? AND t.name = ? GROUP BY k`,
        ...a,
        kind,
        name,
      );
    };
    const spent = (group, lo = from, hi = end) => {
      if (kind !== 'skill') return [];
      const [w, a] = scope('k', lo, hi);
      return db.all(
        `SELECT ${group} AS k, ${TOK} AS tokens, ${COST} AS cost FROM usage_skills k WHERE ${w} AND k.skill = ? GROUP BY k`,
        ...a,
        name,
      );
    };
    // From both what was used and what it cost: a skill that ran on from the day before has a cost and no use.
    const join = (group) => {
      const uses = new Map(used(group).map((x) => [x.k, x.uses]));
      const cost = new Map(spent(group.replace(/t\./g, 'k.')).map((x) => [x.k, x]));
      return [...new Set([...uses.keys(), ...cost.keys()])].map((k) => ({
        k,
        uses: uses.get(k) ?? 0,
        tokens: cost.get(k)?.tokens ?? 0,
        cost: cost.get(k)?.cost ?? 0,
      }));
    };
    const all = join("'all'")[0] ?? { uses: 0, tokens: 0, cost: 0 };
    const timed = (lo, hi) => {
      if (kind !== 'skill') return 0;
      const [w, a] = scope('k', lo, hi);
      return db.get(
        `SELECT COALESCE(SUM(k.seconds), 0) AS s FROM usage_skill_time k WHERE ${w} AND k.skill = ?`,
        ...a,
        name,
      ).s;
    };
    all.seconds = timed(from, end);
    const perDay = new Map(join('t.day').map((x) => [x.k, x]));
    const byDay = [];
    for (let i = days; i > 0; i--) {
      const day = firstDay(ws, i);
      byDay.push({ day, uses: perDay.get(day)?.uses ?? 0, cost: perDay.get(day)?.cost ?? 0 });
    }
    const names = new Map(db.all('SELECT id, name FROM users WHERE workspace_id = ?', ws).map((x) => [x.id, x.name]));
    const byPerson = join('t.user_id')
      .map(({ k, ...r }) => ({ id: k, name: names.get(k) ?? 'Someone', ...r }))
      .sort((a, b) => b.uses - a.uses || b.cost - a.cost);
    const tally = talliesOf(ws, { days });
    // The campaigns that watch it: by its name, or every skill or server.
    const same = (v) => {
      const [a, b] = [String(v).toLowerCase(), name.toLowerCase()];
      return a === b || b.endsWith(`:${a}`);
    };
    const campaigns = campaignsOf(ws)
      .flatMap((c) => {
        const items = itemsOf(ws, c.id);
        const conds = items.flatMap((x) => x.conditions).filter((k) => k.f === kind);
        const byName = conds.some((k) => k.v && same(k.v));
        if (!byName && !conds.some((k) => !k.v)) return [];
        return [
          {
            ...asCampaign(c),
            byName,
            measures: items.filter((x) => x.type === 'measure').length,
            questions: items.filter((x) => x.type === 'question').length,
            ...inPeriod(tally.of(c.id)),
          },
        ];
      })
      .sort((a, b) => b.byName - a.byName);
    const con =
      kind === 'mcp'
        ? db.get(
            'SELECT raw, name, tools FROM mcp_names WHERE workspace_id = ? AND (name = ? OR (name IS NULL AND raw = ?))',
            ws,
            name,
            name,
          )
        : null;
    return {
      kind,
      name,
      days,
      byDay,
      byPerson,
      campaigns,
      totals: { ...all, people: byPerson.length },
      before: !knownBefore(ws, days)
        ? null
        : {
            uses: used("'all'", prev, from)[0]?.uses ?? 0,
            cost: spent("'all'", prev, from)[0]?.cost ?? 0,
            seconds: timed(prev, from),
          },
      byProject: join('t.project')
        .map(({ k, ...r }) => ({ name: k, ...r }))
        .sort((a, b) => b.uses - a.uses)
        .slice(0, 12),
      connector: con ? { raw: con.raw, named: Boolean(con.name), tools: con.tools ? con.tools.split(',') : [] } : null,
      lastDay: [...perDay.keys()].sort().at(-1) ?? null,
    };
  });
}
