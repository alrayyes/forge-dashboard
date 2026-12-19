import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import {
  actionsFooter,
  openActionsDialog,
  openMoreActions,
} from './actions-dialog-helper';
import { factsOf } from './check-facts';
import { serveChecks } from './checks-feed-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// A behind row draws the Behind chip, no warning, and the fix as one button: a
// person's Update branch, drawn beside the chip (#7280), or a bot's rebase in
// the action column that the server names on `status.action`. The pop-up's
// footer keeps its own list.
// https://github.com/alrayyes/forge-dashboard/issues/1943

function pr(overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 7,
    title: 'Behind',
    url: 'https://example.com/pull/7',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: true,
    ...overrides,
  };
}

async function open(
  page: Page,
  pullRequest: unknown,
  path = '/pull-requests.html',
) {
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
          forges: [forgeHealth('github')],
          pullRequests: [pullRequest],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto(path);
  return page.locator('#pr-rows > .row').first();
}

// Actions the pop-up keeps in its ⋯ menu, not its footer (#7282).
const menuItems = new Set(['Renovate: Rebase']);

const cases = [
  {
    name: 'a person',
    overrides: {},
    button: 'Update branch',
    // Beside the Behind chip, not in the action column (#7280).
    beside: true,
    path: '/pull-requests.html',
  },
  {
    name: 'Dependabot',
    overrides: { author: 'dependabot[bot]' },
    button: 'Dependabot: Rebase',
    path: '/bots.html',
  },
  {
    name: 'Renovate',
    overrides: { author: 'renovate[bot]' },
    button: 'Renovate: Rebase',
    path: '/bots.html',
  },
];

