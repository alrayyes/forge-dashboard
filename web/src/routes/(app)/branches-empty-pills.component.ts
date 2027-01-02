import axe from 'axe-core';
import { createRawSnippet, mount as svelteMount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { settingsSummaryBody } from '../../../../tests/settings-body-helper';
import '../../style.css';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../lib/data/dashboard-read.svelte.js';
import { teachShippedForges } from '../../lib/data/forges-fixture';
import { fullDashboard } from '../../lib/data/pull-dashboard-fixture';
import { body as releasesBody } from '../../lib/data/releases-fixture';
import { flushPendingSave } from '../../lib/filters.js';
import Layout from './+layout.svelte';
import Branches from './+page.svelte';

// Main branches draws its Status, Advisories and Release pills as the list
// pages do (#8494): every one, dimmed and still pressable when no row has it.
// A component test: the page's own markup over one snapshot.

const realFetch = window.fetch;

const row = {
  forge: 'foundry',
  fullName: 'acme/app',
  url: 'https://example.test/acme/app',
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
  runUrl: 'https://example.test/acme/app/actions/runs/1',
  latestRelease: {
    tag: 'v1.0.0',
    url: 'https://example.test/acme/app/releases/tag/v1.0.0',
    publishedAt: new Date().toISOString(),
  },
  staleSince: null,
};

const published = {
  forge: 'foundry',
  fullName: 'acme/app',
  type: 'npm',
  name: 'app',
  version: '1.0.0',
  url: '',
  at: new Date().toISOString(),
};

const clearCookies = () => {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
};

let leaked: object[] = [];

beforeEach(() => {
  clearCookies();
  leaked = [];
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/api/v1/packages'))
      return Promise.resolve(
        new Response(JSON.stringify({ packages: [published] })),
      );
    if (url.includes('/api/v1/secret-alerts'))
      return Promise.resolve(new Response(JSON.stringify({ alerts: leaked })));
    return new Promise<Response>(() => {});
  }) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  clearCookies();
  localStorage.clear();
});

const rows = () =>
  document.querySelectorAll('[data-testid="main-branch-row"]').length;
const pill = (group: string, name: string) => {
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>(
      `[aria-labelledby="${group}-label"] .filter-pill`,
    ),
  ].find((b) => b.textContent?.trim().startsWith(name));
  if (!found) throw new Error(`no "${name}" pill`);
  return found;
};

const mount = async () => {
  await page.viewport(1280, 844);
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
      branches: [row],
    },
  } as never);
  await render(Branches);
  await expect.poll(rows).toBe(1);
  // The Package group waits for the packages: this row published one.
  await expect.poll(() => pill('mb-package', 'None')).toBeTruthy();
};

test.each([
  ['mb-status', 'Failing'],
  ['mb-status', 'No pipeline'],
  ['mb-advisories', 'Leaked secret'],
  ['mb-advisories', 'Has alerts'],
  ['mb-advisories', 'No alerts'],
  ['mb-release', 'Unreleased work'],
  ['mb-release', 'Failed deployment'],
  ['mb-package', 'None'],
])(
  '%s: %s with no row is dimmed, says why and can be pressed',
  async (group, name) => {
    await mount();
    const empty = pill(group, name);

    expect(empty.dataset.noMatch).toBe('true');
    expect(empty.disabled).toBe(false);
    expect(empty.title).toBe('Nothing matches with the other filters');
    const reason = empty.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(reason)?.textContent).toBe(
      'Nothing matches with the other filters',
    );

    empty.click();
    await expect.poll(rows).toBe(0);
    // Picked, it is no longer dimmed, so it reads as the thing to take off.
    await expect.poll(() => pill(group, name).dataset.noMatch).toBeUndefined();
  },
);

test('a pill with rows is not dimmed, and the bar is axe clean', async () => {
  await mount();

  expect(pill('mb-status', 'Passing').dataset.noMatch).toBeUndefined();
  expect(pill('mb-status', 'Passing').hasAttribute('aria-describedby')).toBe(
    false,
  );
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(result.violations.map((v) => v.id)).toEqual([]);
});

test('a row with a leaked secret is under Leaked secret and Has alerts', async () => {
  leaked = [
    {
      forge: 'foundry',
      fullName: 'acme/app',
      number: 1,
      secretType: 'RSA private key',
      validity: 'unknown',
      publiclyLeaked: false,
      createdAt: new Date().toISOString(),
      url: 'https://example.test/acme/app/security/secret-scanning/1',
    },
  ];
  await mount();

  for (const name of ['Leaked secret', 'Has alerts']) {
    await expect
      .poll(() => pill('mb-advisories', name).textContent)
      .toContain('1');
    expect(pill('mb-advisories', name).dataset.noMatch).toBeUndefined();
    pill('mb-advisories', name).click();
    await expect.poll(rows).toBe(1);
  }
});

