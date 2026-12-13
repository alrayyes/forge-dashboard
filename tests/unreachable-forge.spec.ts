import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { closeActionsDialog, openActionsDialog } from './actions-dialog-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { type Forge as ForgeName, forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #1199: a forge that can't be reached is treated like a spent rate limit
// (#755): its mutating controls aren't drawn, one banner says so with a
// single Retry, and the rows' own reasons are left alone.

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: true,
    kind: 'regular',
    ...overrides,
  };
}

const down = (extra: Record<string, unknown> = {}) =>
  forgeHealth((extra.forge ?? 'github') as ForgeName, {
    reachable: false,
    errorKind: 'unreachable',
    error: 'dial tcp 140.82.121.6:443: i/o timeout',
    staleSince: new Date(Date.now() - 5 * 60_000).toISOString(),
    ...extra,
  });
const up = (forge: ForgeName = 'github') => forgeHealth(forge);

function mockDashboard(
  page: Page,
  forges: unknown[],
  pullRequests: unknown[],
  state: { current?: { forges: unknown[] } } = {},
) {
  const body = () =>
    JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: state.current?.forges ?? forges,
        pullRequests,
        issues: [],
      }),
    );
  // The snapshot, and the forced refresh (a different path) the banner's Retry
  // sends.
  return page.route(
    /\/api\/v1\/dashboard(\/refresh|\/stream)?(\?.*)?$/,
    (route: Route) => {
      // The stream isn't part of this journey.
      if (route.request().url().includes('/stream')) return route.abort();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: body(),
      });
    },
  );
}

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
  'Close',
  'Enable auto-merge',
  'Auto-merge',
  'Dependabot: Rebase',
  'Renovate: Rebase',
];