for (const { name, overrides, button, path, beside } of cases) {
  test(`a behind pull request from ${name} has ${button} ${beside ? 'beside its chip' : 'in its action column'}, once in the row`, async ({
    page,
  }) => {
    const row = await open(page, pr(overrides), path);

    await expect(row.locator('.status-area')).toHaveCount(0);
    await expect(row.locator('.merge-pill.behind')).toHaveText(/^Behind /);
    await expect(
      row
        .locator(beside ? '.behind-widget' : '.status-cell > .row-action-bar')
        .getByRole('button', { name: button }),
    ).toBeVisible();
    await expect(row.getByRole('button', { name: button })).toHaveCount(1);
    if (beside) {
      // The chip is plain status, and no Out of date pill repeats it.
      await expect(
        row.locator('.merge-pill.behind').getByRole('button'),
      ).toHaveCount(0);
      await expect(
        row.locator('.status-cell > .row-action-bar').getByRole('button', {
          name: button,
        }),
      ).toHaveCount(0);
    }

    // The pop-up keeps its actions in the footer and the ⋯ menu, so its status block
    // doesn't repeat the button.
    const dialog = await openActionsDialog(row);
    if (menuItems.has(button)) {
      // The bot rebase sits in the ⋯ menu beside Close (#7282).
      await openMoreActions(page);
      await expect(page.getByRole('menuitem', { name: button })).toBeVisible();
    } else if (beside) {
      // The pop-up draws the same widget under its chips, not in the footer.
      await expect(
        dialog.locator('.behind-widget').getByRole('button', { name: button }),
      ).toBeVisible();
      await expect(
        actionsFooter(dialog).getByRole('button', { name: button }),
      ).toHaveCount(0);
      await expect(dialog.getByRole('button', { name: button })).toHaveCount(1);
      await expect(dialog.locator('.attr-chip.behind')).toHaveCount(0);
    } else {
      await expect(
        actionsFooter(dialog).getByRole('button', { name: button }),
      ).toBeVisible();
    }
    await expect(
      dialog.locator('.details-status-block').getByRole('button'),
    ).toHaveCount(0);

    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test('a behind Dependabot pull request still has Recreate in the dialog', async ({
  page,
}) => {
  const row = await open(page, pr({ author: 'dependabot[bot]' }), '/bots.html');
  const dialog = await openActionsDialog(row);
  await expect(
    actionsFooter(dialog).getByRole('button', { name: 'Dependabot: Recreate' }),
  ).toBeVisible();
});

test('a behind pull request with a conflict is the Conflict chip alone, with no button', async ({
  page,
}) => {
  const row = await open(page, pr({ mergeStatus: 'conflicting' }));
  await expect(row.locator('.merge-pill')).toHaveText('Conflict');
  await expect(row.locator('.status-area')).toHaveCount(0);
  await expect(row.locator('.status-flags .sr-only')).toContainText(
    'Merge conflict',
  );
  await expect(row.locator('.merge-pill.behind')).toHaveCount(0);
});

test('Update branch in the action column acts once and the row shows the Updating branch chip instead', async ({
  page,
}) => {
  let calls = 0;
  await page.route('**/api/v1/pull-requests/update-branch', async (route) => {
    calls += 1;
    await route.fulfill({ status: 202 });
  });
  const row = await open(page, pr());
  await row.getByRole('button', { name: 'Update branch' }).click();
  await expect(row.locator('.wait-chip-label')).toHaveText('Updating branch');
  await expect(row.locator('.status-area')).toHaveCount(0);
  await expect(row.getByRole('button', { name: 'Queued…' })).toHaveCount(0);
  expect(calls).toBe(1);
});

test('on a phone the pop-up draws the fix button beside its chip as a 44px target', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const row = await open(page, pr());
  const dialog = await openActionsDialog(row);
  const button = dialog
    .locator('.behind-widget')
    .getByRole('button', { name: 'Update branch' });
  await expect(button).toBeVisible();
  await expect(
    actionsFooter(dialog).getByRole('button', { name: 'Update branch' }),
  ).toHaveCount(0);
  const box = await button.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  await expect(
    dialog.locator('.details-status-block').getByRole('button'),
  ).toHaveCount(0);
});

test('a Renovate rebase that is already requested has no rebase button and keeps only the cancel in the row', async ({
  page,
}) => {
  const behind = {
    code: 'behind',
    message: 'Behind the base branch',
  };
  const row = await open(
    page,
    pr({
      author: 'renovate[bot]',
      allowedActions: [
        { action: 'merge', blocked: behind },
        { action: 'close' },
        { action: 'cancel_bot_rebase' },
      ],
      // No `action`: the rebase is already requested.
      status: behind,
      kind: 'dependency',
    }),
    '/bots.html',
  );
  await expect(row.locator('.status-area')).toHaveCount(0);
  await expect(
    row.getByRole('button', { name: 'Renovate: Rebase' }),
  ).toHaveCount(0);
  await expect(
    row.getByRole('button', { name: 'Cancel Renovate rebase' }),
  ).toBeVisible();
});

// On a phone the chip sits beside the CI pill whatever else the card has, so it
// starts at the same place on every card (#7108). The other pills follow it or
// take a line under it, and the card's wait chip sits under them all.
test('on a phone the merge-state chip starts at the same place on every card', async ({
  page,
}) => {
  await serveChecks(page, () =>
    [0, 1].map((i) => ({
      name: `job-${i}`,
      ...factsOf('success'),
      jobId: 100 + i,
      url: '',
    })),
  );
  const counts = (passed: number, running = 0) => ({
    passed,
    running,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
  });
  const pending = { code: 'checks_pending', message: 'Checks pending' };
  const waiting = {
    ci: 'pending',
    checks: counts(1, 1),
    status: pending,
    allowedActions: [
      { action: 'auto_merge' },
      { action: 'merge', blocked: pending },
    ],
  };
  const commented = { reviewComments: 4, unresolvedThreads: 1 };
  const done = { checks: counts(7), behind: false };
  const conflict = {
    ...done,
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
    conflictFiles: ['a.txt'],
  };
  const cards = [
    { checks: counts(7) },
    { checks: counts(7), ...commented },
    waiting,
    { ...waiting, ...commented },
    { ...conflict, ...commented },
    {
      ...done,
      ...commented,
      autoMerge: {
        state: 'stopped',
        code: 'merge_failed',
        message: 'The forge refused.',
      },
    },
    { checks: counts(7), ...commented, runAwaitingApproval: 'waiting' },
  ];
  await page.setViewportSize({ width: 390, height: 4000 });
  await page.route('**/api/v1/dashboard', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: cards.map((over, i) => pr({ number: i + 1, ...over })),
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  const rows = page.locator('#pr-rows > .row');
  await expect(rows).toHaveCount(cards.length);
  await expect(rows.locator('.wait-chip:visible')).toHaveCount(2);

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 4000 });
    const layout = await rows.evaluateAll((all) =>
      all.map((row) => {
        const box = (selector: string) => {
          const el = row.querySelector<HTMLElement>(selector);
          return el?.offsetParent ? el.getBoundingClientRect() : null;
        };
        const ci = box('.ci-slot')!;
        const at = (selector: string) => {
          const b = box(selector);
          return (
            b && {
              x: Math.round(b.x - ci.x),
              y: Math.round(b.y - ci.y),
              right: Math.round(b.right - ci.x),
              bottom: Math.round(b.bottom - ci.y),
            }
          );
        };
        return {
          number: row.getAttribute('data-pr-key')?.split('#').at(-1),
          chip: at('.merge-pill'),
          comment: at('.review-pill'),
          wait: at('.wait-chip'),
        };
      }),
    );
    // A Behind chip with its Update button is a wider capsule than a chip with
    // no offer (#7280): each kind starts where the first of its kind does.
    const withUpdate = layout.find((r) => r.number === '1')!.chip!;
    const narrow = layout.find((r) => r.number === '3')!.chip!;
    for (const row of layout) {
      expect.soft(row.chip, `chip ${row.number} at ${width}`).toBeTruthy();
      // The Approve link sits before the chip; that card is checked below.
      if (!row.chip || row.number === String(cards.length)) continue;
      // The Behind chip carries its Update button (#7280), so it is wider than
      // the CI pill's line leaves room for: it takes the line under it.
      if (width === 390 && ['1', '2', '3', '4'].includes(row.number!))
        expect.soft(row.chip.y, `chip ${row.number} at 390`).toBeGreaterThan(0);
      // A chip too wide for the line starts the next one; else it sits
      // exactly where a plain card's does.
      // The comment pill is narrower now ("1 open", not "4 · 1 open"), so a
      // short chip (Conflict) can fit beside the CI pill at 320px where the
      // plain card's wider Behind chip cannot (#5892).
      const plain = ['1', '2'].includes(row.number!) ? withUpdate : narrow;
      if (row.chip.x !== 0 && !(width === 320 && row.chip.y < plain.y))
        expect
          .soft([row.chip.x, row.chip.y], `chip ${row.number} at ${width}`)
          .toEqual([plain.x, plain.y]);
      else expect.soft(row.chip.y, `chip ${row.number}`).toBeGreaterThan(0);
      for (const pill of [row.chip, row.comment])
        if (pill && row.wait)
          expect
            .soft(row.wait.y, `wait chip ${row.number} at ${width}`)
            .toBeGreaterThanOrEqual(pill.bottom);
      if (row.comment)
        expect
          .soft(
            row.comment.x >= row.chip.right || row.comment.y >= row.chip.bottom,
            `comment ${row.number} at ${width}`,
          )
          .toBe(true);
    }
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    expect(overflow).toBe(0);
    const middles = await rows.last().evaluate((row) => {
      const rect = (selector: string) =>
        row.querySelector(selector)!.getBoundingClientRect();
      const mid = (selector: string) => {
        const b = rect(selector);
        return b.y + b.height / 2;
      };
      return {
        ci: mid('.ci-slot'),
        approve: mid('.approve-link'),
        flags: mid('.status-flags'),
        chipRight: rect('.status-flags .merge-pill').right,
        cellRight: rect('.status-cell').right,
      };
    });
    // The chip never runs past the card (#7578). It shares the Approve
    // link's line when it fits beside it; else the box takes the next line
    // under the link, whole, instead of the chip spilling out (#7108).
    expect(middles.chipRight).toBeLessThanOrEqual(middles.cellRight + 1);
    if (Math.abs(middles.flags - middles.approve) > 1)
      expect(middles.flags).toBeGreaterThan(middles.approve);
    if (width === 390)
      expect(Math.abs(middles.approve - middles.ci)).toBeLessThanOrEqual(1);
  }

  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  }
});

