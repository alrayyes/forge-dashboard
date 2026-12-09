import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionsFooter, openActionsDialog } from './actions-dialog-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { rateLimit } from './rate-limit-mock';
import { test } from './server-fixture';

// #755: a rate-limited forge goes read-only. Its mutating controls are not
// drawn at all (not greyed), one banner per forge says so with the reset
// time, and everything comes back by itself at the reset.

function makePR(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'A pull request',
    url: 'https://example.com/42',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: true,
    kind: 'regular',
    ...overrides,
  };
}

const inMinutes = (m: number) =>
  new Date(Date.now() + m * 60_000).toISOString();
const spent = (m = 12) => rateLimit(5000, 0, inMinutes(m));
const plenty = () => rateLimit(5000, 4000, inMinutes(30));

function mockDashboard(
  page: Page,
  forges: Record<string, unknown>[],
  pullRequests: Record<string, unknown>[],
) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges,
          pullRequests,
          issues: [],
        }),
      ),
    }),
  );
}

const github = (extra: Record<string, unknown>) => forgeHealth('github', extra);

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

// A row the server offers auto-merge on while CI runs, so the toggle is drawn
// where nothing locks it: the checks below prove it is gone, not just absent.
const CI_BLOCK = {
  code: 'checks_pending',
  message: 'Waiting for CI to finish',
};
const OFFERS_AUTO_MERGE = {
  ci: 'pending',
  status: CI_BLOCK,
  allowedActions: [
    { action: 'merge', blocked: CI_BLOCK },
    { action: 'auto_merge' },
    { action: 'close' },
  ],
};

const MUTATING = [
  'Merge',
  'Update branch',
  'Close pull request',
  'Enable auto-merge',
  'Auto-merge',
  'Dependabot: Rebase',
  'Renovate: Rebase',
];