test.describe('an unreachable forge goes read-only (#1199)', () => {
  test('its rows draw no mutating control, no per-row Retry and no pointer to a status line', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [down()],
      [makePR(1, OFFERS_AUTO_MERGE), makePR(2)],
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await expect(row.getByText(/Pull request/)).toBeVisible();
    await expect(row.getByRole('switch')).toHaveCount(0);
    for (const name of MUTATING)
      await expect(row.getByRole('button', { name, exact: true })).toHaveCount(
        0,
      );
    // The row's dialog is read-only too: no mutating control in it.
    const dialog = await openActionsDialog(row);
    for (const name of MUTATING)
      await expect(
        dialog.getByRole('button', { name, exact: true }),
      ).toHaveCount(0);
    await closeActionsDialog(dialog);
    await expect(page.locator('#pr-rows')).not.toContainText(
      'See the forge status above',
    );
    await expect(
      page.locator('#pr-rows').getByRole('button', { name: /Retry/ }),
    ).toHaveCount(0);
    await expect(row.getByRole('button', PIPELINE)).toBeEnabled();
  });

  test('one banner says so, with the cause and the age of the data, and one Retry', async ({
    page,
  }) => {
    await mockDashboard(page, [down()], [makePR(1), makePR(2)]);
    await page.goto('/pull-requests.html');

    const banner = page.locator('#unreachable-banner');
    await expect(banner).toHaveAttribute('role', 'status');
    await expect(banner).toContainText(
      /GitHub is unreachable\. Showing data from \d{1,2}:\d{2}.*, 5m ago\. Retrying automatically\./,
    );
    await expect(banner.getByRole('button', { name: 'Retry' })).toHaveCount(1);
    // The button is its visible word: no glyph, no other name (WCAG 2.5.3).
    await expect(banner.getByRole('button', { name: 'Retry' })).toHaveText(
      'Retry',
    );
    await expect(banner.locator('button svg')).toHaveCount(0);
    // The refresh control in the toolbar keeps its own name.
    await expect(
      page.locator('#force-refresh-button'),
    ).not.toHaveAccessibleName(/Retry/);
  });

  // #3719: the banner is the one place that says it.
  test('the forge draws no chip, no stale line and no repeated cause', async ({
    page,
  }) => {
    await mockDashboard(page, [down(), up('forgejo')], [makePR(1)]);
    await page.goto('/pull-requests.html');
    await expect(page.locator('#unreachable-banner')).toBeVisible();
    const health = page.locator('#forge-health');
    await expect(health).not.toContainText('unreachable');
    await expect(health).not.toContainText('Showing data');
    await expect(health).not.toContainText('Show details');
    await expect(page.locator('#forge-health .forge-health')).toHaveCount(0);
    await expect(page.getByText('Retrying automatically')).toHaveCount(1);
    await expect(page.getByText(/GitHub is unreachable/)).toHaveCount(1);
  });

  // #1301: GitHub's own status page says whether the fault is theirs.
  test('the banner links GitHub’s status page, in a new tab', async ({
    page,
  }) => {
    await mockDashboard(page, [down()], [makePR(1)]);
    await page.goto('/pull-requests.html');

    const link = page
      .locator('#unreachable-banner')
      .getByRole('link', { name: /^GitHub status/ });
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', 'https://www.githubstatus.com/');
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(link).toHaveAccessibleName(
      'GitHub status (opens in a new tab)',
    );
    const box = await link.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  });

  test('the status link follows the label and page the API sends', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [
        down({
          capabilities: {
            label: 'Octo',
            statusPageUrl: 'https://status.octo.example/',
          },
        }),
      ],
      [makePR(1)],
    );
    await page.goto('/pull-requests.html');

    const link = page
      .locator('#unreachable-banner')
      .getByRole('link', { name: /^Octo status/ });
    await expect(link).toHaveAttribute('href', 'https://status.octo.example/');
    await expect(link).toHaveAccessibleName('Octo status (opens in a new tab)');
  });

  test('Forgejo has no status page, so the banner has no status link', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [down({ forge: 'forgejo' }), up('github')],
      [makePR(1)],
    );
    await page.goto('/pull-requests.html');

    await expect(page.locator('#unreachable-banner')).toContainText(
      'Forgejo is unreachable',
    );
    await expect(
      page.locator('#unreachable-banner').getByRole('link'),
    ).toHaveCount(0);
  });

  test('with both down, one banner names both and has the one GitHub status link', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [down(), down({ forge: 'forgejo' })],
      [makePR(1)],
    );
    await page.goto('/pull-requests.html');

    const banner = page.locator('#unreachable-banner');
    await expect(page.locator('.unreachable-banner')).toHaveCount(1);
    await expect(banner).toContainText('GitHub and Forgejo are unreachable.');
    await expect(banner.getByRole('link')).toHaveCount(1);
    await expect(banner.getByRole('link')).toHaveAccessibleName(
      'GitHub status (opens in a new tab)',
    );
    await expect(banner.getByRole('button', { name: 'Retry' })).toHaveCount(1);
    await expect(page.getByText('Retrying automatically')).toHaveCount(1);
  });

  test('with a third forge down too, the banner names them in the order the server lists the forges', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [
        up('github'),
        down({ forge: 'gitea', capabilities: { label: 'Gitea' } }),
        down({ forge: 'forgejo' }),
      ],
      [makePR(1)],
    );
    await page.goto('/pull-requests.html');

    await expect(page.locator('#unreachable-banner')).toContainText(
      'Gitea and Forgejo are unreachable.',
    );
  });

  test('Retry forces a refresh, and when the forge answers the controls return with a toast and the banner clears', async ({
    page,
  }) => {
    const state: { current?: { forges: unknown[] } } = {};
    await mockDashboard(page, [down()], [makePR(1)], state);
    await page.goto('/pull-requests.html');
    // The mock builds its body when it answers, so flipping state before the
    // page's snapshot has been served and drawn would hand that snapshot the
    // reachable forge. A count of 0 passes before anything renders, so wait for
    // the banner first.
    await expect(page.locator('#unreachable-banner')).toBeVisible();
    const row = page.locator('#pr-rows .row').first();
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);

    state.current = { forges: [up()] };
    const refresh = page.waitForRequest(
      (r) =>
        r.url().includes('/api/v1/dashboard/refresh') && r.method() === 'POST',
    );
    await page
      .locator('#unreachable-banner')
      .getByRole('button', { name: 'Retry' })
      .click();
    await refresh;

    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toBeVisible();
    await expect(page.locator('#unreachable-banner')).toHaveCount(0);
    await expect(
      page.locator('#feedback-toasts .feedback-toast'),
    ).toContainText('GitHub is reachable again');
  });

  test('a forge going down while the list is open loses its controls without a reload', async ({
    page,
  }) => {
    const state: { current?: { forges: unknown[] } } = {};
    await mockDashboard(page, [up()], [makePR(1)], state);
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toBeVisible();

    state.current = { forges: [down()] };
    await page.locator('#force-refresh-button').click();

    await expect(
      row.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    await expect(page.locator('#unreachable-banner')).toBeVisible();
  });

  test('another forge is unaffected, and a reachable forge keeps the row’s own state', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      [down(), up('forgejo')],
      [
        makePR(1, { title: 'On GitHub' }),
        makePR(2, {
          forge: 'forgejo',
          repo: 'alrayyes/other',
          title: 'On Forgejo',
          url: 'https://example.com/forgejo/2',
          ci: 'pending',
          mergeStatus: 'blocked',
          behind: false,
        }),
      ],
    );
    await page.goto('/pull-requests.html');

    const gh = page.locator('#pr-rows .row', { hasText: 'On GitHub' });
    const fj = page.locator('#pr-rows .row', { hasText: 'On Forgejo' });
    await expect(
      gh.getByRole('button', { name: 'Merge', exact: true }),
    ).toHaveCount(0);
    // Its own state, a wait on CI, is not overwritten by the read-only mode:
    // the pill says it and the row draws no read-only chip.
    await expect(fj.locator('.wait-chip')).toHaveCount(0);
    await expect(fj.locator('.ci-pill')).toContainText('Running');
    await expect(page.locator('#unreachable-banner')).not.toContainText(
      'Forgejo',
    );
  });

  test('a forge with no cause text still reads plainly', async ({ page }) => {
    await mockDashboard(
      page,
      [down({ errorKind: 'unauthorized', error: 'bad credentials' })],
      [makePR(1)],
    );
    await page.goto('/pull-requests.html');
    await expect(page.locator('#unreachable-banner')).toContainText(
      'Check the token in Settings',
    );
    await expect(page.locator('#unreachable-banner')).not.toContainText(
      'bad credentials',
    );
  });

  test('has no axe-core violations and no horizontal scroll at desktop and 375px, and the banner stays in view while scrolling', async ({
    page,
  }) => {
    const many = Array.from({ length: 30 }, (_, i) => makePR(i + 1));
    await mockDashboard(page, [down()], many);
    await page.goto('/pull-requests.html');
    const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
    expect(
      (await new AxeBuilder({ page }).withTags(tags).analyze()).violations,
    ).toEqual([]);

    await page.setViewportSize({ width: 375, height: 700 });
    expect(
      (await new AxeBuilder({ page }).withTags(tags).analyze()).violations,
    ).toEqual([]);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await page.evaluate(() => window.scrollTo(0, 900));
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(600);
    const box = await page.locator('#unreachable-banner').boundingBox();
    expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
    expect(box?.y ?? 999).toBeLessThan(40);
  });
});

