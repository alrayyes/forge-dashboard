import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { ReleasesBoard } from '#lib/features/releases/index.js';
import Dashboard from '#lib/page/Dashboard.svelte';
import generated from '../../../../../tests/generated/forge-capabilities.json';
import Insights from './+page.svelte';

// What the Insights page makes of the open pull requests and issues it is
// answered with: the counts, the rankings, the filters and the links to the
// lists. Moved from tests/insights.spec.ts (#5931). The real pages are mounted,
// with the app's styles, over a stubbed API.

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;

const forge = (name: 'github' | 'forgejo', extra: object = {}) => ({
  forge: name,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[name] },
  ...extra,
});

type Item = Record<string, unknown>;

const item = (extra: Item): Item => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: 'An item',
  url: 'https://example.test/1',
  author: 'someone',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...extra,
});
const pr = (ci: string, extra: Item = {}) =>
  item({ title: 'A pull request', draft: false, ci, ...extra });
const issue = (extra: Item = {}) => item({ title: 'An issue', ...extra });
const hoursAgo = (hours: number) =>
  new Date(Date.now() - hours * 3_600_000).toISOString();

const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const find = (selector: string) =>
  document.querySelector<HTMLElement>(selector);
const text = (selector: string) => find(selector)?.textContent?.trim();
const shown = (selector: string) => find(selector)?.checkVisibility() ?? false;
const ciCount = (state: string) =>
  text(`[data-ci-status="${state}"] .ci-count`);
const ageCount = (chart: 'pr' | 'issue', bucket: string) =>
  text(`#${chart}-age-chart [data-age-bucket="${bucket}"] .age-count`);
const rankRows = (kind: 'pr' | 'issue') =>
  all(`#repo-${kind}-ranking .rank-row`);
const rankCount = (kind: 'pr' | 'issue') =>
  text(`#repo-${kind}-ranking .rank-row .rank-count`);

const AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
async function axeViolations(tags = AA) {
  const result = await axe.run(document.body, { runOnly: tags });
  return result.violations.map((v) => v.id);
}
const noOverflow = () =>
  document.documentElement.scrollWidth <= document.documentElement.clientWidth;

const answer = (data: {
  pullRequests?: Item[];
  issues?: Item[];
  forges?: object[];
}) => ({
  generatedAt: new Date().toISOString(),
  forges: data.forges ?? [forge('github')],
  pullRequests: data.pullRequests ?? [],
  issues: data.issues ?? [],
  repos: [],
  firstRefreshDone: true,
});

async function open(
  data: Parameters<typeof answer>[0] & {
    tab?: 'issues' | 'pull-requests' | 'api-limits';
    width?: number;
  } = {},
) {
  history.replaceState(history.state, '', `#${data.tab ?? 'issues'}`);
  await page.viewport(data.width ?? 1280, 900);
  settleDashboardRead(answer(data) as never);
  return render(Insights);
}

const showTab = (name: 'Issues' | 'Pull requests' | 'Limits') =>
  page.getByRole('tab', { name, exact: true }).click();

const dropdownNames = (key: 'repo' | 'author' | 'label') =>
  all(`#shared-${key}-filter-panel .label-filter-option span`)
    .filter((el) => key === 'label' || el.matches('.pick-name'))
    .map((el) => el.textContent?.trim());
const picked = (key: 'repo' | 'author') =>
  all(`#shared-${key}-filter-panel input:checked`).map(
    (box) => (box as HTMLInputElement).value,
  );
async function pick(key: 'repo' | 'author', value: string) {
  const button = find(`#shared-${key}-filter-button`) as HTMLElement;
  await userEvent.click(button);
  await userEvent.click(
    find(`#shared-${key}-filter-panel input[value="${value}"]`) as HTMLElement,
  );
  await userEvent.keyboard('{Escape}');
}

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}
const saveFilters = (saved: object) => {
  // biome-ignore lint/suspicious/noDocumentCookie: the cookie the pages read
  document.cookie = `forge-board-filters=${encodeURIComponent(
    JSON.stringify(saved),
  )}; path=/`;
};

let address = '';

