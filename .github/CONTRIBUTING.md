# Contributing

Thank you for looking. Bug reports, wrong numbers and small fixes are welcome. For anything larger, open an issue first, so that nobody writes code we then cannot take.

New here? [These issues](https://github.com/razi2001/claudeql/labels/good%20first%20issue) are small, and each says where to look and how to test it.

## Run the tests

You need Node 22.13 or later. There are no packages to install and nothing to build. In your copy of the code:

```sh
npm test
```

It takes about two minutes on a laptop, and longer while the computer is busy: many tests start the real plugin. A test that cannot run on your computer is skipped, such as the one that needs an older Node. The rest:

| To | Type |
| --- | --- |
| see the app with a made-up company, at http://localhost:4330 | `npm run demo` |
| see it empty, with a workspace of your own | `npm run dev` |
| start it as a team does, with a link to sign in | `npm start` |
| run the tests of one file | `node --test test/graph.test.mjs` |
| see what the plugin sends, and what it does not | `npm run proof` |
| check the syntax of every file, and that nothing private is in one | `npm run check` |
| lay out the JavaScript as it is everywhere here, with Prettier, which `npx` fetches; CSS, HTML and Markdown are written by hand | `npm run format` |
| draw the README's moving picture again, from the made-up company | `npm run pictures` |
| draw the picture a link shows, with your Chrome | `npm run pictures -- --social` |
| take the README's photos of the app again, with your Chrome, from the made-up company and one made-up person | `npm run photos` |

A test waits for what should happen, not for a time, so that a slow computer makes it slower and not red. If one fails on yours and passes when you run it again, that is a bug: please open an issue. Three things in `test/helpers.mjs` help:

- `until()` waits until something is true.
- The plugin gives up on a server after some seconds, so that it never holds Claude up. The tests set `CLAUDEQL_PATIENCE=20`, which makes each of these limits 20 times as long (`plugin/lib/patience.mjs`).
- A test of such a limit uses `AS_USUAL`, the limits people have, or `skipWaits()`, which says how long a hook would have waited.

Run one server at a time, or set `PORT`. `npm run dev` and `npm start` keep their data in `data/claudeql.db`, `npm run demo` in `data/demo.db`. `npm run dev` and `npm run demo` let anybody in, so they answer your own computer only.

## Where things are

| Folder | What it holds |
| --- | --- |
| `server/` | The API and the database, on `node:http` and `node:sqlite` |
| `web/` | The app: plain JavaScript modules, sent as they are. The server also imports some of them, such as `ql.mjs`, the query language |
| `plugin/` | What runs on a developer's machine: hooks, an MCP server and skills for Claude Code |
| `local/` | ClaudeQL for one person on their own computer: `/claudeql` |
| `demo/` | The live demo: the app that nobody can change, and its tour |
| `docker/` | The container: `docker compose up` |
| `scripts/` | The made-up company, the README's pictures, the proof of what is sent, and the checks |
| `test/` | `node --test`. `helpers.mjs` starts a server, stands in for Clerk and runs the real hook |

## How a change is judged

1. **It is true.** Every number in the app can be explained from the data. An estimate says that it is one.
2. **It keeps the privacy promise.** Prompts, code, transcripts, file paths and commands stay on the machine. A change that sends something new from the plugin needs an issue first, and has to update the lists in `docs/data-and-privacy.md` and `plugin/README.md`.
3. **It has a test.** A fix comes with a test that fails without it.
4. **It adds no dependency.** No npm package, no build step, no script or font from another host. Copied code or icons go in `docs/THIRD_PARTY_NOTICES.md`.
5. **It does not get in the way.** The plugin runs in other people's sessions. When it fails or the server is away, Claude Code goes on as usual.
6. **It is small.** One change per pull request. Leave code you are not changing as it is.
7. **It can be read.** Words in the app are short and plain. A change to a page works in light and dark, at phone width and with the keyboard; add a screenshot of each theme.

Never put real usage data, names or tokens in a test, a screenshot or an issue. Make the data up.

## Welcome

- A number that does not match your transcripts
- A model whose list price is missing or wrong in `server/prices.mjs`, with a link to the price list
- What fails on Linux, on a Mac, with a keyboard or with a screen reader
- Clearer words

## Pull requests

Work on a branch of your fork, run `npm run format`, `npm run check` and `npm test`, and fill in the short template. The same three run on your pull request. One person, @razi2001, reads, merges and has the last word. It can take some days.

The app and the plugin have one version, in `package.json` and in `plugin/.claude-plugin/plugin.json`; a test keeps them alike. People install the plugin from `main`: a change in `plugin/` reaches them when that version goes up, with a release.

You keep the copyright of what you write. By opening a pull request you agree that it is published under the [MIT licence](../LICENSE).

A security problem goes to [SECURITY.md](SECURITY.md), not to an issue. How we treat each other is in the [code of conduct](CODE_OF_CONDUCT.md).