test.describe('a rate-limited forge goes read-only (#755)', () => {
  test.beforeEach(async ({ page }) => {
    // The live stream would push the server's own, newer snapshot over the
    // mock, and the page drops the older one as stale.
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  });

  test('its rows draw no mutating control at all, and keep the read-only ones', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [github({ restBudget: spent(), graphqlBudget: spent() })],
      [makePR(OFFERS_AUTO_MERGE)],
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await expect(row.getByText('A pull request')).toBeVisible();
    await expect(row.getByRole('switch')).toHaveCount(0);
    for (const name of MUTATING) {
      await expect(row.getByRole('button', { name, exact: true })).toHaveCount(
        0,
      );
    }
    await expect(row.getByRole('button', { name: 'Retry' })).toHaveCount(0);
    await expect(row.getByRole('button', PIPELINE)).toBeEnabled();
    const open = row.getByRole('button', { name: /A pull request/ });
    await expect(open).toBeVisible();
    // The title opens the dialog, which is read-only too: no mutating control.
    await open.click();
    const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
    await expect(dialog).toBeVisible();
    for (const name of MUTATING) {
      await expect(
        dialog.getByRole('button', { name, exact: true }),
      ).toHaveCount(0);
    }
  });

  test('one banner for the forge says it is read-only until the reset, and what still works, with no axe violations or sideways scroll at desktop and 375px', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [github({ restBudget: spent(), graphqlBudget: spent() })],
      [makePR(), makePR({ number: 43 })],
    );
    await page.goto('/pull-requests.html');

    const banner = page.locator('#rate-limit-banner');
    await expect(banner.locator('.rate-limit-banner-row')).toHaveCount(1);
    await expect(banner).toContainText(
      /GitHub is rate limited\. Read-only until \d{1,2}:\d{2}/,
    );
    const still = banner.getByText('What still works');
    await still.click();
    await expect(banner).toContainText('View pipeline');
    await expect(banner).toContainText('Open a pull request on the forge');

    expect(
      (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations,
    ).toEqual([]);

    await page.setViewportSize({ width: 375, height: 800 });
    expect(
      (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations,
    ).toEqual([]);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  // #735: a rate-limit message says what the limit is, so it isn't taken for
  // a fault in the dashboard.
  test('the banner has a Why? that explains the budget and links to GitHub’s own rules', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [github({ restBudget: spent(), graphqlBudget: spent() })],
      [makePR()],
    );
    await page.goto('/pull-requests.html');

    const banner = page.locator('#rate-limit-banner');
    const why = banner.getByText('Why?', { exact: true });
    // Reachable and operable from the keyboard, with a name that says what it is.
    await why.focus();
    await page.keyboard.press('Enter');
    await expect(banner).toContainText('request budget');
    await expect(banner).toContainText('not a fault in the dashboard');
    const docs = banner.getByRole('link', { name: /GitHub.*rate limit/i });
    await expect(docs).toHaveAttribute(
      'href',
      'https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api',
    );
    await expect(docs).toHaveAttribute('target', '_blank');
    await expect(docs).toHaveAttribute('rel', /noopener/);
    expect(
      (await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations,
    ).toEqual([]);
  });

  test('the explanation names the forge by the label the API sends', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [
        github({
          capabilities: {
            label: 'Octo',
            rateLimitDocsUrl: 'https://docs.example/limits',
          },
          restBudget: spent(),
          graphqlBudget: spent(),
        }),
      ],
      [makePR()],
    );
    await page.goto('/pull-requests.html');

    const banner = page.locator('#rate-limit-banner');
    await banner.getByText('Why?', { exact: true }).click();
    await expect(banner).toContainText('Octo gives each token');
    await expect(banner).not.toContainText('GitHub');
  });

  test('for Forgejo the explanation names the proxy, not GitHub’s rules', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [forgeHealth('forgejo', { restBudget: spent() })],
      [makePR({ forge: 'forgejo' })],
    );
    await page.goto('/pull-requests.html');

    const banner = page.locator('#rate-limit-banner');
    await banner.getByText('Why?', { exact: true }).click();
    await expect(banner).toContainText('proxy');
    await expect(banner.getByRole('link')).toHaveCount(0);
  });

  // #4169: the link comes from the budget the server sent. A third forge that
  // counts requests the way GitHub does must not send readers to
  // docs.github.com.
  const gitea = (capabilities: Record<string, unknown>) =>
    forgeHealth('github', {
      forge: 'gitea',
      restBudget: spent(),
      graphqlBudget: spent(),
      capabilities: {
        label: 'Gitea',
        ...capabilities,
      },
    });

  test('a third forge links to its own rate limit docs, never GitHub’s', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [gitea({ rateLimitDocsUrl: 'https://docs.gitea.example/rate-limits' })],
      [],
    );
    await page.goto('/pull-requests.html');

    const banner = page.locator('#rate-limit-banner');
    await banner.getByText('Why?', { exact: true }).click();
    const docs = banner.getByRole('link', { name: /Gitea.*rate limit/i });
    await expect(docs).toHaveAttribute(
      'href',
      'https://docs.gitea.example/rate-limits',
    );
    await expect(banner.locator('a[href*="docs.github.com"]')).toHaveCount(0);
  });

  test('another forge is unaffected: its rows stay interactive and no banner names it', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [
        github({ restBudget: spent(), graphqlBudget: spent() }),
        forgeHealth('forgejo'),
      ],
      [
        makePR({ number: 1, title: 'On GitHub' }),
        makePR({
          forge: 'forgejo',
          repo: 'alrayyes/other',
          number: 2,
          title: 'On Forgejo',
          url: 'https://example.com/forgejo/2',
        }),
      ],
    );
    await page.goto('/pull-requests.html');

    const gh = page.locator('#pr-rows .row', { hasText: 'On GitHub' });
    const fj = page.locator('#pr-rows .row', { hasText: 'On Forgejo' });
    await expect(
      gh.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    await expect(
      fj.getByRole('button', { name: 'Merge', exact: true }),
    ).toBeEnabled();
    const banner = page.locator('#rate-limit-banner');
    await expect(banner).toContainText('GitHub is rate limited');
    await expect(banner).not.toContainText('Forgejo');
  });

  test('only the GraphQL budget spent: Merge stays, auto-merge goes, and the banner names it', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [github({ restBudget: plenty(), graphqlBudget: spent() })],
      [makePR({ ci: 'pending', mergeStatus: 'blocked', behind: false })],
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const footer = actionsFooter(await openActionsDialog(row));
    await expect(
      footer.getByRole('button', { name: 'Enable auto-merge', exact: true }),
    ).toHaveCount(0);
    const close = footer.getByRole('button', {
      name: 'Close pull request',
      exact: true,
    });
    await expect(close).toBeVisible();
    // A budget that isn't spent leaves its controls live, not greyed (#1380).
    await expect(close).not.toHaveAttribute('aria-disabled', 'true');
    await expect(page.locator('#rate-limit-banner')).toContainText(
      /Enable auto-merge is unavailable until \d{1,2}:\d{2}/,
    );
  });

  test('only the REST budget spent: Merge and Close go, auto-merge stays', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [github({ restBudget: spent(), graphqlBudget: plenty() })],
      [makePR({ ci: 'pending', mergeStatus: 'blocked', behind: false })],
    );
    await page.goto('/pull-requests.html');

    // Auto-merge isn't the primary action, so it is in the pop-up's footer.
    const row = page.locator('#pr-rows .row').first();
    const footer = actionsFooter(await openActionsDialog(row));
    await expect(
      footer.getByRole('button', { name: 'Enable auto-merge', exact: true }),
    ).toBeVisible();
    await expect(
      footer.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    await expect(
      footer.getByRole('button', { name: 'Close pull request', exact: true }),
    ).toHaveCount(0);
    await expect(page.locator('#rate-limit-banner')).toContainText(
      /Merge, Update branch, rebase and Close are unavailable until \d{1,2}:\d{2}/,
    );
  });

  test('controls return at the reset without a reload, with a polite toast, and the banner clears', async ({
    page,
  }) => {
    await page.clock.install({ time: new Date() });
    // The server works the actions out at each read (#6348): while the budget
    // is spent they come blocked, and a blocked action is never primary.
    const blocked = {
      code: 'rate_limited',
      message:
        "The forge's API rate limit is reached. Try again once it resets.",
    };
    // One row behind its base and one not: each offers its own write.
    const body = (spentNow: boolean) =>
      JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          // No poll of its own before the reset, or it would fetch the rows.
          readIntervalSeconds: 300,
          forges: [
            spentNow
              ? github({ restBudget: spent(1), graphqlBudget: spent(1) })
              : github({ restBudget: plenty(), graphqlBudget: plenty() }),
          ],
          pullRequests: [
            makePR({
              allowedActions: [
                spentNow
                  ? { action: 'update_branch', blocked }
                  : { action: 'update_branch', primary: true },
              ],
            }),
            makePR({
              number: 43,
              behind: false,
              allowedActions: [
                spentNow
                  ? { action: 'merge', blocked }
                  : { action: 'merge', primary: true },
              ],
            }),
          ],
          issues: [],
        }),
      );
    const first = body(true);
    const after = body(false);
    let reads = 0;
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      route.fulfill({
        contentType: 'application/json',
        body: reads++ === 0 ? first : after,
      }),
    );
    await page.goto('/pull-requests.html');

    const rows = page.locator('#pr-rows .row');
    const merge = rows
      .filter({ hasText: '#43' })
      .getByRole('button', { name: 'Merge', exact: true });
    const update = rows
      .filter({ hasText: '#42' })
      .getByRole('button', { name: 'Update branch', exact: true });
    await expect(merge).toHaveCount(0);
    // Absent proves nothing before the page has rendered: wait for the
    // banner, so the app's timer exists before the clock jumps.
    await expect(page.locator('#rate-limit-banner')).toBeVisible();
    await page.clock.fastForward(61_000);

    for (const button of [merge, update]) {
      await expect(button).toBeVisible();
      await expect(button).not.toHaveAttribute('aria-disabled', 'true');
    }
    await expect(
      page.locator('#feedback-toasts .feedback-toast'),
    ).toContainText('Rate limit reset, actions available again');
    await expect(page.locator('#feedback-live')).toHaveText(
      'Rate limit reset, actions available again',
    );
    await expect(page.locator('#rate-limit-banner')).toHaveCount(0);
  });

  // The rate limit banner has a fixed place above the error banner, so being
  // drawn anew doesn't move it under a failure that was already there (#5182).
  test('the rate limit banner stays above the error banner once it is drawn anew', async ({
    page,
  }) => {
    await page.clock.install();
    let failing = false;
    let failed = false;
    const body = JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [github({ restBudget: spent(2), graphqlBudget: spent(20) })],
        pullRequests: [makePR()],
        issues: [],
      }),
    );
    await page.route('**/api/v1/dashboard*', (route: Route) => {
      // One read fails and later ones never answer, so nothing draws the
      // error banner again and the order seen is the rate limit banner's doing.
      if (failed) return;
      failed = failing;
      return route.fulfill({
        status: failing ? 500 : 200,
        contentType: 'application/json',
        body: failing ? '{"error":"boom"}' : body,
      });
    });
    await page.goto('/pull-requests.html');
    const banner = page.locator('#rate-limit-banner');
    await expect(banner).toContainText('GitHub is rate limited');

    failing = true;
    const error = page.locator('#error-banner');
    for (let i = 0; i < 90 && !(await error.isVisible()); i++) {
      await page.clock.runFor(1000);
      await page.waitForTimeout(25);
    }
    await expect(error).toBeVisible();
    // The REST budget comes back, so the banner has something else to say.
    await page.clock.fastForward(121_000);
    await expect(banner).toContainText("GitHub's GraphQL budget is spent");
    await expect(error).toBeVisible();

    await expect(
      page.locator('#rate-limit-banner ~ #error-banner'),
    ).toHaveCount(1);
  });
});