beforeEach(() => {
  address = location.pathname + location.search;
  clearState();
  teachShippedForges();
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetDashboardRead();
  resetForgeCapabilities();
  clearState();
  history.replaceState(history.state, '', address);
});

// ---- The counts ----

test('CI status counts each state of the open pull requests, with a row for each in its table', async () => {
  await open({
    tab: 'pull-requests',
    pullRequests: [
      pr('success'),
      pr('success'),
      pr('failure'),
      pr('pending'),
      pr('pending', { queuedOnly: true }),
      pr('none'),
    ],
  });

  await expect.poll(() => ciCount('success')).toBe('2');
  expect(ciCount('failure')).toBe('1');
  expect(ciCount('pending')).toBe('1');
  expect(ciCount('queued')).toBe('1');
  expect(ciCount('none')).toBe('1');
  expect(all('#ci-status-table tbody tr')).toHaveLength(6);
});

// #1109: the bars already print their numbers, so the tables stay for
// assistive tech only.
test.each([
  ['pull-requests', 'ci-status'],
  ['pull-requests', 'pr-age'],
  ['issues', 'issue-age'],
] as const)(
  'on %s the %s table is for screen readers only',
  async (tab, id) => {
    await open({
      tab,
      pullRequests: [pr('success', { createdAt: hoursAgo(24 * 15) })],
      issues: [issue({ createdAt: hoursAgo(2) })],
    });

    await expect.poll(() => shown(`#${id}-chart`)).toBe(true);
    const holder = find(`#${id}-table`)?.parentElement as HTMLElement;
    expect(holder.getBoundingClientRect().height).toBeLessThanOrEqual(1);
    expect(all(`#${id}-table tbody tr`).length).toBeGreaterThan(0);
  },
);

test('with no open pull requests the CI status and age cards say so instead of drawing zeroes', async () => {
  await open({ tab: 'pull-requests' });

  await expect.poll(() => shown('#ci-status-empty')).toBe(true);
  expect(shown('#ci-status-chart')).toBe(false);
  expect(shown('#pr-age-empty')).toBe(true);
  expect(shown('#pr-age-chart')).toBe(false);
  expect(shown('#repo-pr-ranking-empty')).toBe(true);
});

test('with no open issues the age and ranking cards say so', async () => {
  await open();

  await expect.poll(() => shown('#issue-age-empty')).toBe(true);
  expect(shown('#issue-age-chart')).toBe(false);
  expect(shown('#repo-issue-ranking-empty')).toBe(true);
});

test('each kind ranks its own busiest repos', async () => {
  await open({
    tab: 'pull-requests',
    pullRequests: [1, 2, 3, 4, 5].map((number) =>
      pr('success', { repo: 'alrayyes/pr-heavy', number }),
    ),
    issues: [1, 2].map((number) =>
      issue({ repo: 'alrayyes/issue-heavy', number }),
    ),
  });

  await expect.poll(() => rankRows('pr').length).toBe(1);
  expect(rankRows('pr')[0].textContent).toContain('alrayyes/pr-heavy');
  expect(rankCount('pr')).toBe('5');

  await showTab('Issues');
  await expect.poll(() => rankRows('issue').length).toBe(1);
  expect(rankRows('issue')[0].textContent).toContain('alrayyes/issue-heavy');
  expect(rankCount('issue')).toBe('2');
});

test('a capped ranking says how many more repos there are', async () => {
  await open({
    tab: 'pull-requests',
    pullRequests: Array.from({ length: 12 }, (_, i) =>
      pr('success', { repo: `alrayyes/repo-${i}` }),
    ),
  });

  await expect.poll(() => rankRows('pr').length).toBe(10);
  expect(text('#repo-pr-ranking-more')).toContain('2 more');
});

test('the age charts count issues and pull requests apart, a bar labelled with each count', async () => {
  await open({
    pullRequests: [pr('success', { createdAt: hoursAgo(24 * 15) })],
    issues: [
      issue({ number: 1, createdAt: hoursAgo(2) }),
      issue({ number: 2, createdAt: hoursAgo(48) }),
      issue({ number: 3, createdAt: hoursAgo(48) }),
    ],
  });

  await expect.poll(() => ageCount('issue', 'lt1')).toBe('1');
  expect(ageCount('issue', '1to3')).toBe('2');
  expect(ageCount('issue', '7to30')).toBe('0');

  await showTab('Pull requests');
  await expect.poll(() => ageCount('pr', '7to30')).toBe('1');
  expect(ageCount('pr', 'lt1')).toBe('0');
});

