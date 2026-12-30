// One person's usage as a place of its own: its crumbs go through the person, and in the tree their projects stand under them, so nothing reads as
// everybody's. Plain functions, no document: tested in test/whose.test.mjs. The words are in web/names.mjs.
import { hrefAt, idOf, pathOf } from './graph-data.mjs';
import { ones } from './names.mjs';
import { KINDS, hrefOf, labelOf } from './world.mjs';

/** The name of the person as the graph has it: "You" where names are hidden. Of somebody who is not here not even the id is said. */
export const nameIn = (g, who) => g.byId.get(idOf.person(who))?.label ?? 'Person';

/** From the company to the person, whose crumb is their page: [{ label, full, href }]. */
function leadOf(g, look) {
  const id = idOf.person(look.who);
  const name = nameIn(g, look.who);
  // Through the team the person stands under, as in the tree.
  const at = g.byId.has(id) ? pathOf(g, id).slice(0, -1) : ['all', 'team'].map((k) => g.byId.get(k)).filter(Boolean);
  return [
    ...at.map((n) => ({ label: n.label, full: n.name, href: hrefAt(n, look) })),
    {
      label: name,
      full: g.byId.get(id)?.name ?? name,
      href: hrefOf({ at: 'thing', kind: 'person', name: look.who, show: 'cost', days: look.days }),
      person: true,
    },
  ];
}
/** The crumbs of a node, each with the lens and the period one looks through; of one person's usage (look.who) they go through the person. */
export function crumbsOf(g, id, look) {
  const path = pathOf(g, id).filter((n) => !n.ghost);
  const own = look.who ? path.filter((n) => n.id !== 'all' && (n.id !== 'usage' || n.id === id)) : path;
  return [
    ...(look.who ? leadOf(g, look) : []),
    ...own.map((n) => ({ label: n.id === 'usage' ? n.name : n.label, full: n.name, href: hrefAt(n, look) })),
  ];
}
/** The path of a view (world.mjs viewOf), whose first two are the company and the usage, through the person it is of. */
export const viewCrumbs = (g, view, look) => (look.who ? [...leadOf(g, look), ...view.path.slice(2)] : view.path);

/**
 * The path of the list of one person's sessions, through the person as everywhere: company / Team / adam / checkout / Skills / write-migration / Sessions.
 * workspace, name: of the company and of the person; who: their id; project, skill, routine: what else the list is narrowed to, or ''.
 */
export function sessionsPath({ workspace, who, name, project = '', skill = '', routine = '', days = null }) {
  const s = { at: 'home', all: false, who, project: project || null, show: 'cost', days };
  const [kind, thing] = routine ? ['routine', routine] : skill && skill !== '-' ? ['skill', skill] : [];
  return [
    { label: workspace, href: hrefOf({ at: 'home', all: true, days }) },
    { label: 'Team', href: hrefOf({ at: 'team', days }) },
    { label: name, href: hrefOf({ at: 'thing', kind: 'person', name: who, days }) },
    ...(project ? [{ label: labelOf('project', project), full: project, href: hrefOf(s, { at: 'project' }) }] : []),
    ...(kind
      ? [
          { label: KINDS[kind].title, href: hrefOf(s, { at: 'kind', kind }) },
          { label: labelOf(kind, thing), full: thing, href: hrefOf(s, { at: 'thing', kind, name: thing }) },
        ]
      : []),
    { label: 'Sessions', alone: `${ones(name)} sessions` },
  ];
}

/** The row of a dot in the tree of one person's usage, and the dot of a row: "usage/checkout" stands at "team/p:<id>/checkout". */
export const rowOf = (id, who) => (who && /^usage(\/|$)/.test(id ?? '') ? idOf.person(who) + id.slice(5) : id);
export const dotOf = (id, who) => {
  const at = who && idOf.person(who);
  return at && (id === at || id?.startsWith(`${at}/`)) ? `usage${id.slice(at.length)}` : id;
};
/**
 * The graph the tree shows while one looks at one person's usage: everybody's, with what this person used under their own row. g: everybody's graph, or null
 * while it is not here; mine: the graph of the person. A row that is theirs has `who`, which its address keeps; the others lead to everybody's.
 */
export function underPerson(g, mine, who) {
  const at = idOf.person(who);
  // Without everybody's figures the usage is one row that opens nothing: never the projects of one person under "Usage".
  const base = g ?? { ...mine, nodes: mine.nodes.filter((n) => !n.id.startsWith('usage/')) };
  const byId = new Map(base.nodes.map((n) => [n.id, n]));
  if (!g) byId.set('usage', { ...byId.get('usage'), label: 'Usage', kids: [] });
  const person = byId.get(at) ?? mine.byId.get(at);
  if (!person) return { ...base, byId, nodes: [...byId.values()], one: null };
  const row = (id) => rowOf(id, who);
  byId.set(at, { ...person, kids: mine.byId.get('usage').kids.map(row) });
  for (const n of mine.nodes)
    if (n.id.startsWith('usage/'))
      byId.set(row(n.id), { ...n, id: row(n.id), parent: row(n.parent), kids: n.kids.map(row), who });
  return { ...base, byId, nodes: [...byId.values()], one: at };
}
