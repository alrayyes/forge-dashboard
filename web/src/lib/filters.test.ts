/// <reference types="bun" />
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  test,
} from 'bun:test';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import {
  activePill,
  ageChoices,
  ageRanges,
  ciBucket,
  effectivePill,
  type FilterableItem,
  failingFilters,
  forgeFilterOffered,
  forgeScope,
  matchesBlocked,
  matchesFilters,
  matchesFrom,
  matchesQuickFilter,
  matchesRefs,
  offerAutoMerge,
  offerBlocked,
  offerDrafts,
  offerFrom,
  offerPills,
  offerRefs,
  optionPool,
  PILL_GROUPS,
  pillCount,
  pillGroupOf,
  pillLabel,
  QUICK_FILTERS,
  refsChoiceLabel,
  refsChoiceShort,
  refsKey,
  type SharedFilterState,
  setPill,
  showBlockedChip,
  staleForgePick,
} from './filters';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

// Which fixed choices a set of items offers (#1427). Pure, so these run without
// a browser; the pages' wiring is in filter-choices-static.spec.ts.
// https://github.com/alrayyes/forge-dashboard/issues/1427

const MINUTE = 60 * 1000;
// The age choices read the clock, so it is fixed rather than real.
const NOW = Date.parse('2026-10-12T12:00:00Z');

beforeAll(() => setSystemTime(new Date(NOW)));
afterAll(() => setSystemTime());

