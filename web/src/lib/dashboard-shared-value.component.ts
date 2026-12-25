import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../tests/generated/forge-capabilities.json';
import Dashboard from './Dashboard.svelte';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';

// A filter with nothing picked shows the value every result shares in place of
// "All" (#8585). The real Dashboard over a stand-in answer.

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
let saved: string[] = [];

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
    if (path === '/api/v1/settings/filter-state') {
      if (init?.body) saved.push(String(init.body));
      return Promise.resolve(json({}));
    }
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

const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString();

// One GitHub and one Forgejo pull request. Only the Forgejo one conflicts, so
// picking Conflicting leaves results that share a forge, an auto-merge setting,
// a label and an age.
const PRS = [
  pr({
    number: 1,
    title: 'Plain ready',
    createdAt: daysAgo(60),
    updatedAt: daysAgo(60),
  }),
  pr({
    number: 2,
    title: 'Forgejo PR',
    forge: 'forgejo',
    repo: 'ryan/infra',
    mergeStatus: 'conflicting',
    autoMergeEnabled: false,
    labels: [{ name: 'infra' }],
    createdAt: daysAgo(10),
    updatedAt: daysAgo(10),
  }),
];

beforeEach(async () => {
  answer = {
    generatedAt: stamp,
    forges: ['github', 'forgejo'].map((forge) => ({
      forge,
      reachable: true,
      repoCount: 1,
      capabilities: { ...table.forges[forge] },
    })),
    repos: [],
    pullRequests: PRS,
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await page.viewport(1280, 900);
  screen = await render(Dashboard, { view: 'pulls' });
  await expect.poll(rows, { timeout: 5000 }).toBe(2);
});

let screen: Awaited<ReturnType<typeof render>>;

const rows = () => document.querySelectorAll('#pr-rows > .row').length;
const bar = () => document.querySelector('.filter-bar') as HTMLElement;
const pill = (groupName: string, id: string) =>
  bar().querySelector(
    `.quick-pills[data-group="${groupName}"] [data-pill="${id}"]`,
  ) as HTMLButtonElement;
const segment = (value: string) =>
  bar().querySelector(`.am-group [data-am="${value}"]`) as HTMLButtonElement;
const select = (col: string) =>
  bar().querySelector(`select[data-col="${col}"]`) as HTMLSelectElement;
const labelPicker = () =>
  bar().querySelector('[aria-label^="Filter by label"]') as HTMLButtonElement;
const checked = (b: HTMLElement) => b.getAttribute('aria-checked') === 'true';

const narrow = async () => {
  await userEvent.click(pill('merge', 'conflicting'));
  await expect.poll(rows).toBe(1);
};

test('the forge every result is on is shown in place of All', async () => {
  await narrow();
  const all = pill('forge', 'all');
  const forgejo = pill('forge', 'forgejo');
  expect(all.checkVisibility()).toBe(false);
  expect(checked(forgejo)).toBe(true);
  expect(forgejo.tabIndex).toBe(0);
  expect((await axe.run(bar())).violations).toEqual([]);
});

test('pressing the shown value changes nothing and saves no pick', async () => {
  await narrow();
  await userEvent.click(pill('forge', 'forgejo'));
  expect(rows()).toBe(1);
  await userEvent.click(pill('merge', 'all'));
  await expect.poll(rows).toBe(2);
  expect(checked(pill('forge', 'all'))).toBe(true);
  expect(pill('forge', 'all').checkVisibility()).toBe(true);
});

test('a segmented filter shows it too, and Any comes back', async () => {
  await narrow();
  expect(checked(segment('off'))).toBe(true);
  expect(segment('any').checkVisibility()).toBe(false);
  await userEvent.click(segment('off'));
  await userEvent.click(pill('merge', 'all'));
  await expect.poll(rows).toBe(2);
  expect(checked(segment('any'))).toBe(true);
  expect(segment('any').checkVisibility()).toBe(true);
});

test('the Label picker and a date filter name it, with nothing picked', async () => {
  await narrow();
  expect(labelPicker().textContent).toContain('infra');
  // Under 30 days is the one range that holds a ten day old pull request.
  expect(select('created').value).toBe('43200');
  await userEvent.click(pill('merge', 'all'));
  await expect.poll(rows).toBe(2);
  expect(labelPicker().textContent).not.toContain('infra');
  expect(select('created').value).toBe('');
});

test('picking Any on a date filter keeps the shared range and saves none', async () => {
  // Over one row the date filters are hidden, so two share the range.
  const again = pr({
    number: 3,
    title: 'Another conflict',
    forge: 'forgejo',
    repo: 'ryan/infra',
    mergeStatus: 'conflicting',
    createdAt: daysAgo(10),
    updatedAt: daysAgo(10),
  });
  screen.unmount();
  sessionStorage.clear();
  answer = { ...(answer as object), pullRequests: [...PRS, again] };
  await render(Dashboard, { view: 'pulls' });
  await expect.poll(rows, { timeout: 5000 }).toBe(3);
  await userEvent.click(pill('merge', 'conflicting'));
  await expect.poll(rows).toBe(2);
  saved = [];

  await userEvent.selectOptions(select('created'), '');

  await expect.poll(() => select('created').value).toBe('43200');
  await userEvent.click(pill('merge', 'all'));
  await expect.poll(rows).toBe(3);
  expect(select('created').value).toBe('');
  expect(saved.join()).not.toContain('43200');
});

test('a reset leaves focus on the value shown in place of All', async () => {
  await userEvent.click(pill('forge', 'github'));
  await expect.poll(rows).toBe(1);
  await userEvent.click(pill('merge', 'conflicting'));
  await expect.poll(rows).toBe(0);
  await userEvent.click(
    page.getByRole('button', { name: 'Show all forges', exact: true }),
  );

  await expect.poll(rows).toBe(1);
  await expect
    .poll(() => document.activeElement)
    .toBe(pill('forge', 'forgejo'));
});

test("the user's own pick is left as it is", async () => {
  await userEvent.click(pill('forge', 'forgejo'));
  await expect.poll(rows).toBe(1);
  expect(pill('forge', 'all').checkVisibility()).toBe(true);
});
