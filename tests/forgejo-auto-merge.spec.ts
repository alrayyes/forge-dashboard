import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { viaActionsDialog } from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

type AutoMergeStatus = {
  state: 'waiting' | 'stopped';
  code?: string;
  message: string;
};

function makePR(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'forgejo',
    repo: 'alrayyes/dotfiles',
    number: 7,
    title: 'Add a chezmoi hook',
    url: 'https://example.com/7',
    author: 'claude',
    draft: false,
    ci: 'pending',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    autoMergeEnabled: false,
    ...overrides,
  };
}

function snapshot(
  pr: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('forgejo')],
    pullRequests: [pr],
    issues: [],
    ...extra,
  });
}

// Two frames: what a read or a hash change sets going has run by then.
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      ),
  );

function mockDashboard(page: Page, body: unknown) {
  return page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    }),
  );
}

function armed(
  status: AutoMergeStatus,
  heldBy: 'dashboard' | 'forge' | null = 'dashboard',
) {
  return makePR({
    autoMergeEnabled: true,
    autoMergeManager: 'dashboard',
    ...(heldBy ? { autoMergeHeldBy: heldBy } : {}),
    autoMerge: status,
    allowedActions: [
      { action: 'merge' },
      { action: 'close' },
      { action: 'cancel_auto_merge' },
    ],
  });
}

// Aborted, so a real snapshot can't be pushed over the mock.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
});

