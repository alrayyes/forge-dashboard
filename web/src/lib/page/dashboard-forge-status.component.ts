import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import Dashboard from './Dashboard.svelte';

// What the live status says about a forge that is down or short of budget:
// the classified reason in the Forge status details, the rate-limit budgets
// with their reset, and the headline once a snapshot reports one recovered.
// The real Dashboard is mounted over stand-in answers, with the app's styles.
// Moved from tests/dashboard.spec.ts, the unreachable and rate-limited forge
// tests and "rate-limit details in the live status (#361)" (#5931).

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;
let unstubbed: string[] = [];
let board: unknown = {};
let refresh: (() => Promise<Response>) | undefined;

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
  teachShippedForges();
  refresh = undefined;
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
    if (path === '/api/v1/dashboard/refresh' && refresh) return refresh();
    if (path === '/api/v1/dashboard') return Promise.resolve(json(board));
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
  const left = unstubbed;
  unstubbed = [];
  expect(left, 'requests with no stubbed answer').toEqual([]);
});

const GITHUB_HELP =
  'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api';

const budget = (
  name: string,
  limit: number,
  remaining: number,
  at: string,
) => ({
  name,
  limit,
  remaining,
  resetsAt: at,
  helpUrl: GITHUB_HELP,
});

// One forge's entry as the server sends it: up with one repository unless the
// test says otherwise.
const forgeHealth = (forge: string, over: Record<string, unknown> = {}) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

const snapshot = (forges: object[]) => ({
  generatedAt: new Date().toISOString(),
  forges,
  repos: [],
  pullRequests: [],
  issues: [],
  openIssueCount: 0,
  readIntervalSeconds: 30,
});

const inMinutes = (minutes: number) =>
  new Date(Date.now() + minutes * 60 * 1000).toISOString();

async function mountPulls(forges: object[]) {
  board = snapshot(forges);
  await page.viewport(1280, 900);
  await render(Dashboard, { view: 'pulls' });
}

// An element once the page has drawn it, as a locator that retries.
async function find(selector: string) {
  await vi.waitFor(() => {
    if (!document.querySelector(selector)) throw new Error(`no ${selector}`);
  });
  return page.elementLocator(document.querySelector(selector) as HTMLElement);
}

