import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// The "Hide Dependency Dashboard" toggle: on by default on the issues board,
// switchable, and absent from the pull requests board. The real Dashboard is
// mounted over a stand-in answer from /api/v1/dashboard, with the app's
// styles. Moved from tests/dashboard.spec.ts, "Dependency Dashboard filter"
// (#5931). The reload persistence test stays in e2e: it needs a real reload.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

beforeEach(() => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  sessionStorage.clear();
  localStorage.clear();
  // The filters are kept in a cookie, which outlives the file that set it.
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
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
  localStorage.clear();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  sessionStorage.clear();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const now = Date.now();
const stamp = new Date(now).toISOString();

const DEPENDENCY_DASHBOARD_ISSUE = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 1,
  title: 'Dependency Dashboard',
  url: 'https://example.com/1',
  author: 'renovate[bot]',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
};
const REAL_ISSUE = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 2,
  title: 'A real bug report',
  url: 'https://example.com/2',
  author: 'someone',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
};
const NAMED_LIKE_IT_PR = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 3,
  title: 'Dependency Dashboard',
  url: 'https://example.com/3',
  author: 'someone',
  draft: false,
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  ci: 'none',
};

// The server flags a bot's housekeeping issue by its title and leaves it out
// of the open count; the page hides what is flagged (#980).
const flagged = (items: object[]) =>
  items.map((i) => ({
    ...i,
    housekeeping:
      (i as { title: string }).title.trim() === 'Dependency Dashboard',
  }));

async function mountWith(
  view: 'issues' | 'pulls',
  items: { pullRequests?: object[]; issues?: object[] },
) {
  const issues = flagged(items.issues ?? []);
  answer = {
    generatedAt: stamp,
    forges: [
      {
        forge: 'github',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    repos: [],
    pullRequests: items.pullRequests ?? [],
    issues,
    openIssueCount: issues.filter((i) => !i.housekeeping).length,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  await render(Dashboard, { view });
}

const issueRows = () =>
  document.querySelectorAll('#issue-rows > .row') as NodeListOf<HTMLElement>;
const prRows = () => document.querySelectorAll('#pr-rows > .row').length;
const toggle = () =>
  document.querySelector('#issue-hide-dependency-dashboard') as HTMLElement;

async function mountIssues() {
  await mountWith('issues', {
    issues: [DEPENDENCY_DASHBOARD_ISSUE, REAL_ISSUE],
  });
  // The default-on Hide Dependency Dashboard filter is already narrowing the
  // board, so the count reads "shown of total" like any other active filter.
  await expect
    .poll(() => document.querySelector('#result-count')?.textContent?.trim())
    .toBe('1 of 2 issues');
  await expect.poll(() => issueRows().length).toBe(1);
}

test('is hidden from the issues board by default, without hiding a real issue', async () => {
  await mountIssues();

  expect(issueRows()).toHaveLength(1);
  expect(issueRows()[0].textContent).toContain('A real bug report');
  expect(document.querySelector('#issue-rows')?.textContent).not.toContain(
    'Dependency Dashboard',
  );
});

test('turning the toggle off brings it back, and turning it on again hides it', async () => {
  await mountIssues();
  await expect.element(toggle()).toHaveAttribute('aria-pressed', 'true');

  await page.elementLocator(toggle()).click();
  await expect.element(toggle()).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => issueRows().length).toBe(2);

  await page.elementLocator(toggle()).click();
  await expect.element(toggle()).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => issueRows().length).toBe(1);
});

test('has no effect on the pull requests board', async () => {
  await mountWith('pulls', { pullRequests: [NAMED_LIKE_IT_PR] });

  await expect.poll(prRows).toBe(1);
  expect(
    document
      .querySelector('section[aria-label="Open pull requests"]')
      ?.querySelectorAll('#issue-hide-dependency-dashboard'),
  ).toHaveLength(0);
});
