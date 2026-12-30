// The command that runs ClaudeQL, in one place: every page, prompt, message and doc says it as it stands here.
// Once the npm package is out, COMMAND becomes 'npx claudeql', and `node scripts/check.mjs --write` puts it into the docs.
export const REPO = 'razi2001/claudeql';
export const COMMAND = `npx -y github:${REPO}`;
/** What the command needs and how long it takes, as the page says it. npm gets the GitHub form with git, and packs it first. */
export const NEEDS = COMMAND.includes('github:')
  ? 'Needs Node 18.17 and git. The first time takes up to half a minute.'
  : 'Needs Node 18.17.';
