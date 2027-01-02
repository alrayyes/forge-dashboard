import axe from 'axe-core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import '../../style.css';
import { RepositoriesSection } from '#lib/features/settings/index.js';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../lib/data/dashboard-read.svelte.js';
import { setFirstRefresh } from '../../lib/data/first-refresh.svelte.js';
import Branches from './+page.svelte';

// A board with no forge connected says where to connect one, on Branches and
// on Settings → Repositories. With a forge and no repositories they keep their
// own words (#8485).

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const realFetch = window.fetch;

const connected = { forge: 'foundry', status: 'ok' };

function snapshot(forges: object[]) {
  const generatedAt = new Date().toISOString();
  // The layout's part, which a page on its own does not have.
  setFirstRefresh(true);
  settleDashboardRead({
    generatedAt,
    forges,
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: { generatedAt, forges, branches: [] },
    // The schema's required fields neither page reads here.
  } as never);
}

beforeEach(() => {
  window.fetch = (() =>
    new Promise<Response>(() => {})) as unknown as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

const link = () =>
  page.getByRole('link', { name: 'Connect GitHub or Forgejo' });

const views = [
  ['Branches', Branches],
  ['Settings Repositories', RepositoriesSection],
] as const;

for (const [name, view] of views) {
  for (const theme of ['light', 'dark']) {
    for (const width of [390, 1280]) {
      test(`${name}, no forge, ${theme} at ${width}: says what to connect`, async () => {
        document.documentElement.setAttribute('data-theme', theme);
        await page.viewport(width, 844);
        snapshot([]);
        await render(view);
        await expect
          .element(page.getByText('No repositories are tracked yet.'))
          .toBeVisible();
        await expect.element(link()).toBeVisible();
        expect(link().element().getAttribute('href')).toBe(
          '/settings.html#connections',
        );
        const scan = await axe.run(
          document.querySelector('[data-testid="no-forge"]') as HTMLElement,
          { runOnly: { type: 'tag', values: WCAG } },
        );
        expect(scan.violations).toEqual([]);
      });
    }
  }

  test(`${name}, a forge with no repositories: nothing about connecting`, async () => {
    snapshot([connected]);
    await render(view);
    await expect
      .element(page.getByText(/No repositories are tracked|Nothing tracked/))
      .toBeVisible();
    expect(document.querySelector('[data-testid="no-forge"]')).toBeNull();
  });
}
