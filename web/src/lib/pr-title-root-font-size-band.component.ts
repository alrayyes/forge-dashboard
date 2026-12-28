import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../tests/generated/forge-capabilities.json';
import Issues from '../routes/(app)/issues/+page.svelte';
import PullRequests from '../routes/(app)/pull-requests/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import { AXE_TAGS } from './dialog-axe';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';

// https://github.com/alrayyes/forge-dashboard/issues/3849
//
// At 150% and 175% the compact layout of the Pull requests list switched on
// too late: between that point and the width where every column fits, the
// title was squeezed to about 100px. The threshold now follows the title's
// minimum instead of a fixed rem.
//
// Moved from tests/pr-title-root-font-size-band.spec.ts (#5931). The real pages
// are mounted over a stand-in answer from /api/v1/dashboard, with the app's
// styles, in a viewport of the width each test names.

const ago = (seconds: number) =>
  new Date(Date.now() - seconds * 1000).toISOString();

const TITLE =
  'Keep the date columns apart when the title is long enough that it needs several lines at this width';

const table = generated as { forges: Record<string, object> };

const answer = () => ({
  generatedAt: new Date().toISOString(),
  forges: [
    {
      forge: 'github',
      reachable: true,
      repoCount: 1,
      capabilities: { ...table.forges.github },
    },
  ],
  pullRequests: [
    {
      forge: 'github',
      repo: 'alrayyes/app',
      number: 1,
      title: TITLE,
      url: 'https://example.test/alrayyes/app/pull/1',
      author: 'claude',
      draft: false,
      ci: 'success',
      checks: { passed: 4, running: 0, waiting: 0, failed: 0 },
      labels: [{ name: 'bug', color: 'd73a4a' }],
      createdAt: ago(3 * 86400),
      updatedAt: ago(100),
      mergeStatus: 'mergeable',
      // Both the comment and the action column are filled, so the row
      // keeps the list's tracks, which this file pins (#5126).
      reviewComments: 2,
      unresolvedThreads: 1,
      allowedActions: [{ action: 'merge', primary: true }],
    },
  ],
  issues: [
    {
      forge: 'github',
      repo: 'alrayyes/app',
      number: 9,
      title: TITLE,
      url: 'https://example.test/alrayyes/app/issues/9',
      author: 'claude',
      labels: [{ name: 'bug', color: 'd73a4a' }],
      milestone: null,
      createdAt: ago(3 * 86400),
      updatedAt: ago(100),
    },
  ],
  openIssueCount: 1,
  repos: [],
  hiddenDrafts: 0,
  firstRefreshDone: true,
});

const PR = '#pr-rows';
const ISSUES = '#issue-rows';
const PAGES = { [PR]: PullRequests, [ISSUES]: Issues };