// #3720: the pinned controls must not draw over the banner's text or buttons
// once the page is scrolled until the banner sits under them.
test.describe('the pinned controls stay clear of the unreachable banner (#3720)', () => {
  for (const width of [360, 390, 1280]) {
    test(`at ${width}px, scrolled`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const prs = Array.from({ length: 40 }, (_, i) => makePR(i + 1));
      // The action runs while the forge answers, then the forge goes down.
      const state = { current: { forges: [up()] as unknown[] } };
      await mockDashboard(page, [up()], prs, state);
      await page.route('**/api/v1/pull-requests/update-branch', (route) =>
        route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'x', message: 'upstream broke' }),
        }),
      );
      await page.goto('/pull-requests.html');
      await page
        .locator('#pr-rows .row')
        .first()
        .getByRole('button', { name: 'Update branch' })
        .click();
      await expect(page.locator('.row-feedback').first()).toContainText(
        'Failed',
      );
      state.current.forges = [down()];
      await page.reload();
      const banner = page.locator('#unreachable-banner');
      await expect(banner).toBeVisible();
      const parts = banner.locator('p, button, a');
      await expect(parts.first()).toBeVisible();

      // Scroll until the banner would sit under the top of the viewport.
      await page.evaluate(() => {
        const b = document.getElementById('unreachable-banner');
        if (b) window.scrollBy(0, b.getBoundingClientRect().top + 30);
      });
      await page.waitForTimeout(100);

      const boxes = async (loc: ReturnType<Page['locator']>) => {
        const out: { x: number; y: number; width: number; height: number }[] =
          [];
        for (const el of await loc.all()) {
          if (!(await el.isVisible())) continue;
          const b = await el.boundingBox();
          if (b) out.push(b);
        }
        return out;
      };
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
      for (const b of await boxes(
        banner.locator('button, a').filter({ visible: true }),
      )) {
        expect(b.height).toBeGreaterThanOrEqual(24);
        expect(b.width).toBeGreaterThanOrEqual(24);
      }

      const pinned = await boxes(page.locator('#force-refresh-button'));
      const content = await boxes(parts);
      expect(content.length).toBeGreaterThan(0);
      for (const p of pinned)
        for (const c of content) {
          const overlap =
            p.x < c.x + c.width &&
            c.x < p.x + p.width &&
            p.y < c.y + c.height &&
            c.y < p.y + p.height;
          expect(overlap, JSON.stringify({ p, c })).toBe(false);
        }
    });
  }
});

