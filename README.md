# ClaudeQL

**See what each Claude Code agent costs your team, and ask it what it did.**

[**Start free with your team**](https://app.claudeql.com) · [Live demo](https://claudeql.com/demo) · [Host it yourself](#host-it-yourself) · [Just you](#just-you)

<p><a href="https://claudeql.com/demo"><picture>
  <source media="(min-width: 1200px) and (prefers-color-scheme: dark)" srcset="docs/images/team-dark.svg">
  <source media="(min-width: 1200px)" srcset="docs/images/team-light.svg">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/team-phone-dark.svg">
  <img src="docs/images/team-phone-light.svg" alt="ClaudeQL, open on a made-up company of four people. Its Claude Code agents cost $4,600 a month. Round that amount stand its six projects, each a dot as large as what it costs: checkout $2,104, mobile-app $1,046, data-pipeline $688, docs-site $392, design-system $214, infra $156. Which agent runs too often? A line leads through checkout to nightly-review, an agent that is part of that amount: $1,214 a month. It runs every hour, 720 runs. Asked as a run ends: any new code? 30 runs were asked, 26 had nothing new. One wrote: Nothing new. I read everything again, to be sure. Once a day instead, it would cost $51 a month, and all together $3,437.">
</picture></a></p>

In this made-up company of heavy users, `nightly-review` should run only at night. It runs every hour. Nobody knew.

Costs are [estimated](docs/how-it-works.md#estimated-or-reported) at Anthropic's list prices.<br>
**On a subscription** you don't pay these dollars. They show which agents use up your limits.

<!-- film -->

## What it does

- **See the cost** of each agent, skill, routine and project. An agent is one job Claude Code does, started by a person or a schedule.
- **Compare weeks**, and find what suddenly got expensive. [How to spend less](docs/spend-less.md)
- **Ask your agents** a question. Your next agents [answer](docs/how-it-works.md#when-a-question-is-asked) when they finish, for about 5 cents each, and can be wrong. Here, 13 of 40 say why they ran no tests:

<p><picture>
  <source media="(min-width: 1200px) and (prefers-color-scheme: dark)" srcset="docs/images/answers-dark.png">
  <source media="(min-width: 1200px)" srcset="docs/images/answers-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/answers-phone-dark.png">
  <img src="docs/images/answers-phone-light.png" alt="The app of the made-up company, with a question to its agents: Did you run the tests before you stopped? 68% yes, 27 of 40. The other 13 said what stopped them. One answer: The suite needs a database and none was running.">
</picture><br><sub>Made-up data</sub></p>

## Cloud, for your team

Free today, no card, nothing to host.

1. [**Sign in**](https://app.claudeql.com) with your work email. You get one code, and need no password.
2. Paste [one line](plugin/README.md#install) into your terminal. Your last 30 days appear.
3. Press **Add people** and send your team the link.

Data: Amsterdam. Sign-in: Clerk (US). Updates: automatic, or [when you say so](docs/data-and-privacy.md#read-this-before-you-trust-it)<br>
Made and run by one developer, [razi2001](https://github.com/razi2001). [What if they stop?](docs/data-and-privacy.md#for-whoever-has-to-approve-it)<br>
Need a data processing contract? [Host it yourself](#host-it-yourself)

## Host it yourself

Nothing goes to us or Clerk. [For a team](docs/run-it-yourself.md#for-your-team-on-a-server) or on your computer:

```sh
git clone https://github.com/razi2001/claudeql
```

```sh
npm start --prefix claudeql
```

Node 22.13, one SQLite file, no npm packages, MIT

## Just you

See what used up your limits. No account, nothing is sent:

```sh
claude plugin install claudeql --marketplace razi2001/claudeql
```

Then type `/claudeql` in a new session. It needs Node 22.13 and Claude Code 2.1.292, or later. [Remove it](docs/mcp-and-skills.md#get-it-update-it-remove-it)

<p><picture>
  <source media="(min-width: 1200px) and (prefers-color-scheme: dark)" srcset="docs/images/just-you-dark.png">
  <source media="(min-width: 1200px)" srcset="docs/images/just-you-light.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/just-you-phone-dark.png">
  <img src="docs/images/just-you-phone-light.png" alt="The page that /claudeql opens, with made-up data: Usage, $344 in 30 days, at API prices, not a bill. A dot for each project, as large as what it cost. checkout cost the most, $178, then mobile-app, $68.57.">
</picture><br><sub>One made-up person</sub></p>

## What your team sees

Your name, cost and projects, when Claude worked for you, and its errors. Your boss sees the same. [More](docs/for-developers.md)

**Connecting sends your last 30 days**, private projects too: [leave a folder out](plugin/README.md#leave-a-folder-out) first. [The team's owner can hide names.](docs/data-and-privacy.md#for-whoever-has-to-approve-it)

**Not sent:** prompts, code, commands, transcripts. [Proof](docs/data-and-privacy.md)<br>
Only an agent's answer can quote them. You can turn questions off.

## Questions

**[Why not ccusage, `/usage` or Grafana?](docs/compared.md)** They count. ClaudeQL also asks.

**Did the price go up?** No, tokens [got cheaper](https://platform.claude.com/docs/en/about-claude/pricing) while the average pay-as-you-go bill went up, by Anthropic's numbers: [$6](https://web.archive.org/web/20250722151930/https://docs.anthropic.com/en/docs/claude-code/costs) a developer a day in July 2025, [$13](https://code.claude.com/docs/en/costs) an active day now.

## Contribute

[Good first issues](.github/CONTRIBUTING.md) · [Where this is going](https://github.com/razi2001/claudeql/issues/14) · [Why QL?](docs/mcp-and-skills.md#the-show-line) · [All docs](docs/README.md)

<sub>Not affiliated with Anthropic. Claude and Claude Code are its trademarks.</sub>
