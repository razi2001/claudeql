// What every route uses: an error with its status, a file as an answer, and reading what a request sends.
import crypto from 'node:crypto';
import { MOST } from './db.mjs';
import { DAY } from './insights.mjs';
import { cut, cleanName } from './text.mjs';
import { PERIODS } from '../web/boards.mjs';

/** A route returns one of these to send a download instead of JSON. body: its pieces in order, made as they are sent, so a large table never sits in memory. */
export class FileOut {
  constructor(name, type, body) {
    Object.assign(this, { name, type, body });
  }
}
export const MAX_QUESTIONS = 12;
export const MAX_QUESTION_LENGTH = 160;

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const fail = (status, message) => {
  throw new HttpError(status, message);
};
/** A name of this very computer: nobody else can open it. */
export const isLocal = (host) => /^((.+\.)?localhost|127(\.\d+){3}|\[?::1\]?)$/i.test(host);
export const str = cut;
/** A whole number from 0 to `most`: one absurd number from one machine would make every total of its workspace too large to read. */
export const int = (v, most = MOST.count) =>
  Number.isFinite(Number(v)) ? Math.min(most, Math.max(0, Math.round(Number(v)))) : 0;
/** Active minutes of a day: several sessions at once add up. */
export const DAY_MINUTES = MOST.minutes * 50;
/** A skill name as Claude Code writes it: letters, digits, - _ . and one plugin prefix with ":". */
export const SKILL_NAME = /^[\w.-]+(:[\w.-]+)?$/;
export const skillList = (v) =>
  [
    ...new Set(
      String(v ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length <= 80 && SKILL_NAME.test(s)),
    ),
  ].slice(0, 20);
/** The name of the routine a task ran in, or null. */
export const routineName = (v) => {
  const s = String(v ?? '').trim();
  return s && s.length <= 80 && !/["<>\p{Cc}]/u.test(s) ? s : null;
};
export const idList = (v) =>
  [
    ...new Set(
      String(v ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^[\w.-]{1,60}$/.test(s)),
    ),
  ].slice(0, 80);
/** A JSON body, read as the query of an address is: a list as its items with commas between them, true as 1. */
export const fieldsOf = (body) =>
  new URLSearchParams(
    Object.entries(body)
      .filter(([, v]) => v != null && (typeof v !== 'object' || Array.isArray(v)))
      .map(([k, v]) => [k, typeof v === 'boolean' ? Number(v) : v]),
  );
/** Runs a ClaudeQL check and turns its message into a 400. */
export const ql = (fn) => {
  try {
    return fn();
  } catch (e) {
    return fail(400, e.message);
  }
};
export const isoOrNull = (v) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const pick = (list) => list[crypto.randomInt(list.length)];
export const emoji = (v, list) =>
  typeof v === 'string' && v.trim() && [...v.trim()].length <= 4 ? v.trim() : pick(list);
export const name = (v, what) => cleanName(v, 40) || fail(400, `Name the ${what}`);
export const project = (v) => cleanName(v, 80);
export const since = (days) => new Date(Date.now() - days * DAY).toISOString();
/** "fay.wong@acme.com" reads as "Fay Wong" until the person says otherwise. */
export const niceName = (email) =>
  email
    .split('@')[0]
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(' ')
    .slice(0, 40) || email;
export const domainOf = (email) => (email ? (email.split('@')[1] ?? null) : null);
export const filters = (url) => ({
  team: str(url.searchParams.get('team'), 40) || null,
  person: str(url.searchParams.get('person'), 40) || null,
  project: str(url.searchParams.get('project'), 80) || null,
});
/** The days of the period a request asks for. One that stands on a week or a month has its days in its address (standOn in access.mjs). */
export const period = (url, fallback) => {
  const d = int(url.searchParams.get('days'));
  return url.searchParams.has('week') || d === 14 || PERIODS.includes(d) ? d : fallback;
};

/** What narrows a list of runs, as the page or an agent asks for it. */
export const runFilters = (url, limit) => {
  const p = (k, max) => str(url.searchParams.get(k), max)?.trim() || null;
  return {
    skill: p('skill', 80),
    project: p('project', 80),
    person: p('person', 40),
    routine: p('routine', 80),
    q: p('q', 80),
    days: Math.min(int(url.searchParams.get('days')) || 30, 365),
    limit: Math.min(int(url.searchParams.get('limit')) || limit, 500),
    before: isoOrNull(url.searchParams.get('before')),
    failed: url.searchParams.get('failed') === '1',
    sort: p('sort', 10),
  };
};