function choiceItem(overrides: Partial<FilterableItem> = {}): FilterableItem {
  const now = new Date(NOW).toISOString();
  return {
    forge: 'github',
    repo: 'a/app',
    title: 'An item',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const minutesOld = (minutes: number) =>
  new Date(NOW - minutes * MINUTE).toISOString();
const offered = (items: FilterableItem[]) =>
  ageChoices(items, 'createdAt').map((c) => c.value);

describe('ageChoices', () => {
  test('a range is offered when an item is exactly its width old, and not one minute past it', () => {
    for (const [minutes, value] of [
      [60, '60'],
      [1440, '1440'],
      [10080, '10080'],
      [43200, '43200'],
    ] as const) {
      expect(
        offered([choiceItem({ createdAt: minutesOld(minutes) })]),
      ).toContain(value);
      expect(
        offered([choiceItem({ createdAt: minutesOld(minutes + 1) })]),
      ).not.toContain(value);
    }
  });

  test('an offered range always matches something under the filter itself', () => {
    const items = [
      choiceItem({ createdAt: minutesOld(30) }),
      choiceItem({ createdAt: minutesOld(2000) }),
    ];

    for (const value of offered(items)) {
      expect(
        items.some((i) =>
          matchesFilters(i, false, { created: value }, undefined),
        ),
      ).toBe(true);
    }
  });

  test('nothing newer than a month offers no range at all', () => {
    expect(
      offered([choiceItem({ createdAt: minutesOld(60 * 24 * 90) })]),
    ).toEqual([]);
  });

  test('an invalid date is never counted in a range', () => {
    expect(offered([choiceItem({ createdAt: 'not a date' })])).toEqual([]);
  });
});

// A range nothing falls in is left out, the picked one excepted (#8494).
describe('ageRanges', () => {
  const values = (items: FilterableItem[], picked = '') =>
    ageRanges(items, 'createdAt', picked).map((c) => c.value);

  test('lists only the ranges something falls in', () => {
    const items = [choiceItem({ createdAt: minutesOld(2000) })];

    expect(values(items)).toEqual(['10080', '43200']);
  });

  test('lists nothing over no items', () => {
    expect(values([])).toEqual([]);
  });

  test('the picked range stays listed, in its place, although nothing falls in it', () => {
    const items = [choiceItem({ createdAt: minutesOld(2000) })];

    expect(values(items, '60')).toEqual(['60', '10080', '43200']);
  });
});

// Which items a filter's own choices come from (#1427). Pure, so these run
// without a browser; the pages' wiring is in filter-options.spec.ts.
// https://github.com/alrayyes/forge-dashboard/issues/1427

function optionItem(overrides: Partial<FilterableItem> = {}): FilterableItem {
  const now = new Date(NOW).toISOString();
  return {
    forge: 'github',
    repo: 'a/app',
    title: 'An item',
    author: 'ryan',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const repos = (items: FilterableItem[]) => items.map((i) => i.repo);

describe('optionPool', () => {
  test('keeps what the other filters let through and drops the rest', () => {
    const items = [
      optionItem({ repo: 'a/one', author: 'ryan' }),
      optionItem({ repo: 'a/two', author: 'claude' }),
    ];

    expect(
      repos(optionPool(items, false, { author: 'github:ryan' }, 'repo')),
    ).toEqual(['a/one']);
  });

  test('leaves the filter being populated out, so a picked value keeps its siblings', () => {
    const items = [
      optionItem({ repo: 'a/one' }),
      optionItem({ repo: 'a/two' }),
    ];

    expect(
      repos(optionPool(items, false, { repo: 'github:a/one' }, 'repo')),
    ).toEqual(['a/one', 'a/two']);
    expect(
      repos(optionPool(items, false, { repo: 'github:a/one' }, 'author')),
    ).toEqual(['a/one']);
  });

  test('drops a housekeeping issue while the page hides it, and keeps it once it does not', () => {
    const items = [
      optionItem({ repo: 'a/real' }),
      optionItem({ repo: 'a/dash', housekeeping: true }),
    ];

    expect(
      repos(optionPool(items, false, {}, '', { hideDependencyDashboard: '1' })),
    ).toEqual(['a/real']);
    expect(
      repos(optionPool(items, false, {}, '', { hideDependencyDashboard: '' })),
    ).toEqual(['a/real', 'a/dash']);
    expect(repos(optionPool(items, false, {}, ''))).toEqual([
      'a/real',
      'a/dash',
    ]);
  });

  test('an empty exclude key applies every filter, which the title suggestions want', () => {
    const items = [
      optionItem({ title: 'Fix a bug' }),
      optionItem({ title: 'Add a feature' }),
    ];

    expect(optionPool(items, false, { title: 'bug' }, '')).toHaveLength(1);
  });
});

// The Blocked chip is dropped when CI is failing (#1561): the failing CI pill
// already says why. https://github.com/alrayyes/forge-dashboard/issues/1561
describe('showBlockedChip', () => {
  test('shows for a blocked pull request whose CI passed or has none', () => {
    expect(showBlockedChip('blocked', 'success')).toBe(true);
    expect(showBlockedChip('blocked', 'none')).toBe(true);
    expect(showBlockedChip('blocked', undefined)).toBe(true);
  });

  test('is hidden while CI is failing or still running', () => {
    expect(showBlockedChip('blocked', 'failure')).toBe(false);
    expect(showBlockedChip('blocked', 'pending')).toBe(false);
  });

  test('is never shown for another merge status', () => {
    expect(showBlockedChip('mergeable', 'success')).toBe(false);
    expect(showBlockedChip('conflicting', 'failure')).toBe(false);
    expect(showBlockedChip(undefined, 'success')).toBe(false);
  });
});

// Ready to Merge and Needs Review list what the server says they are (#807):
// the page holds no copy of the definitions. Each item below states the flag
// in a way that disagrees with what its raw fields would have said.
// https://github.com/alrayyes/forge-dashboard/issues/807
describe('matchesQuickFilter follows the server flags', () => {
  const rawReady = choiceItem({
    ci: 'success',
    mergeStatus: 'mergeable',
    readyToMerge: false,
  });
  const rawFailing = choiceItem({
    ci: 'failure',
    mergeStatus: 'blocked',
    draft: true,
    readyToMerge: true,
  });
  const serverReview = choiceItem({
    review: { decision: 'approved', requestedReviewers: 0 },
    needsReview: true,
  });
  const rawReview = choiceItem({
    review: { decision: 'review_required', requestedReviewers: 1 },
    needsReview: false,
  });

  test('ready keeps the items the server marks readyToMerge, whatever the raw fields say', () => {
    expect(matchesQuickFilter(rawFailing, 'ready')).toBe(true);
    expect(matchesQuickFilter(rawReady, 'ready')).toBe(false);
  });

  test('needs-review keeps the items the server marks needsReview, whatever the raw fields say', () => {
    expect(matchesQuickFilter(serverReview, 'needs-review')).toBe(true);
    expect(matchesQuickFilter(rawReview, 'needs-review')).toBe(false);
  });

  test('an item the server did not flag is in neither', () => {
    const bare = choiceItem();
    expect(matchesQuickFilter(bare, 'ready')).toBe(false);
    expect(matchesQuickFilter(bare, 'needs-review')).toBe(false);
  });

  test('review-requested keeps the items the server says ask me, on either forge', () => {
    const github = choiceItem({ reviewRequestedFromMe: true });
    const forgejo = choiceItem({
      forge: 'forgejo',
      repo: 'ryan/infra',
      reviewRequestedFromMe: true,
    });
    expect(matchesQuickFilter(github, 'review-requested')).toBe(true);
    expect(matchesQuickFilter(forgejo, 'review-requested')).toBe(true);
    expect(
      matchesQuickFilter(
        choiceItem({ reviewRequestedFromMe: false }),
        'review-requested',
      ),
    ).toBe(false);
    expect(matchesQuickFilter(choiceItem(), 'review-requested')).toBe(false);
  });
});

// Failing CI lists what the server says is failing (#1946): a pull request
// whose only trouble is a workflow held for approval reads ci "failure" but is
// not failing, the same rule as the menu pill. A server that predates the flag
// leaves it off, and the raw ci answers.
describe('the failing filters follow failingCi', () => {
  const held = choiceItem({ ci: 'failure', failingCi: false });
  const broken = choiceItem({ ci: 'failure', failingCi: true });
  const oldServer = choiceItem({ ci: 'failure' });

  test('the Failing CI quick filter leaves a held pull request out', () => {
    expect(matchesQuickFilter(held, 'failing')).toBe(false);
    expect(matchesQuickFilter(broken, 'failing')).toBe(true);
    expect(matchesQuickFilter(oldServer, 'failing')).toBe(true);
  });

  // #6197: Running means what the Insights chart counts as running.
  test('the Running filter lists a held pull request', () => {
    expect(matchesQuickFilter(held, 'running')).toBe(true);
    expect(matchesQuickFilter(broken, 'running')).toBe(false);
  });

  test('a draft is filtered by its CI like any other row', () => {
    const draft = (ci: string) => choiceItem({ ci, draft: true });
    expect(matchesQuickFilter(draft('failure'), 'failing')).toBe(true);
    expect(matchesQuickFilter(draft('success'), 'failing')).toBe(false);
  });

  test('counts file a held pull request under running, not failing', () => {
    expect(ciBucket(held)).toBe('pending');
    expect(ciBucket(broken)).toBe('failure');
    expect(ciBucket(oldServer)).toBe('failure');
    expect(ciBucket(choiceItem({ ci: 'success' }))).toBe('success');
  });
});

// The No checks pill lists what has no CI (2084). It was the one state the old
// CI status pulldown had and the pills lacked.
describe('the No checks quick filter', () => {
  test('is a quick filter', () => {
    expect(QUICK_FILTERS).toContain('no-checks');
  });

  test('matches a pull request with no CI and nothing else', () => {
    expect(matchesQuickFilter(choiceItem({ ci: 'none' }), 'no-checks')).toBe(
      true,
    );
    for (const ci of ['success', 'failure', 'pending', undefined])
      expect(matchesQuickFilter(choiceItem({ ci }), 'no-checks')).toBe(false);
  });

  test('is dimmed unless a pull request has no checks, or is picked', () => {
    const noChecks = fakeChoice({ pill: 'no-checks' });
    const offered = (pool: FilterableItem[], active: string) => {
      offerPills(
        [noChecks as unknown as HTMLElement],
        pools([], pool),
        actives(active),
      );
      return !dimmed(noChecks);
    };
    expect(
      offered([choiceItem({ ci: 'none' }), choiceItem({ ci: 'success' })], ''),
    ).toBe(true);
    expect(offered([choiceItem({ ci: 'success' })], '')).toBe(false);
    expect(offered([choiceItem({ ci: 'success' })], 'no-checks')).toBe(true);
  });

  test('the old CI status key no longer filters', () => {
    expect(
      matchesFilters(
        choiceItem({ ci: 'success' }),
        true,
        {},
        { status: 'failure' },
      ),
    ).toBe(true);
  });
});

// The Cancelled pill lists the pull requests whose row reads Cancelled, which
// is the server's own `ci: cancelled` (#4331).
describe('the Cancelled quick filter', () => {
  test('is a quick filter in the CI group, between Passing and No checks', () => {
    expect(QUICK_FILTERS).toContain('cancelled');
    expect(pillGroupOf('cancelled')).toBe('ci');
    expect(pillLabel('cancelled')).toBe('Cancelled');
    expect([...PILL_GROUPS.ci]).toEqual([
      'failing',
      'running',
      'queued',
      'passing',
      'cancelled',
      'no-checks',
    ]);
  });

  test('matches a cancelled pull request and nothing else', () => {
    expect(
      matchesQuickFilter(choiceItem({ ci: 'cancelled' }), 'cancelled'),
    ).toBe(true);
    for (const ci of ['success', 'failure', 'pending', 'none', undefined])
      expect(matchesQuickFilter(choiceItem({ ci }), 'cancelled')).toBe(false);
  });

  test('matches a draft whose CI was cancelled', () => {
    expect(
      matchesQuickFilter(
        choiceItem({ ci: 'cancelled', draft: true }),
        'cancelled',
      ),
    ).toBe(true);
  });

  test('a cancelled pull request is in no other CI pill', () => {
    const item = choiceItem({ ci: 'cancelled' });
    for (const pill of ['failing', 'running', 'passing', 'no-checks'])
      expect(matchesQuickFilter(item, pill)).toBe(false);
  });

  test('is dimmed unless a pull request is cancelled, or is picked', () => {
    const button = fakeChoice({ pill: 'cancelled' });
    const offered = (pool: FilterableItem[], active: string) => {
      offerPills(
        [button as unknown as HTMLElement],
        pools([], pool),
        actives(active),
      );
      return !dimmed(button);
    };
    expect(
      offered(
        [choiceItem({ ci: 'cancelled' }), choiceItem({ ci: 'success' })],
        '',
      ),
    ).toBe(true);
    expect(offered([choiceItem({ ci: 'success' })], '')).toBe(false);
    expect(offered([choiceItem({ ci: 'success' })], 'cancelled')).toBe(true);
  });

  test('combines with a pill of another group, as the others do', () => {
    const pick = { ci: 'cancelled', merge: 'conflicting' };
    const both = choiceItem({ ci: 'cancelled', mergeStatus: 'conflicting' });
    const onlyCancelled = choiceItem({ ci: 'cancelled' });
    expect(matchesFilters(both, true, {}, pick)).toBe(true);
    expect(matchesFilters(onlyCancelled, true, {}, pick)).toBe(false);
  });
});

// Each group counts its own pool: forge takes `forgePool`, every other group
// `pool`. `active` is the pick of the one group a test is about.
const pools = (forgePool: FilterableItem[], pool: FilterableItem[]) => ({
  forge: forgePool,
  ci: pool,
  merge: pool,
  review: pool,
});
const actives = (pick: string) => ({
  forge: pillGroupOf(pick) === 'forge' ? pick : 'all',
  ci: pillGroupOf(pick) === 'ci' ? pick : 'all',
  merge: pillGroupOf(pick) === 'merge' ? pick : 'all',
  review: pillGroupOf(pick) === 'review' ? pick : 'all',
});

// The number on a pill can come from a narrower pool than the one that
// decides whether the pill is offered (#4611): the forge pills are offered over
// a scope that ignores the author pick, but count what the list would show.
describe('offerPills counts', () => {
  const gh = choiceItem({ forge: 'github', ci: 'success' });
  const fj = choiceItem({ forge: 'forgejo', ci: 'success' });
  function pillWithCount(pill: string) {
    const count = { textContent: '' };
    const button = {
      ...fakeChoice({ pill }),
      parentElement: { hidden: false, dataset: {} },
      querySelector: () => count,
    };
    return { button: button as unknown as HTMLElement, count };
  }

  test('writes the count from the counts pool while enabling reads the pool', () => {
    const all = pillWithCount('all');
    const github = pillWithCount('github');
    offerPills(
      [all.button, github.button],
      pools([gh, fj, gh], []),
      actives('all'),
      pools([gh], []),
    );
    expect(all.count.textContent).toBe('1');
    expect(github.count.textContent).toBe('1');
    expect((github.button as HTMLButtonElement).disabled).toBe(false);
  });
});

// A choice stand-in that keeps the attributes offers.ts writes.
function fakeChoice(dataset: Record<string, string> = {}) {
  const attrs: Record<string, string> = {};
  return {
    dataset,
    disabled: false,
    title: '',
    attrs,
    setAttribute: (name: string, value: string) => {
      attrs[name] = value;
    },
    removeAttribute: (name: string) => {
      delete attrs[name];
    },
    getAttribute: (name: string) => attrs[name] ?? null,
    closest: () => null,
  };
}
type FakeChoice = ReturnType<typeof fakeChoice>;
// A dimmed choice is still pressable; a locked one (aria-disabled) takes focus
// but no press (#7363, #7341).
const dimmed = (c: FakeChoice) => c.dataset.noMatch === 'true';
const locked = (c: FakeChoice) => c.attrs['aria-disabled'] === 'true';
const describedBy = (c: FakeChoice) => c.attrs['aria-describedby'];

// Every pill is always drawn (#6171): one that matches nothing is dimmed and
// says why, the picked one is not, and only the server's configuration hides a
// group. A CI, Merge or Review pill stays pressable (#7363); a Forge pill takes
// focus but no press (#7341).
describe('offerPills draws every pill', () => {
  function fakePills(names: string[]) {
    const group = {
      hidden: true,
      dataset: {} as Record<string, string>,
    };
    const pills = names.map((pill) => ({
      ...fakeChoice({ pill }),
      parentElement: group,
    }));
    return { group, pills: pills as unknown as HTMLElement[], raw: pills };
  }
  const gh = choiceItem({ forge: 'github', ci: 'success' });
  const fj = choiceItem({ forge: 'forgejo', ci: 'success' });
  const running = choiceItem({ ci: 'pending' });

  test('dims a pill that matches nothing, says why, and leaves it pressable', () => {
    const { pills, raw, group } = fakePills(['all', 'running']);
    offerPills(pills, pools([], [gh]), actives('all'));
    expect(raw.map(dimmed)).toEqual([false, true]);
    expect(raw.map((p) => p.disabled || locked(p))).toEqual([false, false]);
    expect(raw[1].title).toBe('Nothing matches with the other filters');
    expect(describedBy(raw[1])).toBe('filter-no-match-reason');
    expect(group.hidden).toBe(false);

    offerPills(pills, pools([], [gh, running]), actives('all'));
    expect(dimmed(raw[1])).toBe(false);
    expect(describedBy(raw[1])).toBeUndefined();
    expect(raw[1].title).toBe('');
  });

  test('locks a Forge pill that matches nothing, focusable but not pressable', () => {
    const { pills, raw } = fakePills(['all', 'github', 'forgejo']);
    offerPills(pills, pools([fj, fj], [fj, fj]), actives('all'));
    expect(raw.map(locked)).toEqual([false, true, false]);
    expect(raw.map((p) => p.disabled)).toEqual([false, false, false]);
    expect(dimmed(raw[1])).toBe(true);
    expect(raw[1].title).toBe('Nothing matches with the other filters');
    expect(describedBy(raw[1])).toBe('filter-no-match-reason');

    offerPills(pills, pools([fj, gh], [fj, gh]), actives('all'));
    expect(locked(raw[1])).toBe(false);
    expect(dimmed(raw[1])).toBe(false);
    expect(describedBy(raw[1])).toBeUndefined();
  });

  test('keeps a pill that matches every item enabled', () => {
    const { pills, raw } = fakePills(['all', 'running']);
    offerPills(pills, pools([], [running, running]), actives('all'));
    expect(dimmed(raw[1])).toBe(false);
  });

  test('keeps the picked pill enabled when it matches nothing', () => {
    const { pills, raw } = fakePills(['all', 'running']);
    offerPills(pills, pools([], [gh]), actives('running'));
    expect(dimmed(raw[1])).toBe(false);
  });

  test('keeps the picked Forge pill unlocked when it matches nothing', () => {
    const { pills, raw } = fakePills(['all', 'github', 'forgejo']);
    offerPills(pills, pools([fj, fj], [fj, fj]), actives('github'));
    expect(locked(raw[1])).toBe(false);
    expect(dimmed(raw[1])).toBe(false);
  });

  test('keeps a group and its All when the pool is empty', () => {
    const { pills, raw, group } = fakePills(['all', 'running']);
    offerPills(pills, pools([], []), actives('all'));
    expect(raw.map(dimmed)).toEqual([false, true]);
    expect(group.hidden).toBe(false);
  });

  test('draws the Forge group for two forges, whatever the rows are on', () => {
    const { pills, raw, group } = fakePills(['all', 'github', 'forgejo']);
    offerPills(pills, pools([fj, fj], [fj, fj]), actives('all'));
    expect(raw.map(locked)).toEqual([false, true, false]);
    expect(group.hidden).toBe(false);
  });

  test('hides the Forge group when one forge is configured', () => {
    const { pills, group } = fakePills(['all', 'github']);
    offerPills(pills, pools([gh], [gh]), actives('all'));
    expect(group.hidden).toBe(true);
  });

  test("counts an All pill from the pool of the group it's in", () => {
    const count = { textContent: '' };
    const holder = { hidden: false, dataset: {}, getAttribute: () => 'ci' };
    const all = {
      ...fakeChoice({ pill: 'all' }),
      hidden: false,
      closest: (selector: string) =>
        selector === '[data-group]' ? holder : null,
      querySelector: () => count,
    };
    offerPills(
      [all as unknown as HTMLElement],
      pools([gh], [running, running]),
      actives('all'),
    );
    expect(count.textContent).toBe('2');
  });
});

// The issues page ignores the pull-request-only groups, so only the forge pick
// is in effect there (#3669, #3734).
describe('activePill and effectivePill', () => {
  const state = (
    shared: string,
    pr: Record<string, string>,
  ): SharedFilterState =>
    ({
      shared: { forge: shared },
      pr,
      issue: {},
      view: {},
    }) as SharedFilterState;

  test('each group reports its own pick, so a forge and a CI pick coexist', () => {
    const s = state('github', { ci: 'failing', review: 'ready' });
    expect(activePill(s, 'forge')).toBe('github');
    expect(activePill(s, 'ci')).toBe('failing');
    expect(activePill(s, 'merge')).toBe('all');
    expect(activePill(s, 'review')).toBe('ready');
  });

  test('a saved value the group does not offer reads as All', () => {
    expect(activePill(state('', { ci: 'bots', merge: 'failing' }), 'ci')).toBe(
      'all',
    );
    expect(activePill(state('', { merge: 'failing' }), 'merge')).toBe('all');
  });

  test('setPill changes one group and leaves the others', () => {
    const s = state('github', { ci: 'failing' });
    setPill(s, 'merge', 'conflicting');
    expect(s.shared.forge).toBe('github');
    expect(s.pr.ci).toBe('failing');
    expect(s.pr.merge).toBe('conflicting');
    setPill(s, 'ci', 'all');
    expect(s.pr.ci).toBe('');
    expect(s.pr.merge).toBe('conflicting');
    setPill(s, 'forge', 'forgejo');
    expect(s.shared.forge).toBe('forgejo');
  });

  test('setPill ignores a pill that is not in the group', () => {
    const s = state('', { ci: 'failing' });
    setPill(s, 'ci', 'conflicting');
    expect(s.pr.ci).toBe('');
  });

  test('on the issues page only the forge group is in effect', () => {
    const s = state('github', { ci: 'failing' });
    expect(effectivePill(s, 'forge', true)).toBe('github');
    expect(effectivePill(s, 'ci', true)).toBe('all');
    expect(effectivePill(s, 'ci', false)).toBe('failing');
  });

  test('the groups partition the quick filters', () => {
    const all = [
      ...PILL_GROUPS.ci,
      ...PILL_GROUPS.merge,
      ...PILL_GROUPS.review,
    ];
    expect([...all].sort()).toEqual([...QUICK_FILTERS].sort());
    expect(pillGroupOf('failing')).toBe('ci');
    expect(pillGroupOf('out-of-date')).toBe('merge');
    expect(pillGroupOf('ready')).toBe('review');
    expect(pillGroupOf('github')).toBe('forge');
  });

  test('the filters AND across groups', () => {
    const items = [
      choiceItem({ forge: 'github', ci: 'failure', failingCi: true }),
      choiceItem({ forge: 'forgejo', ci: 'failure', failingCi: true }),
      choiceItem({ forge: 'github', ci: 'success' }),
    ];
    const kept = items.filter((i) =>
      matchesFilters(i, true, { forge: 'github' }, { ci: 'failing' }),
    );
    expect(kept).toEqual([items[0]]);
    expect(
      failingFilters(items[1], true, { forge: 'github' }, { ci: 'failing' }),
    ).toEqual(['forge']);
    expect(failingFilters(items[2], true, {}, { ci: 'failing' })).toEqual([
      'ci',
    ]);
  });

  test('every group is named when its pick fails, and only then', () => {
    const item = choiceItem({ ci: 'success', mergeStatus: 'blocked' });
    expect(failingFilters(item, true, {}, { merge: 'conflicting' })).toEqual([
      'merge',
    ]);
    expect(
      failingFilters(item, true, {}, { review: 'review-requested' }),
    ).toEqual(['review']);
    expect(
      failingFilters(
        item,
        true,
        { forge: 'forgejo' },
        { ci: 'failing', merge: 'conflicting', review: 'review-requested' },
      ),
    ).toEqual(['forge', 'ci', 'merge', 'review']);
    expect(failingFilters(item, true, {}, { ci: 'passing' })).toEqual([]);
  });
});

// The Out of date pill lists what the server flags as out of date: it holds no
// rule of its own, so the one in internal/dashboard/quick_filters.go cannot
// drift (#4993).
describe('the Out of date quick filter', () => {
  test('is a quick filter', () => {
    expect(QUICK_FILTERS).toContain('out-of-date');
  });

  test('matches what the server flags and nothing else', () => {
    expect(
      matchesQuickFilter(choiceItem({ outOfDate: true }), 'out-of-date'),
    ).toBe(true);
    expect(
      matchesQuickFilter(
        choiceItem({ outOfDate: true, draft: true }),
        'out-of-date',
      ),
    ).toBe(true);
    expect(
      matchesQuickFilter(choiceItem({ outOfDate: false }), 'out-of-date'),
    ).toBe(false);
    expect(matchesQuickFilter(choiceItem(), 'out-of-date')).toBe(false);
  });

  test('does not re-derive the answer from other fields', () => {
    const behindButUnflagged = { ...choiceItem(), behind: true, empty: false };
    expect(matchesQuickFilter(behindButUnflagged, 'out-of-date')).toBe(false);
  });
});

// The behind chip lists what the server says is behind: it holds no rule of its
// own, so the one in internal/api/nav_counts.go cannot drift (#4990).
describe('the behind-base quick filter', () => {
  test('is a merge pill labelled for the chip', () => {
    expect(QUICK_FILTERS).toContain('behind-base');
    expect(pillGroupOf('behind-base')).toBe('merge');
    expect(pillLabel('behind-base')).toBe('Behind the base branch');
  });

  test('matches what the server flags and nothing else', () => {
    expect(
      matchesQuickFilter(choiceItem({ greenBehindBase: true }), 'behind-base'),
    ).toBe(true);
    expect(
      matchesQuickFilter(choiceItem({ greenBehindBase: false }), 'behind-base'),
    ).toBe(false);
    expect(matchesQuickFilter(choiceItem(), 'behind-base')).toBe(false);
  });

  test('does not re-derive the answer from other fields', () => {
    const behindButUnflagged = {
      ...choiceItem({ kind: 'dependency', ci: 'success' }),
      behind: true,
    };
    expect(matchesQuickFilter(behindButUnflagged, 'behind-base')).toBe(false);
  });
});

// The title box on the Issues, Pull requests and Bot PRs pages also takes a number. Pure, so it runs
// without a browser; the page wiring is in issues-number-filter.spec.ts.
// https://github.com/alrayyes/forge-dashboard/issues/2155
describe('the title box and ticket numbers', () => {
  const issue = (number: number, title = 'Something') =>
    choiceItem({ number, title });
  const hits = (item: FilterableItem, term: string, isPR = false) =>
    matchesFilters(item, isPR, { title: term }, undefined);

  test('a number with or without # matches numbers that start with it', () => {
    for (const term of ['1884', '#1884', '18', '#18']) {
      expect(hits(issue(1884), term)).toBe(true);
    }
    expect(hits(issue(188), '1884')).toBe(false);
    expect(hits(issue(2188), '188')).toBe(false);
  });

  test('a # term matches the number, or a title that holds it as typed', () => {
    expect(hits(issue(7, 'Roadmap for 2024'), '#2024')).toBe(false);
    expect(hits(issue(2024), '#2024')).toBe(true);
    expect(hits(issue(7, 'Revert #1884'), '#1884')).toBe(true);
    expect(hits(issue(1884), ' #1884 ')).toBe(true);
  });

  test('a bare number still matches a title that holds it', () => {
    expect(hits(issue(7, 'Roadmap for 2024'), '2024')).toBe(true);
  });

  test('a text term matches the title as before', () => {
    expect(hits(issue(1, 'Dark mode'), 'dark')).toBe(true);
    expect(hits(issue(1, 'Dark mode'), 'light')).toBe(false);
  });

  test('a pull request matches numbers the way an issue does', () => {
    for (const term of ['1884', '#1884', '18', '#18']) {
      expect(hits(issue(1884), term, true)).toBe(true);
    }
    expect(hits(issue(188), '1884', true)).toBe(false);
    expect(hits(issue(2188), '188', true)).toBe(false);
    expect(hits(issue(7, 'Roadmap for 2024'), '#2024', true)).toBe(false);
    expect(hits(issue(1, 'Fix 1884'), '1884', true)).toBe(true);
    expect(hits(issue(1, 'Dark mode'), 'dark', true)).toBe(true);
  });
});

// The refs filter: pull requests that reference or close an issue, issues a
// pull request references or closes (a close is the strong form of a ref, #3655).
// The wiring is in dashboard-refs-filter.component.ts and
// refs-issues-filter.spec.ts.
describe('refsChoiceLabel', () => {
  test('words each choice as its button reads, per page', () => {
    expect(refsChoiceLabel(true, 'yes')).toBe('References an issue');
    expect(refsChoiceLabel(true, 'no')).toBe('References no issue');
    expect(refsChoiceLabel(false, 'yes')).toBe(
      'Has a referencing pull request',
    );
    expect(refsChoiceLabel(false, 'no')).toBe('No referencing pull request');
  });
});

describe('matchesRefs', () => {
  const link = { repo: 'a/b', number: 1 };
  const refs = choiceItem({ refsIssues: [link] });
  const none = choiceItem({});
  const empty = choiceItem({ refsIssues: [] });
  const referenced = choiceItem({ referencedByPullRequests: [link] });

  test('a pull request is matched on its refsIssues or its closesIssues', () => {
    expect(matchesRefs(refs, true, 'yes')).toBe(true);
    expect(matchesRefs(none, true, 'yes')).toBe(false);
    expect(matchesRefs(none, true, 'no')).toBe(true);
    expect(matchesRefs(empty, true, 'no')).toBe(true);
    expect(matchesRefs(refs, true, 'no')).toBe(false);
    const closer = choiceItem({ closesIssues: [link] });
    expect(matchesRefs(closer, true, 'yes')).toBe(true);
    expect(matchesRefs(closer, true, 'no')).toBe(false);
  });

  test('an issue is matched on its referencing or closing pull requests', () => {
    expect(matchesRefs(referenced, false, 'yes')).toBe(true);
    expect(matchesRefs(none, false, 'yes')).toBe(false);
    expect(matchesRefs(none, false, 'no')).toBe(true);
    const closed = choiceItem({ linkedPullRequests: [link] });
    expect(matchesRefs(closed, false, 'yes')).toBe(true);
    expect(matchesRefs(closed, false, 'no')).toBe(false);
  });

  test('no pick, or one it does not know, keeps everything', () => {
    expect(matchesRefs(none, true, undefined)).toBe(true);
    expect(matchesRefs(none, true, 'bogus')).toBe(true);
  });

  test('each page stores it under its own key', () => {
    expect(refsKey(true)).toBe('refs');
    expect(refsKey(false)).toBe('refBy');
  });

  test('failingFilters names the key; the old closing keys are not filters', () => {
    expect(failingFilters(none, true, {}, { refs: 'yes' })).toEqual(['refs']);
    expect(failingFilters(none, false, {}, { refBy: 'yes' })).toEqual([
      'refBy',
    ]);
    expect(failingFilters(refs, true, {}, { refs: 'yes' })).toEqual([]);
    expect(failingFilters(none, true, {}, { closes: 'yes' } as never)).toEqual(
      [],
    );
    expect(
      failingFilters(none, false, {}, { closedBy: 'yes' } as never),
    ).toEqual([]);
  });
});

// A segmented filter always draws both choices (#6171): one that nothing in
// the pool backs is disabled and says why, unless it is the pick. The wiring is
// in dashboard-refs-filter.component.ts, auto-merge-filter.spec.ts and
// segment-single-choice.component.ts.
type FakeButton = FakeChoice;
function fakeSegment(attr: string, names: string[]) {
  const counts: Record<string, { textContent: string }> = Object.fromEntries(
    names.map((name) => [name, { textContent: '' }]),
  );
  const buttons: Record<string, FakeButton> = Object.fromEntries(
    names.map((name) => [
      name,
      // Any has no count pill.
      Object.assign(fakeChoice(), {
        querySelector: () => (name === 'any' ? null : counts[name]),
      }),
    ]),
  );
  const group = {
    hidden: true,
    dataset: {} as Record<string, string>,
    querySelector: (selector: string) => {
      const value = new RegExp(`\\[data-${attr}="([\\w-]+)"\\]`).exec(
        selector,
      )?.[1];
      return value ? (buttons[value] ?? null) : null;
    },
  };
  const shown = () => names.map((name) => counts[name].textContent);
  return {
    group: group as unknown as HTMLElement,
    buttons,
    state: group,
    shown,
  };
}

type Offer = (
  groups: HTMLElement[],
  pool: FilterableItem[],
  isPR: boolean,
  picked: string,
) => void;

const refsCases = [true, false].map((isPR) => ({
  name: `offerRefs, ${isPR ? 'pull requests' : 'issues'}`,
  attr: 'ref',
  names: ['yes', 'no'] as [string, string],
  isPR,
  offer: offerRefs as Offer,
  first: choiceItem(
    isPR
      ? { refsIssues: [{ repo: 'a/b', number: 1 }] }
      : { referencedByPullRequests: [{ repo: 'a/b', number: 1 }] },
  ),
  second: choiceItem({}),
}));
const autoMergeCase = {
  name: 'offerAutoMerge',
  attr: 'am',
  names: ['on', 'off'] as [string, string],
  isPR: true,
  offer: ((groups, pool, _isPR, picked) =>
    offerAutoMerge(groups, pool, picked)) as Offer,
  first: choiceItem({ autoMergeEnabled: true }),
  second: choiceItem({ autoMergeEnabled: false }),
};

describe.each([...refsCases, autoMergeCase])(
  '$name',
  ({ attr, names, isPR, offer, first, second }) => {
    const [a, b] = names;

    test.each([
      ['both kinds', [first, second], '', [false, false]],
      ['only the first', [first], '', [false, true]],
      ['only the second', [second], '', [true, false]],
      ['no items', [], '', [true, true]],
      ['the pick backed by nothing', [second], a, [false, false]],
      ['the pick over an empty pool', [], a, [false, true]],
    ])('draws both choices with %s', (_name, pool, picked, none) => {
      const { group, buttons, state } = fakeSegment(attr, names);
      offer([group], pool, isPR, picked);
      expect([dimmed(buttons[a]), dimmed(buttons[b])]).toEqual(none);
      // Dimmed, not disabled: the choice can still be pressed (#7363).
      expect(
        [buttons[a], buttons[b]].map((c) => c.disabled || locked(c)),
      ).toEqual([false, false]);
      expect(buttons[a].title !== '').toBe(none[0] as boolean);
      expect(describedBy(buttons[a]) !== undefined).toBe(none[0] as boolean);
      expect(state.hidden).toBe(false);
    });
  },
);

test('a choice gets its own title back once something backs it', () => {
  const { group, buttons } = fakeSegment('am', ['on', 'off']);
  buttons.on.title = 'Auto-merge on';
  offerAutoMerge([group], [], '');
  expect(buttons.on.title).toBe('Nothing matches with the other filters');
  offerAutoMerge([group], [choiceItem({ autoMergeEnabled: true })], '');
  expect(buttons.on.title).toBe('Auto-merge on');
});

// A saved author pick is lowercase, but the item's author keeps its capitals
// (#1620). The row must still match, and one by someone else must not.
describe('an author pick against a capitalised author', () => {
  test('matches the item whatever its case, and not another author', () => {
    const shared = { author: 'github:ryan' };
    expect(
      matchesFilters(choiceItem({ author: 'Ryan' }), false, shared, undefined),
    ).toBe(true);
    expect(
      matchesFilters(choiceItem({ author: 'sam' }), false, shared, undefined),
    ).toBe(false);
  });
});

describe('the Closes and Refs only choices', () => {
  const link = { repo: 'a/b', number: 1 };
  const closer = choiceItem({ closesIssues: [link] });
  const referrer = choiceItem({ refsIssues: [link] });
  const both = choiceItem({ closesIssues: [link], refsIssues: [link] });
  const none = choiceItem({});

  test('closes keeps what closes an issue, refs what only refs one', () => {
    const kept = (value: string) =>
      [closer, referrer, both, none].map((i) => matchesRefs(i, true, value));
    expect(kept('closes')).toEqual([true, false, true, false]);
    expect(kept('refs')).toEqual([false, true, false, false]);
  });

  test('on issues, closes keeps what a pull request will close, refs what is only referenced', () => {
    const closing = choiceItem({ linkedPullRequests: [link] });
    const referenced = choiceItem({ referencedByPullRequests: [link] });
    const each = choiceItem({
      linkedPullRequests: [link],
      referencedByPullRequests: [link],
    });
    const kept = (value: string) =>
      [closing, referenced, each, none].map((i) =>
        matchesRefs(i, false, value),
      );
    expect(kept('closes')).toEqual([true, false, true, false]);
    expect(kept('refs')).toEqual([false, true, false, false]);
  });

  test('on issues each has a full and a short name', () => {
    expect(refsChoiceLabel(false, 'closes')).toBe(
      'A pull request will close it',
    );
    expect(refsChoiceLabel(false, 'refs')).toBe(
      'Referenced, but no pull request will close it',
    );
    expect(refsChoiceShort(false, 'closes')).toBe('Closes');
    expect(refsChoiceShort(false, 'refs')).toBe('Refs only');
  });

  test('each has a full and a short name', () => {
    expect(refsChoiceLabel(true, 'closes')).toBe('Closes an issue');
    expect(refsChoiceLabel(true, 'refs')).toBe(
      'Refs an issue without closing it',
    );
    expect(refsChoiceShort(true, 'closes')).toBe('Closes');
    expect(refsChoiceShort(true, 'refs')).toBe('Refs only');
  });

  test.each([
    ['pull requests', true, [closer, both, none]],
    [
      'issues',
      false,
      [
        choiceItem({ linkedPullRequests: [link] }),
        choiceItem({
          linkedPullRequests: [link],
          referencedByPullRequests: [link],
        }),
        choiceItem({}),
      ],
    ],
  ])(
    'on %s each button but Any counts what it would list, and dims at none',
    (_, isPR, pool) => {
      const buttons = new Map(
        ['any', 'yes', 'closes', 'refs', 'no'].map((value) => {
          const count = { textContent: '' };
          return [
            value,
            {
              count,
              dataset: {} as Record<string, string>,
              title: '',
              setAttribute() {},
              removeAttribute() {},
              getAttribute: () => null,
              closest: () => null,
              querySelector: () => count,
            },
          ];
        }),
      );
      const group = {
        hidden: true,
        dataset: {},
        querySelector: (selector: string) =>
          buttons.get(/"(.*)"/.exec(selector)?.[1] ?? '') ?? null,
      } as unknown as HTMLElement;

      offerRefs([group], pool, isPR, '');

      // Any has no count pill to write: the list header says the total (#5870).
      expect([...buttons.values()].map((b) => b.count.textContent)).toEqual([
        '',
        '2',
        '2',
        '0',
        '1',
      ]);
      expect(buttons.get('refs')?.dataset.noMatch).toBe('true');
      expect(buttons.get('closes')?.dataset.noMatch).toBeUndefined();
    },
  );
});

describe('refsChoiceShort', () => {
  test('is short enough for Any and both choices to share a phone row', () => {
    expect(refsChoiceShort(false, 'yes')).toBe('Has PR');
    expect(refsChoiceShort(false, 'no')).toBe('No PR');
    expect(refsChoiceShort(true, 'yes')).toBe('Has issue');
    expect(refsChoiceShort(true, 'no')).toBe('No issue');
  });
});

// The Show drafts button is always drawn (#6171). With no draft to show it is
// dimmed and says why, unless it is on, so it can still be turned off.
describe('offerDrafts', () => {
  const button = (pressed = false) => {
    const b = fakeChoice();
    b.attrs['aria-pressed'] = String(pressed);
    return Object.assign(b, { hidden: true });
  };
  const offer = (b: ReturnType<typeof button>, ...a: [unknown[], number]) =>
    offerDrafts(b as unknown as HTMLElement, ...(a as [never[], number]));

  test('draws the button even when there is nothing to show', () => {
    const b = button();
    offer(b, [choiceItem(), choiceItem({ draft: false })], 0);
    expect(b.hidden).toBe(false);
  });

  test('dims it with a reason when no pull request is a draft and none are hidden', () => {
    const b = button();
    offer(b, [choiceItem(), choiceItem({ draft: false })], 0);
    expect(dimmed(b)).toBe(true);
    expect(describedBy(b)).toBeDefined();
    expect(locked(b)).toBe(false);
  });

  test('offers it when the server left drafts out', () => {
    const b = button();
    offer(b, [choiceItem()], 2);
    expect(dimmed(b)).toBe(false);
  });

  test('offers it when a loaded pull request is a draft', () => {
    const b = button();
    offer(b, [choiceItem(), choiceItem({ draft: true })], 0);
    expect(dimmed(b)).toBe(false);
  });

  test('keeps it offered while it is on, so it can be turned off', () => {
    const b = button(true);
    offer(b, [], 0);
    expect(dimmed(b)).toBe(false);
  });

  test('offers it again when a draft appears after it was dimmed', () => {
    const b = button();
    offer(b, [], 0);
    expect(dimmed(b)).toBe(true);
    offer(b, [], 1);
    expect(dimmed(b)).toBe(false);
    expect(describedBy(b)).toBeUndefined();
  });

  test('does nothing without a button', () => {
    expect(() => offerDrafts(null, [], 0)).not.toThrow();
  });
});

// The Forge filter is offered only while the repos in scope span more than one
// forge, and a forge pick that has become redundant is cleared, not hidden.
// https://github.com/alrayyes/forge-dashboard/issues/4273
describe('the Forge filter follows the repos in scope (#4273)', () => {
  const gh = (repo: string) => choiceItem({ forge: 'github', repo });
  const fj = (repo: string) => choiceItem({ forge: 'forgejo', repo });
  const items = [gh('a/app'), gh('a/lib'), fj('b/app')];

  test('is offered for repos on two forges and for no repo filter', () => {
    expect(forgeFilterOffered(forgeScope(items, true, {}))).toBe(true);
    expect(
      forgeFilterOffered(
        forgeScope(items, true, { repo: 'github:a/app\nforgejo:b/app' }),
      ),
    ).toBe(true);
  });

  test('is not offered once the repo filter leaves one forge', () => {
    expect(
      forgeFilterOffered(forgeScope(items, true, { repo: 'github:a/app' })),
    ).toBe(false);
    expect(
      forgeFilterOffered(
        forgeScope(items, true, { repo: 'github:a/app\ngithub:a/lib' }),
      ),
    ).toBe(false);
  });

  test('ignores a forge pick, so choosing a forge does not hide the filter', () => {
    expect(
      forgeFilterOffered(forgeScope(items, true, { forge: 'github' })),
    ).toBe(true);
  });

  test('a forge pick is stale once the repo filter makes the filter go', () => {
    const repo = 'github:a/app';
    const narrowed = forgeScope(items, true, { repo });
    expect(staleForgePick(narrowed, 'github', repo)).toBe(true);
    expect(staleForgePick(narrowed, 'forgejo', repo)).toBe(true);
    expect(staleForgePick(narrowed, '', repo)).toBe(false);
    expect(staleForgePick(forgeScope(items, true, {}), 'github', '')).toBe(
      false,
    );
  });

  test('a forge pick stays while no repo pick narrowed the scope, so it can be cleared', () => {
    const onlyGithub = [gh('a/app'), gh('a/lib')];
    expect(staleForgePick(onlyGithub, 'github', '')).toBe(false);
    expect(staleForgePick(onlyGithub, 'github', undefined)).toBe(false);
  });

  test('an empty scope clears nothing, since nothing has loaded to judge by', () => {
    expect(staleForgePick([], 'github', 'github:a/app')).toBe(false);
  });
});

// The number on a pill is what choosing it would list, from the pool the group
// counts (#4611).
describe('pillCount', () => {
  const pool = [
    choiceItem({ forge: 'github', ci: 'success' }),
    choiceItem({ forge: 'github', ci: 'failure' }),
    choiceItem({ forge: 'forgejo', ci: 'success' }),
  ];
  test('All counts the whole pool', () => {
    expect(pillCount(pool, 'all')).toBe(3);
  });
  test('a forge pill counts the items on that forge', () => {
    expect(pillCount(pool, 'github')).toBe(2);
    expect(pillCount(pool, 'forgejo')).toBe(1);
  });
  test('a quick pill counts the items it matches', () => {
    expect(pillCount(pool, 'passing')).toBe(2);
    expect(pillCount(pool, 'failing')).toBe(1);
    expect(pillCount(pool, 'running')).toBe(0);
  });
});

describe('the From filter', () => {
  const mine = choiceItem({ authorIsMe: true });
  const stranger = choiceItem({ authorIsMe: false });
  const first = choiceItem({ authorIsMe: false, firstContribution: true });
  const bot = choiceItem({ authorIsMe: false, authorIsBot: true });
  const unknown = choiceItem({});

  test('outside keeps what a row marks as an outside contributor', () => {
    expect(matchesFrom(stranger, 'outside')).toBe(true);
    expect(matchesFrom(first, 'outside')).toBe(true);
    expect(matchesFrom(mine, 'outside')).toBe(false);
    expect(matchesFrom(bot, 'outside')).toBe(false);
    expect(matchesFrom(unknown, 'outside')).toBe(false);
  });

  test('no pick, or one it does not know, keeps everything', () => {
    expect(matchesFrom(mine, undefined)).toBe(true);
    expect(matchesFrom(mine, '')).toBe(true);
    expect(matchesFrom(mine, 'bogus')).toBe(true);
  });

  test('it narrows both pages and names itself when it hides a row', () => {
    expect(failingFilters(mine, true, { from: 'outside' }, {})).toEqual([
      'from',
    ]);
    expect(failingFilters(mine, false, { from: 'outside' }, {})).toEqual([
      'from',
    ]);
    expect(failingFilters(stranger, true, { from: 'outside' }, {})).toEqual([]);
  });

  test('the choices count what the other filters leave', () => {
    const { group, buttons } = fakeSegment('from', ['any', 'outside']);
    offerFrom([group], [mine, bot], '');
    expect(dimmed(buttons.outside)).toBe(true);
    offerFrom([group], [mine, stranger], '');
    expect(dimmed(buttons.outside)).toBe(false);
    offerFrom([group], [mine], 'outside');
    expect(dimmed(buttons.outside)).toBe(false);
  });
});

describe('the Blocked filter', () => {
  const blocked = choiceItem({
    blockedBy: { open: 2, blockers: [{ repo: 'a/app', number: 46 }] },
  });
  const free = choiceItem({});

  test('Blocked keeps the issues something open blocks', () => {
    expect(matchesBlocked(blocked, 'blocked')).toBe(true);
    expect(matchesBlocked(free, 'blocked')).toBe(false);
  });

  test('Can start keeps the issues nothing blocks', () => {
    expect(matchesBlocked(free, 'can-start')).toBe(true);
    expect(matchesBlocked(blocked, 'can-start')).toBe(false);
  });

  test('no pick, or one it does not know, keeps everything', () => {
    for (const value of [undefined, '', 'bogus']) {
      expect(matchesBlocked(blocked, value)).toBe(true);
      expect(matchesBlocked(free, value)).toBe(true);
    }
  });

  test('it narrows the Issues page and names itself when it hides a row', () => {
    expect(failingFilters(free, false, {}, { blocked: 'blocked' })).toEqual([
      'blocked',
    ]);
    expect(
      failingFilters(blocked, false, {}, { blocked: 'can-start' }),
    ).toEqual(['blocked']);
    expect(failingFilters(blocked, false, {}, { blocked: 'blocked' })).toEqual(
      [],
    );
  });

  test('a pull request is never held back by it', () => {
    expect(failingFilters(free, true, {}, { blocked: 'blocked' })).toEqual([]);
  });

  test('the choices count what the other filters leave', () => {
    const { group, buttons } = fakeSegment('blocked', [
      'any',
      'can-start',
      'blocked',
    ]);
    offerBlocked([group], [free], '');
    expect(dimmed(buttons.blocked)).toBe(true);
    expect(dimmed(buttons['can-start'])).toBe(false);
    offerBlocked([group], [blocked], '');
    expect(dimmed(buttons.blocked)).toBe(false);
    expect(dimmed(buttons['can-start'])).toBe(true);
    offerBlocked([group], [free], 'blocked');
    expect(dimmed(buttons.blocked)).toBe(false);
  });
});

// Every choice beside Any or Anyone says how many it would list; those two say
// nothing, as All does in the other groups (#8337, #8662).
describe('the counts on the Auto-merge, From and Blocked choices', () => {
  test('On and Off count the pool, and follow it', () => {
    const { group, shown } = fakeSegment('am', ['any', 'on', 'off']);
    const on = choiceItem({ autoMergeEnabled: true });
    offerAutoMerge(
      [group],
      [on, on, choiceItem({ autoMergeEnabled: false })],
      '',
    );
    expect(shown()).toEqual(['', '2', '1']);
    offerAutoMerge([group], [on], 'off');
    expect(shown()).toEqual(['', '1', '0']);
  });

  test('Outside contributors counts the pool', () => {
    const { group, shown } = fakeSegment('from', ['any', 'outside']);
    offerFrom([group], [choiceItem({ authorIsMe: false }), choiceItem()], '');
    expect(shown()).toEqual(['', '1']);
  });

  test('Can start and Blocked count the pool', () => {
    const { group, shown } = fakeSegment('blocked', [
      'any',
      'can-start',
      'blocked',
    ]);
    const blocked = choiceItem({
      blockedBy: { open: 1, blockers: [{ repo: 'a/app', number: 46 }] },
    });
    offerBlocked([group], [blocked, choiceItem(), choiceItem()], '');
    expect(shown()).toEqual(['', '2', '1']);
  });
});

// From is not a pick that choosing a forge clears, so a forge with nothing
// from outside is dashed (#8883).
// https://github.com/alrayyes/forge-dashboard/issues/8883
describe('the Forge filter under From (#8883)', () => {
  // Old enough that an age pick under an hour would leave none of them.
  const old = new Date(NOW - 120 * MINUTE).toISOString();
  const at = { createdAt: old, updatedAt: old };
  const items = [
    choiceItem({ forge: 'github', authorIsMe: true, ...at }),
    choiceItem({ forge: 'forgejo', authorIsMe: false, ...at }),
  ];

  function forgePills(isPR: boolean, shared: Record<string, string>) {
    const count = { github: { textContent: '' }, forgejo: { textContent: '' } };
    const pill = (name: keyof typeof count) => ({
      ...fakeChoice({ pill: name }),
      parentElement: { hidden: false, dataset: {} },
      querySelector: () => count[name],
    });
    const github = pill('github');
    const forgejo = pill('forgejo');
    offerPills(
      [github, forgejo] as unknown as HTMLElement[],
      pools(forgeScope(items, isPR, shared), []),
      actives('all'),
      pools(optionPool(items, isPR, shared, 'forge'), []),
    );
    return { github, forgejo, count };
  }

  test.each([
    ['Pull requests and Bot pull requests', true],
    ['Issues', false],
  ])('%s: the forge with nothing outside is dashed with 0', (_page, isPR) => {
    const { github, forgejo, count } = forgePills(isPR, { from: 'outside' });
    expect(dimmed(github)).toBe(true);
    expect(count.github.textContent).toBe('0');
    expect(dimmed(forgejo)).toBe(false);
  });

  test.each([
    ['author', { author: 'forgejo:someone' }],
    ['label', { label: 'bug' }],
    ['age', { created: '60', updated: '60' }],
  ] as [string, Record<string, string>][])(
    'a %s pick, which choosing a forge clears, dashes no forge',
    (_name, shared) => {
      const { github, forgejo } = forgePills(true, shared);
      expect(dimmed(github)).toBe(false);
      expect(dimmed(forgejo)).toBe(false);
    },
  );
});
