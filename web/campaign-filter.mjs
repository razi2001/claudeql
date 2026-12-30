// Whose answers one looks at, kept for the app: a team, a person, a project.
import { ME, namesHidden } from './api.mjs';

export const FILTER = JSON.parse(localStorage.getItem('cq_filter') ?? localStorage.getItem('ai_filter') ?? '{}');
export const saveFilter = () => localStorage.setItem('cq_filter', JSON.stringify(FILTER));
/** Drops a saved filter whose team, person or project is gone, or hidden, so nothing is filtered by what one cannot see. */
export function pruneFilter() {
  const has = {
    team: (v) => !namesHidden() && ME.teams.some((t) => t.id === v),
    person: (v) => !namesHidden() && ME.people.some((p) => p.id === v),
    project: (v) => (ME.projects ?? []).includes(v),
  };
  const gone = Object.keys(has).filter((k) => FILTER[k] && !has[k](FILTER[k]));
  if (!gone.length) return;
  for (const k of gone) FILTER[k] = undefined;
  saveFilter();
}
