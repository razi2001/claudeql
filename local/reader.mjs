// Reads the Claude Code history in a thread of its own, so the page answers meanwhile. It has a clean environment (history.mjs):
// nothing of the team plugin's settings, server or token. It reads files, writes projects.json in the local folder, and sends nothing:
// what it counted goes back to the server's thread as messages.
import path from 'node:path';
import fs from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';

const { root, home, days, since } = workerData;
const { listTranscripts, collectUsage, connectorNames, dayOf, dayStart, scheduledTasks } =
  await import('../plugin/lib/usage.mjs');
const { projectNames } = await import('../plugin/lib/project.mjs');

const now = Date.now();
const sizeOf = (f) => {
  try {
    return fs.statSync(f).size;
  } catch {
    return 0;
  }
};
const names = projectNames({ file: path.join(home, 'projects.json') });

/** Reads every session with work since `from`. part: a first look at the last days, before all of them. */
function read(files, from, { part = false, done = 0, all = 0 } = {}) {
  let bytes = done;
  let last = 0;
  const { rows, runs } = collectUsage(files, from, names.projectOf, {
    onFile: (f) => {
      bytes += sizeOf(f);
      if (Date.now() - last > 120) {
        last = Date.now();
        parentPort.postMessage({ bytes: Math.min(bytes, all), all });
      }
    },
  });
  const used = new Set(
    rows
      .flatMap((r) => [...Object.keys(r.mcps), ...Object.keys(r.context?.servers ?? {})])
      .filter((k) => k.startsWith('connector-')),
  );
  parentPort.postMessage({
    rows,
    runs,
    part,
    from: dayOf(from),
    to: dayOf(now),
    names: used.size ? connectorNames(used) : {},
  });
}

/** More than this is worth a first look at the last days. */
const LARGE = 80 * 1048576;
const from = since
  ? Math.max(dayStart(now, days - 1), dayStart(new Date(`${since}T00:00:00`).getTime(), 1))
  : dayStart(now, days - 1);
const files = listTranscripts(root, from);
const all = files.reduce((a, f) => a + sizeOf(f), 0);
let done = 0;
if (!since && all > LARGE) {
  const near = listTranscripts(root, dayStart(now, 2));
  const size = near.reduce((a, f) => a + sizeOf(f), 0);
  if (size && size < all / 2) {
    read(near, dayStart(now, 2), { part: true, all: all + size });
    done = size;
  }
}
read(files, from, { done, all: all + done });
names.save();
parentPort.postMessage({ end: true, tasks: scheduledTasks(path.join(path.dirname(root), 'scheduled-tasks')) });
