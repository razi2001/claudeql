// Views (boards) in the database: their blocks with the data of each, their brief, and the campaigns that go with them.
import { now, newId } from './db.mjs';
import { DAY } from './insights.mjs';
import { cut } from './text.mjs';
import { runShow, DEFAULT_DAYS } from './show.mjs';
import { parseShow } from '../web/show.mjs';
import { campaignsOfView } from './related.mjs';
import { cleanBlocks, MAX_BOARDS, PERIODS } from '../web/boards.mjs';
import { fail, ql, name, since } from './http.mjs';
import { namesSomebody } from './hidden.mjs';

// One day and two are periods too: short enough to read by the hour.
export const boardDays = (v, fallback = DEFAULT_DAYS) =>
  [1, 2, ...PERIODS].includes(Number(v)) ? Number(v) : fallback;
/** grain=hour asks for a split by day to be read by hour, where the data allows. grain=day keeps days, also on a short period. */
export const grainOf = (v) => (v === 'hour' || v === 'day' ? v : null);
const allBlocks = (b) => {
  try {
    return JSON.parse(b.blocks);
  } catch {
    return [];
  }
};
/** The cards of a view. Where names are hidden, those about somebody are left out, and a save keeps them as they were (updateBoard). */
const blocksOf = (b) => allBlocks(b).filter((x) => !namesSomebody(x));
const asBoard = (b) => ({ id: b.id, name: b.name, days: b.days, blocks: blocksOf(b), updatedAt: b.updated_at });

const briefOf = (b) => {
  try {
    const brief = b.brief ? JSON.parse(b.brief) : null;
    const slides = brief?.slides.filter((s) => !namesSomebody(s));
    return slides?.length || !brief?.slides.length ? brief && { ...brief, slides } : null;
  } catch {
    return null;
  }
};
/** Far enough back to hold every run a campaign collected. */
export const ALL_DAYS = 3650;
const VIEW_REASONS = 3;
const VIEW_THEMES = 3;
const VIEW_ANSWERS = 2;
const VIEW_ANSWER_LENGTH = 200;

