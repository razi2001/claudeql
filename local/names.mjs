// The names of the local version, in one place: what the command line says, and the command one types to start it.
export const NAME = 'ClaudeQL';
export { COMMAND } from '../plugin/lib/command.mjs';
/** Its command inside Claude Code. */
export const SKILL = '/claudeql';
/** Where a team starts: on ClaudeQL's own server (the tests have another one), or on one's own. */
export const START_URL = process.env.CLAUDEQL_START_URL || 'https://app.claudeql.com/#/welcome';
export const HOST_URL = 'https://github.com/razi2001/claudeql#host-it-yourself';
