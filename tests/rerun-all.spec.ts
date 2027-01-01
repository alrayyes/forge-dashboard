import { expect, type Page, type Route } from '@playwright/test';
import { actionError } from './action-error-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// "Rerun failed checks" on the Pull requests page (#3236): the one journey that
// stays end to end, from the header button through the dialog and the requests
// to the summary. Every other case is in
// web/src/routes/(app)/dashboard-rerun-all.component.ts (#5931).

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Change number ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'ryankes',
    draft: false,
    ci: 'failure',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    allowedActions: [{ action: 'rerun_checks' }],
    ...overrides,
  };
}

// What GET .../rerunnable answers per pull request number.
type Probes = Record<number, { rerunnable: boolean; reason?: string }>;

async function open(
  page: Page,
  pullRequests: ReturnType<typeof pr>[],
  probes: Probes,
  refuse: Record<number, string>,
) {
  const posts: number[] = [];
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route(/\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
          hiddenPullRequests: 0,
        }),
      ),
    }),
  );
  await page.route('**/api/v1/pull-requests/rerunnable*', (route: Route) => {
    const number = Number(
      new URL(route.request().url()).searchParams.get('number'),
    );
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(probes[number] ?? { rerunnable: true }),
    });
  });
  await page.route('**/api/v1/pull-requests/rerun-checks', (route: Route) => {
    const { number } = route.request().postDataJSON();
    posts.push(number);
    const message = refuse[number];
    if (message)
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify(actionError({ code: 'unknown', message })),
      });
    return route.fulfill({ status: 204 });
  });
  await page.goto('/pull-requests.html');
  return posts;
}

const mixed = [
  pr(1),
  pr(2),
  pr(3, { ci: 'success', allowedActions: [] }),
  pr(4),
];
const mixedProbes: Probes = {
  2: {
    rerunnable: false,
    reason: 'no failed GitHub Actions job to rerun on this pull request',
  },
};

test('the dialog sorts the rows, and confirming asks only the first group', async ({
  page,
}) => {
  const posts = await open(page, mixed, mixedProbes, {
    4: 'The run is too old to rerun.',
  });
  await page.getByRole('button', { name: 'Rerun failed checks (3)' }).click();
  const dialog = page.getByRole('dialog', {
    name: 'Rerun 2 pull requests?',
  });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('heading', { name: 'Will rerun (2)' }),
  ).toBeVisible();
  await expect(
    dialog.getByRole('heading', { name: "Can't rerun (1)" }),
  ).toBeVisible();
  const will = dialog.locator('#rerun-all-list > li');
  await expect(will).toHaveCount(2);
  await expect(will.nth(0)).toContainText('acme/app #1');
  await expect(will.nth(0)).toContainText('Change number 1');
  const left = dialog.locator('#rerun-all-left-out-list > li');
  await expect(left).toHaveCount(1);
  await expect(left.first()).toContainText('#2');
  await expect(left.first()).toContainText(
    "Failing on an external CI, or no job ran. It can't be rerun from here.",
  );

  await dialog.getByRole('button', { name: 'Rerun 2 pull requests' }).click();
  await expect(page.locator('#rerun-all-status')).toHaveText(
    'Rerun queued for 1 of 2. 1 refused.',
  );
  expect(posts).toEqual([1, 4]);
  // The run's line is on the page by now (#6190). The refusal is told in
  // a dialog, so no row moves any further.
  const rowTop = (await page.locator('.row').first().boundingBox())?.y;
  // Nothing opens by itself; the notice offers the refusals (#6192).
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'View details' }).click();
  const refusal = page.getByRole('dialog', {
    name: 'Rerun queued for 1 of 2. 1 refused.',
  });
  await expect(refusal.locator('#rerun-all-result')).toContainText(
    'acme/app #4: The run is too old to rerun.',
  );
  await refusal.getByRole('button', { name: 'Close' }).click();
  await expect(refusal).toBeHidden();
  expect((await page.locator('.row').first().boundingBox())?.y).toBe(rowTop);
});
