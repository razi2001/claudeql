// What the plugin asks and sends around one task: rules, questions, answers, what asking cost, and the routines of a person.
import crypto from 'node:crypto';
import { now, MOST, DEFAULT_THEMES, DEFAULT_INTRO } from '../db.mjs';
import { estimate, modelId } from '../prices.mjs';
import { DEFAULT_MAX_PER_TASK, DEFAULT_DAILY_CAP, pickQueries, ruleId, matches, emptyWork } from '../pick.mjs';
import { metricValue } from '../../web/presets.mjs';
import { LOCAL_FIELDS } from '../../web/ql.mjs';
import { cut, oneLine, cleanName, themeSlug, readYesNo } from '../text.mjs';
import { withoutAnyName } from '../hidden.mjs';
import {
  MAX_QUESTIONS,
  fail,
  str,
  int,
  skillList,
  routineName,
  idList,
  fieldsOf,
  isoOrNull,
  project,
  since,
} from '../http.mjs';
import { conditionsOf, asQuery } from '../campaign-store.mjs';

const MAX_ANSWER_LENGTH = 500;
/** The reason kept with a yes or a no: one short sentence. */
const MAX_REASON_LENGTH = 240;
/** Themes sent with the questions of a task: the most used first. */
const MAX_THEMES_SENT = 10;
/** The names of one question that stand beside it in the stop message, which a person reads too. */
const SO_FAR = 4;
/** Measures that are counts: a run's figure is the sum of its turns'. The others keep the highest turn. */
const ADDS = new Set(['tokens', 'minutes', 'errors', 'tool_calls', 'edits', 'commands']);
/** The rules in a few letters: the machine keeps its rules until the ones of now have others. */
const versionOf = (rules) => crypto.createHash('sha256').update(JSON.stringify(rules)).digest('base64url').slice(0, 12);

/** The themes a workspace's answers use most, over 90 days: read again after five minutes, and told of a new one at once. */
const THEMES_MS = 5 * 60000;

/** "model:in:out:cacheRead:cacheWrite:hourWrite;..." at list prices. hourWrite: the part of cacheWrite kept for an hour. */
function priced(models) {
  return String(models ?? '')
    .split(';')
    .slice(0, 12)
    .reduce((sum, part) => {
      const [model, input, output, cacheRead, cacheWrite, hourWrite] = part.split(':');
      return (
        sum +
        (model
          ? estimate(model, {
              input: int(input, MOST.tokens),
              output: int(output, MOST.tokens),
              cacheRead: int(cacheRead, MOST.tokens),
              cacheWrite: int(cacheWrite, MOST.tokens),
              cacheWrite1h: int(hourWrite, MOST.tokens),
            })
          : 0)
      );
    }, 0);
}

/** A count the plugin sends, or 0. */
const countOf = (said, k) => int(said.get(k), /tokens$/.test(k) ? MOST.tokens : MOST.count);

/** What a task says it did: counts, names, and the rules that matched. prefix 's_': the same of its whole session so far. */
function workOf(said, prefix = '') {
  const count = (k) => countOf(said, prefix + k);
  const work = {
    edits: count('edits'),
    commands: count('commands'),
    skills: skillList(said.get(`${prefix}skills`)),
    mcps: skillList(said.get(`${prefix}mcps`)),
    errors: count('errors'),
    retries: count('retries'),
    interrupts: count('interrupts'),
    tokens: count('tokens'),
    minutes: count('minutes'),
    matched: idList(said.get(`${prefix}matched`)),
  };
  // Every tool call. An older plugin does not send the count: edits and commands stand for it.
  if (said.has(`${prefix}tool_calls`)) work.tool_calls = count('tool_calls');
  return work;
}

/** The models of "model:in:out:...;...", each once. */
const modelsOf = (models) => [
  ...new Set(
    String(models ?? '')
      .split(';')
      .slice(0, 12)
      .map((x) => modelId(x.split(':')[0]))
      .filter(Boolean),
  ),
];

