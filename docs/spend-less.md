# Spend less on Claude Code

How a team finds in twenty minutes what to cut first, with [ClaudeQL](../README.md) or without it. The agent for $1,214 is from a made-up company.

**Begin with these three**

1. **What runs by itself, run less often.** An agent that runs every hour for $1,214 a month costs $51 when it runs once a day. [Find yours](#1-what-runs-by-itself-6-minutes)
2. **Review a pull request once**, not after every push. Eight pushes pay eight reviews. [Where to set it](#2-what-runs-on-every-push-2-minutes)
3. **A new session for a new task**, and Sonnet for the light ones. Anthropic looks there first when an API bill is high. [What to type](#5-the-model-2-minutes)

The order below is the same: first the work nobody would miss, last the model. A cheaper model on work that nobody needs is still waste.

**What a dollar is here.** Claude Code shows costs at API list prices, and so does ClaudeQL. With an API key that is close to your bill. On a plan it is not: read it as size, as what takes the most of your limits. To compare: across companies, Anthropic [counts](https://code.claude.com/docs/en/costs) about $13 for a developer on a day of work, and less than $30 for nine in ten.

## 1. What runs by itself (6 minutes)

A person stops when there is nothing to do. A schedule does not. Three places:

- **Scheduled tasks in the cloud**, called routines until lately. Each one [belongs to one person's account](https://code.claude.com/docs/en/routines#create-a-scheduled-task) and teammates do not see it. So everybody types `/schedule list` in Claude Code.
- **Loops.** [`/usage`](https://code.claude.com/docs/en/costs#plan-usage-breakdown) has a row for each of the heaviest `/loop` tasks of this computer.
- **CI.** In a repository: `git grep -il claude -- .github/workflows`

Write down how often each one runs, and who reads what it writes. How often is most of what it costs. An example: `nightly-review` in [our made-up company](https://claudeql.com/demo), at about $1.69 a run:

| Runs | In 30 days | Costs |
| --- | --- | --- |
| Every hour | 720 | $1,214 |
| Every four hours | 180 | $304 |
| Once a day | 30 | $51 |

Then read its last runs, or let Claude do it: `/schedule why did my nightly review do nothing this morning?`

Three ways to cut it:

- Run it less often.
- Start it [when a pull request opens](https://code.claude.com/docs/en/routines#add-a-github-trigger), not by the clock.
- Begin it with a check: "If nothing was pushed since yesterday, say so and stop."

**In ClaudeQL:** the routines of everybody who is connected, in one list: what each one costs week by week, how often it runs and since when. [Those in the cloud](../plugin/README.md#routines) take one more step. You can also ask the agents: after a run, if there was something to do. ClaudeQL [counts the answers](campaigns.md).

## 2. What runs on every push (2 minutes)

Anthropic's Code Review is [billed apart from your plan](https://code.claude.com/docs/en/code-review-costs). A repository you add starts at **After every push**: a pull request with eight pushes pays eight reviews. **Once after PR creation** pays one. There is no monthly limit until you set one. What each repository costs is at [claude.ai/analytics/code-review](https://claude.ai/analytics/code-review).

ClaudeQL does not see these reviews.

## 3. What is dear, and what fails (5 minutes)

On a plan, everybody types `/usage` and presses `w`: the last seven days of this computer, by skill, subagent, plugin and MCP server. Put the three largest rows of each person into one note. A name that comes up twice is the team's, so changing it helps everybody.

Ask two things of the largest. Does somebody use its result? Does it fail and start again? Mend what fails before you look for something cheaper.

**In ClaudeQL:** each skill, MCP server, project and model for the whole team, week by week, with the runs behind it and the calls that failed.

## 4. What every session carries (4 minutes)

Open a new session in your largest repository and type `/context`. What stands there before your first word goes along with every request, mostly at the lower price of the cache.

- Keep `CLAUDE.md` [under 200 lines](https://code.claude.com/docs/en/costs#move-instructions-from-claude-md-to-skills). What only some tasks need belongs in a skill, which loads when it is used.
- Turn off the MCP servers nobody uses, in `/mcp`.

**In ClaudeQL:** what loads in how many sessions, and which of it was never used.

## 5. The model (2 minutes)

When an API bill is higher than expected, Anthropic [looks for two things first](https://code.claude.com/docs/en/costs#when-a-developer-asks-about-a-limit): long sessions that were never cleared, and Opus left as the default. So: `/clear` between two tasks, Sonnet for light ones, `model: haiku` for simple subagents.

## Write it down (1 minute)

One line for each cut: "nightly-review, $1,214 in 30 days, once a day from now on, Sara does it, we look again on Friday the 8th." On that day ask two things. Did it fall? Did anybody miss it?

## What no tool knows

- **What work is worth.** A dear run that finds one bad bug can be the best money you spent. Ask whoever reads the result.
- **Who wastes.** Costs by person do not say it: whoever starts the team's routines stands at the top.
- **Whether an agent is right about itself.** Its answer is a hint. Read two runs yourself before you stop something.
