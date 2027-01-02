import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { AXE_TAGS, dialogAxe } from '#lib/dialogs/dialog-axe.js';
import { dashboardBody } from '../../../../../tests/dashboard-body-helper';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import PullRequests from './+page.svelte';

// The pull request overview's CI filter draws the same glyphs, tones and pressed
// treatment as the Main branches status filter, from the one shared component,
// so one shape means one state on every page (#4246). The glyph, name, colour,
// pressed look and width checks of that pill are in FilterPill.component.ts;
// what is here needs the list page around it: the filtering, the saved pick, axe
// and the phone sheet.
// https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
//
// Moved from tests/overview-ci-filter-glyphs.spec.ts (#5931). The real page is
// mounted over a stand-in answer from /api/v1/dashboard, with the app's styles.
// Its served markup is still checked in tests/overview-ci-filter-glyphs.spec.ts,
// and picks kept across a real reload stay in tests/filter-persistence.spec.ts.

const STATES = [
  { ci: 'failure', label: 'Failing' },
  { ci: 'pending', label: 'Running' },
  { ci: 'pending', label: 'Queued' },
  { ci: 'success', label: 'Passing' },
  { ci: 'cancelled', label: 'Cancelled' },
  { ci: 'none', label: 'No checks' },
] as const;

function pr(number: number, ci: string, extra: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci,
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    ...extra,
  };
}

const EVERY_STATE = () =>
  STATES.map(({ ci, label }, i) =>
    pr(i + 1, ci, { queuedOnly: label === 'Queued' }),
  );

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;
let answer: unknown = {};
let unstubbed: string[] = [];
const sheetAxe = dialogAxe(
  () => document.querySelector('dialog[open]') as HTMLDialogElement,
);

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The filters are kept in a cookie that the next test would read too.
function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

beforeEach(() => {
  clearState();
  resetDashboardRead();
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
    const url = String(input instanceof Request ? input.url : input);
    const path = new URL(url, window.location.origin).pathname;
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    // Never given back, so a pick can only come back from the cookie.
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(async () => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sheetAxe.reset();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetDashboardRead();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const rows = () => all('#pr-rows > .row');
const rowCount = () => rows().length;
const shownRowCount = () => rows().filter((r) => r.checkVisibility()).length;
const rowTitles = () =>
  rows()
    .map((r) => r.textContent)
    .join('|');
const activeFilters = () =>
  document.querySelector('#active-filters')?.textContent ?? '';

// The bar and the phone sheet each hold a copy of the group; a role query only
// finds the one that is showing.
const pill = (label: string) =>
  page.getByRole('radio', { name: new RegExp(`^${label}( \\d+)?$`) });
const barPill = (id: string) =>
  document.querySelector(
    `.filter-bar .quick-pills[data-group="ci"] [data-pill="${id}"]`,
  ) as HTMLElement;

interface Open {
  scheme?: 'light' | 'dark';
  width?: number;
  pullRequests?: ReturnType<typeof pr>[];
  // The pill to wait for; a fixture with no failing row passes another.
  ready?: string;
}

async function mountPage(width: number, ready: string) {
  const view = await render(PullRequests);
  if (width <= 760) {
    // The phone shows the pills in the Filters sheet.
    await page.getByRole('button', { name: /^Filters/ }).click();
  }
  await expect.element(pill(ready)).toBeVisible();
  return view;
}

async function open({
  scheme = 'light',
  width = 1280,
  pullRequests = EVERY_STATE(),
  ready = 'Failing',
}: Open = {}) {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value: scheme }],
  });
  await page.viewport(width, 800);
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests,
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
  });
  return mountPage(width, ready);
}

async function expectAxeClean(width: number) {
  const results = await axe.run(document, { runOnly: AXE_TAGS });
  expect(results.violations).toEqual([]);

  const root = document.documentElement;
  expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth);
  const heights = all('.ci-filter-pill')
    .filter((p) => p.offsetParent !== null)
    // The drawn pill is 32px; its ::after reaches 7px past each edge, so the
    // target is the drawn height and both reaches (#4611).
    .map(
      (p) =>
        p.getBoundingClientRect().height +
        2 * Math.abs(Number.parseFloat(getComputedStyle(p, '::after').top)),
    );
  expect(heights.length).toBeGreaterThan(0);
  if (width <= 760) {
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    // The sheet is a modal dialog, where axe's own run skips contrast (#6795).
    expect(await sheetAxe.clean()).toEqual([]);
    expect(await sheetAxe.contrastClean()).toEqual([]);
  }
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`the CI filter passes axe, does not overflow and keeps its targets in ${scheme} at ${width}px`, async () => {
      await open({ scheme, width });
      await pill('Running').click();
      await expectAxeClean(width);
    });

    test(`the CI filter with Cancelled pressed passes axe and keeps its targets in ${scheme} at ${width}px`, async () => {
      await open({ scheme, width });
      await pill('Cancelled').click();
      await expect
        .element(pill('Cancelled'))
        .toHaveAttribute('aria-checked', 'true');
      await expectAxeClean(width);
    });
  }
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test(`the CI filter with Queued pressed passes axe and keeps its targets in ${scheme} at ${width}px`, async () => {
      await open({ scheme, width });
      await pill('Queued').click();
      await expect
        .element(pill('Queued'))
        .toHaveAttribute('aria-checked', 'true');
      await expectAxeClean(width);
    });
  }
}

