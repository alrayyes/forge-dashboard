import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import Branches from './+page.svelte';

// A refresh can take a Main branches row off the screen while its dialog is
// open, or while a link in it has focus. Focus then lands on a named control of
// the bar, never on the page body (#7309). No server behind it.

const realFetch = window.fetch;

const row = (name: string, minutesOld: number, status = 'passed') => ({
  forge: 'github',
  fullName: `acme/${name}`,
  url: `https://example.test/acme/${name}`,
  branch: 'main',
  status,
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change (#404)',
    author: 'somebody',
    committedAt: new Date(
      Date.UTC(2026, 9, 1) - minutesOld * 60_000,
    ).toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/acme/${name}/actions/runs/1`,
  staleSince: null,
  advisories: {
    state: 'ok',
    count: 1,
    severity: 'high',
    url: `https://example.test/acme/${name}/security`,
  },
  latestRelease: {
    tag: 'v1.0.0',
    url: `https://example.test/acme/${name}/releases/v1.0.0`,
  },
});

const target = row('target', 0);
const others = Array.from({ length: 30 }, (_, i) => row(`other${i}`, i + 1));

// What the page's own read answers next.
let served: ReturnType<typeof row>[] = [];
let readAt = 0;
const list = () => ({
  generatedAt: new Date(readAt).toISOString(),
  forges: [],
  branches: served,
});

beforeEach(async () => {
  teachShippedForges();
  await page.viewport(1280, 844);
  readAt = Date.now();
  served = [target, ...others];
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    return Promise.resolve(
      url.includes('/api/v1/main-branches')
        ? new Response(JSON.stringify(list()), { status: 200 })
        : new Response('{}', { status: 404 }),
    );
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  resetForgeCapabilities();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

const rowOf = (name: string) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid="main-branch-row"]',
    ),
  ].find((r) => r.querySelector(`.mb-repo[title="acme/${name}"]`));

const mount = async () => {
  settleDashboardRead({
    generatedAt: new Date(readAt).toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: list(),
  } as never);
  await render(Branches);
  await expect.poll(() => rowOf('target')).toBeDefined();
};

// A tab shown again reads the page once more, which is the refresh here.
const refresh = (next: ReturnType<typeof row>[]) => {
  served = next;
  readAt += 5000;
  document.dispatchEvent(new Event('visibilitychange'));
};

const dialogs = {
  pipeline: '.ci-host button',
  advisories: '[data-testid="main-branch-advisories"]',
  release: '[data-testid="main-branch-release"]',
  commit: '.mb-ref',
};

const open = async (selector: string) => {
  const opener = rowOf('target')?.querySelector<HTMLElement>(selector);
  if (!opener) throw new Error(`no ${selector}`);
  opener.focus();
  await userEvent.keyboard('{Enter}');
  await expect
    .poll(() => document.querySelector('dialog[open]'))
    .not.toBeNull();
  return opener;
};

const close = async () => {
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => document.querySelector('dialog[open]')).toBeNull();
};

const focused = () =>
  document.activeElement?.id || document.activeElement?.tagName;

const violations = async () =>
  (
    await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    })
  ).violations.map((v) => v.id);

for (const [dialog, selector] of Object.entries(dialogs)) {
  test(`the ${dialog} dialog, its row filtered out, closes onto the search box`, async () => {
    // A red one too: Passing has to narrow something to be picked (#8585).
    served = [...served, { ...row('red', 31), status: 'failed' }];
    await mount();
    await userEvent.click(
      document.querySelector(
        '.filter-controls [data-status="passed"]',
      ) as Element,
    );
    await open(selector);

    refresh([{ ...target, status: 'failed' }, ...others]);
    await expect.poll(() => rowOf('target')).toBeUndefined();
    await close();

    await expect.poll(focused).toBe('mb-search');
    expect(await violations()).toEqual([]);
  });

  test(`the ${dialog} dialog, its row still there, closes onto its opener`, async () => {
    await mount();
    const opener = await open(selector);

    refresh([{ ...target, durationSeconds: 90 }, ...others]);
    await close();

    await expect.poll(() => document.activeElement).toBe(opener);
  });
}

test('a row moved to another page: the dialog closes onto the search box', async () => {
  await mount();
  await page
    .getByRole('combobox', { name: 'Results per page' })
    .selectOptions('10');
  await open(dialogs.pipeline);

  refresh([row('target', 100), ...others]);
  await expect.poll(() => rowOf('target')).toBeUndefined();
  await close();

  await expect.poll(focused).toBe('mb-search');
});

test('on a phone the dialog closes onto the Filters button', async () => {
  await page.viewport(390, 844);
  await mount();
  await open(dialogs.pipeline);

  refresh(others);
  await expect.poll(() => rowOf('target')).toBeUndefined();
  await close();

  await expect.poll(focused).toBe('filters-button');
});

test('a focused link in a row a refresh removes hands focus to the search box', async () => {
  await mount();
  rowOf('target')?.querySelector<HTMLElement>('.mb-repo')?.focus();

  refresh(others);
  await expect.poll(() => rowOf('target')).toBeUndefined();

  await expect.poll(focused).toBe('mb-search');
});

test('a refresh that keeps the focused row leaves focus on its link', async () => {
  await mount();
  const link = rowOf('target')?.querySelector<HTMLElement>('.mb-repo');
  link?.focus();

  refresh([{ ...target, durationSeconds: 90 }, ...others]);
  await new Promise((r) => setTimeout(r, 100));

  expect(document.activeElement).toBe(link);
});

test('a row that stays but loses the number closes onto its repository link', async () => {
  await mount();
  await open(dialogs.commit);

  const commit = { ...target.commit, subject: 'fix: another change' };
  refresh([{ ...target, commit }, ...others]);
  await expect.poll(() => rowOf('target')?.querySelector('.mb-ref')).toBeNull();
  await close();

  await expect
    .poll(() => document.activeElement)
    .toBe(rowOf('target')?.querySelector('.mb-repo'));
});
