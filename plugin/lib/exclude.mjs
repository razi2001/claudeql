// The folders a person left out of ClaudeQL. There are none until somebody runs `exclude <folder>`: everything is counted.
// Kept in ~/.claudeql/excluded.json: { folders: [{ path, since }], counter }. The list itself is never sent.
//   since    what was done there before this moment was counted already, and stays so: the days the server has do not change
//   counter  true when leaving a folder out turned Claude Code's cost counter off, so that the last include turns it on again
import fs from 'node:fs';
import path from 'node:path';
import { HOME, readText, writeJsonFile } from './client.mjs';

const FILE = path.join(HOME, 'excluded.json');

/** The list. A file that is there and cannot be read stops the caller: to go on would send what somebody left out. */
export function readExcluded(file = FILE) {
  let text;
  try {
    text = readText(file);
  } catch (e) {
    if (e.code === 'ENOENT') return { folders: [], counter: false };
    throw e;
  }
  let x = null;
  try {
    x = JSON.parse(text);
  } catch {}
  if (!Array.isArray(x?.folders) || !x.folders.every((f) => typeof f?.path === 'string' && f.path))
    throw new Error(`${file} cannot be read. Correct it, or delete it to count every folder.`);
  return { folders: x.folders, counter: x.counter === true };
}
export function writeExcluded(list, file = FILE) {
  if (list.folders.length) writeJsonFile(file, list);
  else fs.rmSync(file, { force: true });
}

/** One spelling of a path: Windows and macOS do not tell capitals apart, and Windows takes both slashes. */
export function samePath(p, platform = process.platform) {
  const flat = (platform === 'win32' ? p.replace(/\\/g, '/') : p).replace(/\/+$/, '');
  return ['win32', 'darwin'].includes(platform) ? flat.toLowerCase() : flat;
}

/** Returns sinceOf(cwd): from when on work in this folder, or in one under it, is left out. Infinity: it is counted. */
export function excludedSince({ folders } = readExcluded(), platform = process.platform) {
  const out = folders.map((f) => ({ at: samePath(f.path, platform), since: Number(f.since) || 0 }));
  return (cwd) => {
    if (!out.length || typeof cwd !== 'string' || !cwd) return Infinity;
    const at = samePath(cwd, platform);
    return Math.min(...out.filter((f) => at === f.at || at.startsWith(`${f.at}/`)).map((f) => f.since));
  };
}
