import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import {
  AxeBuilder,
  expect,
  type Locator,
  openActionsDialog,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// What a pull request row and its details dialog say and post about Forgejo
// auto-merge, and the callout over a grouped Forgejo repository. Moved whole
// from tests/forgejo-auto-merge.spec.ts (#5931): the Pull requests page only
// reads what a stand-in /api/v1/dashboard answers.

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (forge: 'forgejo' | 'github') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

// `actions-dialog-helper` imports Playwright too: the parts of it used here.
const autoMergeSwitch = (page: Page) =>
  page
    .getByRole('dialog', { name: /^Pull request details/ })
    .getByRole('switch', { name: 'Auto-merge' });

async function closeActionsDialog(dialog: Locator) {
  await expect(async () => {
    if (dialog.all().length === 0) return;
    await dialog
      .getByRole('button', { name: 'Close details' })
      .click({ force: true })
      .catch(() => {});
    await expect(dialog).toBeHidden({ timeout: 1_000 });
  }).toPass();
}

async function viaActionsDialog(
  row: Locator,
  act: (footer: Locator) => Promise<void>,
) {
  const dialog = await openActionsDialog(row);
  await act(dialog.locator('.details-footer'));
  await closeActionsDialog(dialog);
}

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

// What tests/fixtures.ts and tests/server-fixture.ts set up for every page: the
// stand-in for the server's `allowedActions`, the Related section open and the
// filters left open. The live stream fails, as the aborted request did, so no
// real snapshot is pushed over the mock.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    installAllowedActionsStandIn(allowedActionsFixture, outputFor);
    localStorage.setItem('related-band-open', 'true');
    localStorage.setItem('forge-board-filters-open', 'yes');
    window.EventSource = class extends EventTarget {
      readyState = 2;
      onerror: ((e: Event) => void) | null = null;
      constructor() {
        super();
        setTimeout(() => {
          const failure = new Event('error');
          this.dispatchEvent(failure);
          this.onerror?.(failure);
        });
      }
      close() {}
    } as unknown as typeof EventSource;
  });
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
    // The answer alone draws the row as armed: no re-read follows it (#6464).
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    await viaActionsDialog(row, (footer) =>
      autoMergeSwitch(footer.page()).click(),
    );

    await expect(
      row.locator('.row-action-enable[aria-checked="true"]'),
    ).toHaveCount(1);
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
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);

    const row = page.locator('#pr-rows .row').first();
    // The wait chip is the one place the row says it is armed (#4686).
    await expect(row.locator('.attr-chip.auto-merge')).toHaveCount(0);
    // No chip: the pressed toggle is the row's one sign, and the server's
    // sentence is its description (#5886).
    await expect(row.locator('.wait-chip')).toHaveCount(0);
    const toggle = row.locator('.row-action-bar').getByRole('switch', {
      name: 'Auto-merge',
      exact: true,
      checked: true,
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
          code: 'merge_refused',
          message: 'Forgejo refused the merge. Ask for a review.',
        }),
      ),
    );
    await page.goto('/pull-requests.html');

    const row = page.locator('#pr-rows .row').first();
    // The merge-state chip beside the CI pill, with its reason as text, and
    // the switch keeps its label and is described by that text (#6482).
    await expect(row.locator('.merge-pill.stopped')).toHaveText('Stopped');
    await expect(row.locator('.merge-where')).toHaveText(
      'Forgejo refused the merge. Ask for a review.',
    );
    await expect(
      row.getByRole('switch', { name: 'Auto-merge', exact: true }),
    ).toHaveAccessibleDescription(
      'Forgejo refused the merge. Ask for a review.',
    );
    await expect(row.locator('.wait-chip')).toHaveCount(0);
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
      .getByRole('switch', { name: 'Auto-merge', exact: true, checked: true })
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
      await expect(page.locator('#pr-rows .row')).toHaveCount(1);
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
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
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
      page.locator('#pr-rows .row').first().getByRole('switch', {
        name: 'Auto-merge',
        exact: true,
        checked: true,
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
    const cancel = row.getByRole('switch', {
      name: 'Auto-merge',
      exact: true,
      checked: true,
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
    // The mount returns before the dashboard read, and a count of nothing
    // passes on an empty board, so axe would look at no row at all.
    await expect(page.locator('#pr-rows .row').first()).toBeVisible();
    await expect(
      page.locator('#pr-rows .row').first().locator('.attr-chip.auto-merge'),
    ).toHaveCount(0);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});

// Two repos, since grouping by repository is offered only over more than one.
const CALLOUT =
  'Auto-merge on Forgejo is handled by Forge Dashboard, not Forgejo itself.';

test.describe('Forgejo auto-merge explained where it is used', () => {
  test('a grouped Forgejo repo says who handles auto-merge and links to Help', async ({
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
      callout.getByRole('link', { name: 'How it works' }),
    ).toHaveAttribute('href', '/help/merge-when-checks-pass');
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
});
