# Tools and skills

What the plugin adds to Claude Code: what you can type, and what an agent can call. The code is in `plugin/skills/` and `plugin/scripts/mcp.mjs`.

## Get it, update it, remove it

For a team, ClaudeQL shows the line that connects your computer. It installs the plugin, and the plugin then updates itself.

For yourself, in a terminal. It needs Claude Code 2.1.292 and Node 22.13, or later:

| To | Type |
| --- | --- |
| install it | `claude plugin install claudeql --marketplace razi2001/claudeql` |
| update it | `claude plugin update claudeql@claudeql` |
| remove it | `claude plugin marketplace remove claudeql` |

What it read stays in `~/.claudeql/local`: delete that folder too.

## Skills

`/claudeql` is for you alone and needs no server: it opens your own graph, from the history on this computer. The others work with your team's ClaudeQL.

| Type | To |
| --- | --- |
| `/claudeql:why Which skill costs the most?` | get an answer from your data, in the chat |
| `/claudeql:review` | get three findings, each with a decision to take |
| `/claudeql:board A board of what each skill costs` | make or change a board. A question gets a board with a brief: slides that answer it |
| `/claudeql:campaign Ask why the deploy skill fails` | make or change a campaign. It starts as a Draft |

You can also ask in plain words: Claude picks the skill.

## Tools

The skills use these. An agent can call them on its own too. In Claude Code their full name is `mcp__plugin_claudeql_claudeql__<tool>`.

**Always on**

| Tool | Does |
| --- | --- |
| `answer` | sends the answers to the questions of a held stop |
| `questions` | shows those questions again |
| `save_routines` | sends the list of your cloud routines, without their prompts |

**Only with agent access.** It is on for a computer you connect. You turn it off in **Settings**, **Machines**: **Claude can use team data**. The four skills need it too. While it is off, Claude gives you the link.

| Tool | Does | Input |
| --- | --- | --- |
| `query` | runs one `SHOW` line and returns a table | `ql`, `days` (1 to 365) |
| `runs` | lists runs, or one run with its turns | `skill`, `project`, `person`, `routine`, `days`, `limit` (100 at most), or `id` |
| `context` | shows what fills the context at the start of a session, and what to cut | `project`, `person`, `days` (7, 14, 30, 90 or 180) |
| `boards` | lists the boards, or one with its data | `id` |
| `save_board` | creates or changes a board | `id`, `name`, `days`, `blocks`, `brief`, `followups` |
| `campaigns` | lists the campaigns, or what one collected | `id`, `days` |
| `save_campaign` | creates or changes a campaign | `id`, `name`, `goal`, `items`, `analysis`, `followups`, `drop` |
| `followups` | lists the changes you decided on, with their number before and now | none |

With agent access, an agent reads the data of the whole workspace, not only yours. Where the owner [hides names](data-and-privacy.md#names-hidden), it cannot ask for a team or for another person, and no row says whose it is. It cannot turn a campaign on, and it cannot delete collected data unless it sends `drop: true`.

## The SHOW line

This is the QL in the name: a small query language. A card of a view draws one such line. You can write it yourself in the app, under **Write it as a line**, or let `/claudeql:board` write it.

```
SHOW <measures> [BY <splits>] [WHERE <filter> = "value" AND …] [LAST 30d] [TOP 10]
```

```
SHOW cost, uses, seconds BY skill LAST 30d TOP 10
SHOW cost BY day WHERE project = "api-*"
SHOW cost, runs, minutes BY routine
```

| Measures | Split by |
| --- | --- |
| `cost`, `tokens`, `input`, `output`, `cache_read`, `cache_write` | hour, day, week, person, project, model, skill, routine |
| `minutes` | hour, day, week, person, project, skill, routine |
| `tool_calls`, `errors` | hour, day, week, person, project, skill |
| `edits`, `commands` | day, week, person, project, skill |
| `sessions` | day, week, person, project |
| `uses` | needs `skill` or `mcp`, as a split or a filter |
| `seconds` (time in a skill) | needs `skill` |
| `turns` (prompts), `subagents` | day, week, person, project, skill |
| `runs` | day, week, person, project, skill, routine |

Up to 6 measures, 2 splits and 6 filters. Filters are `project`, `person`, `team`, `model`, `skill`, `mcp` and `routine`; `*` is a wildcard. `model = "opus-5-5"` also holds its requests in [fast mode](how-it-works.md#estimated-or-reported); `"opus-5-5-fast"` holds only those. `LAST` takes days (`30d`) or weeks (`4w`), up to 365 days. A split by hour covers 14 days at most.

If a line cannot be answered, the error says what to use instead.
