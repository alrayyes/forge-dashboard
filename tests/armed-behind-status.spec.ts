import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionsFooter, openActionsDialog } from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { type Forge, forgeHealth } from './forge-health-helper';
import fixture from './generated/behind-status.json';
import { test } from './server-fixture';

// #3428: an armed pull request that is behind says whether being behind is
// what holds it. Where the repo requires up-to-date branches the forge waits
// for someone to update the branch, so the toggle's description says so. Update
// branch is on the row (#6370) and in the pop-up. Where it doesn't, being behind is
// noise and the real hold (here a cancelled run) is named. A plain armed wait
// draws no chip on the row (#5886).
// The server sends the facts and the status code; the wording is checked in
// web/src/lib/wait-chip.test.ts and the rule in the Go tests.

type MockPR = Record<string, unknown>;

// The pull requests are the ones the server builds, from
// tests/generated/behind-status.json (#3601), so a field the server stops
// sending fails here instead of passing against a hand-written payload.
function armedBehind(overrides: MockPR = {}): MockPR {
  return { ...fixture.pullRequests.strict, ...overrides };
}

const strictMessage = fixture.pullRequests.strict.autoMerge.message;
const cancelledMessage = fixture.pullRequests.notStrict.autoMerge.message;

async function open(page: Page, pr: MockPR) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth(pr.forge as Forge)],
          pullRequests: [pr],
          issues: [],
          openIssueCount: 0,
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(1);
}

const row = (page: Page) => page.locator('#pr-rows > .row').first();

test.describe('an armed pull request that is behind (#3428)', () => {
  test('in a repo that requires up-to-date branches it waits for the branch to be updated, and Update branch is offered', async ({
    page,
  }) => {
    await open(page, armedBehind());
    // The pressed toggle says it is on; the wait is its description (#5886).
    await expect(row(page).locator('.wait-chip')).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: 'Auto-merge', pressed: true }),
    ).toHaveAccessibleDescription(
      `Waiting for update: The branch must be up to date. ${strictMessage}`,
    );
    await expect(row(page)).not.toContainText('Waiting for CI');
    await expect(row(page).locator('.auto-merge-status')).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: 'Update branch', exact: true }),
    ).toBeVisible();

    const dialog = await openActionsDialog(row(page));
    await expect(
      actionsFooter(dialog).getByRole('button', { name: 'Update branch' }),
    ).toBeVisible();
  });

  test('where the repo does not require it, being behind is not blamed and the cancelled run is named', async ({
    page,
  }) => {
    await open(page, armedBehind(fixture.pullRequests.notStrict));

    // The row offers Update branch beside the toggle, and no chip (#6360).
    await expect(row(page).locator('.wait-chip')).toHaveCount(0);
    await expect(
      row(page).getByRole('button', { name: 'Update branch', exact: true }),
    ).toBeVisible();
    await expect(
      row(page).getByRole('button', { name: 'Auto-merge', pressed: true }),
    ).toHaveAccessibleDescription(`Waiting for CI. ${cancelledMessage}`);
    await expect(row(page)).not.toContainText('Waiting for update');
    await expect(row(page)).not.toContainText('up to date');
  });

  test('a refused update (conflict) stays stopped and the armed state stays visible', async ({
    page,
  }) => {
    await open(
      page,
      armedBehind({
        mergeStatus: 'conflicting',
        autoMerge: {
          state: 'stopped',
          code: 'conflict',
          message:
            'Auto-merge stopped: merge conflict. Resolve it on the forge and it carries on.',
        },
        allowedActions: [
          {
            action: 'update_branch',
            blocked: {
              code: 'conflict',
              message: 'Conflicts need fixing by hand.',
            },
          },
          { action: 'cancel_auto_merge' },
          { action: 'close' },
        ],
      }),
    );

    await expect(row(page).locator('.auto-merge-status')).toContainText(
      'Stopped: Auto-merge stopped: merge conflict. Resolve it on GitHub and it carries on.',
    );
    await expect(row(page)).toContainText('Auto-merge');
  });

  // One test loops both themes and the phone, tablet and desktop widths: the
  // page is the same code in each, so six tests only paid for six loads.
  test('the pressed toggle fits and has no axe violations in light and dark on a phone, a tablet and a desktop', async ({
    page,
  }) => {
    for (const scheme of ['light', 'dark'] as const) {
      for (const [name, width, height] of [
        ['phone', 390, 844],
        ['tablet', 820, 1180],
        ['desktop', 1280, 800],
      ] as const) {
        const where = `${name} in ${scheme}`;
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height });
        await open(page, armedBehind());

        const chip = row(page).getByRole('button', {
          name: 'Auto-merge',
          pressed: true,
        });
        await expect(chip, where).toBeVisible();
        const scrollWidth = await page.evaluate(
          () => document.documentElement.scrollWidth,
        );
        expect(scrollWidth, where).toBeLessThanOrEqual(width);

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations, where).toEqual([]);
      }
    }
  });
});
