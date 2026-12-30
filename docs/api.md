# API

How a script reads from ClaudeQL and writes to it, as the plugin does. All of it is JSON over HTTP, under `/api/v1`.

The routes under `/api/app` belong to the web app. They need a browser session and change without notice.

## A token

A connected computer has one: `CLAUDEQL_TOKEN` in `~/.claude/settings.json`. It starts with `ai_`. The address of the server is `CLAUDEQL_URL`, beside it.

To try things, start a server on your computer with `npm run dev`, and make a token there:

```sh
URL=http://localhost:4330
```

```sh
curl -s -c cookies.txt -H "x-claudeql: 1" -X POST $URL/api/auth/dev-login
```

```sh
curl -s -b cookies.txt -H "x-claudeql: 1" -d '{"label":"script"}' $URL/api/app/connections
```

```json
{"id":"con_VG-0ps7YvWVT","token":"ai_…","label":"script","routine":null}
```

Put the token in `TOKEN` for the examples below. A token acts as the person who made it.

The reading routes also need **agent access**. A new token has it. To turn it off, use the switch **Claude can use team data** in Settings, Machines, or this, with the `id` from above in `CONNECTION`:

```sh
curl -s -b cookies.txt -H "x-claudeql: 1" -d '{"on":false}' $URL/api/app/connections/$CONNECTION/agent
```

## Rules for every route