// The chip is shorter than the comments button beside it, and was drawn flush
// with its top, above the CI pill's middle (#7302).
for (const width of [360, 390]) {
  test(`on a ${width}px phone the Behind chip sits under the CI pill and, at 390px, shares a centre line with the comments button`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 830 });
    const row = await open(
      page,
      pr({ ci: 'pending', conversationComments: 2 }),
    );
    const middle = async (selector: string) => {
      const box = await row.locator(selector).boundingBox();
      return (box?.y ?? 0) + (box?.height ?? 0) / 2;
    };
    await expect(row.locator('.review-pill')).toBeVisible();
    const ci = await middle('.ci-pill');
    // The chip and its Update button are one capsule (#7280): never above the
    // CI pill's middle (#7302), whether it fits beside the pill or takes the
    // line under it.
    expect(await middle('.merge-pill.behind')).toBeGreaterThanOrEqual(ci - 1);
    // At 360px the comments button has no room beside the capsule and takes
    // the next line.
    if (width === 390) {
      // Where they share a line, they share a centre (#7302); the capsule is
      // wide enough now (#7280) that the button may take the line under it.
      const chip = await row.locator('.merge-pill.behind').boundingBox();
      const comments = await row.locator('.review-pill').boundingBox();
      const apart = Math.abs(
        (await middle('.review-pill')) - (await middle('.merge-pill.behind')),
      );
      const below =
        !!chip && !!comments && comments.y >= chip.y + chip.height - 1;
      expect(apart <= 1 || below, `apart ${apart}`).toBe(true);
    }
    const hit = await row.locator('.review-pill').boundingBox();
    // Drawn 28px; the 44px target is its ::after (#5892).
    expect(hit?.height).toBe(28);
  });
}