/** An answer as it is kept: { yes, text, theme }, or { wrong } that says why it is not. */
function readAnswer(kind, a) {
  if (kind === 'yes_no') {
    const said = readYesNo(a.answer);
    if (said.yes == null) return { wrong: 'not a yes or a no' };
    // The reason lives in text: a yes/no answer has no other use for it, and it never gets a theme.
    const why = typeof a.reason === 'string' && a.reason.trim() ? a.reason : said.reason;
    return { yes: said.yes ? 1 : 0, text: cut(oneLine(why), MAX_REASON_LENGTH).trim() || null, theme: null };
  }
  const text = str(a.answer, MAX_ANSWER_LENGTH)?.trim() || null;
  const theme = themeSlug(a.theme);
  if (!text && !theme) return { wrong: 'empty answer' };
  const none = !theme && (/^no\.?$/i.test(text) || themeSlug(text) === 'none');
  return { yes: null, text, theme: none ? 'none' : theme };
}

export function pluginTaskRoutes(app) {
  const {
    db,
    on,
    random,
    mcpName,
    requireToken,
    teamsOf,
    labeler,
    questionsOf,
    campaignsOf,
    measuresOf,
    liveCampaigns,
    stopAtGoal,
    quiet,
  } = app;

  // ---------- the rules the hook asks by ----------

  /** The active questions for the person behind the token and this project, in page order. */
  const eligibleFor = (c, proj) => {
    if (quiet(c.user_id)) return []; // they turned questions off for themselves: no campaign asks, whoever made it
    const teams = new Set(teamsOf(c.user_id));
    const live = liveCampaigns(c);
    return questionsOf(c.workspace_id).filter(
      (q) =>
        q.active &&
        (!q.campaign_id || live.has(q.campaign_id)) &&
        (!q.team_id || teams.has(q.team_id)) &&
        (!q.project || q.project === proj),
    );
  };
  /** The measures of the live campaigns that reach this person. */
  const measuresFor = (c) => {
    const live = liveCampaigns(c);
    const began = new Map(campaignsOf(c.workspace_id).map((x) => [x.id, x.deployed_at ?? x.started_at ?? null]));
    return measuresOf(c.workspace_id)
      .filter((m) => live.has(m.campaign_id))
      .map((m) => ({
        id: m.id,
        metric: m.metric,
        conditions: conditionsOf(m),
        campaign: m.campaign_id,
        since: began.get(m.campaign_id) ?? null,
      }));
  };

  /**
   * The file and command patterns the hook matches on the machine before it asks for questions, so paths and
   * commands never leave it. It sends back only the ids that matched.
   */
  const rulesFor = (c, eligible) => {
    const rules = [];
    for (const q of [...eligible.map(asQuery), ...measuresFor(c)]) {
      q.conditions.forEach((cond, i) => {
        if (LOCAL_FIELDS.includes(cond.f)) rules.push({ id: ruleId(q.id, i), trigger: cond.f, param: cond.v });
      });
    }
    return rules;
  };
  // The plugin says what it did in the body of a POST: a proxy writes addresses in its log, and they would hold the names of projects and
  // skills. An older plugin says the same in the address, so GET answers too.
  function rulesOf(req, said) {
    const c = requireToken(req);
    const rules = rulesFor(c, eligibleFor(c, project(said.get('project'))));
    return { rules, v: versionOf(rules) };
  }
  on('POST', '/api/v1/rules', ({ req, body }) => rulesOf(req, fieldsOf(body)));
  on('GET', '/api/v1/rules', ({ req, url }) => rulesOf(req, url.searchParams));

  // ---------- the questions for one task ----------

  const themesKept = new Map();
  const topThemes = (ws) => {
    const had = themesKept.get(ws);
    if (had && Date.now() - had.at < THEMES_MS) return had.list;
    const list = db
      .all(
        `SELECT theme, COUNT(*) AS n FROM answers WHERE workspace_id = ? AND theme IS NOT NULL AND at >= ?
      GROUP BY theme ORDER BY n DESC LIMIT 40`,
        ws,
        since(90),
      )
      .map((r) => r.theme);
    themesKept.set(ws, { at: Date.now(), list });
    return list;
  };

  /** What one question was named so far, the most used first: an agent that sees the same thing gives it the same name. */
  const namedSoFar = (ws, question) =>
    db
      .all(
        `SELECT theme, COUNT(*) AS n FROM answers WHERE workspace_id = ? AND question_id = ? AND theme IS NOT NULL AND theme != 'none'
      GROUP BY theme ORDER BY n DESC, theme LIMIT ?`,
        ws,
        question,
        SO_FAR,
      )
      .map((r) => r.theme);

  /** The work of the turn, and of the whole session so far (null when the plugin does not say), with all that conditions look at. */
  function readWork(c, said, proj) {
    const work = workOf(said);
    const session = said.has('s_edits') ? workOf(said, 's_') : null;
    if (!said.has('edits') && !said.has('commands')) work.edits = 1; // an older plugin sends no counts: any change
    const routine = c.routine ?? routineName(said.get('routine'));
    const models = modelsOf(said.get('models'));
    for (const w of session ? [work, session] : [work]) {
      w.mcps = w.mcps.map((n) => mcpName(c.workspace_id, n));
      Object.assign(w, { routine, project: proj, models });
    }
    return { work, session };
  }

  /** Remembers the names of the skills and MCP servers that agents use, so a campaign can suggest them. */
  function noteNames(ws, work) {
    for (const [table, names] of [
      ['skills_seen', work.skills],
      ['mcps_seen', work.mcps],
    ])
      for (const name of names)
        db.run(
          `INSERT INTO ${table} (workspace_id, name, last_at) VALUES (?,?,?)
          ON CONFLICT(workspace_id, name) DO UPDATE SET last_at = excluded.last_at`,
          ws,
          name,
          now(),
        );
  }

  /** The questions to ask about this work, and the ids of all that matched it: { picked, hit }. asked: those this session was asked. */
  function pickFor(c, eligible, { work, session, run, asked }) {
    const { max_per_task: most, daily_cap: cap } = db.get(
      'SELECT max_per_task, daily_cap FROM workspaces WHERE id = ?',
      c.workspace_id,
    );
    const today = db.get('SELECT COUNT(*) AS n FROM asks WHERE user_id = ? AND at >= ?', c.user_id, since(1)).n;
    const states = new Map(
      db
        .all('SELECT question_id, hits, last_at FROM query_state WHERE user_id = ?', c.user_id)
        .map((r) => [r.question_id, r]),
    );
    // A question about a task is about its run: once it matched in a run, it is done with that run, asked or not.
    const matched = run
      ? db.all('SELECT question_id FROM question_runs WHERE user_id = ? AND run = ?', c.user_id, run)
      : [];
    const done = new Set(matched.map((r) => r.question_id));
    return pickQueries(eligible.filter((q) => q.scope === 'session' || !done.has(q.id)).map(asQuery), work, {
      session,
      asked,
      max: most ?? DEFAULT_MAX_PER_TASK,
      left: Math.max(0, (cap ?? DEFAULT_DAILY_CAP) - today),
      random,
      state: (id) => ({ hits: states.get(id)?.hits ?? 0, lastAt: states.get(id)?.last_at ?? null }),
    });
  }

  /** The task's own record. What answering cost is kept when the task is sent another time: it comes on its own, after the task. */
  function saveTask(c, task, said, work) {
    db.run(
      `INSERT INTO tasks (workspace_id, task_id, user_id, project, at, minutes, tokens, cost, tool_calls, edits, commands,
        errors, retries, interrupts, skills, mcps, run, job, prompts, sub_tokens)
      VALUES ($ws, $id, $user, $project, $at, $minutes, $tokens, $cost, $tool_calls, $edits, $commands,
        $errors, $retries, $interrupts, $skills, $mcps, $run, $job, $prompts, $sub_tokens)
      ON CONFLICT(workspace_id, task_id) DO UPDATE SET project = excluded.project, minutes = excluded.minutes,
        tokens = excluded.tokens, cost = excluded.cost, tool_calls = excluded.tool_calls, edits = excluded.edits,
        commands = excluded.commands, errors = excluded.errors, retries = excluded.retries, interrupts = excluded.interrupts,
        skills = excluded.skills, mcps = excluded.mcps, run = excluded.run, job = excluded.job, prompts = excluded.prompts,
        sub_tokens = excluded.sub_tokens
      WHERE tasks.user_id = excluded.user_id`,
      {
        ws: c.workspace_id,
        id: task.id,
        user: c.user_id,
        project: task.project,
        at: task.at,
        minutes: work.minutes,
        tokens: work.tokens,
        cost: priced(said.get('models')),
        tool_calls: countOf(said, 'tool_calls'),
        edits: work.edits,
        commands: work.commands,
        errors: work.errors,
        retries: work.retries,
        interrupts: work.interrupts,
        skills: work.skills.join(','),
        mcps: work.mcps.join(','),
        run: task.run,
        job: skillList(said.get('job'))[0] ?? null,
        prompts: said.has('prompts') ? countOf(said, 'prompts') : null,
        sub_tokens: said.has('sub_tokens') ? countOf(said, 'sub_tokens') : null,
      },
    );
  }

  /** The hook never got the questions that a first try of this task picked: they were not asked, and can be in a later turn of the run. */
  function takeBackAsks(c, taskId) {
    const unanswered = db.all(
      `SELECT rowid AS id, question_id, run FROM asks WHERE workspace_id = ? AND user_id = ? AND task_id = ?
      AND question_id NOT IN (SELECT question_id FROM answers WHERE workspace_id = ? AND task_id = ?)`,
      c.workspace_id,
      c.user_id,
      taskId,
      c.workspace_id,
      taskId,
    );
    for (const { id, question_id: question, run } of unanswered) {
      const who = { user: c.user_id, question };
      db.run('DELETE FROM asks WHERE rowid = ?', id);
      if (run)
        db.run('DELETE FROM question_runs WHERE user_id = $user AND question_id = $question AND run = $run', {
          ...who,
          run,
        });
      db.run(
        `UPDATE query_state SET hits = MAX(hits - 1, 0),
          last_at = (SELECT MAX(at) FROM asks WHERE user_id = $user AND question_id = $question)
        WHERE user_id = $user AND question_id = $question`,
        who,
      );
    }
  }

  /**
   * Counts this turn in the measures of the live campaigns that it matches: they need no answer. One sample per run: each of its turns
   * adds to it, and a figure that is no count (a yes or no, the most repeats) keeps its highest.
   * inSession: the campaigns with a question IN SESSION that is asked now. It is about the whole session, so their measures are taken on
   * the session too: the run it counts is never one with an answer and no figures.
   */
  function takeSamples(c, task, { work, session }, inSession) {
    const turn = { ...emptyWork(), ...work };
    const whole = session ? { ...emptyWork(), ...session } : null;
    for (const m of measuresFor(c)) {
      // A task sent late, from before the campaign was deployed, is not its data.
      if (m.since && task.at < m.since) continue;
      const had = task.run
        ? db.get(
            'SELECT rowid AS id, value FROM samples WHERE measure_id = ? AND user_id = ? AND run = ?',
            m.id,
            c.user_id,
            task.run,
          )
        : null;
      // A count of a run that is being measured takes every later turn of the run, matched or not, such as a turn of chat after the work.
      const adds = ADDS.has(m.metric);
      let counted = null;
      if (matches(m, turn) || (had && adds)) counted = turn;
      else if (whole && inSession.has(m.campaign) && matches(m, whole)) counted = whole;
      if (!counted) continue;
      const value = metricValue(m.metric, counted);
      // A turn sent late never moves the sample back in time.
      if (had)
        db.run(
          'UPDATE samples SET value = ?, at = MAX(at, ?), task_id = ?, project = ? WHERE rowid = ?',
          counted === turn && adds ? had.value + value : Math.max(had.value, value),
          task.at,
          task.id,
          task.project,
          had.id,
        );
      else
        db.run(
          `INSERT INTO samples (workspace_id, measure_id, user_id, project, value, at, run, task_id)
          VALUES (?,?,?,?,?,?,?,?)`,
          c.workspace_id,
          m.id,
          c.user_id,
          task.project,
          value,
          task.at,
          task.run,
          task.id,
        );
    }
  }

  /** The campaigns that are on, have a goal and ask nothing. */
  const measuringOnly = (ws) =>
    db
      .all(
        `SELECT id FROM campaigns c WHERE workspace_id = ? AND active = 1 AND goal > 0
        AND NOT EXISTS (SELECT 1 FROM questions q WHERE q.campaign_id = c.id)`,
        ws,
      )
      .map((c) => c.id);

  /** Counts the questions that matched, for EVERY n TASKS, once per run, and writes down those that are asked. */
  function saveAsks(c, task, hit, asked) {
    for (const id of hit) {
      if (task.run)
        db.run(
          'INSERT OR IGNORE INTO question_runs (user_id, question_id, run, at) VALUES (?,?,?,?)',
          c.user_id,
          id,
          task.run,
          task.at,
        );
      db.run(
        `INSERT INTO query_state (workspace_id, user_id, question_id, hits, last_at) VALUES (?,?,?,1,?)
        ON CONFLICT(user_id, question_id) DO UPDATE SET hits = hits + 1, last_at = COALESCE(excluded.last_at, last_at)`,
        c.workspace_id,
        c.user_id,
        id,
        asked.has(id) ? task.at : null,
      );
    }
    for (const id of asked)
      db.run(
        'INSERT INTO asks (workspace_id, user_id, question_id, at, run, task_id) VALUES (?,?,?,?,?,?)',
        c.workspace_id,
        c.user_id,
        id,
        task.at,
        task.run,
        task.id,
      );
  }

  /**
   * The questions for one task, matching the work done: tool call counts, skills used, errors, repeats, stops,
   * tokens, minutes, and the ids of the rules the hook matched. Each is kept with its chance, at most the
   * workspace's max per task. Also the themes to sort text answers into. No questions means the agent stops as usual.
   */
  function questionsFor(req, said) {
    const c = requireToken(req);
    const ws = c.workspace_id;
    const proj = project(said.get('project'));
    const did = readWork(c, said, proj);
    noteNames(ws, did.work);

    // replay: a task the hook could not send when it ended. Its turn is over, and so is the chance to ask.
    const replay = said.get('replay') === '1';
    const sentAt = replay ? isoOrNull(said.get('at')) : null;
    const named = (k) => (/^[\w:.-]{1,120}$/.test(said.get(k) ?? '') ? said.get(k) : null);
    const task = {
      id: named('task'),
      // The run this turn is part of: "<session>:<n>", the id of its row in runs. A campaign counts runs, not turns.
      run: named('run'),
      project: proj,
      at: sentAt && sentAt <= now() && sentAt >= since(30) ? sentAt : now(),
    };
    // A task that comes a second time changes nothing but its own record: it is not counted twice, and nothing is asked.
    const known =
      task.id != null &&
      Boolean(db.get('SELECT 1 AS x FROM tasks WHERE workspace_id = ? AND task_id = ?', ws, task.id));
    // ask=0: a turn to record only, such as one that changed nothing.
    const asking = !known && !replay && said.get('ask') !== '0';

    const eligible = eligibleFor(c, proj);
    const { picked, hit } = asking
      ? pickFor(c, eligible, { ...did, run: task.run, asked: idList(said.get('asked')) })
      : { picked: [], hit: [] };
    const asked = new Set(picked.map((q) => q.id));
    const inSession = eligible.filter((q) => asked.has(q.id) && q.scope === 'session' && q.campaign_id);
    db.tx(() => {
      if (task.id) saveTask(c, task, said, did.work);
      if (replay && known) takeBackAsks(c, task.id);
      if (!known) takeSamples(c, task, did, new Set(inSession.map((q) => q.campaign_id)));
      saveAsks(c, task, hit, asked);
    });
    // One that only measures has its goal with this task. One that asks waits for the answer.
    if (!known) stopAtGoal(ws, measuringOnly(ws));

    const label = labeler(ws);
    // The most used themes only. Nothing asked: nothing to sort, and no need to read them.
    const themes = picked.length
      ? [...new Set([...topThemes(ws).map(withoutAnyName), ...Object.keys(DEFAULT_THEMES)])]
      : [];
    const own = db.get('SELECT intro FROM workspaces WHERE id = ?', ws).intro;
    return {
      intro: own || DEFAULT_INTRO,
      own_intro: Boolean(own), // false: the plugin leaves out what its own tool says already
      // themes: what this very question was named so far. The stop message shows them, so they are few.
      questions: picked.map((q) => ({
        id: q.id,
        text: q.text,
        kind: q.kind,
        ...(q.kind === 'yes_no' ? {} : { themes: [...new Set(namedSoFar(ws, q.id).map(withoutAnyName))] }),
      })),
      themes: themes.slice(0, MAX_THEMES_SENT).map((slug) => ({ slug, label: withoutAnyName(label(slug)) })),
      rules_v: versionOf(rulesFor(c, eligible)),
    };
  }
  on('POST', '/api/v1/questions', ({ req, body }) => questionsFor(req, fieldsOf(body)));
  on('GET', '/api/v1/questions', ({ req, url }) => questionsFor(req, url.searchParams));

  // ---------- routines ----------

  /**
   * A person's routines of one kind, whole: what is not in the list is gone. The plugin sends the scheduled tasks of its machine;
   * an agent sends the cloud routines it read on claude.ai. Names and settings only: never a prompt.
   */
  on('POST', '/api/v1/routines', ({ req, body }) => {
    // Any connection of the person: the usage sender has no agent access, and names of one's own routines are no more than usage.
    const c = requireToken(req);
    const kind = body?.kind;
    if (kind !== 'cloud' && kind !== 'scheduled') fail(400, 'kind is cloud or scheduled');
    if (!Array.isArray(body.routines)) fail(400, 'routines is a list');
    const flag = (v) => (v === true ? 1 : v === false ? 0 : null);
    const seen = new Set();
    const list = [];
    for (const r of body.routines.slice(0, 200)) {
      const name = cleanName(r?.name, 80);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      const last =
        kind === 'cloud' && typeof r.last_run_at === 'string' && !Number.isNaN(Date.parse(r.last_run_at))
          ? new Date(r.last_run_at).toISOString()
          : null;
      list.push([
        name,
        cleanName(r.schedule, 80),
        flag(r.enabled),
        last,
        /^trig_\w{6,64}$/.test(r.id ?? '') ? r.id : null,
        kind === 'cloud' && /^[a-f0-9]{32}$/.test(r.fp ?? '') ? r.fp : null,
      ]);
    }
    db.run(
      'DELETE FROM routines_known WHERE workspace_id = ? AND user_id = ? AND kind = ?',
      c.workspace_id,
      c.user_id,
      kind,
    );
    // When the person saved the cloud copy of the plugin: their cloud routines send from their next run on.
    const setupAt =
      kind === 'cloud' && typeof body.setupAt === 'string' && !Number.isNaN(Date.parse(body.setupAt))
        ? new Date(body.setupAt).toISOString()
        : null;
    // The copy holds the token of one connection, and is as good as it: the last one saved counts. null from it: it has none now.
    if (setupAt)
      db.run(
        `UPDATE users SET cloud_setup_at = $at, cloud_setup_connection = $con
        WHERE id = $user AND (cloud_setup_at IS NULL OR cloud_setup_at <= $at OR cloud_setup_connection = $con)`,
        { at: setupAt, con: c.id, user: c.user_id },
      );
    else if (kind === 'cloud' && body.setupAt === null)
      db.run(
        'UPDATE users SET cloud_setup_at = NULL, cloud_setup_connection = NULL WHERE id = ? AND cloud_setup_connection = ?',
        c.user_id,
        c.id,
      );
    for (const [name, schedule, enabled, last, ref, fp] of list) {
      db.run(
        `INSERT INTO routines_known (workspace_id, user_id, kind, name, schedule, enabled, last_run_at, ref, seen_at, fp)
        VALUES (?,?,?,?,?,?,?,?,?,?)`,
        c.workspace_id,
        c.user_id,
        kind,
        name,
        schedule,
        enabled,
        last,
        ref,
        now(),
        fp,
      );
    }
    return { saved: list.length };
  });

  /** The cloud routine of this person whose prompt has this fingerprint: a cloud run names itself with it. */
  on('GET', '/api/v1/routines/name', ({ req, url }) => {
    const c = requireToken(req);
    const fp = url.searchParams.get('fp') ?? '';
    if (!/^[a-f0-9]{32}$/.test(fp)) fail(400, 'fp is a fingerprint');
    return {
      name:
        db.get(
          `SELECT name FROM routines_known WHERE workspace_id = ? AND user_id = ? AND kind = 'cloud' AND fp = ?
          ORDER BY seen_at DESC`,
          c.workspace_id,
          c.user_id,
          fp,
        )?.name ?? null,
    };
  });

  // ---------- answers ----------

  /** What the turn that answered cost. Kept on the task's record. */
  on('POST', '/api/v1/asked', ({ req, body }) => {
    const c = requireToken(req);
    const taskId = str(body.task_id, 120) || fail(400, 'task_id is required');
    const saved = db.run(
      'UPDATE tasks SET ask_cost = ?, ask_tokens = ? WHERE workspace_id = ? AND task_id = ? AND user_id = ?',
      priced(body.models),
      int(body.tokens, MOST.tokens),
      c.workspace_id,
      taskId,
      c.user_id,
    ).changes;
    return { saved };
  });

  /** Answers for one task. Sending the same task again changes nothing. */
  on('POST', '/api/v1/answers', ({ req, body }) => {
    const c = requireToken(req);
    const ws = c.workspace_id;
    const taskId = str(body.task_id, 120) || fail(400, 'task_id is required');
    const list = Array.isArray(body.answers)
      ? body.answers.slice(0, MAX_QUESTIONS * 2)
      : fail(400, 'answers must be a list');
    const proj = project(body.project);
    const agent = str(body.agent, 30) || 'claude-code';
    const sentAt = isoOrNull(body.at);
    const kinds = Object.fromEntries(questionsOf(ws).map((q) => [q.id, q.kind]));
    // An answer is not refused for want of an ask on its task: an older plugin asked without naming its task, and a run
    // that was answered counts whether or not the question was picked in it.
    let saved = 0;
    // Every answer not kept, and why, so the sender can tell the agent. One that was kept the first time it came is not in it.
    const dropped = [];
    const drop = (qid, reason) => dropped.push({ question_id: qid ?? null, reason });
    db.tx(() => {
      for (const a of list) {
        const qid = str(a?.question_id, 40);
        if (!kinds[qid]) {
          drop(qid, 'unknown question');
          continue;
        }
        const { wrong, yes, text, theme } = readAnswer(kinds[qid], a);
        if (wrong) {
          drop(qid, wrong);
          continue;
        }
        const used = themesKept.get(ws)?.list;
        if (theme && used && !used.includes(theme)) used.push(theme);
        const t = now();
        const at = sentAt && sentAt < t ? sentAt : t; // never in the future
        saved += db.run(
          `INSERT INTO answers (workspace_id, task_id, question_id, user_id, project, agent, yes, text, theme, at)
          VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
          ws,
          taskId,
          qid,
          c.user_id,
          proj,
          agent,
          yes,
          text,
          theme,
          at,
        ).changes;
      }
    });
    if (saved)
      stopAtGoal(
        ws,
        questionsOf(ws)
          .filter((q) => list.some((a) => a?.question_id === q.id))
          .map((q) => q.campaign_id),
      );
    return { saved, dropped };
  });
}
