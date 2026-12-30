# Do you need ClaudeQL beside what you have?

Claude Code and Anthropic already show a lot. Often that is enough. We read each line of this table at its source on 25 December 2026.

| You have | What it tells, and when it is enough |
| --- | --- |
| [`/usage`](https://code.claude.com/docs/en/costs#plan-usage-breakdown) in Claude Code | To you, about this computer: which skills, subagents, plugins and MCP servers used up your plan in 24 hours or 7 days, in percent, and what to change.<br>**Enough when** you work alone and want to know where your limit went |
| [ccusage](https://github.com/ccusage/ccusage) | To you, about this computer: tokens and cost by day, month, session and model, for Claude Code and nearly twenty other tools. For Claude Code also by project.<br>**Enough when** you want one command and no account |
| [Analytics](https://support.claude.com/en/articles/12883420-view-usage-analytics-for-team-and-enterprise-plans) of a Team or Enterprise plan | To the owners: spend per person and model, cost per use of a skill, pull requests. If you pay by seat, the spend is only what comes [on top of the seats](https://code.claude.com/docs/en/costs#claude-for-teams-and-enterprise).<br>**Enough when** you want to see what each person spends, and set a limit |
| [Claude Console](https://code.claude.com/docs/en/analytics#access-analytics-for-api-customers), if you pay by use | To roles such as Owner, Billing and Developer: spend per day and per person. Its Cost page has the real bill.<br>**Enough when** you want the same, or the figure on the invoice |
| [OpenTelemetry](https://code.claude.com/docs/en/monitoring-usage) with Grafana | To whom you let in: cost and tokens by person, model, skill and subagent, almost live, with your own alarms. You run it. Anthropic has [an example](https://github.com/anthropics/claude-code-monitoring-guide).<br>**Enough when** you have Grafana, and somebody who looks after it |
| **ClaudeQL** | To everybody in the team: what each agent cost, on all your computers and [in the cloud](../plugin/README.md#routines), what changed, and what the agents answer when you ask.<br>**Take it when** many agents run, some by themselves, and nobody knows what each one costs |

## You don't need it when

- you work alone, and a total is enough
- you only want to see or limit what each person spends. ClaudeQL limits nothing
- you need the exact bill. ClaudeQL shows [estimates](how-it-works.md#estimated-or-reported) at list prices
- your team works mostly with other tools. ClaudeQL reads Claude Code only

## What it adds

- **One list for the whole team.** `/usage` and ccusage know one computer. A scheduled task in the cloud [belongs to one account](https://code.claude.com/docs/en/routines) and is not shared with the others.
- **What runs by itself, by name.** In [the demo](https://claudeql.com/demo), a made-up company, `nightly-review` runs every hour: 720 runs, $1,214 in 30 days. Before, it was $402.
- **The reason.** You ask the agents. In the demo we asked 30 of these runs: "Was there anything new to review since your last run?" 26 had nothing new.

You can use them together. If your computers send OpenTelemetry already, ClaudeQL leaves that as it is.
