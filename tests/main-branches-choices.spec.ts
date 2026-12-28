import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #1427, #6171: the Branches page dims a status or forge pill that would show
// nothing, and keeps the one that is active so it can be cleared.
// https://github.com/alrayyes/forge-dashboard/issues/1427
// #5540: each pill counts the rows the other filters keep.
// https://github.com/alrayyes/forge-dashboard/issues/5540

// The pills are saved with the account (#1620). The server fixture resets the
// database before each test, so a pill one test clicks isn't there for the next.

const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

type Status = 'failed' | 'running' | 'passed' | 'none';

function row(fullName: string, status: Status, forge = 'github') {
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
    staleSince: null,
  };
}

const BOTH = [forgeHealth('github'), forgeHealth('forgejo')];

function snapshot(
  branches: ReturnType<typeof row>[],
  forges: ReturnType<typeof forgeHealth>[] = BOTH,
) {
  const count = (s: string) => branches.filter((b) => b.status === s).length;
  return {
    generatedAt: new Date().toISOString(),
    counts: {
      failed: count('failed'),
      passed: count('passed'),
      running: count('running'),
      none: count('none'),
      total: branches.length,
    },
    branches,
    forges,
  };
}

let current: ReturnType<typeof snapshot>;

async function open(
  branches: ReturnType<typeof row>[],
  forges: ReturnType<typeof forgeHealth>[] = BOTH,
) {
  current = snapshot(branches, forges);
}

async function serve(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(current),
    }),
  );
}

const pill = (page: Page, name: RegExp) =>
  page.locator('.mb-bar').getByRole('radio', { name });

const forgePill = (page: Page, name: RegExp) =>
  page
    .getByRole('radiogroup', { name: 'Forge', exact: true })
    .getByRole('radio', { name });

const MIXED = [
  row('acme/ingress', 'failed'),
  row('infra/homelab', 'failed', 'forgejo'),
  row('acme/builder', 'running'),
  row('acme/auth', 'passed'),
  row('acme/billing', 'passed'),
  row('infra/wiki', 'none', 'forgejo'),
];

const noMatch = (page: Page, name: RegExp) =>
  expect(pill(page, name)).toHaveAttribute('data-no-match', 'true');