- Send `Authorization: Bearer <token>`.
- An error has a status and one sentence: `{"error":"Unknown or revoked token"}`. 400: the request is wrong. 401: no token, or a wrong one. 403: agent access is off, or [names are hidden](#names-hidden). 404: no such route or thing. 413: too large. 503: the server is busy, try again in a few minutes.
- A body is 1 MB at most. It can be sent with `Content-Encoding: gzip`, 4 MB at most once unpacked.
- There is no rate limit.

## Names hidden

When the owner [hides names](data-and-privacy.md#names-hidden), no route says whose a row is. Your own says `"person":"You"`, any other has no `person`. What asks for somebody else, or for a team, gets a 403:

```json
{"error":"Names are hidden here: nobody sees what one person or one team did."}
```

That is `BY person`, `WHERE person` or `WHERE team` in a `SHOW` line, and the filters `person` and `team`. Your own name or id still works as `person`. While fewer than two others were at work in the last 30 days, each answer is about your own work alone.

## Read (agent access)

The results below are from a server with the one day of example data under [Send](#send-any-token).

### `POST /api/v1/query`

One `SHOW` line. The grammar is in [Tools and skills](mcp-and-skills.md#the-show-line).

```sh
curl -s -H "Authorization: Bearer $TOKEN" -d '{"ql":"SHOW cost, uses BY skill LAST 30d TOP 10"}' $URL/api/v1/query
```

```json
{"ql":"SHOW cost, uses BY skill LAST 30d TOP 10","days":30,"from":"2026-11-25",
 "columns":[{"key":"skill","label":"Skill","type":"split"},{"key":"cost","label":"Cost","type":"measure","unit":"usd"},{"key":"uses","label":"Uses","type":"measure","unit":"count"}],
 "rows":[{"skill":"deploy","cost":0.358,"uses":1}]}
```

Without `LAST`, `days` sets the period: 1 to 365. Any other value counts as 30. At most 500 rows come back, or 2,000 for a split by hour, or by time and something else.

### `GET /api/v1/runs`

The runs, newest first. Filters: `skill` (`-` for runs without one), `project`, `person`, `routine`, `failed=1`, `days` (30 when left out, 365 at most) and `limit` (50 when left out, 500 at most). For the next page, send the `start` of the last run as `before`.

```sh
curl -s -H "Authorization: Bearer $TOKEN" "$URL/api/v1/runs?skill=deploy&days=30&limit=5"
```

`runs` holds the rows, `total` how many match, and `summary` their total and median cost. `GET /api/v1/runs/<id>` gives one run with its tasks and their answers.

### `GET /api/v1/context`

What fills the context at the start of a session, and what to cut (`findings`). Filters: `days` (7, 14, 30, 90 or 180, as long as it is kept), `project`, `person` and `team` (an id).

```sh
curl -s -H "Authorization: Bearer $TOKEN" "$URL/api/v1/context?days=30"
```

### `GET /api/v1/followups`

Every follow-up with its `state` (`open`, `done` or `dropped`), its number when it was written (`baseline`) and its number `now`.

```sh
curl -s -H "Authorization: Bearer $TOKEN" $URL/api/v1/followups
```

## Boards (agent access)

| Route | Does |
| --- | --- |
| `GET /api/v1/boards` | lists them |
| `GET /api/v1/boards/<id>` | one, with the data of each block |
| `POST /api/v1/boards` | creates one |
| `POST /api/v1/boards/<id>` | changes what you send and keeps the rest. `blocks` replaces the whole list |

```sh
curl -s -H "Authorization: Bearer $TOKEN" -d '{
  "name": "Cost by skill",
  "blocks": [{ "type": "bars", "title": "Cost by skill", "ql": "SHOW cost BY skill TOP 10", "w": 12 }]
}' $URL/api/v1/boards
```

```json
{"id":"b_Gm8rL4oK-4Oy","url":"http://localhost:4330/#/board/b_Gm8rL4oK-4Oy","followups":null}
```

A block has a `type` (`number`, `line`, `bars`, `drops`, `table`, `answers` or `text`), a `title` and a width `w` (3, 4, 6, 8 or 12). `text` needs `text`, `answers` needs `campaign`, the others need `ql`. A board has 24 blocks at most, a workspace 50 boards.

## Campaigns (agent access)

| Route | Does |
| --- | --- |
| `GET /api/v1/campaigns` | lists them, with their items and the metrics |
| `GET /api/v1/campaigns/<id>?days=30` | what one collected |
| `POST /api/v1/campaigns` | creates one, as a Draft |
| `POST /api/v1/campaigns/<id>` | changes `name`, `goal`, `items`, `analysis` or `followups` |

```sh
curl -s -H "Authorization: Bearer $TOKEN" -d '{
  "name": "Deploy skill",
  "goal": 20,
  "items": [
    { "metric": "errors", "when": "skill = \"deploy\"" },
    { "ql": "ASK text \"What was missing from the deploy skill?\" WHEN skill = \"deploy\" AND errors >= 1", "problems": true }
  ]
}' $URL/api/v1/campaigns
```

```json
{"id":"c_JXOBIsjK9Rwu","url":"http://localhost:4330/#/c/c_JXOBIsjK9Rwu","active":false,"reach":"everyone in the workspace","followups":null}
```

No route here turns a campaign on: a person does that on its page. It turns itself off at its `goal`: 20 answers when you leave it out, and `0` for none. `items` replaces the whole list, so send each item you keep with its `id`. The server refuses a list that would delete collected data, unless you add `"drop": true`.

## Send (any token)

### `POST /api/v1/usage`

Usage per day, to feed ClaudeQL from another source. What a machine sends for a day replaces what that machine sent before for it.

```sh
DAY=$(date +%F)
curl -s -H "Authorization: Bearer $TOKEN" -d '{
  "machine": "example-1",
  "from": "'$DAY'",
  "rows": [{
    "day": "'$DAY'", "project": "api-gateway",
    "sessions": 1, "minutes": 12, "tool_calls": 40, "edits": 6, "commands": 9, "errors": 2,
    "models": { "claude-opus-5-5": { "in": 4000, "out": 9000, "cr": 900000, "cw": 60000 } },
    "skills": { "deploy": 1 }, "mcps": { "linear": 3 },
    "skill_models": { "deploy": { "claude-opus-5-5": { "in": 2000, "out": 5000, "cr": 500000, "cw": 30000 } } }
  }]
}' $URL/api/v1/usage
```

```json
{"saved":1,"runs":0}
```

`in`, `out`, `cr` and `cw` are tokens in, out, read from the cache and written to the cache. `w1` is the part of `cw` that was written for an hour. If some of them were in fast mode, say how many: `"parts": { "fast": { "out": 3000 } }`. `machine` is any id of 40 characters at most; keep it the same. `skill_models` is the part of `models` that a skill used. One call takes 3,000 rows, for days in the last 45. [Data and privacy](data-and-privacy.md#what-the-plugin-sends) lists the other fields.

### What only the plugin needs

| Route | Does |
| --- | --- |
| `POST /api/v1/rules` | the file and command patterns to match on the machine, for one `project` |
| `POST /api/v1/questions` | records a task and answers with its questions. Whoever turned questions off gets none |
| `POST /api/v1/answers` | saves the answers of a task |
| `POST /api/v1/asked` | saves what answering cost |
| `POST /api/v1/routines` | replaces the list of a person's routines, of one `kind`: `cloud` or `scheduled` |
| `GET /api/v1/routines/name?fp=` | the cloud routine with this prompt fingerprint |
| `POST /api/v1/ready` | the campaigns that reached their goal, each told once. Needs agent access |
| `POST /api/otel/v1/metrics` | Claude Code's metrics, as OTLP over HTTP with JSON |

Plugins older than 0.21.0 send the first two as `GET`, with the same fields in the address. The server still answers.

## Weeks

For the pages of the web app, and for a person who is signed in. On a route of `/api/app` that takes `days`, `week=2026-12-09` (any day of the week will do) answers for that week, Monday to Sunday, next to the week before. `week=last` is the last one that is over. `month=2026-11` answers for a month in the same way, next to as many days before it. The running week goes from Monday to now and is compared with nothing. A date that is none, one in a week to come and one before the first data leave `days` as it was.

`GET /api/app/weeks` has the last 13 weeks and the running one side by side. `GET /api/app/months` has the last 12 months and the running one, for the bars of a long period: the same fields, with months such as `2026-11` in `weeks`, and without `runs`, `shifts` and `connected`.

```sh
curl -s -b cookies.txt "$URL/api/app/weeks"
```

| Field | Holds |
| --- | --- |
| `weeks` | their Mondays, oldest first. A first week known only in part is left out, and so are the weeks before two thirds of the company were there |
| `part` | for each week, whether more than a tenth of the company was still missing |
| `running` | `true`: the last week is not over |
| `total` | dollars, a figure a week |
| `projects` | the names that `in` counts, from 0 |
| `things` | every project, skill, MCP server, model, routine, person and theme: `w` its figure each week, in `unit` (`usd`, `calls` or `answers`), `in` the same inside each of `projects`, `runs` how often a skill or a routine ran, `byItself` what of a person's cost their routines made |
| `shifts` | what changed to stay: the routines, skills and projects that have cost clearly more, or less, since one `day`, the strongest first |
| `connected` | the computers missing in one of these weeks: `n` how many, `day` when the first of them connected, `cost` what they cost in these weeks. `null` when there is none |

In a large company the smallest things are left out: under $1 in every week (10 calls, 1 answer), inside a project under $5 (50 calls), and only what is also under a thousandth of the company's largest week. `total` and the figures of a whole thing count them.

### What changed to stay

```json
{"kind":"routine","name":"nightly-review","project":"checkout","day":"2026-11-26","now":286.52,"before":94.48,"runs":{"now":24,"before":8,"per":"day"},"rhythm":{"now":"every hour","before":"8 times a day"}}
```

`now` and `before` are dollars a week. A change is named only when the figures leave little doubt:

- **What runs by itself has a rhythm.** Only days on which it ran count: the seven before a day against all since, three at least. Twice as often or half as often is another rhythm. A routine is `stopped` after three days without it, twice as long as it ever paused, and `new` after two weeks without it. `before` is over the two weeks before the day.
- **Anything else has weeks**, and so has a routine that costs more in the rhythm it had: seven whole days at a time, two weeks at least on each side of the day and five in all. Every week since lies above every week before, or below, and the gap is at least three times what the weeks of one side differ. Then `runs` and `rhythm` are `null`, and `day` is the first day of use of what is new (`before` is 0), the last day of use of what has ended (`now` is 0), and else the Monday of the week of the change: its day is not known.
- **It is worth it:** $5 a week, 20% of what the thing cost, and 4% of a week of its project.
- **The same money is told once.** A skill is without what it cost inside a routine told before it. A project has no day of its own when something inside has one.

People, models and MCP servers never have a day.

### What is known

A computer that connects sends its last 30 days, so it is known from then on. Cloud runs are known as long as their person, and a new computer in the place of an old one as long as the old one. A computer that is not known over two periods is no change between them:

- Two periods are compared when two thirds of the later one come from computers known in both. Else `before` is `null`, on every route.
- `GET /api/app/world` tells apart what is new: `connected` as above, and `fresh` and `freshBefore` on the sum and on every thing, the part of `now` and of `before` that comes from those computers.
- They have no part in `shifts` before the day since when they are known.

On a person, `GET /api/app/world` also has `byItself`: what their routines cost `now` and `before`, and the largest of them, `top`.

## Who sees names

`GET /api/app/me` has `names`: `hidden`, `since` when, `alone` (you see your own work alone, as too few others were at work), and `shown`: when names were last shown again, until you have read it, also when they are hidden since. `GET /api/app/world` has `hidden` with the same `alone` while names are hidden.

| Route | Does |
| --- | --- |
| `POST /api/app/names` | `{"hidden":true}` hides them, `false` shows them. The owner only. `paused` says how many campaigns that asked only some people it paused |
| `POST /api/app/names/seen` | the person has read that names show again |

## Who is asked

`GET /api/app/me` has `answers`: `mine` says whether campaigns ask your agents, and the agents of `n` `of` so many people answer, or of `n` at most when `most` is true. While everybody answers, and in a workspace of two, `n` and `of` are `null`. No route says who does not answer.

| Route | Does |
| --- | --- |
| `POST /api/app/my-questions` | `{"on":false}`: from the next task on no campaign asks your agents. `true`: they are asked again. For the person who sends it, nobody else |

A new route has to say in `server/hidden.mjs` what it does then. Until it does, it is refused.

## Raw tables

Settings has each table as a file, for people who are signed in: `/api/app/export/<table>?format=csv`, `json` or `md`. The tables are `answers`, `asks`, `queries`, `members`, `measures`, `usage`, `usage_work` and `usage_tools`. The `md` file explains every column. No token opens these. Where names are hidden, `members` is refused, and the others have no column for the person.

```sh
curl -s -b cookies.txt "$URL/api/app/export/usage?format=csv"
```

```
day,week,person,project,model,input,output,cache_read,cache_write,tokens,cost_usd,cost_from
2026-12-24,2026-W52,Developer,api-gateway,claude-opus-5-5,4000,9000,900000,60000,973000,0.676,estimate
```