// #6348: a refresh refused for the rate limit locks only what the spent budget
// blocks, though the forge reads as not reachable.
test('after a refused refresh, rows are earlier data, REST controls are gone, auto-merge and Queue stay', async ({
  page,
}) => {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  const resetsAt = inMinutes(12);
  const limited = { code: 'rate_limited', message: 'The limit is reached.' };
  await mockDashboard(
    page,
    [
      github({
        reachable: false,
        errorKind: 'rate_limited',
        staleSince: inMinutes(-10),
        restBudget: rateLimit(5000, 0, resetsAt),
        graphqlBudget: plenty(),
        actionLock: {
          scope: 'rest',
          code: 'rate_limited',
          actions: ['merge', 'update_branch', 'close'],
          resetsAt,
        },
      }),
    ],
    [
      makePR({
        ci: 'pending',
        status: limited,
        allowedActions: [
          { action: 'merge', blocked: limited },
          { action: 'update_branch', blocked: limited },
          { action: 'auto_merge' },
        ],
      }),
    ],
  );
  await page.goto('/pull-requests.html');

  const row = page.locator('#pr-rows .row').first();
  await expect(row).toContainText('Earlier data');
  await expect(
    row.getByRole('button', { name: /^Queue update for/ }),
  ).toBeVisible();
  await expect(
    row.getByRole('button', { name: 'Merge', exact: true }),
  ).toHaveCount(0);
  await expect(row).not.toContainText('The limit is reached.');
  await expect(page.locator('body')).not.toContainText('no action can run');
  const footer = actionsFooter(await openActionsDialog(row));
  await expect(
    footer.getByRole('button', { name: 'Enable auto-merge', exact: true }),
  ).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
});