test.describe('Forgejo auto-merge on a pull request row', () => {
  test('a Forgejo pull request offers Enable auto-merge, which posts for that pull request', async ({
    page,
  }) => {
    await mockDashboard(page, snapshot(makePR()));
    let posted: unknown = null;
    await page.route('**/api/v1/pull-requests/auto-merge', (route: Route) => {
      posted = route.request().postDataJSON();
      return route.fulfill({ status: 204 });
    });
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          snapshot(
            armed({
              state: 'waiting',
              message: 'Waiting for checks to finish.',
            }),
          ),
        ),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await viaActionsDialog(row, (footer) =>
      footer.getByRole('button', { name: 'Enable auto-merge' }).click(),
    );

    await expect(row.getByText('Waiting for checks to finish.')).toBeVisible();
    expect(posted).toEqual({
      forge: 'forgejo',
      fullName: 'alrayyes/dotfiles',
      number: 7,
    });
  });

  test('an armed pull request draws no chip, and its toggle says why it waits', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      snapshot(
        armed({
          state: 'waiting',
          code: 'checks_pending',
          message: 'Waiting for checks to finish.',
        }),
      ),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    // The wait chip is the one place the row says it is armed (#4686).
    await expect(row.locator('.attr-chip.auto-merge')).toHaveCount(0);
    // No chip: the pressed toggle is the row's one sign, and the server's
    // sentence is its description (#5886).
    await expect(row.locator('.wait-chip')).toHaveCount(0);
    const toggle = row.locator('.row-action-bar').getByRole('button', {
      name: 'Auto-merge',
      exact: true,
      pressed: true,
    });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAccessibleDescription(
      /Waiting for CI\. Waiting for checks to finish\./,
    );
  });

  test('a stopped pull request says it needs a person, in text', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      snapshot(
        armed({
          state: 'stopped',
          code: 'checks_failing',
          message: 'A check failed. Fix it and auto-merge carries on.',
        }),
      ),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    // On a desktop the words are a chip, its sentence the tooltip (#4601).
    const chip = row.locator('.wait-chip');
    await expect(chip.locator('.wait-chip-label')).toHaveText('Stopped');
    await expect(chip.locator('.wait-chip-tip')).toHaveText(
      'Auto-merge stopped. A check failed. Fix it and auto-merge carries on.',
    );
    await expect(row.locator('.auto-merge-status')).toContainText('Stopped');
  });

  test('Cancel auto-merge posts for that pull request and the pill goes', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      snapshot(
        armed({
          state: 'waiting',
          code: 'checks_pending',
          message: 'Waiting for checks to finish.',
        }),
      ),
    );
    let posted: unknown = null;
    await page.route(
      '**/api/v1/pull-requests/auto-merge/cancel',
      (route: Route) => {
        posted = route.request().postDataJSON();
        return route.fulfill({ status: 204 });
      },
    );
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(makePR())),
      }),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await row
      .getByRole('button', { name: 'Auto-merge', exact: true, pressed: true })
      .click();

    await expect(row.locator('.attr-chip.auto-merge')).toHaveCount(0);
    expect(posted).toEqual({
      forge: 'forgejo',
      fullName: 'alrayyes/dotfiles',
      number: 7,
    });
  });

  test('a pull request the app auto-merged is announced once, as a toast', async ({
    page,
  }) => {
    const done = {
      autoMerged: [
        {
          forge: 'forgejo',
          fullName: 'alrayyes/dotfiles',
          number: 7,
          mergedAt: new Date().toISOString(),
          message: 'Auto-merged alrayyes/dotfiles#7 after checks passed',
        },
      ],
    };
    await mockDashboard(page, snapshot(makePR(), done));
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(makePR(), done)),
      }),
    );
    await page.goto('/pull-requests.html');

    const toasts = page.locator('#feedback-toasts .feedback-toast');
    await expect(toasts).toHaveCount(1);
    await expect(toasts.first()).toContainText(
      'Auto-merged alrayyes/dotfiles#7 after checks passed',
    );

    // The same snapshot again, asked for by hand, must not toast it twice.
    const refreshed = page.waitForResponse('**/api/v1/dashboard/refresh*');
    await page.click('#force-refresh-button');
    await refreshed;
    await expect(toasts).not.toHaveCount(2);
  });

  // #1596: the wait chip's words say who holds the merge, as the server
  // names it, and say nothing about it when the server doesn't.
  for (const holder of ['dashboard', 'forge'] as const) {
    test(`a ${holder}-held auto-merge says who merges it in the wait chip`, async ({
      page,
    }) => {
      await mockDashboard(
        page,
        snapshot(
          armed({ state: 'waiting', code: '', message: 'Ready.' }, holder),
        ),
      );
      await page.goto('/pull-requests.html');
      const row = page.locator('#pr-rows .row').first();
      // The holder is told by the wait chip's tooltip below, not by an
      // attribute chip that would make the row taller (#4686).
      await expect(row.locator('.attr-chip.auto-merge')).toHaveCount(0);
      await expect(row.locator('.wait-chip-label')).toHaveText('Merging');
      await expect(row.locator('.wait-chip-tip')).toContainText(
        holder === 'forge'
          ? 'Merging: Forgejo merges it when checks pass.'
          : 'Merging next: On the next refresh.',
      );
    });
  }

  test('an auto-merge with no named holder claims no ownership', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      snapshot(armed({ state: 'waiting', code: '', message: 'Ready.' }, null)),
    );
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    await expect(row.locator('.attr-chip.auto-merge')).toHaveCount(0);
    await expect(row.locator('.wait-chip-label')).toHaveText('Merging');
    await expect(row.locator('.wait-chip-tip')).toContainText('Merging next');
  });

  test('a forge-held wait keeps its reason beside what Cancel does', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      snapshot(
        armed(
          { state: 'waiting', code: 'checks_pending', message: 'Running.' },
          'forge',
        ),
      ),
    );
    await page.goto('/pull-requests.html');
    await expect(
      page.locator('#pr-rows .row').first().getByRole('button', {
        name: 'Auto-merge',
        exact: true,
        pressed: true,
      }),
    ).toHaveAttribute(
      'title',
      /Waiting for .+ Cancels the merge scheduled on Forgejo\.$/,
    );
  });

  test('Cancel on a forge-held auto-merge says it cancels the scheduled merge', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      snapshot(
        armed({ state: 'waiting', code: '', message: 'Ready.' }, 'forge'),
      ),
    );
    await page.route(
      '**/api/v1/pull-requests/auto-merge/cancel',
      (route: Route) => route.fulfill({ status: 204 }),
    );
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(makePR())),
      }),
    );
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    // The name stays Auto-merge, on or off (#5886). The hover text says where
    // the merge is scheduled and what pressing it does.
    const cancel = row.getByRole('button', {
      name: 'Auto-merge',
      exact: true,
      pressed: true,
    });
    await expect(cancel).toContainText('Auto-merge');
    await expect(cancel).toHaveAttribute(
      'title',
      'Cancels the merge scheduled on Forgejo.',
    );
    // The name is the same everywhere, so the hover text is what a screen
    // reader gets as its description.
    await expect(cancel).toHaveAccessibleDescription(
      'Cancels the merge scheduled on Forgejo.',
    );
    await cancel.click();
    await expect(
      page
        .getByText('Merge scheduled on Forgejo cancelled.')
        .filter({ visible: true })
        .first(),
    ).toBeVisible();
  });

  test('an armed row has no axe-core violations', async ({ page }) => {
    await mockDashboard(
      page,
      snapshot(
        armed({
          state: 'stopped',
          code: 'conflict',
          message: 'Conflicts need fixing by hand.',
        }),
      ),
    );
    await page.goto('/pull-requests.html');
    await expect(
      page.locator('#pr-rows .row').first().locator('.attr-chip.auto-merge'),
    ).toHaveCount(0);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});

// Two repos, since the group control is not drawn over fewer (#3670, #4680).
const CALLOUT =
  'Auto-merge on Forgejo is handled by Forge Dashboard, not Forgejo itself.';

