import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '../../data/forges';
import { teachShippedForges } from '../../data/forges-fixture.js';
import RepositoriesSection from './RepositoriesSection.svelte';

// The Repositories status line (#repositories-status) is a polite live region.
// A result is stale once the next action starts or a filter changes, and the
// same result twice must be a real change to the region, or a screen reader
// says nothing the second time.
// https://github.com/alrayyes/forge-dashboard/issues/1830
// Moved whole from tests/settings-repositories-status-line.spec.ts (#5931).

const REPOS = [
  { forge: 'github', fullName: 'acme/app' },
  { forge: 'forgejo', fullName: 'acme/infra' },
].map((r) => ({
  ...r,
  url: `https://example.test/${r.fullName}`,
  hasWebhook: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  canManageWebhooks: true,
}));

const ENABLED = 'Auto-update turned on by default.';

const realFetch = window.fetch;
let observer: MutationObserver | undefined;
// Every text the polite live region takes on.
let seen: string[] = [];

const line = () =>
  document.getElementById('repositories-status') as HTMLElement;
const text = () => line().innerText;
const says = (words: string) =>
  expect.poll(() => line().textContent?.trim()).toBe(words);
const saysOff = () =>
  expect.poll(() => line().textContent).toContain('Auto-update turned off');
// The default's switch: a press turns it the other way.
const autoUpdate = () =>
  page.getByRole('switch', { name: 'Auto-update', exact: true });

async function open(hold?: Promise<void>) {
  await page.viewport(1280, 720);
  window.fetch = (async (_path: string, init: RequestInit) => {
    if (hold && JSON.parse(String(init.body)).enabled === false) await hold;
    return new Response(null, { status: 204 });
  }) as unknown as typeof fetch;
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  teachShippedForges();
  settleDashboardRead({
    generatedAt: new Date().toISOString(),
    forges: [],
    pullRequests: [],
    issues: [],
    repos: REPOS,
    firstRefreshDone: true,
    // The schema's required fields the section never reads.
  } as never);
  const wrap = document.body.appendChild(document.createElement('div'));
  wrap.className = 'wrap';
  const card = wrap.appendChild(document.createElement('div'));
  card.className = 'card';
  await render(RepositoriesSection, { target: card });
  await expect
    .poll(() => document.querySelector('#repositories-rows tr'))
    .not.toBeNull();
  observer = new MutationObserver(() =>
    seen.push(line().textContent?.trim() ?? ''),
  );
  observer.observe(line(), {
    childList: true,
    characterData: true,
    subtree: true,
  });
}

afterEach(() => {
  observer?.disconnect();
  seen = [];
  window.fetch = realFetch;
  vi.restoreAllMocks();
  resetDashboardRead();
  resetForgeCapabilities();
});

test('the old text is gone as soon as the next action starts', async () => {
  let release = () => {};
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await open(hold);
  await autoUpdate().click();
  await says(ENABLED);

  await autoUpdate().click();
  // The disable calls are held, so this is the in-flight state.
  await expect.poll(text).toBe('Turning auto-update off by default…');
  expect(text()).not.toContain('turned on');
  release();
  await says('Auto-update turned off by default.');
});

test('the same result twice is announced twice', async () => {
  await open();
  for (const round of [1, 2]) {
    await autoUpdate().click();
    await says(ENABLED);
    await expect
      .poll(() => seen.filter((t) => t === ENABLED).length)
      .toBe(round);
    await autoUpdate().click();
    await saysOff();
  }
});

test('a filter change removes a result about the earlier list', async () => {
  await open();
  await autoUpdate().click();
  await says(ENABLED);

  // Both rows stay, so the Forge group does too.
  await page.getByRole('searchbox').fill('acme');
  await expect.poll(text).toBe('');

  await autoUpdate().click();
  await saysOff();
  await page.getByRole('radio', { name: /^Forgejo/, checked: false }).click();
  await expect.poll(text).toBe('');
});
