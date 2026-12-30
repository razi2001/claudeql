// What a board is, and what makes one valid. A board (a "view" on the page) is a list of blocks (its "cards"). Most draw one SHOW
// query: a number, a line, bars, drops or a table. An answers block shows what agents said in one campaign; a text block holds words.
// Shared by the web page (web/cards.mjs, web/views.mjs) and the server, so both check a board the same way.
import { DIMENSIONS, parseShow, toShow } from './show.mjs';

/** needs: what the block's query must split by ('things': by something else than time). w: its width out of 12 when none is given. */
export const BLOCKS = {
  number: { label: 'Number', w: 3 },
  line: { label: 'Line', w: 6, needs: 'time' },
  bars: { label: 'Bars', w: 6, needs: 'split' },
  drops: { label: 'Dots', w: 6, needs: 'things' },
  table: { label: 'Table', w: 12 },
  answers: { label: 'Answers', w: 6 },
  text: { label: 'Text', w: 12 },
};
export const WIDTHS = [3, 4, 6, 8, 12];
export const MAX_BLOCKS = 24;
export const MAX_BOARDS = 50;
export const MAX_TITLE = 60;
export const MAX_TEXT = 600;
export const PERIODS = [7, 30, 90, 180, 365];

/** Checks one block and returns it clean: { type, title, w } with its ql, its text or its campaign (an id). Throws a message that says what to fix. */
export function cleanBlock(b, at = 0) {
  const where = `Block ${at + 1}`;
  const type = String(b?.type ?? '');
  const def = BLOCKS[type];
  if (!def) throw new Error(`${where}: unknown type "${type}". Use one of: ${Object.keys(BLOCKS).join(', ')}`);
  const title = String(b.title ?? '')
    .trim()
    .slice(0, MAX_TITLE);
  const w = WIDTHS.includes(Number(b.w)) ? Number(b.w) : def.w;
  if (type === 'text') {
    const text = String(b.text ?? '').trim();
    if (!title && !text) throw new Error(`${where}: a text block needs a title or some text`);
    if (text.length > MAX_TEXT) throw new Error(`${where}: text is ${MAX_TEXT} characters at most`);
    return { type, title, w, text };
  }
  if (type === 'answers') {
    const campaign = String(b.campaign ?? '')
      .trim()
      .slice(0, 60);
    if (!campaign) throw new Error(`${where}: an answers block needs a campaign, by its id`);
    return { type, title, w, campaign };
  }
  let q;
  try {
    q = parseShow(b.ql);
  } catch (e) {
    throw new Error(`${where}: ${e.message}`);
  }
  const time = q.by.some((d) => DIMENSIONS[d].time);
  if (def.needs === 'time' && !time) throw new Error(`${where}: a line needs BY day or BY week`);
  if (def.needs === 'split' && !q.by.length) throw new Error(`${where}: bars need a split, as in BY skill`);
  if (def.needs === 'things' && (time || q.by.length !== 1 || q.measures.length !== 1))
    throw new Error(`${where}: drops need one measure and one split that is not time, as in SHOW cost BY project`);
  return { type, title, w, ql: toShow(q) };
}

export const MAX_SLIDES = 8;
export const MAX_SLIDE_TITLE = 140;
/**
 * A brief answers the question a view was made for: a few slides, each a claim, the words behind it, one chart
 * that proves it and one next step. Returns { slides: [{ title, text, type?, ql?, ask?, campaign? }] }, or null for none.
 */
export function cleanBrief(v) {
  if (v == null) return null;
  const list = Array.isArray(v) ? v : v.slides;
  if (!Array.isArray(list) || !list.length) throw new Error('A brief is a list of slides');
  if (list.length > MAX_SLIDES) throw new Error(`${MAX_SLIDES} slides at most`);
  return {
    slides: list.map((s, i) => {
      const where = `Slide ${i + 1}`;
      const title = String(s?.title ?? '').trim();
      if (!title) throw new Error(`${where}: a slide needs a title that states the finding`);
      if (title.length > MAX_SLIDE_TITLE)
        throw new Error(`${where}: the title is ${MAX_SLIDE_TITLE} characters at most`);
      const text = String(s.text ?? '').trim();
      if (text.length > MAX_TEXT) throw new Error(`${where}: text is ${MAX_TEXT} characters at most`);
      const out = { title, text };
      if (s.ql) {
        let q;
        try {
          q = parseShow(s.ql);
        } catch (e) {
          throw new Error(`${where}: ${e.message}`);
        }
        const guess = q.by.some((d) => DIMENSIONS[d].time) ? 'line' : q.by.length ? 'bars' : 'number';
        const type = s.type && !['text', 'answers'].includes(s.type) && BLOCKS[s.type] ? s.type : guess;
        const b = (() => {
          try {
            return cleanBlock({ type, ql: s.ql });
          } catch (e) {
            throw new Error(e.message.replace(/^Block 1/, where));
          }
        })();
        out.type = b.type;
        out.ql = b.ql;
      }
      const ask = String(s.ask ?? '').trim();
      if (ask.length > 400) throw new Error(`${where}: ask is 400 characters at most`);
      if (ask) out.ask = ask;
      if (s.campaign) out.campaign = String(s.campaign).slice(0, 60);
      return out;
    }),
  };
}

export function cleanBlocks(list) {
  if (!Array.isArray(list)) throw new Error('Blocks are a list');
  if (list.length > MAX_BLOCKS) throw new Error(`${MAX_BLOCKS} blocks at most`);
  return list.map(cleanBlock);
}