test.describe('Branches pills say what would show something (#1427, #8494)', () => {
  test('a status or a forge nothing is on is dimmed', async ({ page }) => {
    await open([row('acme/auth', 'passed'), row('acme/billing', 'passed')]);
    await serve(page);
    await page.goto('/');
    await expect(page.getByTestId('main-branch-row')).toHaveCount(2);

    // Every branch passes, so Passing is shown in place of All (#8585).
    await expect(pill(page, /^Passing/)).toHaveAttribute(
      'aria-checked',
      'true',
    );
    // The Show group has an All of its own (#8877).
    await expect(
      page
        .getByRole('radiogroup', { name: 'Status', exact: true })
        .getByRole('radio', { name: /^All$/ }),
    ).toHaveCount(0);
    // Every row is on GitHub, so it is shown in place of All (#6171).
    await expect(pill(page, /^GitHub/)).toHaveAttribute('aria-checked', 'true');
    await expect(forgePill(page, /^All$/)).toBeHidden();
    for (const name of [/^Failing/, /^Running/, /^No pipeline/, /^Forgejo/]) {
      await noMatch(page, name);
    }
  });

  test('everything is offered when everything is there', async ({ page }) => {
    await open(MIXED);
    await serve(page);
    await page.goto('/');
    await expect(page.getByTestId('main-branch-row')).toHaveCount(6);

    for (const name of [
      /^Failing/,
      /^Passing/,
      /^Running/,
      /^No pipeline/,
      /^GitHub/,
      /^Forgejo/,
    ]) {
      await expect(pill(page, name)).toBeVisible();
    }
  });

  test('a forge the server reports gets its own pill, labelled and counted, after the shipped ones (#3978)', async ({
    page,
  }) => {
    const gitea = forgeHealth('github', {
      forge: 'gitea',
      capabilities: { ...forgeHealth('github').capabilities, label: 'Gitea' },
    });
    await open(
      [
        row('acme/ingress', 'failed'),
        row('infra/homelab', 'failed', 'forgejo'),
        row('lab/a', 'passed', 'gitea'),
        row('lab/b', 'passed', 'gitea'),
      ],
      [forgeHealth('github'), forgeHealth('forgejo'), gitea],
    );
    await serve(page);
    await page.goto('/');
    await expect(page.getByTestId('main-branch-row')).toHaveCount(4);

    await expect(pill(page, /^Gitea 2$/)).toBeVisible();
    const pills = page.locator(
      '.mb-bar .filter-group:has(> [id="mb-forge-label"]) .filter-pill',
    );
    await expect(pills).toHaveText([
      /^All\s*$/,
      /^GitHub/,
      /^Forgejo/,
      /^Gitea 2$/,
    ]);
    // Nothing of Gitea's is failing: its pill is dimmed, not left out (#6171).
    await pill(page, /^Failing/).click();
    await noMatch(page, /^Gitea/);
  });

  test('the status pills follow the forge pill and the search', async ({
    page,
  }) => {
    await open(MIXED);
    await serve(page);
    await page.goto('/');
    await expect(page.getByTestId('main-branch-row')).toHaveCount(6);

    await pill(page, /^Forgejo/).click();
    // Forgejo has a failing branch and one with no pipeline, nothing else.
    await expect(pill(page, /^Failing/)).toBeVisible();
    await expect(pill(page, /^No pipeline/)).toBeVisible();
    await noMatch(page, /^Running/);
    await noMatch(page, /^Passing/);

    await forgePill(page, /^All$/).click();
    await page.getByRole('searchbox').fill('billing');
    await expect(pill(page, /^Passing/)).toBeVisible();
    await noMatch(page, /^Failing/);
    await noMatch(page, /^Forgejo/);
  });

  test('the forge pills follow the status pill', async ({ page }) => {
    await open(MIXED);
    await serve(page);
    await page.goto('/');
    await expect(page.getByTestId('main-branch-row')).toHaveCount(6);
    await expect(pill(page, /^Forgejo/)).toBeVisible();

    await pill(page, /^Passing/).click();

    // Both passing branches are on GitHub, so Forgejo would show nothing.
    await expect(page.getByTestId('main-branch-row')).toHaveCount(2);
    await noMatch(page, /^Forgejo/);
    // Only one forge is left in the list: it is shown in place of All (#8585).
    await expect(pill(page, /^GitHub/)).toHaveAttribute('aria-checked', 'true');
    await expect(forgePill(page, /^All$/)).toBeHidden();

    await pill(page, /^Failing/).click();
    // One failing branch on each forge.
    await expect(pill(page, /^Forgejo/)).toBeVisible();
    await expect(pill(page, /^GitHub/)).toBeVisible();
  });

  test('the status counts follow the chosen forge and match the rows (#5540)', async ({
    page,
  }) => {
    await open(MIXED);
    await serve(page);
    await page.goto('/');
    await expect(page.getByTestId('main-branch-row')).toHaveCount(6);
    const statuses = page.getByRole('radiogroup', {
      name: 'Status',
      exact: true,
    });
    const status = (name: RegExp) => statuses.getByRole('radio', { name });
    const navFailed = page.locator('header nav a[href="/"] .nav-failed');
    await expect(status(/^Failing 2$/)).toBeVisible();

    await forgePill(page, /^Forgejo 2$/).click();

    await expect(status(/^All$/)).toBeVisible();
    await expect(forgePill(page, /^All$/)).toBeVisible();
    // The header counts every branch, whatever the filter.
    await expect(navFailed).toHaveText('2');
    for (const [name, rows] of [
      [/^Failing 1$/, 1],
      [/^No pipeline 1$/, 1],
      [/^All$/, 2],
    ] as const) {
      await status(name).click();
      await expect(page.getByTestId('main-branch-row')).toHaveCount(rows);
    }

    await status(/^Failing 1$/).click();
    // One failing branch on each forge, and the choice made leaves it so.
    await expect(forgePill(page, /^All$/)).toBeVisible();
    await expect(forgePill(page, /^GitHub 1$/)).toBeVisible();
    await expect(forgePill(page, /^Forgejo 1$/)).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('the active pill stays offered after a reload that finds nothing for it', async ({
    page,
  }) => {
    await open(MIXED);
    await serve(page);
    await page.goto('/');
    await pill(page, /^Failing/).click();
    await expect(page.getByTestId('main-branch-row')).toHaveCount(2);

    await open([row('acme/auth', 'passed')]);
    await page.reload();

    await expect(pill(page, /^Failing/)).toBeVisible();
    await expect(pill(page, /^Failing/)).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await expect(page.getByTestId('no-match')).toBeVisible();
    await noMatch(page, /^Running/);
  });

  test('has no axe-core violations with pills dimmed', async ({ page }) => {
    await open([row('acme/auth', 'passed')]);
    await serve(page);
    await page.goto('/');
    await expect(page.getByTestId('main-branch-row')).toHaveCount(1);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
