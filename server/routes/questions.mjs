// Questions with their answers, the themes and problems in them, and the changes they are read against.
import { now, newId } from '../db.mjs';
import { DAY, summarize, topProblems, beforeAfter } from '../insights.mjs';
import { isTheme } from '../text.mjs';
import { MAX_QUESTIONS, fail, str, isoOrNull, name, project, filters, period } from '../http.mjs';
import { asQuestion } from '../campaign-store.mjs';

/** The problem question whose answers named this theme most since `from`, so a problem links to its answers. */
const mainQuestion = (questions, rows, slug, from) => {
  const n = new Map();
  const ids = new Set(questions.filter((q) => q.kind === 'text' && q.problems).map((q) => q.id));
  for (const r of rows)
    if (r.theme === slug && r.at >= from && ids.has(r.question_id))
      n.set(r.question_id, (n.get(r.question_id) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};

export function questionRoutes(app) {
  const {
    db,
    on,
    requireUser,
    inWs,
    teamOrNull,
    clock,
    todayOf,
    startOf,
    endOf,
    spanOf,
    labeler,
    questionsOf,
    campaignsOf,
    answerRows,
    questionFields,
  } = app;

  // ---------- questions ----------

  on('GET', '/api/app/questions', ({ req }) => {
    const ws = requireUser(req).workspace_id;
    const counts = Object.fromEntries(
      db
        .all(
          'SELECT question_id, COUNT(*) AS n, MAX(at) AS last FROM answers WHERE workspace_id = ? GROUP BY question_id',
          ws,
        )
        .map((r) => [r.question_id, r]),
    );
    const day = new Date(Date.now() - 86400000).toISOString();
    const asks = Object.fromEntries(
      db
        .all(
          `SELECT question_id, COUNT(*) AS n, MAX(at) AS last, SUM(at >= ?) AS today, COUNT(DISTINCT user_id) AS people
          FROM asks WHERE workspace_id = ? GROUP BY question_id`,
          day,
          ws,
        )
        .map((r) => [r.question_id, r]),
    );
    return {
      questions: questionsOf(ws).map((q) => ({
        ...asQuestion(q),
        answers: counts[q.id]?.n ?? 0,
        lastAnswer: counts[q.id]?.last ?? null,
        asks: asks[q.id]?.n ?? 0,
        lastAsk: asks[q.id]?.last ?? null,
        asksToday: asks[q.id]?.today ?? 0,
        people: asks[q.id]?.people ?? 0,
      })),
    };
  });

  on('POST', '/api/app/questions', ({ req, body }) => {
    const ws = requireUser(req).workspace_id;
    // A ClaudeQL line brings its own kind; otherwise a new question is text unless it says so.
    const q = questionFields(ws, body.ql !== undefined || body.kind !== undefined ? body : { ...body, kind: 'text' });
    if (db.get('SELECT COUNT(*) AS n FROM questions WHERE workspace_id = ? AND active = 1', ws).n >= MAX_QUESTIONS) {
      fail(400, `${MAX_QUESTIONS} questions is the limit. Pause one first.`);
    }
    const id = newId('q');
    const position = (db.get('SELECT MAX(position) AS p FROM questions WHERE workspace_id = ?', ws).p ?? -1) + 1;
    const cid = body.campaignId ? inWs('campaigns', body.campaignId, ws).id : (campaignsOf(ws)[0]?.id ?? null);
    db.run(
      `INSERT INTO questions (id, workspace_id, campaign_id, text, kind, team_id, project, good, problems, active, conditions,
      every_n, chance, cooldown_h, scope, position, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      ws,
      cid,
      q.text,
      q.kind,
      q.team_id,
      q.project,
      q.good,
      q.problems,
      q.active,
      q.conditions,
      q.every_n,
      q.chance,
      q.cooldown_h,
      q.scope,
      position,
      now(),
    );
    return { id };
  });

  on('POST', '/api/app/questions/([^/]+)', ({ req, params, body }) => {
    const ws = requireUser(req).workspace_id;
    const cur = inWs('questions', params[0], ws);
    // Changing the kind would mix yes/no and text answers under one question.
    if (
      body.kind !== undefined &&
      body.kind !== cur.kind &&
      db.get('SELECT 1 FROM answers WHERE question_id = ? LIMIT 1', cur.id)
    ) {
      fail(400, 'This question has answers. Add a new one instead.');
    }
    const q = questionFields(ws, body, cur);
    if (
      q.active &&
      !cur.active &&
      db.get('SELECT COUNT(*) AS n FROM questions WHERE workspace_id = ? AND active = 1', ws).n >= MAX_QUESTIONS
    ) {
      fail(400, `${MAX_QUESTIONS} questions is the limit. Pause one first.`);
    }
    db.run(
      `UPDATE questions SET text = ?, kind = ?, team_id = ?, project = ?, good = ?, problems = ?, active = ?, conditions = ?,
      every_n = ?, chance = ?, cooldown_h = ?, scope = ? WHERE id = ?`,
      q.text,
      q.kind,
      q.team_id,
      q.project,
      q.good,
      q.problems,
      q.active,
      q.conditions,
      q.every_n,
      q.chance,
      q.cooldown_h,
      q.scope,
      cur.id,
    );
    if (Boolean(q.active) !== Boolean(cur.active))
      db.run('UPDATE questions SET state_at = ? WHERE id = ?', now(), cur.id);
    return { ok: true };
  });

  on('POST', '/api/app/questions/([^/]+)/delete', ({ req, params }) => {
    const ws = requireUser(req).workspace_id;
    const q = inWs('questions', params[0], ws);
    db.tx(() => {
      db.run('DELETE FROM answers WHERE workspace_id = ? AND question_id = ?', ws, q.id);
      db.run('DELETE FROM query_state WHERE question_id = ?', q.id);
      db.run('DELETE FROM asks WHERE question_id = ?', q.id);
      db.run('DELETE FROM question_runs WHERE question_id = ?', q.id);
      db.run('DELETE FROM questions WHERE id = ?', q.id);
    });
    return { ok: true };
  });

  /** One query: its results for the period, the latest answers, and how often it was asked. */
  on('GET', '/api/app/questions/([^/]+)/results', ({ req, url, params }) => {
    const ws = requireUser(req).workspace_id;
    const q = inWs('questions', params[0], ws);
    const days = period(url, 30);
    const from = startOf(ws, days);
    const { prevFrom, to } = spanOf(ws, days);
    const rows = answerRows(ws, prevFrom, { ...filters(url), questions: [q.id], to });
    const sum = summarize({
      questions: [q],
      rows,
      label: labeler(ws),
      from,
      prevFrom,
      days,
      now: todayOf(ws),
      zone: clock.zone ?? 0,
    });
    return {
      days,
      question: asQuestion(q),
      result: sum.questions[0],
      tasks: sum.tasks,
      people: sum.people,
      asked: db.get('SELECT COUNT(*) AS n FROM asks WHERE question_id = ? AND at >= ? AND at < ?', q.id, from, to).n,
      lastAsk: db.get('SELECT MAX(at) AS at FROM asks WHERE question_id = ?', q.id).at,
      latest: rows
        .filter((r) => r.at >= from)
        .reverse()
        .slice(0, 200),
    };
  });

  // ---------- what the answers say ----------

  // Insights: every question for a period, with the period before for trends.
  on('GET', '/api/app/insights', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const days = period(url, 30);
    const from = startOf(ws, days);
    const { prevFrom, to } = spanOf(ws, days);
    const rows = answerRows(ws, prevFrom, { ...filters(url), to });
    return {
      days,
      ...summarize({
        questions: questionsOf(ws),
        rows,
        label: labeler(ws),
        from,
        prevFrom,
        days,
        now: todayOf(ws),
        zone: clock.zone ?? 0,
      }),
    };
  });
  on('GET', '/api/app/problems', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const days = period(url, 7);
    const from = startOf(ws, days);
    const { prevFrom, to } = spanOf(ws, days);
    const all = answerRows(ws, prevFrom, { ...filters(url), to });
    // by=campaign: each campaign's top problem and its task count, in one call for the list.
    if (url.searchParams.get('by') === 'campaign') {
      const campaigns = {};
      for (const c of campaignsOf(ws)) {
        const own = questionsOf(ws).filter((q) => q.campaign_id === c.id);
        const ids = new Set(own.map((q) => q.id));
        const rows = all.filter((r) => ids.has(r.question_id));
        const res = topProblems({ questions: own, rows, label: labeler(ws), from, prevFrom, limit: 1, examples: 0 });
        const p = res.problems[0];
        campaigns[c.id] = {
          tasks: res.tasks,
          top: p
            ? {
                slug: p.slug,
                label: p.label,
                count: p.count,
                before: p.before,
                question_id: mainQuestion(own, rows, p.slug, from),
              }
            : null,
        };
      }
      return { days, campaigns };
    }
    // campaign=<id>: that campaign's questions alone, and its share counts that campaign's tasks.
    const cid = url.searchParams.get('campaign');
    const own = cid ? questionsOf(ws).filter((q) => q.campaign_id === inWs('campaigns', cid, ws).id) : questionsOf(ws);
    const ownIds = new Set(own.map((q) => q.id));
    const res = topProblems({
      questions: own,
      rows: cid ? all.filter((r) => ownIds.has(r.question_id)) : all,
      label: labeler(ws),
      from,
      prevFrom,
    });
    if (cid) for (const p of res.problems) p.question_id = mainQuestion(own, all, p.slug, from);
    const qs = Object.fromEntries(questionsOf(ws).map((q) => [q.id, q]));
    // Each quote is traced to its question and the campaign that asks it, so the list can link it back.
    const cName = Object.fromEntries(
      db.all('SELECT id, name FROM campaigns WHERE workspace_id = ?', ws).map((c) => [c.id, c.name]),
    );
    for (const p of res.problems) {
      p.examples = p.examples.map((e) => {
        const cid = qs[e.question_id]?.campaign_id ?? null;
        return {
          ...e,
          question: qs[e.question_id]?.text,
          campaign_id: cid,
          campaign: cid ? (cName[cid] ?? null) : null,
        };
      });
    }
    return { days, ...res };
  });

  // One theme: every answer in it.
  on('GET', '/api/app/themes/([^/]+)', ({ req, url, params }) => {
    const ws = requireUser(req).workspace_id;
    const slug = params[0];
    const days = period(url, 30);
    const qText = Object.fromEntries(questionsOf(ws).map((q) => [q.id, q.text]));
    const rows = answerRows(ws, startOf(ws, days), { ...filters(url), theme: slug, to: endOf(ws) }).reverse();
    return {
      slug,
      label: labeler(ws)(slug),
      days,
      answers: rows.slice(0, 300).map((r) => ({ ...r, question: qText[r.question_id] ?? '' })),
      total: rows.length,
      people: new Set(rows.map((r) => r.user_id)).size,
      projects: [...new Set(rows.filter((r) => r.project).map((r) => r.project))],
    };
  });

  on('POST', '/api/app/themes/([^/]+)', ({ req, params, body }) => {
    const ws = requireUser(req).workspace_id;
    if (!isTheme(params[0])) fail(400, 'Unknown theme');
    db.run(
      'INSERT INTO themes (workspace_id, slug, label) VALUES (?,?,?) ON CONFLICT DO UPDATE SET label = excluded.label',
      ws,
      params[0],
      name(body.label, 'theme'),
    );
    return { ok: true };
  });

  // ---------- changes ----------

  // Changes, and the numbers before and after each one.
  on('GET', '/api/app/changes', ({ req }) => {
    const ws = requireUser(req).workspace_id;
    const questions = questionsOf(ws);
    const label = labeler(ws);
    const list = db.all(
      `SELECT c.*, u.name AS by FROM changes c LEFT JOIN users u ON u.id = c.created_by WHERE c.workspace_id = ? ORDER BY c.at DESC`,
      ws,
    );
    const oldest = list.length ? new Date(Date.parse(list.at(-1).at) - 14 * DAY).toISOString() : now();
    const all = answerRows(ws, oldest);
    const team = new Map();
    const inTeam = (id) => {
      if (!team.has(id))
        team.set(id, new Set(db.all('SELECT user_id FROM team_members WHERE team_id = ?', id).map((r) => r.user_id)));
      return team.get(id);
    };
    return {
      changes: list.map((c) => {
        const rows = all.filter(
          (r) => (!c.project || r.project === c.project) && (!c.team_id || inTeam(c.team_id).has(r.user_id)),
        );
        return {
          id: c.id,
          label: c.label,
          at: c.at,
          teamId: c.team_id,
          project: c.project,
          by: c.by ?? 'Someone',
          ...beforeAfter({ change: c, questions, rows, label }),
        };
      }),
    };
  });

  on('POST', '/api/app/changes', ({ req, body }) => {
    const u = requireUser(req);
    const label = str(body.label, 120)?.trim() || fail(400, 'Say what changed');
    const at = isoOrNull(body.at) ?? fail(400, 'Pick the date it changed');
    if (Date.parse(at) > Date.now() + DAY) fail(400, 'Pick a date that has come');
    const id = newId('chg');
    db.run(
      'INSERT INTO changes (id, workspace_id, label, at, team_id, project, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
      id,
      u.workspace_id,
      label,
      at,
      teamOrNull(u.workspace_id, body.teamId),
      project(body.project),
      u.id,
      now(),
    );
    return { id };
  });

  on('POST', '/api/app/changes/([^/]+)/delete', ({ req, params }) => {
    const ws = requireUser(req).workspace_id;
    db.run('DELETE FROM changes WHERE id = ?', inWs('changes', params[0], ws).id);
    return { ok: true };
  });
  // What one asked task costs here: the middle one of the last 30 days. Null until five were measured.
  on('GET', '/api/app/ask-cost', ({ req }) => {
    const rows = db.all(
      'SELECT ask_cost AS c, ask_tokens AS t FROM tasks WHERE workspace_id = ? AND at >= ? AND ask_cost IS NOT NULL ORDER BY ask_cost',
      requireUser(req).workspace_id,
      new Date(Date.now() - 30 * DAY).toISOString(),
    );
    const mid = rows[Math.floor(rows.length / 2)];
    return { tasks: rows.length, cost: rows.length >= 5 ? mid.c : null, tokens: rows.length >= 5 ? mid.t : null };
  });
}