// The text of an element, normalised, or '' while it is not drawn.
const textOf = (selector: string) =>
  (document.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ');

// A locator's element text, whitespace normalised.
const textIn = (locator: { element(): Element }) =>
  (locator.element().textContent ?? '').replace(/\s+/g, ' ');

// The details of the live status in the card header, which say what the rate
// limit banner used to (#6350).
async function openForgeStatus() {
  const opener = await find('.live-status-button');
  await expect.element(opener).toBeVisible();
  await opener.click();
  const dialog = page.getByRole('dialog', { name: 'Forge status' });
  await expect.element(dialog).toBeVisible();
  return dialog;
}

test('an unreachable forge shows a friendly reason, not the raw technical string', async () => {
  // #229: the raw string is unfriendly and impossible to act on, so a
  // classified, actionable headline is what is primary; #3719 says the outage
  // once, in the status details. The raw string and its disclosure are gone.
  await mountPulls([
    forgeHealth('github', {
      reachable: false,
      repoCount: 0,
      error: 'github: GET /user/repos: 401 Bad credentials',
      errorKind: 'unauthorized',
    }),
  ]);

  const dialog = await openForgeStatus();
  await expect
    .poll(() => textIn(dialog))
    .toContain('Reconnect the account in Settings.');
  await find('#forge-health');
  expect(textOf('#forge-health')).not.toContain('401 Bad credentials');
  expect(document.querySelectorAll('details.forge-health-detail')).toHaveLength(
    0,
  );
});

test('a rate-limited forge does not repeat the exceeded-budget banner underneath its own chip', async () => {
  // #361's rate limit details already give rate_limited a more detailed home
  // than the per-forge headline and disclosure. With no budget to show, the
  // unreachable banner says the limit stopped the read, not that GitHub is
  // down (#6344).
  await mountPulls([
    forgeHealth('github', {
      reachable: false,
      repoCount: 0,
      error:
        'github: GET /user/repos: API rate limit exceeded for user ID 511318. (resets 2026-09-14T14:00:00Z)',
      errorKind: 'rate_limited',
    }),
  ]);

  const dialog = await openForgeStatus();
  await expect.poll(() => textIn(dialog)).not.toContain('unreachable');
  await find('#forge-health');
  expect(textOf('#forge-health')).not.toContain('Rate limit exceeded');
  expect(
    document.querySelectorAll('#forge-health details.forge-health-detail'),
  ).toHaveLength(0);
});

test('an unreachable forge with no recognized error kind still shows a friendly, forge-named reason', async () => {
  await mountPulls([
    forgeHealth('forgejo', {
      reachable: false,
      repoCount: 0,
      error: 'forgejo: GET /user/repos: unexpected EOF',
      errorKind: 'unknown',
    }),
  ]);

  const dialog = await openForgeStatus();
  await expect
    .poll(() => textIn(dialog))
    .toContain('Something went wrong talking to it.');
  expect(document.querySelectorAll('details.forge-health-detail')).toHaveLength(
    0,
  );
});

test('a forge reporting a healthy rate-limit budget does not show the numeric gauge here, nor the exceeded banner', async () => {
  // The numeric gauge lives on Insights.
  await mountPulls([
    forgeHealth('github', {
      repoCount: 3,
      rateLimits: [budget('rest', 5000, 4922, inMinutes(41))],
    }),
  ]);

  await expect.element(await find('.live-status-button')).toBeVisible();
  await find('#forge-health');
  expect(textOf('#forge-health')).not.toContain('4,922');
  expect(document.querySelectorAll('.forge-health-budget')).toHaveLength(0);
  expect(document.querySelectorAll('.forge-health-ratelimit')).toHaveLength(0);
});

test('an exhausted budget is named by the live status, with its reset in the details', async () => {
  await mountPulls([
    forgeHealth('github', {
      repoCount: 3,
      rateLimits: [budget('rest', 5000, 0, inMinutes(1.5))],
    }),
  ]);

  const dialog = await openForgeStatus();
  await expect.poll(() => textIn(dialog)).toContain('Budget spent');
  await expect
    .poll(() => textIn(dialog))
    .toMatch(/REST\s*0 of 5,000 left[\s\S]*resets/);
});

test('says it once per forge when both REST and GraphQL are out (#755)', async () => {
  const at = inMinutes(5);
  await mountPulls([
    forgeHealth('github', {
      repoCount: 3,
      rateLimits: [budget('graphql', 5000, 0, at), budget('rest', 5000, 0, at)],
    }),
  ]);

  const dialog = await openForgeStatus();
  expect(dialog.element().querySelectorAll('h3')).toHaveLength(1);
});

test('clears once a fresh snapshot reports the budget recovered', async () => {
  await mountPulls([
    forgeHealth('github', {
      repoCount: 3,
      rateLimits: [budget('rest', 5000, 0, inMinutes(1))],
    }),
  ]);
  await expect.poll(() => textOf('.live-status')).toContain('budget spent');

  refresh = () =>
    Promise.resolve(
      json(
        snapshot([
          forgeHealth('github', {
            repoCount: 3,
            rateLimits: [budget('rest', 5000, 5000, inMinutes(60))],
          }),
        ]),
      ),
    );
  await (await find('#force-refresh-button')).click();

  await expect.poll(() => textOf('.live-status')).not.toContain('budget spent');
});

test('a budget under 5% but not yet exhausted is not called spent', async () => {
  await mountPulls([
    forgeHealth('github', {
      repoCount: 3,
      rateLimits: [budget('graphql', 5000, 40, inMinutes(5))],
    }),
  ]);

  const dialog = await openForgeStatus();
  await expect
    .poll(() => textIn(dialog))
    .toMatch(/GraphQL\s*40 of 5,000 points left[\s\S]*resets/);
  await expect.poll(() => textIn(dialog)).not.toContain('Budget spent');
});

test('an exceeded budget and a low-but-not-exhausted budget both show at once, distinctly', async () => {
  const at = inMinutes(5);
  await mountPulls([
    forgeHealth('github', {
      repoCount: 3,
      rateLimits: [
        budget('graphql', 5000, 0, at),
        budget('rest', 5000, 40, at),
      ],
    }),
  ]);

  const dialog = await openForgeStatus();
  await expect
    .poll(() => textIn(dialog))
    .toMatch(/GraphQL\s*0 of 5,000 points left/);
  await expect.poll(() => textIn(dialog)).toMatch(/REST\s*40 of 5,000 left/);
});
