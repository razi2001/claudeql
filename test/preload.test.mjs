// web/index.html asks at once for the modules that app.js needs only through another one, so the app opens in one step on a slow line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');
/** The modules a file imports or passes on, whether the list of names stands on one line or on several. */
const importsOf = (f) =>
  [...read(f).matchAll(/^(?:import|export)\s*(?:[\w*{][^'";()]*\bfrom\s*)?'\.\/([\w.-]+)'/gm)].map((m) => m[1]);

test('every module that is two steps away is preloaded, and nothing else', () => {
  const depth = new Map([['app.js', 0]]);
  for (const list = ['app.js']; list.length;) {
    const f = list.shift();
    for (const g of importsOf(f))
      if (!depth.has(g)) {
        depth.set(g, depth.get(f) + 1);
        list.push(g);
      }
  }
  const far = [...depth]
    .filter(([, d]) => d > 1)
    .map(([f]) => f)
    .sort();
  const asked = [...read('index.html').matchAll(/rel="modulepreload" href="\/([\w.-]+)"/g)].map((m) => m[1]).sort();
  assert.ok(far.length > 5);
  assert.deepEqual(asked, far);
});
