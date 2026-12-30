// List prices, to estimate cost from token counts.
import { PRICED_APART, plainModel } from '../plugin/lib/core.mjs';

export { PRICED_APART, plainModel };

/**
 * Dollars per million tokens, from https://platform.claude.com/docs/en/about-claude/pricing, read on 25 December 2026.
 * [model name pattern, input, output, cache write, cache read]. The first pattern that matches wins.
 * The cache write price is the 5 minute one: 1.25 times the input price (1.2 times for Claude 3 Haiku). A write kept for an hour
 * costs 2 times the input price, whatever the model, so it is priced from the input price and HOUR_WRITE, and no row needs a
 * sixth number. A request that costs more, in fast mode or with a long prompt, comes under a name of its own: PRICED_APART.
 */
export const PRICES = [
  ['claude-fable-5-2*-fast', 16, 80, 20, 0.4],
  ['claude-fable-5-2*', 8, 40, 10, 0.2],
  ['claude-mythos-5-2*-fast', 16, 80, 20, 0.4],
  ['claude-mythos-5-2*', 8, 40, 10, 0.2],
  ['claude-fable-5-1*', 10, 50, 12.5, 0.25],
  ['claude-mythos-5-1*', 10, 50, 12.5, 0.25],
  ['claude-fable-5*', 10, 50, 12.5, 1],
  ['claude-mythos-5*', 10, 50, 12.5, 1],
  ['claude-opus-5-6*-fast', 8, 40, 10, 0.4],
  ['claude-opus-5-6*', 4, 20, 5, 0.2],
  ['claude-opus-5-5*-fast', 8, 40, 10, 0.4],
  ['claude-opus-5-5*', 4, 20, 5, 0.2],
  ['claude-opus-5*-fast', 10, 50, 12.5, 1],
  // Turned off on 30 November 2026, so it is not on Anthropic's page: this is the price Claude Code itself has for it.
  ['claude-opus-4-8*-fast', 10, 50, 12.5, 1],
  // Opus 4.1 and Opus 4, before the price of Opus came down.
  ['claude-opus-4-1*', 15, 75, 18.75, 1.5],
  ['claude-opus-4-0*', 15, 75, 18.75, 1.5],
  ['claude-opus-4-2025*', 15, 75, 18.75, 1.5],
  ['claude-opus-4', 15, 75, 18.75, 1.5],
  ['claude-opus-*', 5, 25, 6.25, 0.5],
  ['claude-sonnet-5-6*', 2, 10, 2.5, 0.1],
  ['claude-sonnet-5-5*', 2, 10, 2.5, 0.1],
  ['claude-sonnet-5*', 2, 10, 2.5, 0.2],
  ['claude-sonnet-*', 3, 15, 3.75, 0.3],
  ['claude-haiku-5-5*-over-100k', 0.5, 2.5, 0.625, 0.05],
  ['claude-haiku-5-5*', 0.1, 0.5, 0.125, 0.01],
  ['claude-haiku-*', 1, 5, 1.25, 0.1],
  // Names from before the family came first in the name.
  ['claude-3-opus*', 15, 75, 18.75, 1.5],
  ['claude-3-haiku*', 0.25, 1.25, 0.3, 0.03],
  ['claude-3-5-haiku*', 0.8, 4, 1, 0.08],
  ['claude-3-*sonnet*', 3, 15, 3.75, 0.3],
];

/** Changes with the list: a database priced with another one gets its stored estimates again (db.mjs). */
export const PRICE_VERSION = PRICES.map((p) => p.join(':')).join('|');

/** The model of everyday work, by its newest name on the list: what "a cheaper model" means where a dearer one did the work (cuts.mjs). */
export const EVERYDAY = 'claude-sonnet-5-6';

/** What a token written to the cache for an hour costs, in input tokens. */
export const HOUR_WRITE = 2;