// ---- The filters ----

const twoRepos = {
  pullRequests: [
    pr('success', { repo: 'alrayyes/one', author: 'alice' }),
    pr('failure', { repo: 'alrayyes/two', author: 'bob' }),
  ],
  issues: [
    issue({ repo: 'alrayyes/one', number: 10, author: 'alice' }),
    issue({ repo: 'alrayyes/two', number: 11, author: 'bob' }),
  ],
};

test.each([
  ['repo', 'github:alrayyes/one'],
  ['author', 'github:alice'],
] as const)('a %s pick scopes the charts of both tabs', async (key, value) => {
  await open(twoRepos);
  await expect.poll(() => rankRows('issue').length).toBe(2);

  await pick(key, value);

  await expect.poll(() => rankRows('issue').length).toBe(1);
  expect(rankRows('issue')[0].textContent).toContain('alrayyes/one');
  await showTab('Pull requests');
  await expect.poll(() => rankRows('pr').length).toBe(1);
  expect(rankRows('pr')[0].textContent).toContain('alrayyes/one');
  expect(ciCount('success')).toBe('1');
  expect(ciCount('failure')).toBe('0');
});

test('the repo, author and label choices are those of the shown tab (#8418)', async () => {
  await open({
    pullRequests: [
      pr('success', {
        repo: 'alrayyes/one',
        author: 'alice',
        labels: [{ name: 'bug', color: 'd73a4a' }],
      }),
      pr('success', { repo: 'alrayyes/three', author: 'carol' }),
    ],
    issues: [
      issue({ repo: 'alrayyes/two', author: 'bob' }),
      issue({ repo: 'alrayyes/four', author: 'dan' }),
    ],
  });

  await expect
    .poll(() => dropdownNames('repo'))
    .toEqual(['alrayyes/four', 'alrayyes/two']);
  await expect.poll(() => dropdownNames('author')).toEqual(['bob', 'dan']);

  await showTab('Pull requests');
  await expect
    .poll(() => dropdownNames('repo'))
    .toEqual(['alrayyes/one', 'alrayyes/three']);
  await expect.poll(() => dropdownNames('author')).toEqual(['alice', 'carol']);
  expect(
    all('#shared-label-filter-panel .label-filter-option').map((el) =>
      el.textContent?.trim(),
    ),
  ).toEqual(['bug']);
});

test('a repo picked on a list page already applies here', async () => {
  saveFilters({ shared: { repo: 'github:alrayyes/one' } });
  await open({ ...twoRepos, tab: 'pull-requests' });

  await expect.poll(() => rankRows('pr').length).toBe(1);
  expect(rankRows('pr')[0].textContent).toContain('alrayyes/one');
  await expect.poll(() => picked('repo')).toEqual(['github:alrayyes/one']);
});

test('a status, created or updated pick saved by a list page has no effect here', async () => {
  saveFilters({
    shared: { created: '1440', updated: '1440' },
    pr: { status: 'failure' },
  });
  const old = { createdAt: hoursAgo(24 * 60) };
  await open({
    tab: 'pull-requests',
    pullRequests: [pr('success', old), pr('failure', old), pr('pending', old)],
  });

  await expect.poll(() => ciCount('success')).toBe('1');
  expect(ciCount('failure')).toBe('1');
  expect(ciCount('pending')).toBe('1');
  expect(ageCount('pr', '30plus')).toBe('3');
});

