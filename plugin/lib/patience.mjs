// The plugin waits for a server, for git and for another hook of its own, and never for long: it must not hold Claude up.
// How long stands where it waits, and goes through patient(). So does the wait for the app that /claudeql starts.
//
// CLAUDEQL_PATIENCE=20 makes every one of these limits 20 times as long. The tests set it: they look at what the plugin does,
// and on a busy computer a slow answer must not pass for a server that is away. Nobody else needs it: Claude Code itself
// stops a hook after ten seconds (hooks/hooks.json).

/** A limit of so many milliseconds, as long as it is here. It is read each time, so that one test can set its own. */
export const patient = (ms) => Math.round(ms * Math.max(1, Number(process.env.CLAUDEQL_PATIENCE) || 1));