/**
 * A model's name as the price list knows it, whoever served it: "us.anthropic.claude-opus-5-5-v1:0" from Bedrock and
 * "claude-opus-5-5@20260101" from Vertex are claude-opus-5-5. Rows are stored under this name, so SQL and JavaScript price alike.
 * What the plugin puts at its end, "-fast" or "-over-100k", stays.
 */
export function modelId(name) {
  const said = String(name ?? '')
    .trim()
    .toLowerCase();
  const own = plainModel(said);
  const s = own.replace(/\[.*$/, '');
  const at = s.indexOf('claude-');
  const id = (at > 0 ? s.slice(at) : s).replace(/-v\d+(?:[:-]\d+)?$/, '').replace(/[^\w.-]+/g, '-');
  return id.slice(0, 60 - said.length + own.length) + said.slice(own.length);
}
/** plainModel in SQL: the name of the model itself. col: the column with a name of modelId. */
export const plainSql = (col) =>
  `CASE ${PRICED_APART.map((p) => `WHEN ${col} GLOB 'claude-?*-${p}' THEN substr(${col}, 1, length(${col}) - ${p.length + 1})`).join(' ')} ELSE ${col} END`;

/**
 * SQL for the estimated dollars of one usage_models row. a: the table alias with its dot, or ''.
 * cache_write holds every cache write; cache_write_1h is the part of it kept for an hour, which pays the difference.
 */
export function costSql(a = '') {
  const row = ([pattern, input, output, write, read]) =>
    `WHEN ${a}model GLOB '${pattern}' THEN ${a}input * ${input} + ${a}output * ${output} + ${a}cache_write * ${write}` +
    ` + ${a}cache_write_1h * ${input * HOUR_WRITE - write} + ${a}cache_read * ${read}`;
  return `(CASE ${PRICES.map(row).join(' ')} ELSE 0 END / 1000000.0)`;
}

/**
 * costSql for many rows of a few models: the same dollars, but a model of the list is found by its name and only another one walks down all
 * the patterns. models: their names, as the rows have them. Answers a function that takes the table alias, as costSql does.
 */
export const costSqlOf = (models) => {
  const rows = models.filter((m) => /^[\w.-]+$/.test(m)).map((m) => [m, priceOf(m)]);
  const price = (a = '') => {
    const dollars = ([m, p]) =>
      `WHEN '${m}' THEN ${p ? `${a}input * ${p[1]} + ${a}output * ${p[2]} + ${a}cache_write * ${p[3]} + ${a}cache_write_1h * ${p[1] * HOUR_WRITE - p[3]} + ${a}cache_read * ${p[4]}` : 0}`;
    return rows.length
      ? `(CASE ${a}model ${rows.map(dollars).join(' ')} ELSE ${costSql(a)} * 1000000.0 END / 1000000.0)`
      : costSql(a);
  };
  // No row has a name of its own for what cost more: then the name of the row is the model's.
  price.plain = models.every((m) => plainModel(m) === m);
  return price;
};

const glob = (pat) => new RegExp(`^${pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`);
const PATTERNS = PRICES.map((p) => [glob(p[0]), p]);
const known = new Map();
/** The row of the price list a model reads, or null: [pattern, input, output, cache write, cache read]. */
export function priceOf(model) {
  const id = modelId(model);
  if (!known.has(id)) {
    if (known.size > 2000) known.clear();
    known.set(id, PATTERNS.find(([re]) => re.test(id))?.[1] ?? null);
  }
  return known.get(id);
}
/** Does the price list know this model? One it does not know has no price, which is not a price of 0. */
export const isPriced = (model) => priceOf(model) != null;

/** The same estimate in JavaScript. cacheWrite: every cache write; cacheWrite1h: the part of it kept for an hour. */
export function estimate(model, { input = 0, output = 0, cacheWrite = 0, cacheRead = 0, cacheWrite1h = 0 }) {
  const p = priceOf(model);
  const hour = Math.min(cacheWrite1h, cacheWrite);
  return p
    ? (input * p[1] + output * p[2] + cacheWrite * p[3] + hour * (p[1] * HOUR_WRITE - p[3]) + cacheRead * p[4]) / 1e6
    : 0;
}