/** What a new board starts with. */
export const STARTER = [
  { type: 'number', title: 'Cost', ql: 'SHOW cost' },
  { type: 'number', title: 'Tokens', ql: 'SHOW tokens' },
  { type: 'number', title: 'Sessions', ql: 'SHOW sessions' },
  { type: 'number', title: 'Active time', ql: 'SHOW minutes' },
  { type: 'bars', title: 'Cost each week', ql: 'SHOW cost BY week', w: 12 },
  { type: 'drops', title: 'Cost by project', ql: 'SHOW cost BY project' },
  { type: 'bars', title: 'Cost by skill', ql: 'SHOW cost BY skill TOP 8' },
  { type: 'table', title: 'Skills', ql: 'SHOW uses, cost, seconds BY skill TOP 20' },
];

/**
 * Ready-made views, one click from New view: each answers one question with a few blocks. Every block is a valid one
 * (test/boards.test.mjs checks them with cleanBlocks). id: kept in the address (#/vnew/skills). icon: a name from the app's icons.
 */
export const TEMPLATES = [
  {
    id: 'overview',
    name: 'Cost overview',
    icon: 'chart',
    text: 'Cost, time and sessions, by week, project and skill.',
    blocks: STARTER,
  },
  {
    id: 'skills',
    name: 'Skills',
    icon: 'sparkles',
    text: 'What each skill costs, and how long it takes.',
    blocks: [
      { type: 'drops', title: 'Cost by skill', ql: 'SHOW cost BY skill', w: 6 },
      { type: 'bars', title: 'Time in each skill', ql: 'SHOW seconds BY skill TOP 10' },
      { type: 'bars', title: 'Cost in skills per day', ql: 'SHOW cost BY day, skill', w: 12 },
      { type: 'table', title: 'Every skill', ql: 'SHOW cost, uses, seconds, errors BY skill TOP 30' },
    ],
  },
  {
    id: 'projects',
    name: 'Projects',
    icon: 'folder',
    text: 'Cost and time of each project.',
    blocks: [
      { type: 'number', title: 'Cost', ql: 'SHOW cost', w: 4 },
      { type: 'number', title: 'Active time', ql: 'SHOW minutes', w: 4 },
      { type: 'number', title: 'Sessions', ql: 'SHOW sessions', w: 4 },
      { type: 'bars', title: 'Cost each week', ql: 'SHOW cost BY week', w: 12 },
      { type: 'drops', title: 'Cost by project', ql: 'SHOW cost BY project' },
      { type: 'bars', title: 'Active time by project', ql: 'SHOW minutes BY project TOP 8' },
      { type: 'table', title: 'Every project', ql: 'SHOW cost, sessions, minutes, errors BY project TOP 30' },
    ],
  },
  {
    id: 'models',
    name: 'Models',
    icon: 'cpu',
    text: 'Cost and tokens of each model.',
    blocks: [
      { type: 'bars', title: 'Cost each week', ql: 'SHOW cost BY week', w: 12 },
      { type: 'drops', title: 'Cost by model', ql: 'SHOW cost BY model' },
      { type: 'bars', title: 'Tokens by model', ql: 'SHOW tokens BY model' },
    ],
  },
  {
    id: 'mcp',
    name: 'MCP servers',
    icon: 'server',
    text: 'Calls to each MCP server.',
    blocks: [
      { type: 'drops', title: 'Calls by server', ql: 'SHOW uses BY mcp', w: 6 },
      { type: 'bars', title: 'Servers, ranked', ql: 'SHOW uses BY mcp TOP 10', w: 6 },
      { type: 'bars', title: 'Calls per day, by server', ql: 'SHOW uses BY day, mcp', w: 12 },
    ],
  },
  {
    id: 'reliability',
    name: 'Failed calls',
    icon: 'alert',
    text: 'Where tool calls fail.',
    blocks: [
      { type: 'number', title: 'Failed calls', ql: 'SHOW errors', w: 6 },
      { type: 'number', title: 'Tool calls', ql: 'SHOW tool_calls', w: 6 },
      { type: 'line', title: 'Failed calls per day', ql: 'SHOW errors BY day', w: 12 },
      { type: 'bars', title: 'By project', ql: 'SHOW errors BY project TOP 8' },
      { type: 'bars', title: 'By skill', ql: 'SHOW errors BY skill TOP 8' },
    ],
  },
  {
    id: 'team',
    name: 'Team',
    icon: 'people',
    text: 'Cost and time of each person.',
    blocks: [
      { type: 'drops', title: 'Cost by person', ql: 'SHOW cost BY person' },
      { type: 'bars', title: 'Active time by person', ql: 'SHOW minutes BY person TOP 10' },
      { type: 'table', title: 'Everyone', ql: 'SHOW cost, sessions, minutes, errors BY person TOP 50' },
    ],
  },
  {
    id: 'routines',
    name: 'Routines',
    icon: 'clock',
    text: 'Cost and time of each routine.',
    blocks: [
      { type: 'drops', title: 'Cost by routine', ql: 'SHOW cost BY routine' },
      { type: 'bars', title: 'Time by routine', ql: 'SHOW minutes BY routine TOP 10' },
      { type: 'bars', title: 'Cost per day, by routine', ql: 'SHOW cost BY day, routine', w: 12 },
    ],
  },
];
