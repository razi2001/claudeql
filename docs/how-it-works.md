# How it works

How a number gets from Claude Code to your screen, which costs are estimates, and what the plugin costs you in time and tokens.

## The parts

```
 a developer's computer                           the server, yours or ours
┌─────────────────────────────────────────┐      ┌──────────────────────────────┐
│ Claude Code ── writes ──> transcripts   │      │ server/  node:http           │
│     │ hooks, tools            │ read    │      │    │                         │
│     v                         v         │ HTTP │    v                         │
│ plugin/  hook.mjs  mcp.mjs  usage.mjs ──┼─────>│ one SQLite file              │
└─────────────────────────────────────────┘      │    │                         │
                                                 │    v                         │
                          a browser  <───────────┼─ web/  plain JS modules      │
                                                 └──────────────────────────────┘
```

- **`plugin/`** runs inside Claude Code. `hooks/hooks.json` starts `scripts/hook.mjs` at session start, at each stop and at session end. `scripts/usage.mjs` sends the usage per day in the background. `scripts/mcp.mjs` gives the agent its tools.
- **`server/`** stores what the plugin sends and answers the web app and the API. `app.mjs` lists every address and the file in `routes/` that answers it. The files beside it work out what an answer says; the tables are in `db.mjs`.
- **`web/`** is the web app. `ql.mjs` (the `ASK` line), `show.mjs` (the `SHOW` line), `boards.mjs` and `presets.mjs` are used by the server too, so both read a line the same way.

## What to read first

1. `server/app.mjs`: every address with the file that answers it, and how one request goes. `server/index.mjs` starts it.
2. `server/db.mjs`: the tables.
3. `plugin/lib/usage.mjs` reads the transcripts, and `server/routes/plugin-usage.mjs` keeps what it counted.
4. `server/cost.mjs`: what a row of usage cost, reported or estimated.
5. `web/pages.mjs`: every page with the file that draws it.

How the folders and the names in `web/` group:

- **`server/routes/`** has the addresses: `plugin-*.mjs`, `telemetry.mjs` and `agent.mjs` for the plugin, the others for the web app. Beside it, `server/` has one file for each thing that is worked out, such as `runs.mjs`, `weeks.mjs` or `shifts.mjs` (what changed to stay).
- **`local/`** is ClaudeQL for one person: the same server and web app on their own computer. **`demo/`** is the live demo: the same, read only, on the made-up company of `scripts/demo-data.mjs`.
- **`docker/`** makes the image of the server. **`scripts/`** is for work on this repository. **`test/`** has one file for each subject.
- **`web/graph*.mjs`** is the graph: what is in it (`graph-data`), where it stands (`graph-layout`), how it is drawn (`graph-draw`) and how it moves (`graph-motion`). `context-graph.mjs` puts the context of each project in it, and `context.mjs` says what it is made of. `tree.mjs` is the list at its left, `note.mjs` and `notes.mjs` are the note at its right.
- **`web/story.mjs`** says how a figure moved, since when and because of what; `week-bars.mjs` draws its weeks. The note, the graph, the lists and the pages all ask there.
- **`web/campaign-*.mjs`** are the campaigns, with `newcampaign.mjs` and `results.mjs`. `question-time.mjs` says when a change in the answers is more than chance, `question-weeks.mjs` draws a question week by week.
- **`web/share*.mjs`** is the picture people post, **`web/what-if*.mjs`** the usage at another price, and **`web/local*.mjs`** what only the version for one person has.
- **The other pages** have the name of what they show: `runs.mjs` (Sessions), `routines.mjs`, `views.mjs`, `people.mjs` (Team), `settings.mjs`. `signin*.mjs`, `onboarding.mjs` and `machines.mjs` are the first minutes.
- **What every page uses:** `ui.mjs`, `cards.mjs`, `chart.mjs`, `icons.mjs`, `menus.mjs` and `motion.mjs` draw small pieces. `api.mjs` and `store.mjs` ask the server and keep its answers.
- **`web/css/`** has one file for each part, by the same names.

## The way of a number

Take the cost of the skill `deploy`.

1. **Claude Code writes.** Each reply of the model is a line in a transcript under `~/.claude/projects`, with its token counts.
2. **The plugin counts.** `collectUsage` in `plugin/lib/usage.mjs` reads the transcripts and adds up tokens per day, project, model, skill and hour. Each message id counts once, because one reply can be on several lines and a resumed session repeats lines.
3. **The plugin sends.** `POST /api/v1/usage` holds counts and names. The first send covers 30 days. After that it sends at most every 10 minutes while you work: today, the days since the last send, and the day before.
4. **The server replaces.** What a machine sends for a day replaces what it sent before for that day, so sending twice is safe. A finished day that comes back smaller is kept as it was: its transcripts were cleaned up.
5. **The server prices.** Tokens times the list prices in `server/prices.mjs`.
6. **The screen asks.** `SHOW cost BY skill` becomes SQL in `server/show.mjs`.

