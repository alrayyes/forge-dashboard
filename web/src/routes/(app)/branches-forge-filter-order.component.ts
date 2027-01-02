import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import Branches from './+page.svelte';

// The forges come from the dashboard read, which may answer after the branches
// are on screen (#8857). The Forge filter has to follow whichever lands last.

const realFetch = window.fetch;

beforeEach(() => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  localStorage.clear();
});

const answer = (extra: object) =>
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    ...extra,
  } as never);

const forgeGroup = () =>
  document.querySelector('[aria-labelledby="mb-forge-label"]') as HTMLElement;

test('the Forge filter appears when the forges are learnt after the branches', async () => {
  await page.viewport(1280, 800);
  const mainBranches = {
    generatedAt: new Date().toISOString(),
    forges: [],
    counts: { failed: 0, running: 0, none: 0, passed: 1, total: 1 },
    branches: [
      {
        forge: 'foundry',
        fullName: 'acme/one',
        url: 'https://example.test/acme/one',
        branch: 'main',
        status: 'passed',
        commit: null,
        failingJobs: [],
        finishedAt: new Date().toISOString(),
        durationSeconds: 60,
        runUrl: 'https://example.test/acme/one/actions/runs/1',
        staleSince: null,
      },
    ],
  };
  answer({ forges: [], mainBranches });
  await render(Branches);
  await expect.poll(forgeGroup).not.toBeNull();
  expect(forgeGroup().hidden).toBe(true);

  answer({ forges: [{ forge: 'foundry' }, { forge: 'anvil' }] });

  await expect.poll(() => forgeGroup().hidden).toBe(false);
});
