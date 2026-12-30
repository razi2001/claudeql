// Names hidden: the sentence of it, the same for the server (server/hidden.mjs, which does it) and for the app. No document here.
/** What stands where one would look for what somebody else did. */
export const HIDDEN = 'Names are hidden here: nobody sees what one person or one team did.';

// ---------- one person's usage ----------

/** What the reader is called where names are hidden, and what stands for somebody nobody knows here. */
export const YOU = 'You';
/** "Sara’s", "Your". */
export const ones = (name) => (name === YOU ? 'Your' : `${name}’s`);
/**
 * A place of the usage as what one person did there, the same words in the bar, the note and the Claude line: "Sara’s usage", "Sara in checkout",
 * "Sara’s models", "Sara’s use of opus-5-5". s: the state of its address (world.mjs stateOf); label: the name of the place.
 */
export function titleOfOne(name, s, label) {
  if (s.at === 'others') return `${name} in ${label.toLowerCase()}`;
  if (s.at === 'project' || (s.at === 'thing' && s.kind === 'project')) return `${name} in ${label}`;
  if (s.at === 'thing') return `${ones(name)} use of ${label}`;
  return `${ones(name)} ${label.replace(/^[A-Z](?![A-Z])/, (c) => c.toLowerCase())}`;
}
/** The same inside a sentence: "Ask Claude about your usage". */
export const inWords = (title) => title.replace(/^You(?=r? |$)/, 'you');
