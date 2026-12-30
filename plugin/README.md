# ClaudeQL plugin for Claude Code

The part of [ClaudeQL](https://app.claudeql.com) that runs on a developer's machine. It sends the usage of Claude Code to your ClaudeQL, and it runs your team's campaigns: after a task that matches, your agent answers a few questions, and the counts of the task go with the answers. You can [turn questions off](../docs/campaigns.md#say-no-to-questions) for yourself.

## Install

ClaudeQL shows one command, on the first page and in Settings, Machines. Run it in a terminal:

```sh
npx -y github:razi2001/claudeql connect app.claudeql.com/c/…
```

Its address works once, for ten minutes. The command needs Node 18.17, and does this:

1. It writes your ClaudeQL and a token of this computer into `~/.claude/settings.json`. Everything else in that file stays. It never shows the token.
2. It points Claude Code's own cost counter at your ClaudeQL. If you have set up telemetry already, it leaves that alone, and cost is estimated from tokens.
3. It sends the counts of your last 30 days.
4. It adds this plugin, which then updates itself.

New sessions of Claude Code can be asked questions; there is nothing to restart. If PowerShell on Windows refuses `npx`, type `npx.cmd` instead.

The first time an agent answers, Claude Code asks you once if it may. To allow the tools that answer and read, without that question, add this to `~/.claude/settings.json`. Saving a board or a campaign still asks.

```json
{
  "permissions": { "allow": ["mcp__plugin_claudeql_claudeql__questions", "mcp__plugin_claudeql_claudeql__answer", "mcp__plugin_claudeql_claudeql__query", "mcp__plugin_claudeql_claudeql__runs", "mcp__plugin_claudeql_claudeql__boards", "mcp__plugin_claudeql_claudeql__campaigns", "mcp__plugin_claudeql_claudeql__followups", "mcp__plugin_claudeql_claudeql__context", "mcp__plugin_claudeql_claudeql__save_routines"] }
}
```

**A build server** that stays is connected the same way, as the user that Claude Code runs under. Its work counts in its project, under the name of the person who made the address. An agent started with `claude -p` is counted and never asked. For a machine that is thrown away after each run there is only the copy for [Claude's own cloud](#routines).

Behind a proxy, set `HTTPS_PROXY` in your environment: the plugin uses it (Node 22.21 or 24, and later).

## Boards, campaigns and questions from Claude

Four skills let you work with your data from a Claude Code session:

- `/claudeql:board` makes or changes a board from a sentence, such as "a board of what each skill costs".
- `/claudeql:campaign` makes or changes a campaign. A campaign Claude makes is a Draft, and one whose questions or measures Claude changes turns Off: a person turns it on, on its page.
- `/claudeql:why` answers a question from the data in the chat, such as "which skill costs the most?". When the data cannot tell, it says so and offers a campaign.
- `/claudeql:review` looks at your usage without a precise question and comes back with three findings and a decision for each.

A campaign has a goal: 20 answers, unless you say another number. There it stops by itself. On a computer with agent access you are told at the start of a session, and "Analyze with Claude" on its page opens Claude Code with the request typed in.

They use eight data tools of the plugin: `query`, `runs`, `boards`, `save_board`, `campaigns`, `save_campaign`, `followups` and `context`. They work from the start. You turn them off for a computer in ClaudeQL's **Settings**, **Machines**: **Claude can use team data**. While it is off, Claude gives you the link. Three more tools are always on: `questions` and `answer`, through which the agent answers your team's questions, and `save_routines`, which lists your cloud routines in ClaudeQL.

## What leaves your machine

- The agent's answers to your team's questions, with a theme.
- Counts of each task: tool calls, errors, edits, commands, prompts, sub-agent tokens, tokens per model, minutes, and the skills and MCP servers used. With them: the session id, the project (its folder name, not its path), the models, and the routine or scheduled task that ran it.
- When a task was asked questions: the tokens that answering took, so your team sees what asking costs.
- Every 10 minutes while you work, after the first task of a session and when it ends, usage per day, hour and project: tokens by model, sessions, active minutes, tool calls, skills, MCP servers (with the names of your claude.ai connectors) and routines. The first send covers the last 30 days.
- What fills the context window before any work: the size of each part, about how long the first prompt was (in tokens, never its text), the names of the MCP servers and skills loaded, and the names of the CLAUDE.md and memory files (their kind and file name, never their folder or text).
- Your routines: the names of this machine's scheduled tasks and, when you set up the cloud, the name, schedule, id, state and last run of each cloud routine, with a fingerprint of its prompt (the prompt itself stays on the machine).
- In a cloud session: the id of the claude.ai session, so ClaudeQL can tell which routine ran it.

File and command patterns of a campaign are matched on the machine: paths and commands stay there. No prompts, code or transcripts are sent. Things that look like secrets or emails are removed from answers first (`lib/core.mjs`).

## Leave a folder out

Everything is counted unless you say otherwise. To leave a folder out, and all that is in it:

```sh
npx -y github:razi2001/claudeql exclude ~/my/project
```

From then on, nothing of the sessions that begin there is sent: no usage, no tasks, no project name, and their agents are asked nothing. `exclude` alone says which folders are left out, and `include ~/my/project` counts one again. [What it does not cover](../docs/data-and-privacy.md#a-folder-left-out).

## What is in here

- `hooks/hooks.json`: three hooks, at session start, when the agent stops and at session end.
- `scripts/hook.mjs`: reads the task's counts and asks the questions that match.
- `scripts/usage.mjs`: sends usage per day, in the background.
- `scripts/connect.mjs`: the commands that connect a computer, take it back, and leave a folder out.
- `scripts/mcp.mjs`: the tools the agent answers and reads your data through.
- `scripts/cloud-copy.mjs`: makes the cloud copy of the plugin (below).
- `scripts/open.mjs`: opens ClaudeQL on your own computer, for `/claudeql`.
- `skills/`: the skills. `/claudeql` starts ClaudeQL on your own computer, for you alone. It reads the history there and sends nothing until you connect a team, so it needs no server and no token.
- `lib/`: the code they share. Every request goes through `call()` in `lib/client.mjs`. Node 18.17 or later, no dependencies; `/claudeql` needs 22.13.

Without `CLAUDEQL_URL` and `CLAUDEQL_TOKEN` the plugin sends nothing.

## Routines

A routine is a scheduled task or a cloud routine. ClaudeQL shows what each one costs: `SHOW cost, runs, minutes BY routine`.

A campaign can watch routines too: `WHEN routine` for every routine, `WHEN routine = "Code Review"` for one.

- **Scheduled tasks of the desktop app** need nothing. They run on your machine, and the plugin reads the task's name from the run.
- **Cloud routines** run on a machine that is thrown away after the run, and cloud sessions do not load the plugins of your computer. Press **Set up in Claude** next to Cloud routines in Settings, Machines: Claude runs `scripts/cloud-copy.mjs`, which makes a private copy of the plugin named `claudeql-cloud` that holds your server and token, saves that copy to your claude.ai account with the SavePlugin tool (it asks you once), then lists your cloud routines in ClaudeQL. Every cloud session then loads the copy. Keep it private: it holds your token.

The cloud environment of a routine must reach your ClaudeQL server: with Network access set to Limited, add its domain to the allowed domains: `api.claudeql.com`, or your own server's.

## Remove it

```sh
npx -y github:razi2001/claudeql disconnect
```

It ends the token of this computer, takes the plugin and what it kept in `~/.claudeql` out, and puts your Claude Code settings back as they were. What was sent stays with your team.

Three things stay. The list of folders you left out, in `~/.claudeql/excluded.json`, so that they stay out if you connect again. The plugin `claudeql-cloud`, if you set up cloud routines: remove it on claude.ai. And ClaudeQL for you alone, in `~/.claudeql/local`, if you used it: delete that folder.

## Licence

MIT. See `LICENSE`.
