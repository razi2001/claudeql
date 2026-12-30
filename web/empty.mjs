// What a page says while there is no usage at all yet. One text for every page: home, sessions, context, routines, skills.
import { LOCAL } from './local.mjs';

/**
 * The empty state as HTML, or '' when the workspace has usage and the page speaks for itself.
 * Takes `setup` of GET /api/app/me: connected (my machines, called or not), called (one of them has called), usage (there is some).
 */
export function emptyState({ connected = false, called = false, usage = false } = {}, local = LOCAL) {
  if (usage) return '';
  if (local)
    return '<div class="blank" role="status"><b class="blank-t">Waiting for your first session</b><p class="blank-s">Use Claude Code as always. It shows here by itself.</p></div>';
  if (connected || called)
    return '<div class="blank" role="status"><b class="blank-t">Waiting for your first session</b></div>';
  return '<div class="blank"><b class="blank-t">Connect Claude Code</b><div class="blank-a"><a class="btn primary" href="#/welcome">Connect</a></div></div>';
}
