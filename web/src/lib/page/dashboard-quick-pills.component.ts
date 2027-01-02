import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The quick filter pills (Forge, CI, Merge and Review groups, each with its
// own All) and the "/" shortcut to the title box. The real Dashboard is
// mounted over a stand-in answer from /api/v1/dashboard, with the app's
// styles. Moved from tests/dashboard.spec.ts, "quick filter pills and "/"
// shortcut (#678)" (#5931). The issues page test and the reload test stay in
// e2e: they need a second page and a real reload.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The pills are kept in a cookie that the next test would read too.
function clearCookies() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

beforeEach(() => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  sessionStorage.clear();
  localStorage.clear();
  clearCookies();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  clearCookies();
  localStorage.clear();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const stamp = new Date().toISOString();

// A stand-in for the two answers the server gives each pull request
// (readyToMerge, needsReview; internal/dashboard): the page only reads them,
// so the fixture states them from the raw fields (#807).
function pr(over: Record<string, unknown>) {
  const base = {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 1,
    title: 'x',
    url: 'https://example.com/1',
    author: 'ryan',
    draft: false,
    ci: 'success',
    mergeStatus: 'mergeable',
    labels: [],
    createdAt: stamp,
    updatedAt: stamp,
    ...over,
  } as Record<string, unknown> & {
    draft: boolean;
    ci: string;
    mergeStatus: string;
    review?: { decision: string; requestedReviewers: number };
  };
  const outstanding =
    base.review?.decision === 'review_required' ||
    (base.review?.decision === 'none' && base.review.requestedReviewers > 0);
  return {
    ...base,
    readyToMerge:
      base.mergeStatus === 'mergeable' && base.ci === 'success' && !base.draft,
    needsReview: !base.draft && Boolean(outstanding),
  };
}

const PRS = [
  pr({ number: 1, title: 'Plain ready', ci: 'success' }),
  pr({ number: 2, title: 'Broken build', ci: 'failure' }),
  pr({
    number: 3,
    title: 'Bump dep',
    author: 'dependabot[bot]',
    kind: 'dependency',
  }),
  pr({
    number: 4,
    title: 'Renovate bump',
    author: 'renovate',
    ci: 'pending',
    kind: 'dependency',
  }),
  pr({
    number: 5,
    title: 'Release 1.0',
    labels: [{ name: 'autorelease: pending' }],
    ci: 'pending',
    kind: 'release',
  }),
  pr({ number: 6, title: 'Draft one', draft: true }),
  pr({
    number: 7,
    title: 'Forgejo PR',
    forge: 'forgejo',
    repo: 'ryan/infra',
    mergeStatus: 'conflicting',
  }),
  // Review state (#683): 8-11 have a known state, 6 (a draft), 1-5 and 7 have
  // none, which must never match Needs Review.
  pr({
    number: 8,
    ci: 'pending',
    title: 'Awaiting review',
    review: {
      decision: 'review_required',
      approvals: 0,
      requestedReviewers: 1,
    },
  }),
  pr({
    number: 9,
    ci: 'pending',
    title: 'Nobody looked',
    review: { decision: 'none', approvals: 0, requestedReviewers: 0 },
  }),
  pr({
    number: 10,
    ci: 'pending',
    title: 'Approved already',
    review: { decision: 'approved', approvals: 1, requestedReviewers: 0 },
  }),
  pr({
    number: 11,
    ci: 'pending',
    title: 'Changes asked for',
    review: {
      decision: 'changes_requested',
      approvals: 0,
      requestedReviewers: 0,
    },
  }),
  pr({
    number: 12,
    ci: 'pending',
    title: 'Draft awaiting review',
    draft: true,
    review: {
      decision: 'review_required',
      approvals: 0,
      requestedReviewers: 1,
    },
  }),
  pr({
    number: 13,
    ci: 'pending',
    title: 'Reviewer asked, no rule',
    review: { decision: 'none', approvals: 0, requestedReviewers: 1 },
  }),
];
// The Dependabot and Renovate pull requests (3, 4) are on the Bots page and
// the release-please one (5) on the Releases page, not here: the server says
// which kind each is.
const LISTED = PRS.length - 3;

beforeEach(async () => {
  answer = {
    generatedAt: stamp,
    forges: ['github', 'forgejo'].map((forge) => ({
      forge,
      reachable: true,
      repoCount: 2,
      capabilities: { ...table.forges[forge] },
    })),
    repos: [],
    pullRequests: PRS,
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(prRows, { timeout: 5000 }).toBe(LISTED);
});

const prRows = () => document.querySelectorAll('#pr-rows > .row').length;
const rowsText = () => document.querySelector('#pr-rows')?.textContent ?? '';
const group = (name: string) =>
  document.querySelector(`.filter-bar .quick-pills[data-group="${name}"]`);
const pill = (groupName: string, id: string) =>
  document.querySelector(
    `.filter-bar .quick-pills[data-group="${groupName}"] [data-pill="${id}"]`,
  ) as HTMLButtonElement;
const pillTexts = (groupName: string) =>
  [
    ...(group(groupName)?.querySelectorAll('[role=radio][aria-checked]') ?? []),
  ].map((b) => b.textContent ?? '');
const titleBox = () =>
  document.querySelector(
    '.filter-bar .col-filter[data-col="title"]',
  ) as HTMLInputElement;

test('draws every pill in a labelled group with exactly one active', async () => {
  // Every pill is drawn (#6171); one nothing matches is disabled. Each
  // pill's count follows its word (#4611).
  for (const [name, words] of [
    ['forge', ['All', 'GitHub', 'Forgejo']],
    ['merge', ['All', 'Conflicting', 'Out of date', 'Behind the base branch']],
    ['review', ['All', 'Ready', 'Needs review', 'Review requested']],
  ] as const) {
    const texts = pillTexts(name);
    expect(texts).toHaveLength(words.length);
    words.forEach((word, i) => {
      expect(texts[i]).toMatch(new RegExp(word));
    });
  }
  // None of these pull requests asks the signed-in user for a review.
  expect(pill('review', 'review-requested').dataset.noMatch).toBe('true');
  // Each group is a labelled group (#3734) with exactly its All active.
  for (const name of ['Forge', 'CI', 'Merge', 'Review'])
    await expect
      .element(
        page
          .elementLocator(document.querySelector('.filter-bar') as Element)
          .getByRole('radiogroup', { name, exact: true }),
      )
      .toBeVisible();
  expect(
    document.querySelectorAll('.filter-bar .quick-pills [aria-checked="true"]'),
  ).toHaveLength(4);
});

test('an All pill carries no count, the list header says the total once (#5870)', () => {
  for (const name of ['forge', 'ci', 'merge', 'review']) {
    expect(pill(name, 'all').querySelector('.filter-pill-count')).toBeNull();
    // The other pills in the group still tally.
    const other = group(name)?.querySelector(
      'button[data-pill]:not([data-pill="all"]) .filter-pill-count',
    );
    expect(other).not.toBeNull();
  }
});

// From Forge to From, each group leads with the choice that lists everything.
test('no All or Any pill repeats the total (#5870)', () => {
  const groups = [
    ...document.querySelectorAll<HTMLElement>(
      '.filter-bar [role="radiogroup"]',
    ),
  ];
  expect(groups.length).toBeGreaterThanOrEqual(7);
  const counted = groups
    .filter((g) =>
      g.querySelector('button')?.querySelector('.filter-pill-count'),
    )
    .map((g) => g.textContent?.replace(/\s+/g, ' ').trim());
  expect(counted).toEqual([]);
});

// Every filter's label sits in one column and its choices start in another,
// one filter to a row (#5870). Measured on what is drawn, at the two widths
// that keep the bar in the page; a phone has the sheet, which stacks them.
for (const width of [768, 1280]) {
  test(`at ${width}px every filter label lines up in one column`, async () => {
    await page.viewport(width, 900);
    const groups = [
      ...document.querySelectorAll<HTMLElement>(
        '.filter-bar .filter-group:not(.sheet-only)',
      ),
    ].filter((g) => g.checkVisibility());
    expect(groups.length).toBeGreaterThanOrEqual(5);
    const box = (el: Element | null) => el?.getBoundingClientRect();
    const labels = groups.map((g) =>
      box(g.querySelector('.filter-group-label')),
    );
    const pills = groups.map((g) => box(g.querySelector('.filter-pills')));
    expect(new Set(labels.map((b) => Math.round(b?.left ?? -1))).size).toBe(1);
    expect(new Set(pills.map((b) => Math.round(b?.left ?? -1))).size).toBe(1);
    // The labels end before the choices begin, and no two filters share a row.
    expect(Math.max(...labels.map((b) => b?.right ?? 0))).toBeLessThanOrEqual(
      Math.min(...pills.map((b) => b?.left ?? 0)),
    );
    const tops = groups.map((g) => Math.round(g.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(groups.length);
    const bar = document.querySelector('.filter-bar') as Element;
    expect((await axe.run(bar)).violations).toEqual([]);
  });
}

// The title search is the first control of the panel, on screen and in reading
// order, from a phone to a desktop (#5870).
for (const width of [390, 768, 1280]) {
  test(`at ${width}px the title search comes before every other control`, async () => {
    await page.viewport(width, 900);
    const bar = document.querySelector('.filter-bar') as Element;
    const box = titleBox();
    const others = [
      ...bar.querySelectorAll<HTMLElement>('button, select, input'),
    ].filter((el) => el !== box && !box.parentElement?.contains(el));
    const searchTop = box.getBoundingClientRect().top;
    for (const el of others) {
      expect(
        box.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING,
        `${el.id || el.className} follows the search in the DOM`,
      ).toBeTruthy();
      if (el.checkVisibility())
        expect(el.getBoundingClientRect().top).toBeGreaterThanOrEqual(
          searchTop,
        );
    }
  });
}

// The search box and the dropdowns join the same two columns, each under a
// label of its own, so the whole panel reads down one edge (#5870).
for (const width of [768, 1280]) {
  test(`at ${width}px the search and the dropdowns use the label column too`, async () => {
    await page.viewport(width, 900);
    const left = (el: Element | null) =>
      Math.round(el?.getBoundingClientRect().left ?? -1);
    const bar = document.querySelector('.filter-bar') as Element;
    const labelOf = (text: string) =>
      [...bar.querySelectorAll('.filter-group-label')].find(
        (l) => l.textContent?.trim() === text && l.checkVisibility(),
      ) ?? null;
    const pillsLeft = left(bar.querySelector('.filter-group .filter-pills'));
    const labelLeft = left(
      bar.querySelector('.filter-group .filter-group-label'),
    );
    expect(left(labelOf('Search'))).toBe(labelLeft);
    expect(left(labelOf('Narrow to'))).toBe(labelLeft);
    expect(left(titleBox())).toBe(pillsLeft);
    const dropdown = [
      ...bar.querySelectorAll<HTMLElement>(
        '.filter-controls :is(select.col-filter, button)',
      ),
    ].find((s) => s.checkVisibility());
    expect(dropdown, 'a visible dropdown').toBeTruthy();
    expect(left(dropdown ?? null)).toBe(pillsLeft);
    // Search is the first row, the pill groups and then the dropdowns follow.
    const top = (el: Element | null) => el?.getBoundingClientRect().top ?? 0;
    expect(
      top(bar.querySelector('.filter-group .filter-group-label')),
    ).toBeGreaterThan(top(labelOf('Search')));
    // The From group is deliberately last, under the dropdowns, so it is not
    // among these.
    expect(top(labelOf('Narrow to'))).toBeGreaterThan(
      top(
        [...bar.querySelectorAll('.quick-pills .filter-group-label')].at(-1) ??
          null,
      ),
    );
    expect((await axe.run(bar)).violations).toEqual([]);
  });
}

test('Failing CI keeps only ci=failure pull requests', async () => {
  await page.elementLocator(pill('ci', 'failing')).click();
  await expect
    .element(pill('ci', 'failing'))
    .toHaveAttribute('aria-checked', 'true');
  await expect
    .element(pill('ci', 'all'))
    .toHaveAttribute('aria-checked', 'false');
  await expect.poll(prRows).toBe(1);
  expect(rowsText()).toContain('Broken build');
});

test('Ready to Merge keeps mergeable, passing, non-draft pull requests', async () => {
  await page.elementLocator(pill('review', 'ready')).click();
  await expect.poll(prRows).toBe(1);
  expect(rowsText()).toContain('Plain ready');
});

// Review state comes from /api/v1/dashboard's review object (#683). Needs
// Review means a review is outstanding (#713): the forge requires one, or
// someone was asked. Not merely "no approval yet", and unknown state (no
// review key at all) never matches.
test('Needs Review keeps non-draft pull requests with a review outstanding', async () => {
  await page.elementLocator(pill('review', 'needs-review')).click();
  await expect
    .element(pill('review', 'needs-review'))
    .toHaveAttribute('aria-checked', 'true');
  await expect.poll(prRows).toBe(2);
  expect(rowsText()).toContain('Awaiting review');
  expect(rowsText()).toContain('Reviewer asked, no rule');
  for (const absent of [
    'Nobody looked',
    'Changes asked for',
    'Approved already',
    'Draft awaiting',
    'Plain ready',
  ])
    expect(rowsText()).not.toContain(absent);
});

test('there is no Bot PRs filter, and bot and release pull requests are not listed', () => {
  expect(
    [...document.querySelectorAll('.filter-bar .quick-pills button')].filter(
      (b) => /Bot PRs/.test(b.textContent ?? ''),
    ),
  ).toHaveLength(0);
  for (const absent of ['Bump dep', 'Renovate bump', 'Release 1.0'])
    expect(rowsText()).not.toContain(absent);
});

test('All clears its own group (#3734)', async () => {
  await page.elementLocator(pill('forge', 'forgejo')).click();
  await expect.poll(prRows).toBe(1);
  await expect
    .element(pill('forge', 'forgejo'))
    .toHaveAttribute('aria-checked', 'true');
  await page.elementLocator(pill('forge', 'all')).click();
  await expect.poll(prRows).toBe(LISTED);
  await expect
    .element(pill('forge', 'all'))
    .toHaveAttribute('aria-checked', 'true');
  await page.elementLocator(pill('ci', 'failing')).click();
  await expect.poll(prRows).toBe(1);
  expect(rowsText()).toContain('Broken build');
  await page.elementLocator(pill('ci', 'all')).click();
  await expect.poll(prRows).toBe(LISTED);
  await expect
    .element(pill('ci', 'all'))
    .toHaveAttribute('aria-checked', 'true');
});

test('"/" focuses the title search, but types a slash once an input has focus', async () => {
  await page.elementLocator(document.body).click({ position: { x: 1, y: 1 } });
  await userEvent.keyboard('/');
  await expect.element(titleBox()).toHaveFocus();
  await expect.element(titleBox()).toHaveValue('');
  await userEvent.keyboard('/');
  await expect.element(titleBox()).toHaveValue('/');
});

test('"/" with a modifier held does not steal focus', async () => {
  await page.elementLocator(document.body).click({ position: { x: 1, y: 1 } });
  await userEvent.keyboard('{Control>}/{/Control}');
  await expect.element(titleBox()).not.toHaveFocus();
});
