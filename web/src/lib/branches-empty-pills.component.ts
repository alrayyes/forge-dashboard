import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../style.css';
import Branches from '../routes/(app)/+page.svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from './dashboard-read.svelte.js';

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
