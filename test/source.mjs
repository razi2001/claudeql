// The text of the app's own files, for the few rules that only show in it (a word that must not come back, a question asked before something is deleted).
import fs from 'node:fs';

const WEB = new URL('../web/', import.meta.url);
/** One file of web/, or without a name every page and part of the app, one after the other. */
export const webSource = (name) =>
  (name
    ? [name]
    : fs
        .readdirSync(WEB)
        .filter((f) => /\.m?js$/.test(f))
        .sort()
  )
    .map((f) => fs.readFileSync(new URL(f, WEB), 'utf8').replace(/\r\n/g, '\n'))
    .join('\n');

/** Code as one line, so that a test about its words does not care where the lines break. */
export const flat = (code) =>
  code
    .replace(/\s+/g, ' ')
    .replace(/([([]) /g, '$1')
    .replace(/,? ([)\]])/g, '$1')
    .replace(/, }/g, ' }')
    .replace(/ (\??\.)(?=[a-z])/gi, '$1');