export function boardStore(app) {
  const {
    db,
    origin,
    inWs,
    clock,
    todayOf,
    firstDay,
    known: knownBefore,
    campaignsOf,
    answerRows,
    itemsOf,
    talliesOf,
    statusOf,
    withData,
    briefIn,
    campaignUrl,
  } = app;

  /** What makes runShow read the period before: it ends the day before the days asked, and its rows stop where the ones of `data` start. */
  const periodBefore = (ws, data) => ({
    today: Date.parse(`${firstDay(ws, data.days)}T12:00:00Z`) - DAY,
    before: data.from,
  });
  /** Blocks whose campaigns this workspace has. had: the blocks saved before; a card whose campaign was deleted since then may stay. */
  function knownCampaigns(ws, blocks, had = []) {
    blocks.forEach((b, i) => {
      if (
        b.type === 'answers' &&
        !had.some((x) => x.campaign === b.campaign) &&
        !db.get('SELECT 1 FROM campaigns WHERE id = ? AND workspace_id = ?', b.campaign, ws)
      )
        fail(400, `Block ${i + 1}: no campaign has the id ${b.campaign}`);
    });
    return blocks;
  }
  /**
   * What agents said in one campaign, for a block: answers: { id, name, active, status, items }. The same is there as rows (data),
   * so an agent that reads the board as tables can read it too. A campaign deleted since then is said, not thrown.
   */
  function withAnswers(ws, blk, days) {
    const camp = db.get('SELECT * FROM campaigns WHERE id = ? AND workspace_id = ?', blk.campaign, ws);
    if (!camp) return { ...blk, error: 'This campaign was deleted' };
    const answers = campaignRows(ws, [{ c: camp, items: itemsOf(ws, camp.id) }])[0];
    if (!answers) return { ...blk, error: 'This campaign could not be read' };
    const said = answers.items
      .filter((x) => x.type === 'question')
      .flatMap((x) =>
        (x.kind === 'yes_no'
          ? [
              ['Yes', x.yes],
              ['No', x.no],
            ]
          : x.themes.map((t) => [t.label, t.count])
        ).map(([answer, count]) => ({ question: x.text, answer, answers: count })),
      );
    return {
      ...blk,
      answers,
      data: {
        ql: `Answers of campaign ${camp.id}`,
        days,
        rows: said,
        columns: [
          { key: 'question', label: 'Question', type: 'split' },
          { key: 'answer', label: 'Answer', type: 'split' },
          { key: 'answers', label: 'Answers', type: 'measure', unit: 'count' },
        ],
      },
    };
  }
  /** One block with its data. A block whose query fails carries its error. */
  function withBlockData(ws, blk, days, grain = null) {
    if (blk.type === 'text') return blk;
    if (blk.type === 'answers') return withAnswers(ws, blk, days);
    try {
      const q = parseShow(blk.ql);
      // With no grain asked, a board read for a day or two comes by the hour: by day it would be one point. A block with a longer LAST of
      // its own stays by day.
      // A table keeps the rows its line asks for: a week of days is 7 rows to read, not 168.
      const hourly = blk.type === 'table' ? null : (grain ?? (days <= 2 && (q.days ?? days) <= 2 ? 'hour' : null));
      const today = todayOf(ws);
      const data = runShow(db, ws, q, { days, grain: hourly, today });
      // The same query over the period before: it ends where this period starts, so no day is counted twice.
      // With no TOP: a row out of the top now can have been in it then, and the page must know where it stood.
      const prev = () => runShow(db, ws, { ...q, top: null }, { days, grain: hourly, ...periodBefore(ws, data) });
      // A line or bars carry the rows of the period before, so the page can draw it as a ghost, or say who moved in a ranking.
      const known = knownBefore(ws, data.days);
      if (blk.type !== 'number')
        return blk.type === 'table'
          ? { ...blk, data }
          : {
              ...blk,
              data,
              beforeData: known
                ? (({ from, rows, total }) => ({ from, rows, ...(total == null ? {} : { total }) }))(prev())
                : null,
            };
      // A number carries the same total for the period before, so the page can say how it moved.
      const out = {
        ...blk,
        data,
        before: known ? (prev().rows[0]?.[data.columns.find((c) => c.type === 'measure').key] ?? 0) : null,
        ...(known ? {} : { noBefore: true }),
      };
      // With no split of its own, it also carries its line by day over both periods: a sparkline under the number.
      if (!q.by.length) {
        try {
          const byDay = { ...q, by: ['day'], top: null };
          const t = runShow(db, ws, byDay, { days, grain: hourly, today });
          const tb = runShow(db, ws, byDay, { days, grain: hourly, ...periodBefore(ws, data) });
          out.trend = {
            data: { columns: t.columns, rows: t.rows, from: t.from },
            before: known ? { from: tb.from, rows: tb.rows } : null,
          };
        } catch {
          /* a figure that cannot be read by day has no line */
        }
      }
      return out;
    } catch (e) {
      return { ...blk, error: e.message };
    }
  }

  function listBoards(ws) {
    const names = new Map(db.all('SELECT id, name FROM users WHERE workspace_id = ?', ws).map((x) => [x.id, x.name]));
    return {
      boards: db
        .all('SELECT * FROM boards WHERE workspace_id = ? ORDER BY created_at', ws)
        .map((b) => ({
          id: b.id,
          name: b.name,
          days: b.days,
          blocks: blocksOf(b).length,
          by: names.get(b.created_by) ?? 'Someone',
          updatedAt: b.updated_at,
        })),
    };
  }
  const boardUrl = (id) => `${origin}/#/board/${id}`;
  function createBoard(u, body) {
    if (db.get('SELECT COUNT(*) AS n FROM boards WHERE workspace_id = ?', u.workspace_id).n >= MAX_BOARDS)
      fail(400, `${MAX_BOARDS} boards at most`);
    const blocks = knownCampaigns(
      u.workspace_id,
      ql(() => cleanBlocks(body.blocks ?? [])),
    );
    const id = newId('b');
    const brief = body.brief == null ? null : briefIn(u.workspace_id, body.brief);
    db.run(
      'INSERT INTO boards (id, workspace_id, name, blocks, days, created_by, created_at, updated_at, brief) VALUES (?,?,?,?,?,?,?,?,?)',
      id,
      u.workspace_id,
      name(body.name, 'board'),
      JSON.stringify(blocks),
      boardDays(body.days),
      u.id,
      now(),
      now(),
      brief,
    );
    return { id, url: boardUrl(id) };
  }
  /**
   * The campaigns that belong to a view, each with where it stands and what each of its items collected, in short.
   * Every run counts, whatever the view's period: a campaign is read against its goal.
   */
  function viewCampaigns(ws, board) {
    const all = campaignsOf(ws).map((c) => ({ c, id: c.id, items: itemsOf(ws, c.id) }));
    // One that has a block of its own on the view is not said twice.
    const own = new Set(board.blocks.map((b) => b.campaign).filter(Boolean));
    const ids = campaignsOfView(board, all).filter((id) => !own.has(id));
    return campaignRows(
      ws,
      ids.map((id) => all.find((x) => x.id === id)),
    );
  }
  /** What each of these campaigns collected, in short. list: [{ c: its row, items }]. */
  function campaignRows(ws, list) {
    if (!list.length) return [];
    const questions = list.flatMap(({ items }) => items.filter((x) => x.type === 'question').map((x) => x.id));
    const answers = questions.length ? answerRows(ws, since(ALL_DAYS * 2), { questions }) : [];
    const all = talliesOf(ws, list.length === 1 ? { only: list[0].c.id } : {});
    const row = ({ c, items }) => ({
      id: c.id,
      name: c.name,
      active: Boolean(c.active),
      url: campaignUrl(c.id),
      status: statusOf(c, items, false, all.of(c.id)),
      items: items.map((it) => {
        const { data: d, ...x } = withData(ws, it, {
          days: ALL_DAYS,
          f: {},
          limit: 50,
          answers,
          series: false,
          to: null,
        });
        if (x.type === 'measure')
          return {
            id: x.id,
            type: 'measure',
            metric: x.metric,
            text: x.text,
            unit: x.unit,
            flag: x.flag,
            n: d.n,
            median: d.median,
            p90: d.p90,
            avg: d.avg,
          };
        const base = { id: x.id, type: 'question', kind: x.kind, text: x.text, asked: d.asked, answers: d.n };
        if (x.kind === 'yes_no') {
          const yes = x.good === 'no' ? d.neg : d.pos;
          return {
            ...base,
            good: x.good,
            yes,
            no: d.pos + d.neg - yes,
            reasons: d.rows
              .filter((r) => r.reason)
              .slice(0, VIEW_REASONS)
              .map((r) => ({ answer: r.yes ? 'yes' : 'no', good: r.good, reason: r.reason, at: r.at })),
          };
        }
        return {
          ...base,
          themes: d.themes.slice(0, VIEW_THEMES).map((t) => ({ slug: t.slug, label: t.label, count: t.count })),
          latest: d.rows
            .filter((r) => r.text && r.theme !== 'none')
            .slice(0, VIEW_ANSWERS)
            .map((r) => ({ text: cut(r.text, VIEW_ANSWER_LENGTH), theme: r.themeLabel, at: r.at })),
        };
      }),
    });
    // One campaign that cannot be read never takes the view with it.
    return list.flatMap((x) => {
      try {
        return [row(x)];
      } catch (e) {
        console.error(`Campaign ${x.c.id} could not be read:`, e);
        return [];
      }
    });
  }
  /** The last day the workspace has usage for: up to it a day with nothing is a zero, after it nothing is known. */
  const dataTo = (ws) => db.get('SELECT MAX(day) AS d FROM usage_models WHERE workspace_id = ?', ws)?.d ?? null;
  /** A board with the data of each block. A block whose query fails carries its error; the others still draw. */
  function readBoard(ws, id, daysAsked, grainAsked) {
    const b = inWs('boards', id, ws);
    const days = clock.week?.days ?? boardDays(daysAsked, b.days);
    const brief = briefOf(b);
    const grain = grainOf(grainAsked);
    return {
      ...asBoard(b),
      days,
      ownDays: b.days,
      lastDay: dataTo(ws),
      url: boardUrl(b.id),
      blocks: blocksOf(b).map((blk) => withBlockData(ws, blk, days, grain)),
      brief: brief && {
        written: brief.written,
        slides: brief.slides.map((s) => {
          const camp = s.campaign
            ? db.get('SELECT id, name, active FROM campaigns WHERE id = ? AND workspace_id = ?', s.campaign, ws)
            : null;
          return {
            ...(s.ql ? withBlockData(ws, s, days, grain) : s),
            campaign: camp ? { id: camp.id, name: camp.name, active: Boolean(camp.active) } : undefined,
          };
        }),
      },
      campaigns: viewCampaigns(ws, { blocks: blocksOf(b), brief }),
    };
  }
  function updateBoard(ws, id, body) {
    const b = inWs('boards', id, ws);
    // was: the updatedAt the writer read. When someone, or Claude, saved the board since then, nothing is overwritten.
    if (body.was && body.was !== b.updated_at) fail(409, 'This view was changed somewhere else');
    // Checked before anything is written, so a bad block leaves the board as it was.
    const blocks =
      body.blocks === undefined
        ? null
        : JSON.stringify([
            ...knownCampaigns(
              ws,
              ql(() => cleanBlocks(body.blocks)),
              blocksOf(b),
            ),
            ...allBlocks(b).filter(namesSomebody),
          ]);
    const title = body.name === undefined ? null : name(body.name, 'board');
    // brief: left out keeps it, null removes it, a list replaces it.
    const brief = body.brief === undefined ? b.brief : body.brief === null ? null : briefIn(ws, body.brief);
    const at = now();
    db.run(
      'UPDATE boards SET name = COALESCE(?, name), blocks = COALESCE(?, blocks), days = ?, updated_at = ?, brief = ? WHERE id = ?',
      title,
      blocks,
      boardDays(body.days, b.days),
      at,
      brief,
      b.id,
    );
    return { ok: true, id: b.id, url: boardUrl(b.id), updatedAt: at };
  }

  return { periodBefore, knownCampaigns, withBlockData, listBoards, createBoard, dataTo, readBoard, updateBoard };
}
