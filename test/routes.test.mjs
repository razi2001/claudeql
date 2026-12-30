// The map of the app: old addresses land where their page lives now, and an address reads into its page and arguments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aliasOf, routeOf, sectionOf, thingHref, exploreHref, SECTIONS, LENSES } from '../web/routes.mjs';

test('every old address lands on its new page, with its filters', () => {
  const moved = {
    '#/today?days=7': '#/home?days=7',
    '#/home?lens=failures&days=7': '#/home?days=7&show=failures',
    '#/home?depth=2': '#/home',
    '#/runs': '#/sessions',
    '#/home?list=1&sort=change': '#/home/usage?list=1&sort=change',
    '#/home?show=people&days=7': '#/home/usage?show=people&days=7',
    '#/home?lens=people': '#/home/usage?show=people',
    '#/home/projects?days=7': '#/home/usage?days=7',
    '#/explore': '#/home/usage',
    '#/explore?days=7': '#/home/usage?days=7',
    '#/explore/projects?days=7': '#/home/usage?list=1&days=7',
    '#/explore/skills': '#/home/skills?list=1',
    '#/explore/servers?days=90': '#/home/servers?list=1&days=90',
    '#/explore/models': '#/home/models?list=1',
    '#/explore/sessions?skill=deploy&days=7': '#/sessions?skill=deploy&days=7',
    '#/explore/routines?person=u_1': '#/routines?person=u_1',
    '#/explore/context': '#/home/context',
    '#/context': '#/home/context',
    '#/context?project=a&days=7': '#/home/project/a/context?days=7',
    '#/explore/people?days=7': '#/team?days=7',
    '#/x/skill/team%3Adeploy?days=90': '#/home/skill/team%3Adeploy?days=90',
    '#/x/project/a%2Fb': '#/home/project/a%2Fb',
    '#/x/server/tracker': '#/home/server/tracker',
    '#/x/model/claude-opus-5-5': '#/home/model/claude-opus-5-5',
    '#/skill/team%3Adeploy?days=90': '#/home/skill/team%3Adeploy?days=90',
    '#/skill': '#/home/skills?list=1',
    '#/bedit/b_1': '#/board/b_1?edit=1',
    '#/bedit/b_1?days=7': '#/board/b_1?edit=1&days=7',
    '#/bnew': '#/vnew',
    '#/bnew?t=skills': '#/vnew/skills',
    '#/bnew?t=blank': '#/vnew?t=blank',
    '#/bnew?ql=SHOW%20cost': '#/vnew?ql=SHOW%20cost',
    '#/people': '#/team',
    '#/ask': '#/campaigns',
    '#/collect?days=7': '#/campaigns?days=7',
    '#/boards': '#/views',
    '#/add': '#/new',
    '#/no-such-page/x?days=7': '#/home',
  };
  assert.equal(aliasOf(''), '#/home');
  assert.equal(aliasOf('#/'), '#/home');
  for (const [from, to] of Object.entries(moved)) {
    assert.equal(aliasOf(from), to, from);
    assert.equal(aliasOf(to), null, `${to} stays`);
  }
  for (const kept of [
    '#/home',
    '#/home?show=failures',
    '#/home?before=1',
    '#/home/usage',
    '#/home/usage?show=people',
    '#/home/campaigns',
    '#/home/campaign/c_1',
    '#/home/team',
    '#/home/team/t_1',
    '#/home/person/u_1',
    '#/home/views',
    '#/home/skill/x/details?in=a',
    '#/home?days=7',
    '#/home/skills',
    '#/home/project/a',
    '#/home/project/a/skills?show=failures',
    '#/sessions?project=a',
    '#/routines',
    '#/home/context',
    '#/home/project/a/context/details',
    '#/campaigns',
    '#/views',
    '#/new',
    '#/run/r1',
    '#/c/c1',
    '#/board/b1',
    '#/team',
    '#/team/t1',
    '#/person/u1',
    '#/settings',
    '#/join/abc',
    '#/vnew',
    '#/add/c1',
    '#/add/new',
    '#/welcome',
  ])
    assert.equal(aliasOf(kept), null, kept);
});

test('an address reads into its page, its decoded arguments and its query; each page has its place', () => {
  const r = routeOf('#/home/skill/team%3Adeploy?days=7');
  assert.deepEqual([r.page, r.args, r.query.get('days')], ['home', ['skill', 'team:deploy'], '7']);
  assert.deepEqual(routeOf('').args, []);
  assert.equal(routeOf('#/').page, 'home');
  assert.equal(routeOf('#/home/skill/%E0%A4%A').args[1], '%E0%A4%A', 'a broken escape is kept as written');
  assert.deepEqual(
    [
      'home',
      'welcome',
      'sessions',
      'run',
      'routines',
      'campaigns',
      'c',
      'i',
      'new',
      'edit',
      'add',
      'views',
      'board',
      'vnew',
      'team',
      'person',
      'settings',
      'nope',
    ].map(sectionOf),
    [
      ...Array(5).fill('home'),
      ...Array(6).fill('campaigns'),
      ...Array(3).fill('views'),
      'team',
      'team',
      'settings',
      null,
    ],
  );
  assert.deepEqual(
    SECTIONS.map(([id, href]) => [id, href]),
    [
      ['home', '#/home'],
      ['views', '#/views'],
      ['campaigns', '#/campaigns'],
      ['team', '#/team'],
      ['settings', '#/settings'],
    ],
    'five places, in the order of the sidebar',
  );
  assert.deepEqual(
    LENSES.map(([id]) => id),
    ['projects', 'skills', 'servers', 'models', 'sessions', 'routines', 'context'],
    'Projects first, then the kinds, then what the hook brings',
  );
  assert.equal(thingHref('skill', 'team:deploy', 7), '#/home/skill/team%3Adeploy?days=7');
  assert.equal(exploreHref('sessions', { project: 'a b', person: '' }), '#/sessions?project=a+b');
  assert.equal(exploreHref('projects', { days: 7 }), '#/home/usage?list=1&days=7');
  assert.equal(exploreHref('skills'), '#/home/skills?list=1');
});