Example: 4,000 input, 9,000 output, 60,000 cache write and 900,000 cache read tokens on `claude-opus-5-5`, at $4, $20, $5 and $0.20 per million, are $0.016 + $0.18 + $0.30 + $0.18 = **$0.676**.

## Estimated or reported

| Figure | Where it comes from |
| --- | --- |
| Cost, in total or by day, person, project, model | **Reported** by Claude Code where its telemetry reached the server. Otherwise an **estimate**: tokens at list prices |
| Cost of a skill, a routine, a run, a task or an hour | Always an **estimate**: the server keeps the reported cost by person, computer, day and model only |
| Tokens, tool calls, failed calls, sessions | Counted from the transcripts |
| Minutes | Active time: the gaps between two lines of a session, when they are 5 minutes or less |
| Tokens at the start of the context | Measured, from the first request of the session, without the person's first prompt. The prompt is an **estimate**: its characters divided by 4 |
| Sessions that a start is counted for | Those that began: a session copied from another one, or resumed on a later day, has no new start |
| Tokens of one part of the context | An **estimate**: its characters divided by 4, scaled to the measured start. What is left is **The rest** |
| How often a server or skill was used | The sessions that called it, out of those that loaded it |
| What the start was before | The same people, computers and projects over the days before. Nothing when most of them have no days before, or an older plugin counted them |

Because of the first two rows, the skills can add up to more or less than the total.

