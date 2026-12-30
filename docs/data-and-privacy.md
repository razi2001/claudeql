# Data and privacy

What leaves a computer, field by field, where it is kept, and how to delete it. Your team asks you to connect? The short answer: [What do they see of me?](for-developers.md)

The server gets counts, names and the answers your agents write. It does not get your prompts, code, file paths, commands or transcripts. To see it for yourself, in this repository:

```sh
npm run proof
```

It runs the real plugin on a made-up session and looks in every byte that was sent for the prompt, the reply, the code, the paths, the command, a key and an email address. `npm run proof -- --all` prints each request whole.

The plugin sends to one address, `CLAUDEQL_URL`. Without it and `CLAUDEQL_TOKEN`, it sends nothing. `/claudeql`, your own graph, sends nothing in either case: a page on your computer reads the history that is there. When you add your team there and press **Connect**, it runs the connect command for you.

## For whoever has to approve it

For a works council, a data protection officer or a security team:

- **What is collected.** For each person: what Claude Code cost, how many tokens it used, how many minutes it worked, and when each session began and ended. With it go the person's name and email address, the names of projects, skills, routines and MCP servers, and what their agents answered. So it can show when somebody worked.
- **What is not.** Prompts, Claude's replies, code, file paths, commands and transcripts. An answer is free text, so it can quote them. Each person can turn questions off: then their agents answer none.
- **Who sees it.** Everybody in the workspace sees the same, with names. The owner can hide the names in **Settings**, **Privacy**, also before the first person joins. In a project of one or two people, somebody who knows them can still [work it out](#names-hidden).
- **Where, and for how long.** On app.claudeql.com: in Amsterdam, and people sign in with Clerk, in the US. On [your own server](run-it-yourself.md): only there, and nothing goes to us or to Clerk. In both cases until somebody [deletes it](#delete).
- **Who is behind it.** One developer, [razi2001](https://github.com/razi2001). Write to them at <razi.fezzani@claudeql.com>, also for a copy, a correction or a deletion. There is no data processing contract to sign with them. On your own server no data reaches them.
- **If they stop.** The code is under the [MIT licence](../LICENSE) and runs on [your own server](run-it-yourself.md) without them. **Settings**, **Data export** gives each table as a file, CSV or JSON. A computer that you connect to your own server sends its last 30 days there.

## What the plugin sends

**Usage, every 10 minutes while you work, after the first task of a session and when it ends** (`POST /api/v1/usage`, from `plugin/scripts/usage.mjs`)

| Field | Holds |
| --- | --- |
| `machine` | an id made by hashing the host name, the user name, the home folder and the transcript folder. In a cloud session, a hash of its session id |
| `from`, `to`, `tz`, `shape` | the days covered, minutes ahead of UTC, and the version of the reader |
| `rows[]`, one per day and project | `day`, `project`, `sessions`, `minutes`, `tool_calls`, `edits`, `commands`, `errors` |
| `rows[].models` | per model: tokens in, out, read from the cache, written to the cache, and written for an hour. `parts` says how many of them cost more, in fast mode or with a long prompt |
| `rows[].skills`, `mcps` | names, with how often each was used |
| `rows[].skill_models`, `skill_seconds` | tokens and time per skill |
| `rows[].routines` | per routine name: runs, minutes, tokens |
| `rows[].hours` | the same tokens, minutes, tool calls and errors per hour of the day |
| `rows[].mcp_tools` | for a claude.ai connector without a name: up to 4 of its tool names |
| `rows[].context` | what fills the context before any work: its parts, MCP servers, skills and instruction files, each with sessions, tokens and uses, those of what came after the start (`later_sessions`, `later_tokens`), and about how long the first prompt was (`prompt`, in tokens). A file goes as its kind and name, as in `Project: CLAUDE.md`, without its folder |
| `runs[]` | `id`, `session` (the session id), `project`, `skill`, `routine`, `start`, `end`, `day`, `minutes`, `turns`, `tool_calls`, `edits`, `commands`, `errors`, `interrupts`, `subagents`, `compactions`, `start_tokens` (what the session had read before the first prompt), `requests` (how often the model was asked), `top_tokens` (the most one request read), `rewrites` (how often the start was written to the cache again), `models`, `sub_tokens`, `steps` (skills used inside), `mcps` |
| `runs[].remote` | in a cloud session only: the id of the claude.ai session |
| `mcp_names` | the names of the connectors used, read from the desktop app's session files |

**A task, at each stop** (`POST /api/v1/questions`)

| Field | Holds |
| --- | --- |
| `task`, `run` | ids, made of the session id and a number |
| `project`, `routine`, `skills`, `mcps`, `job` | names. `job` is the skill that holds the run |
| `edits`, `commands`, `tool_calls`, `errors`, `retries`, `interrupts`, `tokens`, `minutes`, `prompts`, `sub_tokens` | counts of the task. `prompts` is how many messages you wrote, not what they say |
| `models` | tokens per model |
| `s_edits` and the other `s_` fields | the same for the session so far |
| `matched`, `s_matched`, `asked` | ids of the patterns that matched and of the questions already asked |

The hook also asks `POST /api/v1/rules` for the patterns of a project, by its name. All of this is in the body, so an access log of your proxy does not hold it. A task that could not be sent goes later, with its time in `at`.

**Answers, when the agent was asked** (`POST /api/v1/answers`): `task_id`, `project`, `agent`, `at`, and per question `question_id`, `answer`, `reason`, `theme`. Then `POST /api/v1/asked`: the tokens that answering took.

**Routines** (`POST /api/v1/routines`): the names of the scheduled tasks on the machine. For cloud routines you listed with Claude: `name`, `schedule`, `enabled`, `id`, `last_run_at`, and a fingerprint (SHA-256) of the prompt. The prompt stays on the machine. `setupAt` says when the cloud copy of the plugin was saved. A cloud session sends the fingerprint of its first prompt to learn which routine it is.

**At session start** (`POST /api/v1/ready`): `peek`, to learn if a campaign reached its goal. After you were told of one: `told`, the ids of those campaigns.

**When you connect a computer** (`POST /api/connect`): the code of the command, which works once, and the kind of computer, such as `Mac`. If it was connected before, also a hash of its old token, so that the same server knows it again. Then an empty request says that it is done, and another one when you disconnect.

**When you ask Claude to use a ClaudeQL tool**, what the agent writes in it goes too: a `SHOW` line, a board, a campaign. What `runs`, `context` and `campaigns` look for, such as a project or a person, is in the address, so an access log of your proxy can hold it.

## Read this before you trust it

- **An answer is free text.** The agent writes it, so it can name a file or a customer. The plugin takes out what looks like a key, a token, a password or an email address from the answer, its reason and its theme (`redact` in `plugin/lib/core.mjs`), and the question tells the agent to leave out secrets and code. That is a filter, not a guarantee.
- **Names can say a lot.** Projects, skills, MCP servers, routines and models go under the names you gave them. A skill in a subfolder has that folder in its name, as in `apps/web:deploy`. An agent writes the name of the skill it calls: what does not look like a name is not sent.
- **Everyone in a workspace sees what each person used**: cost, sessions, answers. There are no private numbers, unless the owner [hides names](#names-hidden).
- **The plugin updates itself.** Connecting a computer turns that on, so a fix reaches you, and so does any other change in this repository. To decide it yourself, add `"ref"` beside `"repo"` in `~/.claude/settings.json`, with the full id of a commit you have read. Claude Code [stays at that commit](https://code.claude.com/docs/en/plugins/marketplace-reference#fields-by-type), from 2.1.324 on. Each computer decides this for itself: a server elsewhere, your own too, cannot name another source or version.
- **Telemetry is separate, and `npm run proof` does not look at it.** Connecting a computer also turns on Claude Code's own metrics, for its cost counter, unless you had set up telemetry before. [Claude Code decides what is in them](https://code.claude.com/docs/en/monitoring-usage#standard-attributes): ids, and the email address of your account. The server keeps cost and tokens by person, computer, day and model. So that a point counts once, it keeps the point's hash for 2 days, or the session id for 30 if your Claude Code sends running totals. It drops the rest, and all logs and traces. To send none, take `CLAUDE_CODE_ENABLE_TELEMETRY` and the six `OTEL_` lines out of `~/.claude/settings.json`: cost is then an estimate.

## Names hidden

The owner can hide names in **Settings**, **Privacy**. Then nobody, the owner included, sees what another person used, cost, did or answered: not in the app, an export, a view or a picture, and no agent can read it. In the same place everyone sees whether names are hidden, and since when. It is off until the owner turns it on.

- **What stays:** projects, skills, routines, models, weeks, answers and sessions, without a person. Your own work says "You".
- **What goes:** every list, filter and page by person, the figures of a team, and whose computer it was. Who asks for one reads "Names are hidden here: nobody sees what one person or one team did."
- **Who is here** can still be seen: names, email addresses, teams, who the owner is and who has joined.
- **The rule for sums:** a sum is of everybody, and only while at least two people besides you were at work in the last 30 days. Less your own part, the sum of the whole company is then never one person's. With fewer, you see your own work alone. This does not hold for one project: see what it cannot do.
- **A campaign that asks only some people** pauses, and nobody sees what it found. Each new one asks everyone.

When the owner shows names again, everyone sees what each person did, also in the time between. Each of you gets a line about it the next time you open the app, also when names are hidden again by then.

What it cannot do:

- **Whoever runs the server can read its file**, and the names are in it.
- **What only one person works on is theirs:** a project, a routine, a skill, a day or a week. Who knows that sees their figures. What grew or was cut in the context for one person alone is left out.
- **Where two people work, each can work out the other's part:** what is left of the project without your own. In a small team that is most projects.
- **A session keeps its time and its project.** Who knows your hours may know that it is yours.
- **A name can say who**, such as a project or a view called after somebody. The names of the people here are taken out of what people wrote. Out of what agents wrote goes each part of a name of three letters or more, in small letters and in a path too, and forms such as `l.frost`. A nickname or another spelling stays, and so does a name that is also a word, such as "mark", when it is written small.
- **What was seen or exported before** stays with those who have it.
- **When somebody leaves or joins**, the sum moves by their part.

## No questions

You can turn questions off for yourself in **Settings**, **Questions to agents**. The server keeps it, so it holds from your next task on for every computer of yours and every version of the plugin: no campaign asks your agents, and no answer is written or sent. Your usage and the counts of your tasks still are. To send nothing at all, [disconnect](#delete).

- **What the others see:** how many people answer, as in "3 of 4 people answer". Nobody sees who does not, the owner included.
- **What can still tell:** while names are shown, each answer says whose agent gave it, so who looks for yours and finds none may guess. So may who made a campaign that asks only you.
- **Whoever runs the server** can read it in the file.

## A folder left out

Everything is counted by default. `npx -y github:razi2001/claudeql exclude <folder>` leaves out the sessions that begin in this folder or in one under it: no usage, task, answer or project name of them is sent. `include <folder>` counts it again.

- **What was sent before stays** with your team. On a computer that is not connected yet, the folder is left out from the first send on.
- **Claude Code's cost counter goes off** while a folder is left out, for the whole computer. It reports dollars without a project, and the server would share those of the folder among your other projects. Cost is then an estimate. A session that is open keeps its counter until you restart it. Telemetry that you set up yourself is left alone.
- **The folder a session began in decides**, as it does for the project. A git worktree somewhere else is a folder of its own.
- **Cloud sessions** do not know the list of your computer.
- **After `include`**, what was done there today and yesterday can be sent too.
- **The names of scheduled tasks** are sent as before, whatever folder they work in.

## What stays on the machine

`~/.claudeql` holds what the plugin needs between two hooks. Its `projects.json` has folder paths, which are not sent.

| File or folder | Holds |
| --- | --- |
| `sessions/` | counts of each session, for 14 days |
| `tasks/`, `answers/` | what waits to be sent, for 14 days at most |
| `tickets/` | the questions of a held stop, for a day |
| `machine`, `usage.json`, `projects.json`, `routines.json`, `rules.json` | the machine id, what was sent, the project of each folder, your cloud routines, the patterns of the campaigns |
| `excluded.json` | the folders you left out, by their path. It stays when you disconnect |
| `settings-before.json` | your Claude Code settings as they were before you connected, with any key in them. `disconnect` puts them back and deletes this file |
| `backoff.json`, `notice.json` | when to try the server again, and which notices were shown |
| `cloud-plugin/` | the copy of the plugin for cloud sessions, if you made one. **It holds your token.** |
| `local/` | what `/claudeql` read, for you alone. Delete it to forget it |

## A picture you share

**Share**, in the head of the graph, makes a picture of the period in your browser. It is sent nowhere: you copy it or save it.

- The names of projects, skills and routines are on it only once you turn them on, and are off again the next time. Until then it says of a routine at most how often it is meant to run: "a nightly routine".
- The name of a person or of the workspace is never on it, nor in a team any other name that holds a person's.
- The amounts are on it until you turn them off.

## Where the server keeps it

In one SQLite file, `data/claudeql.db` by default. It is not encrypted. Tokens, sign-in links and browser sessions are stored as SHA-256 hashes. Names and email addresses come from sign-in; with sign-in links there are only names. ClaudeQL calls no AI service. On app.claudeql.com we hold that file. If you [run it yourself](run-it-yourself.md), you do.

One thing is deleted by age: the sizes of what loads before any work, after 180 days. The rest stays until somebody deletes it.

## Delete

| To delete | Do this |
| --- | --- |
| The access of a machine | Settings, Machines, Revoke. Its data stays |
| A question or a measure | Remove it from its campaign. Its answers or samples go with it |
| A campaign | Delete it. All it collected goes with it |
| A person | The owner removes them. Their sign-in, machines, usage, runs and answers go too. The owner cannot be removed |
| The workspace | The owner: Settings, Workspace, Delete. Everybody's data goes at once |
| The server | Stop it and delete `claudeql.db`, `claudeql.db-wal` and `claudeql.db-shm`, and your backups |
| What is on a computer | Run `npx -y github:razi2001/claudeql disconnect` there. It ends the token, takes out the plugin and what it kept in `~/.claudeql`, and puts your Claude Code settings back. Three things stay: `~/.claudeql/excluded.json`, if you left folders out, `~/.claudeql/local`, if you used `/claudeql`, and the plugin `claudeql-cloud` on claude.ai, if you set up cloud routines |

A revoked or removed machine can no longer send. One that stays connected sends its last 30 days again if you delete `~/.claudeql`.

## Read the code of it

Every request of the plugin goes through `call()` in `plugin/lib/client.mjs`. This lists them all:

```sh
grep -nE "call\((cfg|\{)" plugin/scripts/*.mjs plugin/lib/*.mjs
```