test('Hide Dependency Dashboard starts on, turns off, and stays off on the next visit', async () => {
  const data = {
    issues: [
      issue({
        number: 20,
        title: 'Dependency Dashboard',
        author: 'renovate[bot]',
        // The server flags a bot's housekeeping issue (#980).
        housekeeping: true,
      }),
      issue({ number: 21, title: 'A real issue' }),
    ],
  };
  const toggle = () => find('#issue-hide-dependency-dashboard') as HTMLElement;
  const first = await open(data);

  await expect.poll(() => rankCount('issue')).toBe('1');
  expect(toggle().getAttribute('aria-pressed')).toBe('true');
  expect(rankRows('issue')).toHaveLength(1);
  expect(ageCount('issue', 'lt1')).toBe('1');

  await userEvent.click(toggle());
  await expect.poll(() => rankCount('issue')).toBe('2');
  expect(rankRows('issue')).toHaveLength(1);

  await first.unmount();
  resetDashboardRead();
  await open(data);
  await expect.poll(() => rankCount('issue')).toBe('2');
  expect(toggle().getAttribute('aria-pressed')).toBe('false');
});

// ---- The filter card on a phone (#3189) ----

async function openCard(width: number) {
  await open({
    width,
    forges: [forge('github'), forge('forgejo')],
    pullRequests: [
      pr('success', { labels: [{ name: 'docs', color: 'ededed' }] }),
      pr('failure', {
        number: 2,
        forge: 'forgejo',
        repo: 'alrayyes/other',
        author: 'other',
        labels: [{ name: 'bug', color: 'ededed' }],
      }),
    ],
    issues: [issue()],
  });
  await expect.poll(() => rankRows('issue').length).toBe(1);
  // A phone folds the controls behind a Filters button (#6213).
  if (width <= 760)
    await page.getByRole('button', { name: 'Filters', exact: true }).click();
}

test('on a phone the Title input is 44px tall and stays on the page, not in the sheet', async () => {
  await openCard(390);

  expect(find('#insights-title-filter')?.getBoundingClientRect().height).toBe(
    44,
  );
  expect(find('#filter-sheet #insights-title-filter')).toBeNull();
});

test('on a phone every control sits the sheet gap below the one before it', async () => {
  await openCard(390);

  const boxes = [...(find('#filter-controls')?.children ?? [])]
    .filter((el) => el.tagName !== 'DATALIST')
    .filter((el) => getComputedStyle(el).display !== 'none')
    .map((el) => el.getBoundingClientRect());
  expect(boxes.length).toBeGreaterThan(1);
  for (let i = 1; i < boxes.length; i++) {
    expect(boxes[i].top - boxes[i - 1].bottom).toBe(12);
  }
});

test('at 820px the Title input is the shared 32px filter control', async () => {
  await openCard(820);

  // --filter-h: every filter control is one 32px size (#8331).
  const box = find('.filter-bar input[data-col="title"]');
  expect(Math.round(box?.getBoundingClientRect().height ?? 0)).toBe(32);
});

// ---- axe and overflow with real chart content ----

test.each(
  ['light', 'dark'].flatMap((theme) =>
    [390, 768, 1280].map((width) => ({ theme, width })),
  ),
)(
  'the Queued bar passes axe in $theme, $width px wide',
  async ({ theme, width }) => {
    document.documentElement.dataset.theme = theme;
    try {
      await open({
        tab: 'pull-requests',
        width,
        pullRequests: [pr('pending', { queuedOnly: true })],
      });
      await expect.poll(() => ciCount('queued')).toBe('1');
      expect(await axeViolations()).toEqual([]);
    } finally {
      delete document.documentElement.dataset.theme;
    }
  },
);

test.each([390, 1280])(
  'every tab with rate limit budgets and several repos is clean in axe without sideways scroll at %ipx',
  async (width) => {
    await open({
      tab: 'pull-requests',
      width,
      forges: [
        forge('github', {
          repoCount: 3,
          rateLimits: [
            {
              name: 'rest',
              limit: 5000,
              remaining: 4922,
              resetsAt: new Date(Date.now() + 41 * 60_000).toISOString(),
            },
          ],
        }),
        forge('forgejo'),
      ],
      pullRequests: [
        pr('success'),
        pr('failure'),
        pr('pending'),
        pr('none', { repo: 'alrayyes/other' }),
      ],
      issues: [issue(), issue({ repo: 'alrayyes/other', number: 2 })],
    });
    await expect.poll(() => ciCount('success')).toBe('1');
    expect(rankRows('pr')).toHaveLength(2);

    for (const [tab, drawn] of [
      ['Pull requests', '#repo-pr-ranking .rank-row'],
      ['Issues', '#repo-issue-ranking .rank-row'],
      ['Limits', '[data-forge="forgejo"] .rate-limit-note'],
    ] as const) {
      await showTab(tab);
      await expect.poll(() => shown(drawn), { message: tab }).toBe(true);
      expect(noOverflow(), tab).toBe(true);
      expect(await axeViolations(), tab).toEqual([]);
    }
  },
);

