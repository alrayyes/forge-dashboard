import axe from 'axe-core';
import type { Component } from 'svelte';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { body } from '#lib/data/releases-fixture.js';
import { AXE_TAGS } from '#lib/dialogs/dialog-axe.js';
import { actionError } from '../../../../tests/action-error-helper';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import Bots from './bots/+page.svelte';
import PullRequests from './pull-requests/+page.svelte';
import Releases from './releases/+page.svelte';

// A Forgejo row the forge says conflicts says so on every page that lists it:
// a conflict chip and no Out of date chip, and no Stopped chip over it. A
// refused Update branch that named a conflict leaves the row saying
// conflicting once the failure is dismissed. The real Bots, Pull requests and
// Releases pages are mounted over a stand-in answer from /api/v1/dashboard.
// Moved whole from tests/conflicting-bot-row.spec.ts (#5931): the pages only
// read the dashboard, so the component proves the same things.
// https://github.com/alrayyes/forge-dashboard/issues/6629

const table = generated as { forges: Record<string, object> };

const STOPPED =
  'Auto-merge stopped: merge conflict. Resolve it on the forge and it carries on.';

function pr(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'forgejo',
    repo: 'homelab/vps-docker',
    number: 2219,
    title: 'chore(deps): update dependency example to v2',
    url: 'https://example.com/pull/2219',
    author: 'renovate',
    draft: false,
    ci: 'success',
    labels: [] as { name: string; color: string }[],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    kind: 'dependency',
    mergeStatus: 'conflicting',
    conflictConfirmed: false,
    behind: true,
    outOfDate: true,
    autoMergeEnabled: true,
    autoMergeManager: 'dashboard',
    autoMerge: { state: 'stopped', code: 'conflict', message: STOPPED },
    status: {
      code: 'conflict',
      message: 'Conflict not confirmed',
      next: "The forge hasn't confirmed it. Update the branch to find out",
    },
    allowedActions: [
      {
        action: 'merge',
        blocked: {
          code: 'conflict',
          message: 'Merge conflict.',
          next: 'Resolve it on the forge to unlock Merge',
        },
      },
      { action: 'update_branch' },
      { action: 'cancel_auto_merge' },
      { action: 'close' },
    ],
    ...overrides,
  };
}

const PAGES = [
  { name: 'Bots', view: Bots, item: pr() },
  {
    name: 'Pull requests',
    view: PullRequests,
    item: pr({ author: 'someone', kind: 'regular' }),
  },
  {
    name: 'Releases',
    view: Releases,
    item: pr({
      author: 'release-please',
      kind: 'release',
      title: 'chore(main): release 1.2.3',
      labels: [{ name: 'autorelease: pending', color: 'ededed' }],
    }),
  },
];

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
let updates = 0;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
  '/api/v1/packages': () => ({ packages: [], registryReleases: [] }),
  '/api/v1/releases': () => body([]),
};

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const colorScheme = (value: string) =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: value ? [{ name: 'prefers-color-scheme', value }] : [],
  });

beforeEach(() => {
  clearState();
  teachShippedForges();
  updates = 0;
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
    if (path === '/api/v1/pull-requests/update-branch') {
      updates += 1;
      return Promise.resolve(
        json(
          actionError({
            code: 'conflict',
            message: "Can't update cleanly. Resolve the conflict on the forge.",
          }),
          409,
        ),
      );
    }
    // A description no case here reads.
    if (path === '/api/v1/pull-requests/details')
      return Promise.resolve(json({ error: 'not found' }, 404));
    // Once an update was refused the board is not read again, so a later
    // answer can't put back a row the page changed by mistake.
    if (path === '/api/v1/dashboard' && updates > 0)
      return new Promise<Response>(() => {});
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(async () => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await colorScheme('');
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

/** Answers the dashboard read with one pull request and draws its row. */
async function draw(
  view: Component,
  item: ReturnType<typeof pr>,
  width = 1280,
) {
  await page.viewport(width, 900);
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'forgejo',
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges.forgejo },
      },
    ],
    pullRequests: [item],
    issues: [],
    readIntervalSeconds: 60,
  });
  await render(view);
  await expect
    .poll(() => document.querySelectorAll('#pr-rows > .row').length)
    .toBe(1);
  return document.querySelector('#pr-rows > .row') as HTMLElement;
}

// Read off the live row each time: a redraw may replace the element.
const rowText = () =>
  document.querySelector('#pr-rows > .row')?.textContent ?? '';

// The merge pill's word, or null when the row draws none.
const pill = () =>
  document.querySelector('#pr-rows > .row .merge-pill')?.textContent?.trim() ??
  null;

test.for(
  ['light', 'dark'].flatMap((scheme) =>
    [390, 820, 1280].flatMap((width) =>
      PAGES.map((p) => ({ ...p, scheme, width })),
    ),
  ),
)(
  '$name page, $scheme, $width px: a conflicting row says so once, though its auto-merge stopped',
  async ({ view, item, scheme, width }) => {
    await colorScheme(scheme);
    await draw(view, item, width);

    await expect.poll(pill).toBe('Conflict not confirmed');
    // A conflict outranks the behind words, which a row says as "Behind <base>".
    expect(rowText()).not.toContain('Behind');
    // The Conflict chip says it; Stopped is not repeated on top (#6482).
    expect(rowText()).not.toContain('Stopped');

    const { violations } = await axe.run(document.body, { runOnly: AXE_TAGS });
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  },
);

test('a confirmed conflict reads Conflicting and says nothing about being behind', async () => {
  await draw(
    Bots,
    pr({
      conflictConfirmed: true,
      status: {
        code: 'conflict',
        message: 'Merge conflict',
        next: 'Resolve it on the forge to unlock Merge',
      },
    }),
  );
  await expect.poll(pill).toBe('Conflict');
  expect(rowText()).toContain('Merge conflict');
  expect(rowText()).not.toContain('Behind');
});

test('a Forgejo row with no conflict still says it is behind', async () => {
  await draw(
    Bots,
    pr({
      mergeStatus: 'mergeable',
      conflictConfirmed: undefined,
      autoMergeEnabled: false,
      autoMerge: undefined,
      status: {
        code: 'behind',
        message: 'Behind the base branch',
        next: 'Update the branch',
      },
      allowedActions: [{ action: 'update_branch' }, { action: 'close' }],
    }),
  );
  await expect.poll(rowText).toContain('Behind base. Update the branch.');
  expect(rowText()).not.toContain('Conflict');
});

test('a refused Update branch that names a conflict leaves the row conflicting once dismissed', async () => {
  const row = await draw(Bots, pr(), 390);
  await page
    .elementLocator(row)
    .getByRole('button', { name: 'Update branch' })
    .click();
  const toast = page.getByRole('button', { name: /^Dismiss notification/ });
  await expect.element(toast).toBeVisible();
  await toast.click();
  await expect.poll(() => toast.elements()).toHaveLength(0);

  expect(updates).toBe(1);
  expect(pill()).toBe('Conflict not confirmed');
  expect(rowText()).not.toContain('Behind');
});