for (const [name, graphql, count] of [
  ['spent', spent, 0],
  ['left', plenty, 1],
] as const) {
  test(`Cancel auto-merge follows the GraphQL budget: ${name} (#6348)`, async ({
    page,
  }) => {
    await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
    await mockDashboard(
      page,
      [github({ restBudget: plenty(), graphqlBudget: graphql() })],
      [
        makePR({
          ci: 'pending',
          behind: false,
          autoMergeEnabled: true,
          autoMerge: {
            state: 'waiting',
            code: 'checks_pending',
            message: 'Auto-merge is waiting for checks to finish.',
          },
          allowedActions: [{ action: 'cancel_auto_merge' }],
        }),
      ],
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    const cancel = { name: /auto-merge/i };
    await expect(row).toBeVisible();
    await expect(row.getByRole('switch', cancel)).toHaveCount(count);
    // With no toggle to say it, the chip does, once.
    if (count === 0)
      await expect(
        row.locator('.wait-chip', { hasText: /auto-merge/i }),
      ).toHaveCount(1);
    const footer = actionsFooter(await openActionsDialog(row));
    await expect(footer.getByRole('button', cancel)).toHaveCount(count);
  });
}

test('a refused forge beside an unreachable one is not told no action can run', async ({
  page,
}) => {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  const staleSince = inMinutes(-10);
  await mockDashboard(
    page,
    [
      github({
        reachable: false,
        errorKind: 'rate_limited',
        staleSince,
        restBudget: spent(),
      }),
      forgeHealth('forgejo', {
        reachable: false,
        errorKind: 'unreachable',
        staleSince,
      }),
    ],
    [
      makePR(),
      makePR({
        forge: 'forgejo',
        number: 43,
        status: { code: 'forge_unreachable', message: 'Unreachable.' },
      }),
    ],
  );
  await page.goto('/pull-requests.html');

  const banner = page.locator('#unreachable-banner');
  await expect(banner).toContainText('Forgejo');
  await expect(banner).toContainText('Rows marked Earlier data');
  await expect(banner).not.toContainText('no action can run');
});