const realFetch = window.fetch;
let unstubbed: string[] = [];

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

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
  // The filters start shut, as they do for a new reader.
  document.documentElement.removeAttribute('data-filters-open');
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
    if (path === '/api/v1/dashboard') return Promise.resolve(json(answer()));
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(async () => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  document.getElementById('root-font')?.remove();
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  clearState();
  resetDashboardRead();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

// What an earlier open() in the same test drew.
let drawn: { unmount: () => unknown } | undefined;

async function open(rows: keyof typeof PAGES, percent: number, width: number) {
  await drawn?.unmount();
  document.getElementById('root-font')?.remove();
  await page.viewport(width, 800);
  drawn = await render(PAGES[rows] as typeof PullRequests);
  await expect
    .poll(() => document.querySelector(`${rows} > .row`), { timeout: 10_000 })
    .not.toBeNull();
  await expect
    .element(
      page.elementLocator(
        document.querySelector(`${rows} > .row`) as HTMLElement,
      ),
    )
    .toBeVisible();
  if (percent !== 100) {
    const style = document.createElement('style');
    style.id = 'root-font';
    style.textContent = `html { font-size: ${percent}% !important; }`;
    document.head.append(style);
  }
  await document.fonts.ready;
}

function measure(rows: string) {
  const row = document.querySelector(`${rows} > .row`) as HTMLElement;
  const title = row.querySelector('.title-cell') as HTMLElement;
  return {
    title: title.getBoundingClientRect().width,
    scroll: row.scrollWidth,
    client: row.clientWidth,
    // The one-line pull request row is a subgrid of its list (#5006), so
    // the list has the track widths.
    tracks: getComputedStyle(
      getComputedStyle(row).gridTemplateColumns.startsWith('subgrid')
        ? (row.parentElement as HTMLElement)
        : row,
    ).gridTemplateColumns,
  };
}

// Re-measures until every check holds, so a row still settling after a render
// under load doesn't fail the test on a one-shot read.
async function expectMeasure(
  rows: string,
  checks: (m: ReturnType<typeof measure>) => [string, boolean][],
) {
  await expect
    .poll(() => {
      const m = measure(rows);
      return checks(m)
        .filter(([, ok]) => !ok)
        .map(([what]) => `${what} (${JSON.stringify(m)})`);
    })
    .toEqual([]);
}

for (const percent of [150, 175]) {
  for (const width of [1100, 1104, 1150, 1200, 1250, 1300]) {
    test(`Pull requests: the title is 200px or more at ${percent}% and ${width}px`, async () => {
      await open(PR, percent, width);
      await expectMeasure(PR, (m) => [
        ['title is under 200px', m.title >= 200],
        ['row scrolls sideways', m.scroll <= m.client],
      ]);
    });
  }

  // The full layout (author and dates) stays where it fits.
  test(`Pull requests: the full layout stays at ${percent}% and 1280px`, async () => {
    await open(PR, percent, 1280);
    await expectMeasure(PR, (m) => [
      ['not five tracks', m.tracks.split(' ').length === 5],
      ['title is under 200px', m.title >= 200],
    ]);
  });

  // The Issues list was already fine; the later switch is for pull requests.
  test(`Issues: the full layout stays at ${percent}% and 1150px`, async () => {
    await open(ISSUES, percent, 1150);
    await expectMeasure(ISSUES, (m) => [
      ['not four tracks', m.tracks.split(' ').length === 4],
      ['title is under 300px', m.title >= 300],
    ]);
    await expect
      .element(
        page.elementLocator(
          document.querySelector(`${ISSUES} > .row .activity`) as HTMLElement,
        ),
      )
      .toBeVisible();
  });
}

test('Pull requests: the tracks are unchanged at 100%', async () => {
  // Phone, then compact up to 1103px, then the full layout: five tracks with
  // the one Activity cell, seven at 1280px where the status area has three.
  const expected: Record<number, number> = {
    320: 2,
    390: 2,
    761: 4,
    1103: 4,
    1104: 5,
    1280: 7,
  };
  for (const width of [320, 390, 761, 1103, 1104, 1280]) {
    await open(PR, 100, width);
    await expect
      .poll(() => measure(PR).tracks.split(' ').length)
      .toBe(expected[width]);
  }
});

test('Pull requests: the 100% track widths at 1104px are unchanged and at 1280px the repo track is 32px wider', async () => {
  await open(PR, 100, 1280);
  await expect
    .poll(() => measure(PR).tracks)
    .toBe('198px 346px 138px 152px 140px 132px 40px');
  await open(PR, 100, 1104);
  await expect
    .poll(() => {
      const tracks = measure(PR).tracks.split(' ');
      return tracks.slice(0, 1).concat(tracks.slice(2));
    })
    .toEqual(['280px', '138px', '280px', '22px']);
});

for (const [name, rows] of [
  ['Issues', ISSUES],
  ['Pull requests', PR],
] as const) {
  for (const percent of [150, 175]) {
    for (const mode of ['light', 'dark', 'forced-colors'] as const) {
      test(`${name}: axe finds nothing at ${percent}% in ${mode}`, async () => {
        await cdp().send('Emulation.setEmulatedMedia', {
          features: [
            mode === 'forced-colors'
              ? { name: 'forced-colors', value: 'active' }
              : { name: 'prefers-color-scheme', value: mode },
          ],
        });
        await open(rows, percent, 1150);
        const results = await axe.run(document, { runOnly: AXE_TAGS });
        expect(results.violations).toEqual([]);
      });
    }
  }
}
