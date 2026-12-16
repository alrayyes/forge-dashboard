import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';
import { registerForgeCapabilities, resetForgeCapabilities } from './forges.js';

// Each Main branches row leads with its forge's mark, while the rows come from
// more than one forge. With one forge left it says nothing, so it is left off,
// as on the pull request rows.

const realFetch = window.fetch;

const row = (forge: string, fullName: string) => ({
  forge,
  fullName,
  url: `https://example.test/${fullName}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/${fullName}/actions/runs/1`,
  staleSince: null,
});

const hold = (rows: ReturnType<typeof row>[]) =>
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: new Date().toISOString(),
      forges: [],
      counts: {
        failed: 0,
        running: 0,
        none: 0,
        passed: rows.length,
        total: rows.length,
      },
      branches: rows,
    },
  } as never);

const rowOf = (name: string) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid="main-branch-row"]',
    ),
  ].find((r) => r.textContent?.includes(name));

beforeEach(async () => {
  await page.viewport(1280, 844);
  registerForgeCapabilities([
    { forge: 'github', capabilities: { brandMark: 'github', label: 'GitHub' } },
    {
      forge: 'forgejo',
      capabilities: { brandMark: 'forgejo', label: 'Forgejo' },
    },
    { forge: 'plain', capabilities: { brandMark: null, label: 'Plainforge' } },
  ]);
  window.fetch = (() =>
    Promise.resolve(
      new Response('{}', { status: 404 }),
    )) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  localStorage.clear();
});

test('a row leads with its forge mark, named for a screen reader, in place of the tag', async () => {
  hold([row('github', 'acme/one'), row('forgejo', 'acme/two')]);
  await render(Branches);
  await expect.poll(() => rowOf('acme/one')).toBeTruthy();

  const one = rowOf('acme/one') as HTMLElement;
  const mark = one.querySelector('[data-testid="main-branch-forge-mark"]');
  expect(mark?.querySelector('svg[data-mark="github"]')).not.toBeNull();
  expect(mark?.textContent?.trim()).toBe('GitHub');
  // It comes before the repository name.
  const name = one.querySelector('.mb-repo') as HTMLElement;
  expect(
    (mark?.compareDocumentPosition(name) ?? 0) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(one.querySelector('.forge-badge')).toBeNull();

  const two = rowOf('acme/two') as HTMLElement;
  expect(
    two
      .querySelector('[data-testid="main-branch-forge-mark"] svg')
      ?.getAttribute('data-mark'),
  ).toBe('forgejo');
});

test('with every row on one forge the mark is left off', async () => {
  hold([row('github', 'acme/one'), row('github', 'acme/two')]);
  await render(Branches);
  await expect.poll(() => rowOf('acme/one')).toBeTruthy();

  expect(
    document.querySelector('[data-testid="main-branch-forge-mark"]'),
  ).toBeNull();
  expect(document.querySelector('.mb-top .forge-badge')).toBeNull();
});

test('a forge with no mark keeps its tag, which names it once', async () => {
  hold([row('github', 'acme/one'), row('plain', 'acme/two')]);
  await render(Branches);
  await expect.poll(() => rowOf('acme/two')).toBeTruthy();

  const two = rowOf('acme/two') as HTMLElement;
  const slot = two.querySelector('[data-testid="main-branch-forge-mark"]');
  expect(slot?.querySelector('svg')).toBeNull();
  expect(slot?.querySelector('.forge-badge')?.textContent?.trim()).toBe(
    'Plainforge',
  );
  // The tag is the name, so no hidden copy reads it a second time.
  expect(slot?.querySelector('.sr-only')).toBeNull();
  expect(slot?.textContent?.match(/Plainforge/g)).toHaveLength(1);
  // A forge with a mark still has its hidden name.
  expect(
    rowOf('acme/one')?.querySelector('.mb-forge .sr-only')?.textContent,
  ).toBe('GitHub');
});
