import { beforeEach } from 'vitest';
import {
  allowedActionsFixture,
  installAllowedActionsStandIn,
  outputFor,
} from '../../../../tests/allowed-actions-stand-in';
import { waitOutConfirmGuard as waitOutGuard } from '../../../../tests/confirm-guard-helper';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import table from '../../../../tests/generated/forge-capabilities.json';
import { quickPill as findPill } from '../../../../tests/quick-pills-helper';
import {
  AxeBuilder,
  expect,
  type Locator,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// A Dependabot pull request whose rebase was just requested shows "Rebase
// requested" and nothing that tells the reader to do what the request already
// did: no Out of date chip and no "Behind the base branch" block. A request
// that timed out, or none, brings both back. The pop-up footer still lists
// Merge locked with its reason, and the Out of date quick filter reads
// `behind` as before.
// https://github.com/alrayyes/forge-dashboard/issues/4022
//
// Moved whole from tests/rebase-requested-behind.spec.ts (#5931): the Bots
// view only reads what a stand-in server answers. The harness gives the test
// bodies the part of Playwright's API they were written in.

// As tests/fixtures.ts does for every page: the fields a mocked pull request
// leaves out, `outOfDate` among them, come from the server's generated table.
beforeEach(() =>
  installAllowedActionsStandIn(allowedActionsFixture, outputFor),
);

const waitOutConfirmGuard = onHarness(waitOutGuard);
const quickPill = onHarness(findPill) as unknown as (
  page: Page,
  name: string,
) => Locator;

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (forge: keyof typeof table.forges) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

// `actions-dialog-helper` imports Playwright too: the parts used here.
async function openActionsDialog(row: Locator) {
  await row.getByRole('button', { name: /^#\d+ / }).click();
  const dialog = row
    .page()
    .getByRole('dialog', { name: /^Pull request details/ });
  await expect(dialog).toBeVisible();
  return dialog;
}

const actionsFooter = (dialog: Locator) => dialog.locator('.details-footer');

const BEHIND_STATUS = {
  code: 'behind',
  message: 'Behind the base branch',
  action: 'bot_rebase',
};

const ALLOWED = [
  {
    action: 'merge',
    blocked: {
      code: 'behind',
      message: 'Behind the base branch',
    },
  },
  { action: 'bot_rebase', primary: true },
  { action: 'bot_recreate' },
  { action: 'close' },
];

function request(
  phase: 'queued' | 'rebasing' | 'expired',
  bot: 'dependabot' | 'renovate' = 'dependabot',
) {
  const requestedAt = Date.now() - (phase === 'expired' ? 20 * 60_000 : 1_000);
  return {
    bot,
    action: 'rebase',
    phase,
    requestedAt: new Date(requestedAt).toISOString(),
    expiresAt: new Date(requestedAt + 10 * 60_000).toISOString(),
    acknowledgedAt: new Date(requestedAt + 500).toISOString(),
  };
}

function pr(
  number: number,
  title: string,
  botRequest?: unknown,
  extra: Record<string, unknown> = {},
) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.com/pull/${number}`,
    author: 'dependabot[bot]',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    behind: true,
    kind: 'dependency',
    status: BEHIND_STATUS,
    allowedActions: ALLOWED,
    botRequest,
    ...extra,
  };
}

const MERGE_FIRST = [
  { ...ALLOWED[0], primary: true },
  { action: 'bot_rebase' },
  { action: 'close' },
];

const PRS = [
  pr(1, 'Requested rebase', request('queued')),
  pr(2, 'Timed out rebase', request('expired')),
  pr(3, 'No rebase asked'),
  pr(5, 'Picked up rebase', request('rebasing')),
  pr(6, 'Renovate rebase', request('queued', 'renovate'), {
    author: 'renovate[bot]',
    allowedActions: [
      { action: 'cancel_bot_rebase', primary: true },
      ALLOWED[0],
      { action: 'close' },
    ],
  }),
  pr(
    8,
    'Requested recreate',
    { ...request('queued'), action: 'recreate' },
    {
      allowedActions: [{ action: 'close' }],
    },
  ),
  pr(7, 'Merge first', request('queued'), { allowedActions: MERGE_FIRST }),
  { ...pr(4, 'Up to date'), behind: false, status: undefined },
];

async function open(
  page: Page,
  width: number,
  path = '/bots.html',
  prs: unknown[] = PRS,
) {
  await page.setViewportSize({ width, height: 900 });
  // The live stream is refused: it errors and never opens.
  await page.addInitScript(() => {
    window.EventSource = class extends EventTarget {
      readyState = 0;
      onerror: ((e: Event) => void) | null = null;
      constructor() {
        super();
        queueMicrotask(() => {
          const error = new Event('error');
          this.onerror?.(error);
          this.dispatchEvent(error);
        });
      }
      close() {}
    } as unknown as typeof EventSource;
  });
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: prs,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto(path);
  await expect(page.locator('#pr-rows > .row')).toHaveCount(prs.length);
}

const row = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: title });

for (const width of [360, 1280]) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await open(page, width);
    });

    test('a requested rebase shows only the wait chip', async ({ page }) => {
      const r = row(page, 'Requested rebase');
      await expect(r.locator('.wait-chip')).toContainText('Rebase requested');
      await expect(r.locator('.attr-chip.behind')).toHaveCount(0);
      await expect(r.locator('.status-area')).toHaveCount(0);
      await expect(r).not.toContainText('Behind the base branch');
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });

    test('the requested row draws no Rebase requested button', async ({
      page,
    }) => {
      const r = row(page, 'Requested rebase');
      await expect(r.getByRole('button', { name: /requested/ })).toHaveCount(0);
      await expect(r.locator('.wait-chip')).toContainText('Rebase requested');
      await expect(r.getByText('Rebase requested')).toHaveCount(1);
    });

    test('a requested Recreate says Recreate requested once', async ({
      page,
    }) => {
      const r = row(page, 'Requested recreate');
      await expect(r.locator('.wait-chip')).toContainText('Recreate requested');
      await expect(r.getByText('Recreate requested')).toHaveCount(1);
      await expect(r.getByRole('button', { name: /requested/ })).toHaveCount(0);
    });

    test('a picked up rebase hides the pill and block too', async ({
      page,
    }) => {
      const r = row(page, 'Picked up rebase');
      await expect(r.locator('.wait-chip')).toBeVisible();
      await expect(r.locator('.attr-chip.behind')).toHaveCount(0);
      await expect(r.locator('.status-area')).toHaveCount(0);
    });

    test('a pending Renovate rebase hides the pill and block too', async ({
      page,
    }) => {
      const r = row(page, 'Renovate rebase');
      await expect(r.locator('.wait-chip')).toBeVisible();
      await expect(r.locator('.attr-chip.behind')).toHaveCount(0);
      await expect(r.locator('.status-area')).toHaveCount(0);
    });

    test('a locked Merge on the requested row prints its own reason', async ({
      page,
    }) => {
      const r = row(page, 'Merge first');
      await expect(r.locator('.status-area')).toHaveCount(0);
      const merge = r.getByRole('button', { name: 'Merge', exact: true });
      await expect(merge).toHaveAttribute('aria-disabled', 'true');
      await expect(r.locator('.row-action-locked')).toContainText(
        'Behind the base branch',
      );
      const id = (await merge.one()).getAttribute('aria-describedby');
      if (id) await expect(page.locator(`[id="${id}"]`)).toHaveCount(1);
      await expect(merge).toHaveAccessibleDescription(/Behind the base branch/);
    });

    test('a timed out request brings the behind words back', async ({
      page,
    }) => {
      const r = row(page, 'Timed out rebase');
      await expect(r.locator('.attr-chip.behind')).toHaveCount(0);
      await expect(r.locator('.status-area')).toHaveCount(0);
      await expect(
        r.locator('.status-cell > .sr-only').filter({ hasText: 'Behind' }),
      ).toHaveCount(1);
    });

    test('with no request the row is as it was', async ({ page }) => {
      const r = row(page, 'No rebase asked');
      await expect(r.locator('.attr-chip.behind')).toHaveCount(0);
      await expect(r.locator('.status-area')).toHaveCount(0);
      await expect(
        r.locator('.status-cell > .sr-only').filter({ hasText: 'Behind' }),
      ).toHaveCount(1);
    });
  });
}

test('the Out of date quick filter keeps the requested row', async ({
  page,
}) => {
  await open(page, 1280);
  await quickPill(page, 'Out of date').click();
  await expect(page.locator('#pr-rows > .row')).toHaveCount(7);
  await expect(row(page, 'Requested rebase')).toHaveCount(1);
});

test('the pop-up footer lists Merge locked with its reason', async ({
  page,
}) => {
  await open(page, 1280);
  const dialog = await openActionsDialog(row(page, 'Requested rebase'));
  await expect(
    actionsFooter(dialog).getByRole('button', { name: 'Merge', exact: true }),
  ).toHaveAttribute('aria-disabled', 'true');
  await expect(dialog.locator('.status-area')).toContainText(
    'Behind the base branch',
  );
});

test('the pop-up lists the requested rebase as locked with its reason', async ({
  page,
}) => {
  await open(page, 1280);
  const dialog = await openActionsDialog(row(page, 'Requested rebase'));
  const locked = actionsFooter(dialog).getByRole('button', {
    name: 'Rebase requested',
  });
  await expect(locked).toHaveAttribute('aria-disabled', 'true');
  await expect(locked).toHaveAccessibleDescription(/No need to ask again/);
});

for (const width of [390, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`axe is clean on requested rows at ${width}px, ${theme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme });
      await open(page, width);
      await expect(row(page, 'Requested recreate')).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

// Focus is what the old disabled button held. A keyboard user who asks for a
// rebase or a recreate stays on the row, on the chip that took the button's
// place, not on the page body.
test.describe('keyboard focus after a Dependabot request', () => {
  const FRESH = pr(9, 'Fresh bump', undefined, {
    allowedActions: [
      ALLOWED[0],
      { action: 'bot_rebase', primary: true },
      { action: 'bot_recreate' },
      { action: 'close' },
    ],
  });

  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) =>
      route.fulfill({ status: 204 }),
    );
    await open(page, 1280, '/bots.html', [FRESH]);
  });

  const chipHasFocus = (page: Page) =>
    page.evaluate(() => !!document.activeElement?.closest('.wait-chip'));

  test('Enter on Dependabot Rebase leaves focus on the wait chip', async ({
    page,
  }) => {
    const r = row(page, 'Fresh bump');
    await r.getByRole('button', { name: 'Dependabot: Rebase' }).focus();
    await page.keyboard.press('Enter');
    await expect(r.locator('.wait-chip')).toContainText('Rebase requested');
    expect(await chipHasFocus(page)).toBe(true);
  });

  // The row keeps its details trigger, which is the first stop after the
  // Recreate menu closes, so focus lands there and not on the chip.
  test('Enter on a confirmed Dependabot Recreate keeps focus inside the row', async ({
    page,
  }) => {
    const r = row(page, 'Fresh bump');
    await r.getByRole('button', { name: 'More Dependabot actions' }).focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(
      r.getByRole('button', { name: 'Confirm recreate?' }),
    ).toBeFocused();
    await waitOutConfirmGuard(page);
    await page.keyboard.press('Enter');
    await expect(r.locator('.wait-chip')).toContainText('Recreate requested');
    await expect(r.locator('[id^="details-trigger-"]')).toBeFocused();
  });
});

// A chip that spills out of its row is clipped or overlaps the next one. The
// phone and tablet widths are where it would show.
for (const width of [360, 768]) {
  test(`the wait chip sits inside its row at ${width}px`, async ({ page }) => {
    await open(page, width);
    const r = row(page, 'Requested rebase');
    const chip = r.locator('.wait-chip');
    await expect(chip).toContainText('Rebase requested');
    const [rowBox, chipBox] = await Promise.all([
      r.boundingBox(),
      chip.boundingBox(),
    ]);
    if (!rowBox || !chipBox) throw new Error('row or chip not laid out');
    expect(chipBox.x).toBeGreaterThanOrEqual(rowBox.x);
    expect(chipBox.y).toBeGreaterThanOrEqual(rowBox.y);
    expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(
      rowBox.x + rowBox.width,
    );
    expect(chipBox.y + chipBox.height).toBeLessThanOrEqual(
      rowBox.y + rowBox.height,
    );
  });
}
