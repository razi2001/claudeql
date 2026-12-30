// Words that people and agents send, made safe to keep: names, themes, and a yes or a no.

/** The first `max` characters, never half of one: a cut through an emoji takes the emoji out. */
export const cut = (v, max) =>
  v == null
    ? null
    : String(v)
        .slice(0, max)
        .replace(/[\uD800-\uDBFF]$/, '');

/** All white space and control characters as one space: a line break could pass for the end of what quotes it. */
export const oneLine = (v) =>
  String(v ?? '')
    .replace(/[\s\p{Cc}\u2028\u2029]+/gu, ' ')
    .trim();

/** A name: one line, no double quotes, `max` characters at most. Prompts and lines put names between double quotes. Empty: null. */
export const cleanName = (v, max) =>
  v == null ? null : cut(oneLine(oneLine(v).replace(/"/g, "'")), max).trim() || null;

const NOTHING = /^(?:nothing|none|nil|n-a|no-(?:issue|problem|blocker)s?)$/;
/**
 * A theme as it is kept: "CI/CD" is ci-cd, "Données manquantes" is donnees-manquantes, "テスト" stays. Words for nothing are 'none'.
 * Null when no letter or digit is left.
 */
export function themeSlug(v) {
  const s = String(v ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/([a-z])[\u0300-\u036f]+/g, '$1')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^[-\p{M}]+/u, '');
  const slug = cut(s, 40).replace(/-+$/, '');
  return !slug ? null : NOTHING.test(slug) ? 'none' : slug;
}
/** A theme as themeSlug writes it. */
export const isTheme = (v) => typeof v === 'string' && v.length <= 40 && /^[\p{L}\p{N}][\p{L}\p{N}\p{M}-]*$/u.test(v);

/**
 * A yes or a no, alone or followed by its reason: "no: the build failed twice", "Yes it worked", "y", "nope". "No problem",
 * "no issues", "no idea" and "N/A" are not a no. The plugin holds the same words and pattern (plugin/lib/core.mjs), and both
 * tests read the same examples.
 */
export const YES_NO =
  /^(?!no\s+(?:idea|problems?|issues?)\b|n\/a\b)(yes|no|y|n|yep|nope|true|false)\b[\s:,.;!\u2013\u2014-]*([\s\S]*)$/i;
const YES_WORDS = new Set(['yes', 'y', 'yep', 'true']);
const NO_WORDS = new Set(['no', 'n', 'nope', 'false']);
/** An answer to a yes/no question: { yes: true | false | null (neither), reason: what came after the word }. */
export function readYesNo(answer) {
  const m = typeof answer === 'string' ? YES_NO.exec(answer.trim()) : null;
  const v = m ? m[1].toLowerCase() : answer;
  return {
    yes: v === true || YES_WORDS.has(v) ? true : v === false || NO_WORDS.has(v) ? false : null,
    reason: m?.[2] ?? '',
  };
}