// #1427, #6171: a status or forge pill that would show nothing is dimmed, and
// the active one stays so it can be cleared. #5540: each pill counts the rows
// the other filters keep. Moved from tests/main-branches-choices.spec.ts
// (#5931); the rows come from a stand-in server.
describe('Branches pills say what would show something (#1427, #8494)', () => {
  type Status = 'failed' | 'running' | 'passed' | 'none';
  const table = generated as { forges: Record<string, object> };
  const forgeHealth = (forge: string, over: Record<string, unknown> = {}) => ({
    forge,
    reachable: true,
    repoCount: 1,
    capabilities: { ...table.forges[forge] },
    ...over,
  });

  const minutesAgo = (n: number) =>
    new Date(Date.now() - n * 60_000).toISOString();

  function choiceRow(fullName: string, status: Status, forge = 'github') {
    return {
      forge,
      fullName,
      url: `https://example.com/${fullName}`,
      branch: 'main',
      status,
      commit:
        status === 'none'
          ? null
          : {
              sha: 'd98f3c2',
              subject: `fix: change in ${fullName}`,
              author: 'sre-dev',
              committedAt: minutesAgo(30),
            },
      failingJobs: status === 'failed' ? ['lint'] : [],
      finishedAt:
        status === 'running' || status === 'none' ? null : minutesAgo(12),
      durationSeconds: status === 'running' || status === 'none' ? null : 252,
      runUrl: `https://example.com/${fullName}/actions/runs/1`,
      checks: {
        passed: 0,
        running: 0,
        waiting: 0,
        failed: 0,
        skipped: 0,
        unknown: 0,
      },
      latestRelease: null,
      staleSince: null,
    };
  }

  const BOTH = [forgeHealth('github'), forgeHealth('forgejo')];

  function snapshot(
    branches: ReturnType<typeof choiceRow>[],
    forges: ReturnType<typeof forgeHealth>[] = BOTH,
  ) {
    const count = (s: string) => branches.filter((b) => b.status === s).length;
    return {
      generatedAt: new Date().toISOString(),
      counts: {
        failed: count('failed'),
        passed: count('passed'),
        running: count('running'),
        cancelled: 0,
        awaitingApproval: 0,
        unknown: 0,
        none: count('none'),
        total: branches.length,
      },
      branches,
      forges,
    };
  }

  const MIXED = [
    choiceRow('acme/ingress', 'failed'),
    choiceRow('infra/homelab', 'failed', 'forgejo'),
    choiceRow('acme/builder', 'running'),
    choiceRow('acme/auth', 'passed'),
    choiceRow('acme/billing', 'passed'),
    choiceRow('infra/wiki', 'none', 'forgejo'),
  ];

  // What the layout asks for besides the page's own reads.
  const LAYOUT_READS: Record<string, unknown> = {
    '/api/v1/auth/session': {
      kind: 'passkey',
      displayName: 'Somebody',
      username: 'somebody',
    },
    '/api/version': { version: 'dev', apiVersion: 'v1' },
    '/api/v1/settings/theme': { theme: '' },
    '/api/v1/settings/summary': settingsSummaryBody({}),
    '/api/v1/settings/timezone': { timezone: '' },
    '/api/v1/presence': { heartbeatSeconds: 60, idleAfterSeconds: 180 },
    '/api/v1/forge-notifications': { forgejo: 'off', notifications: [] },
    '/api/v1/releases': releasesBody([]),
    '/api/v1/dashboard': fullDashboard([]),
  };

  let current: ReturnType<typeof snapshot>;
  // The pills are saved with the account (#1620), so a reload reads them back.
  let saved: unknown = {};

  function filterState(init: RequestInit | undefined): Response {
    if ((init?.method ?? 'GET') === 'GET') {
      return new Response(JSON.stringify(saved));
    }
    saved = JSON.parse(String(init?.body));
    return new Response(null, { status: 204 });
  }

  async function standIn(input: RequestInfo | URL, init?: RequestInit) {
    const url = new URL(
      String(input instanceof Request ? input.url : input),
      window.location.href,
    );
    const json = (value: unknown) => new Response(JSON.stringify(value));
    if (url.pathname === '/api/v1/main-branches') return json(current);
    if (url.pathname === '/api/v1/settings/filter-state') {
      return filterState(init);
    }
    if (url.pathname in LAYOUT_READS) return json(LAYOUT_READS[url.pathname]);
    return new Response('{}', { status: 404 });
  }

  beforeEach(() => {
    saved = {};
    teachShippedForges();
    // The live stream never connects.
    vi.stubGlobal(
      'EventSource',
      class {
        readyState = 0;
        addEventListener() {}
        removeEventListener() {}
        close() {}
      },
    );
    window.fetch = standIn as typeof fetch;
  });
  afterEach(async () => {
    await cleanup();
    await new Promise((r) => setTimeout(r));
    // A save still waiting goes to this test's stand-in, not the next one's.
    flushPendingSave();
    vi.unstubAllGlobals();
    history.replaceState(history.state, '', window.location.pathname);
    sessionStorage.clear();
  });

  const open = (
    branches: ReturnType<typeof choiceRow>[],
    forges: ReturnType<typeof forgeHealth>[] = BOTH,
  ) => {
    current = snapshot(branches, forges);
  };
  const shownRows = (n: number) => expect.poll(rows).toBe(n);
  // What a page load does: the page drawn afresh, over the saved filters.
  async function goto(count: number) {
    await page.viewport(1280, 844);
    await render(Branches);
    await shownRows(count);
  }

  const bar = () =>
    page.elementLocator(document.querySelector('.mb-bar') as HTMLElement);
  const pillOf = (name: RegExp) => bar().getByRole('radio', { name });
  const group = (label: string) =>
    page.getByRole('radiogroup', { name: label, exact: true });
  const forgePill = (name: RegExp) =>
    group('Forge').getByRole('radio', { name });
  const visible = (name: RegExp) => expect.element(pillOf(name)).toBeVisible();
  const checked = (name: RegExp) =>
    expect.element(pillOf(name)).toHaveAttribute('aria-checked', 'true');
  const noMatch = (name: RegExp) =>
    expect.element(pillOf(name)).toHaveAttribute('data-no-match', 'true');
  // Not drawn, or drawn with no box.
  const hidden = (locator: ReturnType<typeof forgePill>) =>
    expect
      .poll(() => {
        const el = locator.query();
        return (
          !el?.checkVisibility({ visibilityProperty: true }) ||
          el.getBoundingClientRect().width === 0
        );
      })
      .toBe(true);
  const axeIds = async () =>
    (
      await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
      })
    ).violations.map((v) => v.id);

  test('a status or a forge nothing is on is dimmed', async () => {
    open([
      choiceRow('acme/auth', 'passed'),
      choiceRow('acme/billing', 'passed'),
    ]);
    await goto(2);

    // Every branch passes, so Passing is shown in place of All (#8585).
    await checked(/^Passing/);
    // The Show group has an All of its own (#8877).
    await expect
      .poll(() => group('Status').getByRole('radio', { name: /^All$/ }).query())
      .toBeNull();
    // Every row is on GitHub, so it is shown in place of All (#6171).
    await checked(/^GitHub/);
    await hidden(forgePill(/^All$/));
    for (const name of [/^Failing/, /^Running/, /^No pipeline/, /^Forgejo/]) {
      await noMatch(name);
    }
  });

  test('everything is offered when everything is there', async () => {
    open(MIXED);
    await goto(6);

    for (const name of [
      /^Failing/,
      /^Passing/,
      /^Running/,
      /^No pipeline/,
      /^GitHub/,
      /^Forgejo/,
    ]) {
      await visible(name);
    }
  });

  test('a forge the server reports gets its own pill, labelled and counted, after the shipped ones (#3978)', async () => {
    const gitea = forgeHealth('github', {
      forge: 'gitea',
      capabilities: { ...forgeHealth('github').capabilities, label: 'Gitea' },
    });
    open(
      [
        choiceRow('acme/ingress', 'failed'),
        choiceRow('infra/homelab', 'failed', 'forgejo'),
        choiceRow('lab/a', 'passed', 'gitea'),
        choiceRow('lab/b', 'passed', 'gitea'),
      ],
      [forgeHealth('github'), forgeHealth('forgejo'), gitea],
    );
    // The schema's forge names are the two shipped ones, so a third one is
    // handed over as the held dashboard read rather than as a mocked answer.
    settleDashboardRead({
      generatedAt: new Date().toISOString(),
      forges: current.forges,
      repos: [],
      pullRequests: [],
      issues: [],
      firstRefreshDone: true,
      mainBranches: current,
    } as never);
    window.fetch = (() =>
      new Promise<Response>(() => {})) as unknown as typeof fetch;
    await goto(4);

    await visible(/^Gitea 2$/);
    const labels = () =>
      [
        ...document.querySelectorAll(
          '.mb-bar .filter-group:has(> [id="mb-forge-label"]) .filter-pill',
        ),
      ].map((e) => e.textContent?.replace(/\s+/g, ' ').trim());
    await expect.poll(() => labels().length).toBe(4);
    const [all, github, forgejo, last] = labels();
    expect(all).toMatch(/^All$/);
    expect(github).toMatch(/^GitHub/);
    expect(forgejo).toMatch(/^Forgejo/);
    expect(last).toMatch(/^Gitea 2$/);
    // Nothing of Gitea's is failing: its pill is dimmed, not left out (#6171).
    await pillOf(/^Failing/).click();
    await noMatch(/^Gitea/);
  });

  test('the status pills follow the forge pill and the search', async () => {
    open(MIXED);
    await goto(6);

    await pillOf(/^Forgejo/).click();
    // Forgejo has a failing branch and one with no pipeline, nothing else.
    await visible(/^Failing/);
    await visible(/^No pipeline/);
    await noMatch(/^Running/);
    await noMatch(/^Passing/);

    await forgePill(/^All$/).click();
    await page.getByRole('searchbox').fill('billing');
    await visible(/^Passing/);
    await noMatch(/^Failing/);
    await noMatch(/^Forgejo/);
  });

  test('the forge pills follow the status pill', async () => {
    open(MIXED);
    await goto(6);
    await visible(/^Forgejo/);

    await pillOf(/^Passing/).click();

    // Both passing branches are on GitHub, so Forgejo would show nothing.
    await shownRows(2);
    await noMatch(/^Forgejo/);
    // Only one forge is left in the list: it is shown in place of All (#8585).
    await checked(/^GitHub/);
    await hidden(forgePill(/^All$/));

    await pillOf(/^Failing/).click();
    // One failing branch on each forge.
    await visible(/^Forgejo/);
    await visible(/^GitHub/);
  });

  test('the status counts follow the chosen forge and match the rows (#5540)', async () => {
    open(MIXED);
    await page.viewport(1280, 844);
    // Inside the real layout, for the header's own count.
    await render(Layout, {
      children: createRawSnippet(() => ({
        render: () => '<div></div>',
        setup: (target) => {
          const app = svelteMount(Branches, { target });
          return () => {
            void unmount(app);
          };
        },
      })),
    });
    await shownRows(6);
    const status = (name: RegExp) =>
      group('Status').getByRole('radio', { name });
    const navFailed = () =>
      document
        .querySelector('header nav a[href="/"] .nav-failed')
        ?.textContent?.trim();
    await expect.element(status(/^Failing 2$/)).toBeVisible();

    await forgePill(/^Forgejo 2$/).click();

    await expect.element(status(/^All$/)).toBeVisible();
    await expect.element(forgePill(/^All$/)).toBeVisible();
    // The header counts every branch, whatever the filter.
    await expect.poll(navFailed).toBe('2');
    for (const [name, count] of [
      [/^Failing 1$/, 1],
      [/^No pipeline 1$/, 1],
      [/^All$/, 2],
    ] as const) {
      await status(name).click();
      await shownRows(count);
    }

    await status(/^Failing 1$/).click();
    // One failing branch on each forge, and the choice made leaves it so.
    await expect.element(forgePill(/^All$/)).toBeVisible();
    await expect.element(forgePill(/^GitHub 1$/)).toBeVisible();
    await expect.element(forgePill(/^Forgejo 1$/)).toBeVisible();

    expect(await axeIds()).toEqual([]);
  });

  test('the active pill stays offered after a reload that finds nothing for it', async () => {
    open(MIXED);
    await goto(6);
    await pillOf(/^Failing/).click();
    await shownRows(2);

    await cleanup();
    resetDashboardRead();
    flushPendingSave();
    open([choiceRow('acme/auth', 'passed')]);
    await render(Branches);

    // The bar is drawn with the rows, so wait for the page before reading it.
    await expect.element(page.getByTestId('no-match')).toBeVisible();
    await visible(/^Failing/);
    await checked(/^Failing/);
    await noMatch(/^Running/);
  });

  test('has no axe-core violations with pills dimmed', async () => {
    open([choiceRow('acme/auth', 'passed')]);
    await goto(1);

    expect(await axeIds()).toEqual([]);
  });
});
