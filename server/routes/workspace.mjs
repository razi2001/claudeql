// Who I am, the workspace and its settings, and the skills and MCP servers it was seen using.
import { DEFAULT_INTRO, MAX_INTRO_LENGTH } from '../db.mjs';
import { DEFAULT_MAX_PER_TASK, DEFAULT_DAILY_CAP, sameSkill } from '../pick.mjs';
import { plainModel } from '../prices.mjs';
import { cleanName } from '../text.mjs';
import { MAX_QUESTIONS, MAX_QUESTION_LENGTH, fail, str, isLocal, SKILL_NAME } from '../http.mjs';
import { startLink, sayLink } from '../links.mjs';
import { COMMAND, REPO } from '../../plugin/lib/command.mjs';

export function workspaceRoutes(app) {
  const {
    db,
    on,
    origin,
    apiUrl,
    clerk,
    signIn,
    devLogin,
    linkOpen,
    pluginDir,
    requireUser,
    keepSession,
    forgetWorkspace,
    renameMcp,
    todayOf,
    firstDay,
    campaignsOf,
    domainsOf,
    myDomain,
    itemsOf,
    namesFor,
    answersFor,
  } = app;

  const here = isLocal(new URL(origin).hostname);

  // The sidebar and the filters: who you are, teams, people, projects.
  on('GET', '/api/app/me', ({ req, res }) => {
    const u = requireUser(req);
    keepSession(req, res);
    const ws = u.workspace_id;
    return {
      user: { id: u.id, name: u.name, role: u.role, since: u.created_at ?? null },
      workspace: { id: ws, name: u.workspace_name, domains: domainsOf(ws) },
      account: { email: u.email ?? null, clerk: Boolean(clerk && u.clerk_id), signIn },
      names: namesFor(u),
      answers: answersFor(u),
      // The last day of every period here: tomorrow when a machine ahead of UTC is already there.
      today: new Date(todayOf(ws)).toISOString().slice(0, 10),
      // Whether Invite can let someone in, now or in one step. With links, the owner makes one for each person.
      canInvite: signIn === 'link' ? u.role === 'owner' : Boolean(linkOpen(ws) || domainsOf(ws).length || myDomain(u)),
      // here: this server is one computer, and nobody else can open its address.
      setup: {
        origin,
        here,
        apiUrl,
        pluginDir,
        command: COMMAND,
        repo: REPO,
        connected: db.get(
          'SELECT COUNT(*) AS n FROM connections WHERE user_id = ? AND revoked_at IS NULL AND cloud IS NOT 1',
          u.id,
        ).n,
        // called: one of this person's machines has called. usage: the workspace has usage.
        called: Boolean(
          db.get(
            'SELECT 1 AS x FROM connections WHERE user_id = ? AND revoked_at IS NULL AND cloud IS NOT 1 AND last_used_at IS NOT NULL LIMIT 1',
            u.id,
          ),
        ),
        usage: Boolean(db.get('SELECT 1 AS x FROM usage_models WHERE workspace_id = ? LIMIT 1', ws)),
      },
      teams: db.all(
        `SELECT t.id, t.name, t.emoji, COUNT(m.user_id) AS members FROM teams t LEFT JOIN team_members m ON m.team_id = t.id
        WHERE t.workspace_id = ? GROUP BY t.id ORDER BY t.name`,
        ws,
      ),
      people: db.all('SELECT id, name FROM users WHERE workspace_id = ? ORDER BY name', ws),
      projects: db
        .all(
          `SELECT project, COUNT(DISTINCT task_id) AS tasks FROM answers WHERE workspace_id = ? AND project IS NOT NULL
          GROUP BY project ORDER BY tasks DESC`,
          ws,
        )
        .map((p) => p.project),
      routines: routinesSeen(ws),
      limits: { maxQuestions: MAX_QUESTIONS, maxQuestionLength: MAX_QUESTION_LENGTH },
    };
  });

  /** The skills or MCP servers agents were seen using: the most used first, then the latest seen. */
  const seenByUse = (table, kind) => (ws) =>
    db
      .all(
        `SELECT s.name FROM ${table} s LEFT JOIN (SELECT name, SUM(uses) AS uses FROM usage_tools
        WHERE workspace_id = ? AND kind = ? GROUP BY name) t ON t.name = s.name
    WHERE s.workspace_id = ? ORDER BY COALESCE(t.uses, 0) DESC, s.last_at DESC LIMIT 50`,
        ws,
        kind,
        ws,
      )
      .map((r) => r.name);
  /** The routines that sent a run, the most run first. */
  const routinesSeen = (ws) => {
    const ran = db
      .all(
        'SELECT routine, SUM(runs) AS n FROM usage_routine_runs WHERE workspace_id = ? GROUP BY routine ORDER BY n DESC LIMIT 50',
        ws,
      )
      .map((r) => r.routine);
    const known = db
      .all(
        'SELECT DISTINCT name FROM routines_known WHERE workspace_id = ? AND (enabled IS NULL OR enabled = 1) ORDER BY kind, name LIMIT 50',
        ws,
      )
      .map((r) => r.name);
    const have = new Set(ran.map((n) => n.toLowerCase()));
    return [...ran, ...known.filter((n) => !have.has(n.toLowerCase()))].slice(0, 60);
  };
  // The workspace: its name and the intro the agent reads before the questions.
  on('GET', '/api/app/workspace', ({ req }) => {
    const ws = requireUser(req).workspace_id;
    const w = db.get('SELECT name, intro, max_per_task, daily_cap FROM workspaces WHERE id = ?', ws);
    return {
      name: w.name,
      intro: w.intro || DEFAULT_INTRO,
      custom: Boolean(w.intro),
      defaultIntro: DEFAULT_INTRO,
      maxIntro: MAX_INTRO_LENGTH,
      maxPerTask: w.max_per_task ?? DEFAULT_MAX_PER_TASK,
      dailyCap: w.daily_cap ?? DEFAULT_DAILY_CAP,
      skills: seenByUse('skills_seen', 'skill')(ws),
      mcps: seenByUse('mcps_seen', 'mcp')(ws),
      projects: db
        .all(
          `SELECT project AS name FROM usage_days WHERE workspace_id = ? AND project NOT IN ('', 'unknown') GROUP BY project
          ORDER BY MAX(day) DESC, SUM(minutes) DESC LIMIT 60`,
          ws,
        )
        .map((r) => r.name),
      models: [
        ...new Set(
          db
            .all(
              'SELECT model AS name FROM usage_models WHERE workspace_id = ? GROUP BY model ORDER BY MAX(day) DESC LIMIT 30',
              ws,
            )
            .map((r) => plainModel(r.name).replace(/^claude-/, '')),
        ),
      ],
      routines: routinesSeen(ws),
    };
  });

  on('POST', '/api/app/workspace', ({ req, body }) => {
    const ws = requireUser(req).workspace_id;
    if (body.name !== undefined)
      db.run(
        'UPDATE workspaces SET name = ? WHERE id = ?',
        cleanName(body.name, 60) || fail(400, 'Name the workspace'),
        ws,
      );
    if (body.intro !== undefined) {
      const intro = str(body.intro, MAX_INTRO_LENGTH + 1)?.trim() ?? '';
      if (intro.length > MAX_INTRO_LENGTH) fail(400, `The intro is ${MAX_INTRO_LENGTH} characters at most`);
      // Back to the default when it is cleared or set to the default.
      db.run('UPDATE workspaces SET intro = ? WHERE id = ?', intro && intro !== DEFAULT_INTRO ? intro : null, ws);
    }
    if (body.dailyCap !== undefined) {
      const n = Math.round(Number(body.dailyCap));
      if (!(n >= 1 && n <= 200)) fail(400, 'Pick 1 to 200 questions per day');
      db.run('UPDATE workspaces SET daily_cap = ? WHERE id = ?', n, ws);
    }
    if (body.maxPerTask !== undefined) {
      const n = Math.round(Number(body.maxPerTask));
      if (!(n >= 1 && n <= MAX_QUESTIONS)) fail(400, `Pick 1 to ${MAX_QUESTIONS} questions per task`);
      db.run('UPDATE workspaces SET max_per_task = ? WHERE id = ?', n, ws);
    }
    return { ok: true };
  });

  // The owner deletes the workspace with everybody's data, for good. The name, typed again, is the second look.
  on('POST', '/api/app/workspace/delete', ({ req, body }) => {
    const u = requireUser(req);
    if (u.role !== 'owner') fail(403, 'Only the owner deletes the workspace');
    if ((str(body.name, 80) ?? '').trim().toLowerCase() !== u.workspace_name.trim().toLowerCase())
      fail(400, `Type ${u.workspace_name} to delete it`);
    forgetWorkspace(u.workspace_id);
    // With links nobody could come back: the log has one for a new workspace, as at the first start.
    if (signIn === 'link' && !devLogin && !db.get('SELECT 1 FROM workspaces LIMIT 1'))
      console.log(sayLink(startLink(db, origin)));
    return { ok: true };
  });

  /** Names a claude.ai connector, which reports only an id. What was counted under the old name moves to the new one. */
  on('POST', '/api/app/mcp-names', ({ req, body }) => {
    const ws = requireUser(req).workspace_id;
    const cur =
      db.get('SELECT raw, name FROM mcp_names WHERE workspace_id = ? AND raw = ?', ws, String(body.raw ?? '')) ??
      fail(404, 'No such connector');
    const name = cleanName(body.name, 40);
    if (name && !SKILL_NAME.test(name)) fail(400, 'Use letters, numbers, dots and dashes');
    if (
      name &&
      name !== cur.name &&
      db.get('SELECT 1 AS x FROM usage_tools WHERE workspace_id = ? AND kind = ? AND name = ? LIMIT 1', ws, 'mcp', name)
    )
      fail(400, 'That name is already an MCP server');
    db.tx(() => renameMcp(ws, cur, name));
    return { ok: true };
  });

  /** The skills and MCP servers agents were seen using, each with the campaigns that watch it (by name, or any). */
  on('GET', '/api/app/skills', ({ req }) => {
    const ws = requireUser(req).workspace_id;
    const watch = campaignsOf(ws).map((c) => ({
      id: c.id,
      name: c.name,
      conds: itemsOf(ws, c.id).flatMap((x) => x.conditions),
    }));
    const used = new Map(
      db
        .all(
          `SELECT kind, name, SUM(uses) AS uses, COUNT(DISTINCT user_id) AS people FROM usage_tools
          WHERE workspace_id = ? AND day >= ? GROUP BY kind, name`,
          ws,
          firstDay(ws, 31),
        )
        .map((r) => [`${r.kind}:${r.name}`, r]),
    );
    const list = (table, f) =>
      db
        .all(`SELECT name, last_at FROM ${table} WHERE workspace_id = ? ORDER BY last_at DESC LIMIT 200`, ws)
        .map((r) => ({
          name: r.name,
          lastAt: r.last_at,
          uses: used.get(`${f}:${r.name}`)?.uses ?? null,
          people: used.get(`${f}:${r.name}`)?.people ?? null,
          // A skill named bare in a campaign is also the plugin's "team:name", as when the campaign asks.
          campaigns: watch
            .filter((c) =>
              c.conds.some(
                (k) =>
                  k.f === f &&
                  (!k.v ||
                    (f === 'skill'
                      ? sameSkill(r.name, String(k.v))
                      : String(k.v).toLowerCase() === r.name.toLowerCase())),
              ),
            )
            .map(({ id, name }) => ({ id, name })),
        }));
    return { skills: list('skills_seen', 'skill'), mcps: list('mcps_seen', 'mcp') };
  });

  return { routinesSeen };
}
