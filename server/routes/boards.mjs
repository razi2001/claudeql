// Views (boards), the queries they are made of, and follow-ups.
import { runShow } from '../show.mjs';
import { parseShow } from '../../web/show.mjs';
import { cleanBlocks, STARTER } from '../../web/boards.mjs';
import { str, ql } from '../http.mjs';
import { boardDays, grainOf } from '../board-store.mjs';

export function boardRoutes(app) {
  const {
    db,
    on,
    readOnly,
    requireUser,
    inWs,
    clock,
    todayOf,
    known,
    followups,
    periodBefore,
    knownCampaigns,
    withBlockData,
    listBoards,
    createBoard,
    dataTo,
    readBoard,
    updateBoard,
  } = app;

  /** One SHOW line, run on this workspace. days: the period when the line has no LAST. alone: a model without its requests that cost more (show.mjs). */
  on('POST', '/api/app/query', ({ req, body }) => {
    const ws = requireUser(req).workspace_id;
    return ql(() => {
      const q = parseShow(body.ql);
      const opts = {
        days: clock.week?.days ?? boardDays(body.days),
        grain: grainOf(body.grain),
        today: todayOf(ws),
        ids: Boolean(body.compare),
        alone: body.alone === true,
      };
      const data = runShow(db, ws, q, opts);
      if (!body.compare) return data;
      if (!known(ws, data.days)) return { ...data, before: null }; // the period before is not wholly known
      // compare: the same line over the period before, which ends where this one starts, with no TOP (as a view's block has it).
      const prev = runShow(db, ws, { ...q, top: null }, { ...opts, ...periodBefore(ws, data) });
      return {
        ...data,
        before: { from: prev.from, rows: prev.rows, ...(prev.total == null ? {} : { total: prev.total }) },
      };
    });
  });

  on('GET', '/api/app/boards', ({ req }) => {
    const u = requireUser(req);
    // A workspace with no view gets the starter one, so Home always has something to draw.
    if (!readOnly && !db.get('SELECT 1 AS ok FROM boards WHERE workspace_id = ? LIMIT 1', u.workspace_id))
      createBoard(u, { name: 'Overview', blocks: STARTER });
    return listBoards(u.workspace_id);
  });
  // Blocks that are not saved, with their data: a ready-made view before one takes it, a card while one makes it.
  on('POST', '/api/app/blocks', ({ req, body }) => {
    const ws = requireUser(req).workspace_id;
    const days = clock.week?.days ?? boardDays(body.days);
    return {
      days,
      lastDay: dataTo(ws),
      blocks: knownCampaigns(
        ws,
        ql(() => cleanBlocks(body.blocks ?? [])),
      ).map((b) => withBlockData(ws, b, days, grainOf(body.grain))),
    };
  });
  on('POST', '/api/app/boards', ({ req, body }) => createBoard(requireUser(req), body));
  on('GET', '/api/app/boards/([^/]+)', ({ req, url, params }) =>
    readBoard(requireUser(req).workspace_id, params[0], url.searchParams.get('days'), url.searchParams.get('grain')),
  );
  on('POST', '/api/app/boards/([^/]+)', ({ req, params, body }) =>
    updateBoard(requireUser(req).workspace_id, params[0], body),
  );

  on('POST', '/api/app/boards/([^/]+)/delete', ({ req, params }) => {
    const ws = requireUser(req).workspace_id;
    const b = inWs('boards', params[0], ws);
    db.run('DELETE FROM boards WHERE id = ?', b.id);
    followups.drop(ws, 'view', b.id);
    return { ok: true };
  });

  // Follow-ups: what a brief or an analysis said to change, each with its number before and now. source and source_id narrow to one view or campaign.
  on('GET', '/api/app/followups', ({ req, url }) => {
    const ws = requireUser(req).workspace_id;
    const source = ['view', 'campaign'].find((k) => k === url.searchParams.get('source')) ?? null;
    return { followups: followups.list(ws, { source, sourceId: str(url.searchParams.get('source_id'), 60) || null }) };
  });
  on('PATCH', '/api/app/followups/([^/]+)', ({ req, params, body }) =>
    followups.setState(requireUser(req).workspace_id, params[0], body.state),
  );
  on('DELETE', '/api/app/followups/([^/]+)', ({ req, params }) =>
    followups.remove(requireUser(req).workspace_id, params[0]),
  );
}
