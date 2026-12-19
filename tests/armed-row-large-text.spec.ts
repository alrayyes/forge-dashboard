import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import fixture from './generated/behind-status.json';
import { test } from './server-fixture';

// At 320px with 200% text an armed row's chip and Cancel shared one line of
// the card: Cancel's 5.5rem was most of it, and the chip beside it had too
// little left to say what the row waits for (#5171).

const base = fixture.pullRequests.notStrict as Record<string, unknown>;

const ARMED = {
  ...base,
  labels: [{ name: 'bug', color: 'd73a4a' }],
  number: 2,
  title: 'fix(web): keep an armed row inside its card',
  ci: 'running',
  checks: { ...(base.checks as object), passed: 23, running: 3 },
  behind: false,
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for the checks to finish.',
  },
};

const waiting = (code: string) => ({
  ...ARMED,
  autoMerge: { state: 'waiting', code, message: 'Auto-merge is waiting.' },
});

const CASES = [
  ['waiting for CI', ARMED],
  ['behind, with Update branch', { ...ARMED, behind: true }],
  ['waiting for review', waiting('review_required')],
  ['waiting for the parent', waiting('stacked')],
  ['rate limited', waiting('rate_limited')],
  [
    'stopped',
    {
      ...ARMED,
      autoMerge: {
        state: 'stopped',
        code: 'merge_refused',
        message: 'Auto-merge stopped: the forge refused the merge.',
      },
    },
  ],
] as const;

async function open(page: Page, pr: object, percent: number, width = 320) {
  await page.setViewportSize({ width, height: 900 });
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
  const row = page.locator('#pr-rows > .row').first();
  await expect(row).toBeVisible();
  await page.addStyleTag({
    content: `html { font-size: ${percent}% !important; }`,
  });
  return row;
}

// What sticks out of the card, and what an ellipsis or a narrow box cuts off.
// The waiting words are the chip's label and detail, or a stopped row's chip and reason.
function measure(row: Element) {
  const card = row.getBoundingClientRect();
  const outside = (el: Element) => {
    const box = el.getBoundingClientRect();
    return box.left < card.left - 0.5 || box.right > card.right + 0.5;
  };
  const cancel = row.querySelector<HTMLElement>('.row-action-secondary');
  const words = Array.from(
    row.querySelectorAll<HTMLElement>(
      '.wait-chip-label, .wait-chip-detail:not(:empty), .merge-pill.stopped, .merge-where',
    ),
  ).filter((el) => el.checkVisibility({ visibilityProperty: true }));
  return {
    cancelOutside: !!cancel && outside(cancel),
    cancelClipped: !!cancel && cancel.scrollWidth > cancel.clientWidth + 1,
    words: words.length,
    unreadable: words
      .filter((el) => outside(el) || el.scrollWidth > el.clientWidth + 1)
      .map(
        (el) =>
          `${el.className}: ${el.textContent?.trim()} (${el.clientWidth}/${el.scrollWidth})`,
      ),
  };
}

for (const [name, pr] of CASES) {
  test(`320px, 200% text: an armed row ${name} fits its card (#5171)`, async ({
    page,
  }) => {
    const row = await open(page, pr, 200);
    await expect(
      row.getByRole('switch', {
        name: 'Auto-merge',
        exact: true,
        checked: true,
      }),
    ).toBeVisible();
    await expect
      .poll(() => row.evaluate(measure))
      .toMatchObject({
        cancelOutside: false,
        cancelClipped: false,
        unreadable: [],
      });
    // The pressed toggle says a plain wait, so only a stopped row keeps words
    // beside it (#5886).
    const words = (await row.evaluate(measure)).words;
    if (name.includes('Update branch')) {
      // The Behind chip's button (#7280): whole inside the card, sideways too.
      const update = row.locator('.behind-widget').getByRole('button', {
        name: 'Update branch',
        exact: true,
      });
      await update.scrollIntoViewIfNeeded();
      await expect(update).toBeInViewport({ ratio: 1 });
      const box = (await update.boundingBox())!;
      const card = (await row.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(card.x - 0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width + 0.5);
    }
    if (name === 'stopped') expect(words).toBeGreaterThan(0);
    else expect(words).toBe(0);
  });
}

// While the request runs the switch itself is busy, with no chip beside it
// (#4971, #6508), and it stays inside the card and readable.
test('320px, 200% text: the busy switch is readable (#5171)', async ({
  page,
}) => {
  await page.route('**/api/v1/pull-requests/auto-merge/cancel', () => {});
  const row = await open(page, ARMED, 200);
  await row
    .getByRole('switch', { name: 'Auto-merge', exact: true, checked: true })
    .click();
  const busy = row.getByRole('switch', { name: 'Auto-merge', exact: true });
  await expect(busy).toHaveAttribute('aria-busy', 'true');
  await expect(row.locator('.wait-chip')).toHaveCount(0);
  await expect
    .poll(() => row.evaluate(measure))
    .toMatchObject({
      cancelOutside: false,
      cancelClipped: false,
      unreadable: [],
    });
  // A plain wait has no words beside the switch, busy or not.
  expect((await row.evaluate(measure)).words).toBe(0);
});

test('320px, 200% text: an armed card has no axe violations (#5171)', async ({
  page,
}) => {
  for (const [name, pr] of [CASES[0], CASES[5]]) {
    await open(page, pr, 200);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations, name).toEqual([]);
  }
});