// ---- The count links (#6197): each opens the list showing the same number ----

const failing = (number: number, extra: Item = {}) =>
  pr('failure', { number, repo: 'alrayyes/app', ...extra });
const linked = {
  pullRequests: [
    failing(1),
    failing(2),
    failing(3),
    failing(4, { draft: true }),
    failing(5, { kind: 'dependency' }),
    failing(6, { kind: 'release' }),
    pr('pending', { number: 7, repo: 'alrayyes/app', failingCi: false }),
    pr('failure', { number: 8, repo: 'alrayyes/app', failingCi: false }),
  ],
  issues: [
    issue({ repo: 'alrayyes/app', number: 1 }),
    issue({
      repo: 'alrayyes/app',
      number: 2,
      title: 'Dependency Dashboard',
      housekeeping: true,
    }),
  ],
};

// The server leaves drafts out unless asked for them.
function serveLists() {
  window.fetch = ((input: RequestInfo | URL) => {
    const url = new URL(String(input), window.location.origin);
    const body =
      url.pathname === '/api/v1/dashboard'
        ? answer({
            issues: linked.issues,
            pullRequests:
              url.searchParams.get('includeDrafts') === 'true'
                ? linked.pullRequests
                : linked.pullRequests.filter((p) => !p.draft),
          })
        : url.pathname === '/api/v1/status'
          ? { phase: 'ready', version: 'dev' }
          : url.pathname === '/api/v1/settings/filter-state'
            ? {}
            : null;
    return Promise.resolve(
      new Response(JSON.stringify(body ?? {}), {
        status: body ? 200 : 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  }) as typeof fetch;
  // The live stream never connects: the list draws what it was answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
}

test.each([
  ['3 failing pull requests, open the Pull requests list', 'pulls', 3],
  ['1 failing bot pull request, open the Bots list', 'bots', 1],
  ['1 failing release pull request, open the Releases list', 'releases', 1],
  ['2 running pull requests, open the Pull requests list', 'pulls', 2],
  [
    '5 pull requests in alrayyes/app on GitHub, open the Pull requests list',
    'pulls',
    5,
  ],
  ['2 issues in alrayyes/app on GitHub, open the Issues list', 'issues', 2],
] as const)('"%s" opens that many rows', async (name, view, rows) => {
  // Only the Issues tab counts issues (#8502).
  const insights = await open({
    ...linked,
    pullRequests: linked.pullRequests.filter((p) => !p.draft),
    tab: view === 'issues' ? 'issues' : 'pull-requests',
  });
  if (view === 'issues') {
    await userEvent.click(
      find('#issue-hide-dependency-dashboard') as HTMLElement,
    );
  }
  const link = page.getByRole('link', { name, exact: true });
  await expect.element(link).toBeInTheDocument();
  const href = link.element().getAttribute('href') as string;
  const path = view === 'pulls' ? 'pull-requests' : view;
  expect(href).toContain(`/${path}.html?`);
  await insights.unmount();
  resetDashboardRead();

  serveLists();
  history.replaceState(history.state, '', href.slice(href.indexOf('?')));
  await render(Dashboard, {
    view,
    releasesBoard: view === 'releases' ? ReleasesBoard : undefined,
  });

  const list = view === 'issues' ? '#issue-rows' : '#pr-rows';
  await expect.poll(() => all(`${list} > .row`).length).toBe(rows);
});

test.each([390, 1280])(
  'the count links are clean in axe, target size included, without sideways scroll at %ipx',
  async (width) => {
    await open({ ...linked, width });
    for (const tab of ['Issues', 'Pull requests'] as const) {
      await showTab(tab);
      await expect.poll(() => shown('.count-link')).toBe(true);
      expect(await axeViolations([...AA, 'wcag22aa']), tab).toEqual([]);
      expect(noOverflow(), tab).toBe(true);
    }
  },
);