An estimate is what the tokens cost at API list prices, as [Anthropic's page](https://platform.claude.com/docs/en/about-claude/pricing) had them on 25 December 2026. Each request is priced by itself. Two kinds cost more than their model's price, so each has a name of its own:

- `claude-opus-5-5-fast`: requests in [fast mode](https://platform.claude.com/docs/en/about-claude/pricing#fast-mode-pricing), at twice the price.
- `claude-haiku-5-5-over-100k`: requests to Claude Haiku 5.5 with [a prompt of more than 100,000 tokens](https://platform.claude.com/docs/en/about-claude/pricing#long-context-pricing), at five times the price.

In a filter, `claude-opus-5-5` means all of its requests, and `claude-opus-5-5-fast` only those.

What an estimate does not know:

- **Your contract.** A subscription is not billed by the token, and a negotiated price is not on the list. So it is not your invoice.
- **Other clouds.** On Amazon Bedrock, and on Google Cloud where Google runs it, [the cloud sets the price](https://platform.claude.com/docs/en/about-claude/pricing#cloud-platform-pricing).
- **[US-only processing](https://platform.claude.com/docs/en/about-claude/pricing#data-residency-pricing)**, at 1.1 times the price, and the **[batch discount](https://platform.claude.com/docs/en/about-claude/pricing#batch-processing)**, at half of it.
- **What is not billed by the token,** such as [web searches](https://platform.claude.com/docs/en/about-claude/pricing#web-search-tool): $10 for 1,000.
- **Requests that no transcript holds,** such as some that Claude Code makes in the background.
- **A model that is not on the list.** It costs $0, and the server's answer to the send names it under `unpriced`.
- **Days sent by a plugin older than 0.22.0.** They have one price for each model. After the update, the plugin sends the last 30 days again.

After you change `server/prices.mjs`, restart the server. It then prices all days with the new list, and the runs and tasks it holds too.

**Telemetry.** When a computer is connected, Claude Code's own metrics are sent to `/api/otel` as well, unless you had set up telemetry before. The server keeps two counters from them, `claude_code.cost.usage` and `claude_code.token.usage`. If telemetry covered part of a day, the rest of that day stays an estimate. The `usage` export says which it is, row by row, in `cost_from`. A reported cost knows US-only processing, web searches and requests that no transcript holds. It knows your negotiated prices too, once an administrator [gave them to Claude Code](https://code.claude.com/docs/en/costs#report-spend-at-your-contracted-rates).

## How a number moved

The app compares a period with the one before it, and says a difference only where it means something.

- **Under a sum** stands `+$794 was $3,806`. Less than a tenth is `About the same, was $3,806`. This week is not over, so it is not compared.
- **In a list and on the graph** stands only what really moved: by a fifth of what it was, by $5, and by 4% of what its place cost before, or 10% when you look at one week.
- **A day**, as in `every hour since 26 Nov`, is named only when [the figures leave little doubt](api.md#what-changed-to-stay). It then says more than the difference of the period: a project whose routine was cut last week still cost more in these 30 days, and the page says what the routine costs now.
- **The cause** is one thing, with a day of its own or two thirds of the difference. Where no single thing explains it, none is named.
- **New computers are no change.** What they cost stands apart: `and $385 from 2 computers connected since 8 Dec`. When less than two thirds of a period comes from computers known in both, nothing is compared.
- Of other people nothing is compared.

Every thing with a cost shows its weeks. Press one, and the whole app shows that week.

## At another price

"What if Claude cost twice as much?" under the number of the usage shows the same graph at another price, and asks what you would cut first. It is a question, not a forecast: ClaudeQL knows no price but the list.

- The browser multiplies what `#/home` already has. Nothing is asked of Claude and nothing is stored: the price and the cuts are in the address, such as `#/home/usage?price=2&cut=routine.nightly-review`, so you can send it.
- `GET /api/app/cuts` names at most five things, the one that saves most first, with one fact beside each, only from your data: what its agents answered, how often it runs, what a run costs, or that it is loaded and never used. What you cut already counts at what it costs since that day.
- **No dollar goes twice.** A skill runs inside a routine, and both are in a project. The server (`server/cuts.mjs`) puts each dollar into one piece that names all that hold it. What goes is every piece that a ticked line holds, once.
- **Once a day** keeps one run a day for each person in each project, at what a run costs them there.
- **On Sonnet**, for a project: what its tokens on Opus and dearer models cost, and what the same tokens cost at the list price of Sonnet. The work may need more of them, or not come out as well. These lines stand where what they save puts them, as all others do. A whole project is offered only when nothing else is there.
- There is no step from Sonnet to Haiku. Haiku is for small tasks, and the amount would be a guess: Haiku costs more for long prompts, and usage of Sonnet does not say which were long.

## Words

- **Task** (or turn): from what the person writes to the agent's stop.
- **Run**: a stretch of a session held by one skill. A session without a skill is one run. When you call a skill of your team at the start of a turn, the run goes on over your next prompts until another skill takes over. A skill that comes with Claude, or one of ClaudeQL's own, holds only its turn. Sub-agents count in the run that started them.
- **Project**: the repository's name from its git remote, or else the folder's name. A worktree under `.claude/worktrees` counts as its repository.
- **Routine**: a scheduled task, of the Claude desktop app or in the cloud. The cloud ones were called routines.

## When a question is asked

After the work, never during it: when an agent has finished a task. Anybody in the team can ask.

1. At a stop, the hook reads the new part of the transcript and counts the task.
2. It fetches the file and command patterns of the active campaigns and matches them **on the machine**.
3. It sends the counts, the names and the ids of the patterns that matched. The server picks the questions.
4. With questions, the hook holds the stop once. The agent answers with the `answer` tool and stops.
5. The hook never holds a stop twice in a row. It never holds one in a run of `claude -p` or the Agent SDK, except in a cloud session or routine.

A question costs the agent one more turn. Its tokens are counted: when you turn a campaign on, the app says what a task that was asked cost here in the last 30 days.

## Does it slow Claude down?

The hook runs at three moments: a session starts, Claude stops, a session ends. It never runs at a tool call. Another process sends the usage, and nobody waits for it. Nobody waits for the end of a session either: Claude Code closes, and the hook finishes in the background.

| Moment | Time |
| --- | --- |
| A session starts | 0.34 s |
| Claude stops | 0.39 s, the first time 0.72 s |
| A session ends | nothing |
| Claude stops, and the server is off | 0.26 s |
| Claude stops, and the server never answers | 3 s once, then 0.33 s |

Medians, measured on 25 December 2026 on a busy Windows laptop with Node 24. To start Node and do nothing took 0.24 s of each.

Claude Code starts the hook through a shell, which takes its own time on Windows. With Git Bash, a stop took 0.8 s in all on a quiet computer, and 1.2 s on one so busy that Node alone took 0.47 s.

The hook gives itself 8.5 seconds, and Claude Code ends it after 10. If the server does not answer, Claude stops as usual, the record waits in `~/.claudeql` for up to 14 days, and the hooks leave the server alone for 10 minutes.

In tokens: the names of its tools, the short text of one of them and the descriptions of four skills are about 600 tokens at the start of a session. Claude Code [loads the rest of a tool only when it is used](https://code.claude.com/docs/en/costs#reduce-mcp-server-overhead).