// Reads since the failure mean the forge answers (#6364).
test('a failed full refresh with newer reads is not called unreachable', async ({
  page,
}) => {
  const partial = down({
    errorKind: 'unknown',
    freshestReadAt: new Date(Date.now() - 60_000).toISOString(),
    staleRepoCount: 2,
  });
  await mockDashboard(page, [partial], [makePR(1)]);
  await page.goto('/pull-requests.html');

  const banner = page.locator('#unreachable-banner');
  await expect(banner).toContainText("GitHub's last full refresh failed.");
  await expect(banner).toContainText(
    /The last complete read was at .+\. The freshest read was .+\./,
  );
  await expect(banner).not.toContainText('unreachable');
  await expect(page.locator('#forge-health-live')).toHaveText(
    'GitHub full refresh failed',
  );
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

// A refused budget is not an outage, and is said once.
test.describe('a rate-limited forge is not called unreachable (#6344)', () => {
  const limited = () =>
    down({
      errorKind: 'rate_limited',
      rateLimits: [
        {
          name: 'graphql',
          limit: 5000,
          remaining: 100,
          resetsAt: new Date(Date.now() + 20 * 60_000).toISOString(),
        },
      ],
    });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 768, 1280]) {
      test(`one banner with the reset time, ${scheme} at ${width}px`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 844 });
        await mockDashboard(page, [limited()], [makePR(1)]);
        await page.goto('/pull-requests.html');

        const banner = page.locator('#unreachable-banner');
        await expect(banner).toContainText("GitHub's rate limit is reached.");
        await expect(banner).toContainText(
          /GitHub is not down\. Its limit resets at \d{1,2}:\d{2}/,
        );
        await expect(page.getByText(/unreachable/i)).toHaveCount(0);
        await expect(page.getByText(/Rate limit running low/)).toHaveCount(0);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= window.innerWidth,
          ),
        ).toBe(true);
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual(
          [],
        );
      });
    }
  }
});

// A screen reader only speaks changes to a region it already knows, so the
// region is on the page before the first answer (WCAG 4.1.3).
test('the health live region is there before any data', async ({ page }) => {
  await page.route('**/api/v1/dashboard*', (route) => route.abort());
  await page.goto('/pull-requests.html');

  const live = page.locator('#forge-health-live');
  await expect(live).toHaveAttribute('aria-live', 'polite');
  await expect(live).toHaveText('');
});