test('a state with no pull request is disabled and keeps its glyph (#6171)', async () => {
  await open({ pullRequests: [pr(1, 'success'), pr(2, 'failure')] });
  await expect
    .poll(() => barPill('no-checks').getAttribute('data-no-match'))
    .toBe('true');
  await expect
    .poll(() =>
      barPill('no-checks')
        .querySelector('svg[data-glyph="slash"]')
        ?.checkVisibility(),
    )
    .toBe(true);
});

// The Cancelled pill (#4331) keeps exactly the rows that read Cancelled: the
// server's own `ci: cancelled`, the state the row's pill draws.
// https://github.com/alrayyes/forge-dashboard/issues/4331
const MIXED = [
  pr(1, 'cancelled', { title: 'Stopped run one' }),
  pr(2, 'success', { title: 'Green run' }),
  pr(3, 'cancelled', {
    title: 'Stopped run two',
    mergeStatus: 'conflicting',
  }),
  pr(4, 'failure', { title: 'Red run' }),
  pr(5, 'none', { title: 'Unchecked run' }),
  pr(6, 'pending', { title: 'Busy run' }),
];

test('the Cancelled pill is named by its word and shows only cancelled rows', async () => {
  await open({ pullRequests: MIXED });
  await expect
    .element(pill('Cancelled'))
    .toHaveAttribute('aria-checked', 'false');
  await pill('Cancelled').click();
  await expect
    .element(pill('Cancelled'))
    .toHaveAttribute('aria-checked', 'true');
  await expect.poll(rowCount).toBe(2);
  expect(rowTitles()).toContain('Stopped run one');
  expect(rowTitles()).toContain('Stopped run two');
  // The chip says what is filtering.
  await expect.poll(activeFilters).toContain('Cancelled');
});

test('the Cancelled pill combines with a pill of another group', async () => {
  await open({ pullRequests: MIXED });
  await pill('Cancelled').click();
  await pill('Conflicting').click();
  await expect.poll(rowCount).toBe(1);
  expect(rowTitles()).toContain('Stopped run two');
});

test('the Cancelled pick is kept when the page is mounted again', async () => {
  const first = await open({ pullRequests: MIXED });
  await pill('Cancelled').click();
  await expect.poll(rowCount).toBe(2);
  await first.unmount();
  resetDashboardRead();
  await mountPage(1280, 'Failing');
  await expect
    .element(pill('Cancelled'))
    .toHaveAttribute('aria-checked', 'true');
  await expect.poll(rowCount).toBe(2);
});

test('the Cancelled pill works in the phone sheet too', async () => {
  await open({ width: 390, pullRequests: MIXED });
  await pill('Cancelled').click();
  await expect
    .element(pill('Cancelled'))
    .toHaveAttribute('aria-checked', 'true');
  await expect.element(pill('Cancelled')).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.poll(shownRowCount).toBe(2);
});

test('with nothing cancelled the pill is disabled', async () => {
  await open({ pullRequests: [pr(1, 'success'), pr(2, 'failure')] });
  await expect
    .poll(() => barPill('cancelled').getAttribute('data-no-match'))
    .toBe('true');
});

// Queued (server `queuedOnly`) and Running split the pending rows: a row with
// one running and one queued check is the server's false, so it stays Running.
const SPLIT = [
  pr(1, 'pending', { title: 'Waiting for a runner', queuedOnly: true }),
  pr(2, 'pending', { title: 'Mixed run', queuedOnly: false }),
  pr(3, 'pending', { title: 'Plain running', queuedOnly: false }),
  pr(4, 'success', { title: 'Green run' }),
];

test('Queued keeps only the queued-only row and Running leaves it out', async () => {
  const first = await open({ pullRequests: SPLIT, ready: 'Queued' });
  await expect.poll(() => pill('Queued').element().textContent).toContain('1');
  await expect.poll(() => pill('Running').element().textContent).toContain('2');
  await pill('Queued').click();
  await expect.poll(rowCount).toBe(1);
  expect(rowTitles()).toContain('Waiting for a runner');
  await expect.poll(activeFilters).toContain('Queued');
  await first.unmount();
  resetDashboardRead();
  await mountPage(1280, 'Queued');
  await expect.element(pill('Queued')).toHaveAttribute('aria-checked', 'true');
  await pill('Running').click();
  await expect.poll(rowCount).toBe(2);
  expect(rowTitles()).not.toContain('Waiting for a runner');
});
