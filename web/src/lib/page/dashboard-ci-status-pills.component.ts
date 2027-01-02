import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// #2084: the board header has no "CI status" pulldown. The quick pills say
// the same thing, a "No checks" pill covers the state they lacked, and a
// status saved by the old pulldown is ignored. The real Dashboard is mounted
// over a stand-in answer from /api/v1/dashboard. Moved whole from
// tests/ci-status-pulldown-gone.spec.ts (#5931): the page only reads the
// dashboard and the saved filters.
// https://github.com/alrayyes/forge-dashboard/issues/2084

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The filters are kept in a cookie that the next test would read too.
function forgetState() {
  sessionStorage.clear();
  localStorage.clear();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

const stamp = new Date().toISOString();

const pr = (number: number, extra: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: 'acme/app',
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/pull/${number}`,
  author: 'claude',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: stamp,
  updatedAt: stamp,
  mergeStatus: 'mergeable',
  kind: 'regular',
  ...extra,
});

// A dependency bump, which the Pull requests page leaves to the Bots page.
const bump = (number: number, extra: Record<string, unknown> = {}) =>
  pr(number, {
    title: `Bump package-${number} from 1.0.0 to 1.0.1`,
    author: 'dependabot',
    kind: 'dependency',
    ...extra,
  });

const PRS = [
  pr(1, { ci: 'success' }),
  pr(2, { ci: 'failure' }),
  pr(3, { ci: 'none' }),
  bump(20, { ci: 'success' }),
  bump(21, { ci: 'none' }),
];

// What the server holds of the person's filters.
let saved: unknown = {};

async function open() {
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard')
      return Promise.resolve(
        json({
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
          pullRequests: PRS,
          issues: [],
          openIssueCount: 0,
          hiddenDrafts: 0,
          readIntervalSeconds: 30,
        }),
      );
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json(saved));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await render(Dashboard, { view: 'pulls' });
}

beforeEach(async () => {
  // The page keeps its last answer in the tab and draws it before the first
  // read, so a test starts with none.
  forgetState();
  saved = {};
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
  await page.viewport(1280, 900);
});

afterEach(() => {
  forgetState();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const rows = () => [...document.querySelectorAll('#pr-rows > .row')];

const pill = (name: string) =>
  document.querySelector(
    `.filter-bar .quick-pills[data-group="ci"] [data-pill="${name}"]`,
  ) as HTMLButtonElement;

test('the Failing CI pill is offered when something fails', async () => {
  await open();
  await expect.poll(() => rows().length, { timeout: 5000 }).toBe(3);

  await expect.element(page.elementLocator(pill('failing'))).toBeVisible();
  // A pill nothing matches is still drawn, so "offered" is the missing mark.
  expect(pill('failing').dataset.noMatch).toBeUndefined();
});

test('No checks is offered for a pull request with no checks, and lists those', async () => {
  await open();
  await expect.poll(() => rows().length, { timeout: 5000 }).toBe(3);

  const none = page.elementLocator(pill('no-checks'));
  expect(pill('no-checks').textContent?.replace(/\s+/g, ' ')).toContain(
    'No checks',
  );
  await none.click();
  await expect.element(none).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => rows().length).toBe(1);
  expect(rows()[0].textContent).toContain('Pull request 3');

  await page.elementLocator(pill('all')).click();
  await expect.poll(() => rows().length).toBe(3);
});

test('a saved CI status is ignored, not turned into a pill', async () => {
  // The saved title matches every row: it shows the saved copy was applied.
  saved = {
    shared: { title: 'Pull request' },
    pr: { status: 'failure' },
    issue: {},
    view: {},
  };
  await open();
  await expect
    .poll(
      () =>
        document.querySelector<HTMLInputElement>('input[data-col="title"]')
          ?.value,
      { timeout: 5000 },
    )
    .toBe('Pull request');

  expect(rows()).toHaveLength(3);
  expect(pill('failing').getAttribute('aria-checked')).toBe('false');
  expect(document.querySelector('#held-picks .held-pick-clear')).toBeNull();
});
