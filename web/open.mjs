// Opening a session where it ran: a cloud run on claude.ai, a local one in the Claude desktop app.
// No link opens an existing local session, so a local one copies its id, for claude --resume.
// The server gives the way in only to the person who ran it (mine, open), so another person's session shows nothing here.

const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/** The page of every cloud routine, where one can be run, paused or changed. */
export const ROUTINES_URL = 'https://claude.ai/code/routines';

/**
 * A link or a button that opens one's own session, or nothing.
 * r: { mine, open, session }: open is the claude.ai link of a cloud run. short: an icon alone, for a table.
 */
export function openHtml(r, { short = false, label = null } = {}) {
  if (!r?.mine) return '';
  if (r.open) {
    return `<a class="open-btn" href="${esc(r.open)}" target="_blank" rel="noopener" title="Open this session on claude.ai">${short ? '↗' : `${esc(label ?? 'Open in Claude')} ↗`}</a>`;
  }
  if (!r.session) return '';
  // The id alone, ready to paste after "claude --resume".
  return `<button type="button" class="open-btn" data-copy-session="${esc(r.session)}" title="Copy the session id, for claude --resume"${short ? ' aria-label="Copy session id"' : ''}>${short ? '⧉' : 'Copy session id'}</button>`;
}
