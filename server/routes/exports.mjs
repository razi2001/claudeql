// Downloads: CSV, JSON, and Markdown for an agent.
import { now } from '../db.mjs';
import { METRICS } from '../../web/presets.mjs';
import { tablesOf, FORMATS, fileBody, packMarkdown, packJson, packTable, fileName } from '../export.mjs';
import { FileOut, fail } from '../http.mjs';
import { asQuestion } from '../campaign-store.mjs';

const formatOf = (url, fallback = 'csv') => {
  const f = url.searchParams.get('format') ?? fallback;
  return Object.hasOwn(FORMATS, f) ? f : fail(400, 'Formats: csv, json, md');
};

export function exportRoutes(app) {
  const { db, on, requireUser, inWs, labeler, itemsOf } = app;

  /** One table as a file in the asked format. */
  const fileOf = (fmt, base, ws, title, table) =>
    new FileOut(
      `${fileName(base)}.${fmt}`,
      FORMATS[fmt],
      fileBody(fmt, table, () =>
        packMarkdown({ title, workspace: wsName(ws), at: now(), parts: [{ title, result: table }] }),
      ),
    );
  const wsName = (ws) => db.get('SELECT name FROM workspaces WHERE id = ?', ws)?.name ?? 'workspace';

  /** A whole table, every row: the raw answers to hand to an agent. */
  on(
    'GET',
    '/api/app/export/(answers|asks|queries|members|measures|usage|usage_work|usage_tools)',
    ({ req, url, params }) => {
      const ws = requireUser(req).workspace_id;
      const fmt = formatOf(url);
      return fileOf(fmt, `claudeql-${params[0]}`, ws, `All ${params[0]}`, tablesOf(db, ws, labeler(ws))[params[0]]());
    },
  );

  /** Every answer to one query, with its ClaudeQL in the Markdown. */
  on('GET', '/api/app/questions/([^/]+)/export', ({ req, url, params }) => {
    const ws = requireUser(req).workspace_id;
    const fmt = formatOf(url);
    const q = inWs('questions', params[0], ws);
    const line = asQuestion(q).ql;
    const t = tablesOf(db, ws, labeler(ws)).answers(q.id);
    return new FileOut(
      `${fileName(q.text)}.${fmt}`,
      FORMATS[fmt],
      fileBody(fmt, t, () =>
        packMarkdown({
          title: q.text,
          workspace: wsName(ws),
          at: now(),
          parts: [{ title: `Answers${line ? ` to: ${line}` : ''}`, result: t }],
        }),
      ),
    );
  });

  /** A measure's values, or every piece of a campaign in one file an agent can read whole. */
  on('GET', '/api/app/measures/([^/]+)/export', ({ req, url, params }) => {
    const ws = requireUser(req).workspace_id;
    const fmt = formatOf(url);
    const m = inWs('measures', params[0], ws);
    const title = METRICS[m.metric]?.label ?? m.metric;
    return fileOf(fmt, title, ws, title, tablesOf(db, ws, labeler(ws)).samples(m.id));
  });
  on('GET', '/api/app/campaigns/([^/]+)/export', ({ req, url, params }) => {
    const ws = requireUser(req).workspace_id;
    const c = inWs('campaigns', params[0], ws);
    const fmt = formatOf(url, 'md');
    const all = tablesOf(db, ws, labeler(ws));
    const parts = itemsOf(ws, c.id).map((it) =>
      it.type === 'measure'
        ? { name: it.text, title: `${it.text} (measured)`, result: all.samples(it.id) }
        : { name: it.text, title: `${it.text} (question: ${it.ql})`, result: all.answers(it.id) },
    );
    const pack = { title: c.name, workspace: wsName(ws), at: now(), parts };
    return new FileOut(
      `${fileName(c.name)}.${fmt}`,
      FORMATS[fmt],
      fmt === 'md' ? packMarkdown(pack) : fmt === 'json' ? packJson(pack) : fileBody('csv', packTable(parts)),
    );
  });
}
