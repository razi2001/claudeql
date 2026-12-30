# Campaigns

A campaign is a question to your agents. They answer after a task, and the app counts the answers. In the demo: "Was there anything new to review since your last run?" We asked 30 runs: 26 had nothing new.

It looks only at the tasks it matches, and holds up to 12 pieces:

- a **question** is asked when the agent stops. The agent answers it, not the person.
- a **measure** is counted on every task that matches. The agent notices nothing.

A campaign reaches everyone, or the teams and people you pick. Where [names are hidden](data-and-privacy.md#names-hidden), it reaches everyone. It is a **Draft** until a person turns it on. Then it is **Live**, and collects from the tasks after that, never from past ones. At its goal it stops by itself and is **Done**. Turned off before, it is **Off**.

## A question

```
ASK yes/no "Did you test the migration on a copy?" WHEN files ~ "migrations/**" AND errors >= 1 EVERY 2 TASKS COOLDOWN 4h
```

- `yes/no` gives a rate, and each answer has a one-line reason. `text` gives an answer with a theme, such as `missing-docs`.
- A question is 160 characters at most. An answer is cut at 500, a reason at 240.

## A measure

One of `tokens`, `minutes`, `errors`, `retries`, `tool_calls`, `edits`, `commands` or `interrupts`, with an optional `WHEN`. `retries` is how many times the most repeated command ran. `interrupts` is a yes or a no: the person stopped or refused the agent.

## WHEN

All conditions must match, 6 at most. With none (`WHEN any change`), it matches a task that edited a file, ran a command, used a skill, called an MCP server or was interrupted.

| Condition | Matches when |
| --- | --- |
| `edits >= 1`, `commands >= 1`, `tool_calls >= 10` | the task did at least that much |
| `errors >= 1` | tool calls failed |
| `retries >= 3` | one command ran that often |
| `tokens >= 2M`, `minutes >= 15` | the task was that large. `k` and `M` work |
| `files ~ "migrations/**, *.sql"` | an edited file matches one of the patterns |
| `command ~ "npm test, /playwright\|cypress/"` | a command holds the text, or matches the `/regex/` |
| `skill`, `skill = "deploy"` | a skill was used. `deploy` also matches `team:deploy` |
| `mcp`, `mcp = "linear"` | an MCP server was called |
| `routine`, `routine = "Code Review"` | a routine ran the task |
| `project`, `project = "api-gateway"` | the task was in that project |
| `model`, `model = "opus-5-5"` | that model was used |
| `interrupted` | the person stopped or refused the agent |

`files` and `command` are matched on the developer's machine. Paths and commands never reach the server.

Counts cover one task. Add `IN SESSION` after the conditions to count the whole session so far: `WHEN tokens >= 20M IN SESSION`. Such a question is asked once per session. Questions you want to compare need the same conditions, and `IN SESSION` on all of them or on none: otherwise one gets many answers and another almost none. Under each question, the page of the campaign says when it is asked, condition by condition, how many tasks matched and how often it was asked.

## Pace

Pace is for questions, and per person.

| Part | Does |
| --- | --- |
| `EVERY 3 TASKS` | asks on every third match |
| `CHANCE 25%` | asks one time in four |
| `COOLDOWN 4h`, `2d` | waits that long before it asks the same person again |

A workspace also has two limits, in its settings: 3 questions per task and 20 per person in 24 hours, unless you change them. When more questions are due, some are picked at random.

Asking is not free: the agent reads its context once more to answer. When you turn a campaign on, the app says what a task that was asked cost here in the last 30 days, once five were measured.

## Say no to questions

Anyone can: **Settings**, **Questions to agents**, turn off **Campaigns ask your agents**. From your next task on no campaign asks your agents, on any of your computers and in your cloud routines, whatever version of the plugin they have. What campaigns measure goes on: the agent notices nothing of it.

The others read how many people answer, "3 of 4 people answer", and never who does not. It stands in Settings and beside each campaign that asks. When fewer than two others answer it says "2 or fewer of 4 people answer", and in a workspace of two it says nothing, as the number would say who. [What can still tell](data-and-privacy.md#no-questions)

## Run, task and goal

Several tasks can belong to one run, such as the prompts of a session that ships a ticket. In one run, a question is asked at most once, and a measure gives one figure: counts add up, `retries` and `interrupts` keep the highest.

A **goal** is how much to collect: 20 tasks answered, unless you change it. With questions it counts the runs with an answer, else the runs measured. At its goal a campaign stops by itself. What it found stays, and **Ask 20 more** on its page goes on for 20 more. The person who made it and those who opened it are told once, at the start of a session on a machine with agent access. With no goal it runs until you turn it off.

Before you turn one on, the page says how long it will take and what it will cost: "Until 20 tasks answered, about 2 weeks, about $1". The time comes from the tasks of the last 30 days that it would have asked after, with what one person is asked a day at most. Where every question waits for something, such as a failure, the page says no time. The tasks of people who do not answer are among them, so it can take longer. The cost comes from what asking cost here, or from 5 cents a task while nothing was measured.

## What the answers say

A question has its own time, whatever period the rest of the app shows: from its first answer to today, or to its last answer once it is over. Its chart has a point a week, from Monday to Sunday, once seven days have passed since the first answer. A hollow point is a week with fewer than 10 answers.

"86% yes since 6 Dec, 48% before" is said only when the change is more than chance:

- each side has at least 10 answers, on at least 3 days, and they are at least 10 points apart;
- a gap like this one would come up by chance less than once in 100, on any of the days tried (Fisher's exact test, times the number of days).

"About the same" needs two whole weeks with 10 answers each. Until there is something to compare, the page says what is there: "68% yes, 27 of 40", and up to 12 answers "2 of 3 yes".

Every answer opens the session it was said in. These are the words of the agents, not a measure: the page says so beside them.

## Changing a campaign

- Removing a piece deletes its answers or samples.
- A question that has answers keeps its kind. Add a new question to change from yes/no to text.
- When Claude changes the pieces of a campaign that is Live, it turns Off. A person turns it on again.
- Every campaign downloads as JSON, or as Markdown that an agent can read.
