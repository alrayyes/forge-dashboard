import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '#lib/data/dashboard-read.svelte.js';
import generated from '../../../../tests/generated/forge-capabilities.json';
import Branches from './+page.svelte';
import '../../style.css';

// A Branches row's "Deployment failed" mark and "and N more" open the
// Deployments tab, narrowed to that forge and repository.

const realFetch = window.fetch;
const now = () => new Date().toISOString();

const point = (state: string) => ({
  sha: 'd98f3c2',
  fullSha: 'd98f3c2000000000000000000000000000000000',
  at: now(),
  state,
});

const environment = (name: string, state: string) => ({
  name,
  behind: 0,
  live: point('success'),
  finished: point(state),
});

function row(
  fullName: string,
  states: Record<string, string>,
  extra: Record<string, unknown> = {},
) {
  return {
    forge: 'github',
    fullName,
    url: `https://example.test/${fullName}`,
    branch: 'main',
    status: 'passed',
    staleSince: null,
    commit: null,
    runUrl: null,
    failingJobs: [],
    deployments: Object.entries(states).map(([name, state]) => ({
      environment: name,
      state,
      sha: 'd98f3c2',
      at: now(),
      url: '',
    })),
    environments: {
      total: Object.keys(states).length,
      historyComplete: true,
      items: Object.entries(states).map(([n, s]) => environment(n, s)),
    },
    ...extra,
  };
}

const rows = [
  row(
    'demo/widgets',
    { production: 'failed', staging: 'success', demo: 'success' },
    {
      scheduledFailures: [
        { workflow: 'nightly.yml', url: '', hideId: 'r', finishedAt: null },
      ],
    },
  ),
  row('demo/gadgets', { production: 'success' }),
];

beforeEach(async () => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
  await page.viewport(1280, 900);
  const forges = [
    {
      forge: 'github',
      reachable: true,
      repoCount: 2,
      capabilities: generated.forges.github,
    },
  ];
  settleDashboardRead({
    generatedAt: now(),
    forges,
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: {
      generatedAt: now(),
      forges,
      counts: { failed: 0, running: 0, none: 0, passed: 2, total: 2 },
      branches: rows,
    },
  } as never);
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  history.replaceState(history.state, '', location.pathname + location.search);
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

const environments = () =>
  [
    ...document.querySelectorAll('ul[aria-label="Environments"] .mb-subject'),
  ].map((s) => s.textContent?.trim());
const narrowedTo = () =>
  document.querySelector<HTMLSelectElement>('#dep-repository')?.value;
const selectedTab = () =>
  document.querySelector('[role="tab"][aria-selected="true"]');

async function expectNarrowed() {
  await expect.poll(narrowedTo).toBe('github:demo/widgets');
  await expect.poll(() => environments().length).toBe(3);
  expect(location.hash).toBe('#deployments');
  // Counted in Filters.
  await expect
    .element(page.getByRole('button', { name: /^Filters.*1/ }))
    .toBeInTheDocument();
  // The pressed control is gone, so focus goes to the tab it opened.
  await expect.poll(() => document.activeElement).toBe(selectedTab());
}

test('the two marks sit side by side', async () => {
  await render(Branches);

  await expect
    .poll(() =>
      [...document.querySelectorAll('.needs-red')].map((c) =>
        c.textContent?.replace(/\s+/g, ' ').trim(),
      ),
    )
    .toEqual([
      'Deployment failed (needs you), show deployments of demo/widgets',
      'Scheduled run failed (needs you), show scheduled runs of demo/widgets',
    ]);
  const results = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });
  expect(results.violations).toEqual([]);
});

test('Deployment failed opens the Deployments tab narrowed to the repository', async () => {
  await render(Branches);
  const mark = page.getByRole('button', { name: /^Deployment failed/ });
  await expect.element(mark).toBeVisible();
  expect(mark.element().getAttribute('aria-haspopup')).toBeNull();

  await mark.click();

  await expectNarrowed();
});

test('"and 1 more" opens the same narrowed tab, and the line stays', async () => {
  await render(Branches);
  const more = page.getByRole('button', { name: /^and 1 more/ });
  await expect.element(more).toBeVisible();
  expect(more.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(
    24,
  );
  expect(document.querySelector('.mb-deployed')?.textContent).toContain(
    'production',
  );

  await more.click();

  await expectNarrowed();
});