test.describe('Forgejo auto-merge explained where it is used', () => {
  test('a grouped Forgejo repo says who handles auto-merge and links to Settings', async ({
    page,
  }) => {
    await mockDashboard(
      page,
      snapshot(makePR(), {
        pullRequests: [makePR(), makePR({ number: 8, repo: 'acme/other' })],
      }),
    );
    await page.goto('/pull-requests.html');
    await page.selectOption('#shared-group-select', 'repo');

    const callout = page.locator('#pr-rows .group-callout').first();
    await expect(callout).toContainText(CALLOUT);
    await expect(
      callout.getByRole('link', { name: 'Settings' }),
    ).toHaveAttribute('href', '/settings.html#forgejo-auto-merge');
  });

  test('a GitHub repo group has no such callout', async ({ page }) => {
    await mockDashboard(
      page,
      snapshot(makePR({ forge: 'github', repo: 'alrayyes/forge-dashboard' }), {
        forges: [forgeHealth('github')],
        pullRequests: [
          makePR({ forge: 'github', repo: 'alrayyes/forge-dashboard' }),
          makePR({ forge: 'github', repo: 'alrayyes/other', number: 8 }),
        ],
      }),
    );
    await page.goto('/pull-requests.html');
    await page.selectOption('#shared-group-select', 'repo');

    await expect(page.locator('#pr-rows > h3.group-heading')).toHaveCount(2);
    await expect(page.locator('#pr-rows .group-callout')).toHaveCount(0);
  });

  test('the callout has no axe-core violations', async ({ page }) => {
    await mockDashboard(
      page,
      snapshot(makePR(), {
        pullRequests: [makePR(), makePR({ number: 8, repo: 'acme/other' })],
      }),
    );
    await page.goto('/pull-requests.html');
    await page.selectOption('#shared-group-select', 'repo');
    await expect(page.locator('#pr-rows .group-callout').first()).toBeVisible();

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('Settings explains Forgejo auto-merge in plain words, with no axe-core violations', async ({
    page,
  }) => {
    // The card is drawn from what a read of the dashboard taught the page.
    await mockDashboard(page, snapshot(makePR()));
    await page.goto('/settings.html#forgejo-auto-merge');

    const section = page.locator('#forgejo-auto-merge');
    await expect(
      section.getByRole('heading', { name: 'Forgejo auto-merge' }),
    ).toBeVisible();
    await expect(section).toContainText(CALLOUT);
    await expect(section).toContainText('Enable auto-merge');
    await expect(section).toContainText(
      'Pressing "Auto-merge" again removes the intent',
    );

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('the Settings deep link lands on the card once a slow read draws it', async ({
    page,
  }) => {
    // The card is drawn from what a read taught the page, so the link has to
    // wait for it: the read here answers only when the test says so.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/dashboard*', async (route: Route) => {
      await held;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot(makePR())),
      });
    });
    await page.goto('/settings.html#forgejo-auto-merge');
    await expect(page.locator('#forgejo-auto-merge')).toHaveCount(0);

    release();

    await expect(page.locator('#forgejo-auto-merge')).toBeVisible();
    await expect(page.locator('#forgejo-auto-merge')).toBeInViewport();
  });

  test('a link to a card the read did not draw does not scroll the page later', async ({
    page,
  }) => {
    // The first read lists no Forgejo, so there is no card to land on. A
    // later read that does list it must not drag the page back to a link that
    // was followed before.
    await page.addInitScript(() => {
      const w = window as unknown as { scrolled: number };
      w.scrolled = 0;
      const real = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (...args) {
        w.scrolled += 1;
        return real.apply(this, args);
      };
    });
    let forges = [forgeHealth('github')];
    await page.route('**/api/v1/dashboard*', async (route: Route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          snapshot(makePR(), { forges, firstRefreshDone: false }),
        ),
      });
    });
    const first = page.waitForResponse('**/api/v1/dashboard*');
    await page.goto('/settings.html');
    await first;
    await settled(page);
    await expect(page.locator('#forgejo-auto-merge')).toHaveCount(0);

    await page.evaluate(() => {
      window.location.hash = '#forgejo-auto-merge';
    });
    await expect(page.locator('#forgejo-auto-merge')).toHaveCount(0);
    await settled(page);
    forges = [forgeHealth('github'), forgeHealth('forgejo')];
    const read = page.waitForResponse('**/api/v1/dashboard*');
    await page.evaluate(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await read;

    await expect(page.locator('#forgejo-auto-merge')).toBeAttached();
    // A scroll would follow the draw by a tick: let two frames pass first.
    await settled(page);
    expect(
      await page.evaluate(
        () => (window as unknown as { scrolled: number }).scrolled,
      ),
    ).toBe(0);
  });
});
