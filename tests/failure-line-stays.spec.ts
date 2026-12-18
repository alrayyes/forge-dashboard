import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { dismissToasts } from './toast-helper';

// #918: a failed action's line stays on its row until it is dismissed or the
// row is acted on again, however many snapshots arrive, and a permission
// refusal locks only that action on that pull request.

function pr(number: number, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/Hush-Hush',
    number,
    title: `Workflow change ${number}`,
    url: `https://example.com/${number}`,
    author: 'claude',
    draft: false,
    ci: 'failure',
    mergeStatus: 'blocked',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    behind: true,
    ...over,
  };
}

function snapshot(prs: Record<string, unknown>[]) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github')],
    pullRequests: prs,
    issues: [],
    repos: [],
    hiddenDrafts: 0,
  });
}

async function open(page: Page, prs: Record<string, unknown>[]) {
  // Installed before the page loads so the page's timers run on the fake clock; the
  // tests move time with page.clock.runFor instead of sleeping (#1378).
  await page.clock.install();
  await page.addInitScript(() => {
    const w = window as unknown as {
      __streams: EventSource[];
      EventSource: typeof EventSource;
    };
    w.__streams = [];
    const Real = w.EventSource;
    w.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        w.__streams.push(this);
      }
    };
  });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/settings/bot-pr-updates', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ allowBotPrUpdates: false }),
    }),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(prs)),
    }),
  );
  await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
    route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({
        error: 'x',
        code: 'permission',
        message: 'Resource not accessible by integration',
      }),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row')).toHaveCount(prs.length);
}

async function push(page: Page, prs: Record<string, unknown>[]) {
  await page.evaluate(
    (data) => {
      const w = window as unknown as { __streams: EventSource[] };
      for (const stream of w.__streams)
        stream.onmessage?.(new MessageEvent('message', { data }));
    },
    JSON.stringify(snapshot(prs)),
  );
}

const rowFor = (page: Page, n: number) =>
  page.locator(`#pr-rows .row[data-pr-key$="#${n}"]`);

test.describe('a failure line stays until dismissed (#918)', () => {
  test('the line survives snapshots, including ones that change the row', async ({
    page,
  }) => {
    const first = [pr(613), pr(603)];
    await open(page, first);

    await rowFor(page, 613)
      .getByRole('button', { name: 'Update branch' })
      .click();
    const line = rowFor(page, 613).locator('.row-feedback-line');
    await expect(line).toContainText('Resource not accessible by integration');
    await dismissToasts(page);

    // Snapshots keep arriving, some changing the row's own fields.
    const updates = [
      first,
      [pr(613, { ci: 'pending' }), pr(603)],
      [pr(613, { ci: 'pending', behind: false }), pr(603)],
      [
        pr(613, {
          ci: 'failure',
          behind: true,
          updatedAt: new Date().toISOString(),
        }),
        pr(603),
      ],
      first,
    ];
    for (const prs of updates) {
      await push(page, prs);
      // A quarter second on the page's own timers: nothing may clear the line.
      await page.clock.runFor(250);
      await expect(line).toBeVisible();
      await expect(line).toContainText(
        'Resource not accessible by integration',
      );
    }

    await line.getByRole('button', { name: /^Dismiss/ }).click();
    await expect(line).toHaveCount(0);
  });

  test('the line of an armed row survives snapshots too (#4971)', async ({
    page,
  }) => {
    // Armed, behind, checks running: Update branch is the chip's label, and
    // the action column holds only Cancel.
    const armed = pr(613, {
      ci: 'pending',
      mergeStatus: 'mergeable',
      autoMergeEnabled: true,
      autoMerge: {
        state: 'waiting',
        code: 'checks_pending',
        message: 'Auto-merge is waiting for the checks to finish.',
      },
      allowedActions: [
        { action: 'close' },
        { action: 'update_branch' },
        { action: 'cancel_auto_merge' },
      ],
    });
    await open(page, [armed]);

    await rowFor(page, 613)
      .getByRole('button', { name: 'Update branch', exact: true })
      .click();
    const line = rowFor(page, 613).locator('.row-feedback-line');
    await expect(line).toContainText('Resource not accessible by integration');
    await dismissToasts(page);

    for (const title of ['Renamed', 'Renamed again']) {
      await push(page, [{ ...armed, title }]);
      await page.clock.runFor(250);
      await expect(line).toBeVisible();
      await expect(line).toContainText(
        'Resource not accessible by integration',
      );
    }
  });

  test('the line survives a snapshot that leaves the pull request out for a moment', async ({
    page,
  }) => {
    const both = [pr(613), pr(603)];
    await open(page, both);

    await rowFor(page, 613)
      .getByRole('button', { name: 'Update branch' })
      .click();
    const line = rowFor(page, 613).locator('.row-feedback-line');
    await expect(line).toContainText('Resource not accessible by integration');

    // The row stays on screen (rows don't move until asked), so its line must
    // too. The toast still carries the sentence, so the line is in the page
    // but not drawn (#3914).
    await push(page, [pr(603)]);
    await page.clock.runFor(300);
    await push(page, both);
    await page.clock.runFor(300);

    await expect(rowFor(page, 613)).toHaveCount(1);
    await expect(line).toHaveCount(1);
    await expect(line).toContainText('Resource not accessible by integration');
  });

  test('a dismissed toast then a snapshot without the pull request throws nothing and the board moves on (#3931)', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    const both = [pr(613), pr(603)];
    await open(page, both);

    await rowFor(page, 613)
      .getByRole('button', { name: 'Update branch' })
      .click();
    await dismissToasts(page);
    // With the toast gone the row's line shows again, and the list grows
    // under the pointer the click left behind. A resting pointer holds the
    // board (#752) and Chromium reports it on its own schedule, so move the
    // pointer off the list before the push (#5062, #5090).
    await page.mouse.move(0, 0);
    await push(page, [pr(603)]);
    await page.clock.runFor(300);

    // Nothing holds the board with the toast gone and the pointer off the
    // list, so the row leaves with the snapshot (#752); what matters here is
    // that no timer throws.
    expect(errors).toEqual([]);
    await expect(rowFor(page, 613)).toHaveCount(0);
  });

  test('a toast opening under the pointer keeps the board still until the pointer leaves it', async ({
    page,
  }) => {
    const both = [pr(613), pr(603)];
    await open(page, both);

    await rowFor(page, 613)
      .getByRole('button', { name: 'Update branch' })
      .click();
    const toast = page.locator('#feedback-toasts li').first();
    await expect(toast).toBeVisible();
    // Focus on the clicked button would hold the list too; this test is
    // about the pointer alone.
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );

    // The pointer slides from the list onto the toast that just opened.
    const box = await toast.boundingBox();
    if (!box) throw new Error('the toast has no box');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

    await push(page, [pr(603)]);
    await page.clock.runFor(300);
    await expect(rowFor(page, 613)).toHaveCount(1);

    // Off both the list and the toast, the next snapshot may move rows.
    await page.mouse.move(2, 2);
    await push(page, [pr(603)]);
    await page.clock.runFor(300);
    await expect(rowFor(page, 613)).toHaveCount(0);
  });

  test('dismissing the toast under the pointer lets the board move again (#2919)', async ({
    page,
  }) => {
    const both = [pr(613), pr(603)];
    await open(page, both);

    await rowFor(page, 613)
      .getByRole('button', { name: 'Update branch' })
      .click();
    const toast = page.locator('#feedback-toasts li').first();
    await expect(toast).toBeVisible();

    // The pointer slides from the list onto the toast's dismiss button.
    const dismiss = toast.getByRole('button', {
      name: /^Dismiss notification/,
    });
    const box = await dismiss.boundingBox();
    if (!box) throw new Error('the dismiss button has no box');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await push(page, [pr(603)]);
    await page.clock.runFor(300);
    await expect(rowFor(page, 613)).toHaveCount(1);

    // Dismissing removes the toast under the still pointer. Browsers fire no
    // pointerleave for a removed node, and the pointer now rests on bare page.
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator('#feedback-toasts li')).toHaveCount(0);

    await push(page, [pr(603)]);
    await page.clock.runFor(300);
    await expect(rowFor(page, 613)).toHaveCount(0);
  });

  test('a permission refusal locks only that action on that pull request, across snapshots', async ({
    page,
  }) => {
    const both = [pr(613), pr(603)];
    await open(page, both);

    await rowFor(page, 613)
      .getByRole('button', { name: 'Update branch', exact: true })
      .click();
    await dismissToasts(page);
    await expect(rowFor(page, 613).locator('.row-feedback-line')).toBeVisible();
    await push(page, both);
    await page.clock.runFor(300);

    // #613's own Update branch stays locked, with its reason.
    const refused = rowFor(page, 613).getByRole('button', {
      name: 'Update branch',
      exact: true,
    });
    await expect(refused).toHaveAttribute('aria-disabled', 'true');

    // The other pull request's is still a real, clickable one.
    const other = rowFor(page, 603).getByRole('button', {
      name: 'Update branch',
      exact: true,
    });
    await expect(other).toBeVisible();
    await expect(other).not.toHaveAttribute('aria-disabled', 'true');
    await expect(rowFor(page, 603)).not.toContainText(
      'Resource not accessible by integration',
    );
  });

  test('dismissing the line frees the action without a reload', async ({
    page,
  }) => {
    await open(page, [pr(613)]);

    await rowFor(page, 613)
      .getByRole('button', { name: 'Update branch', exact: true })
      .click();
    const line = rowFor(page, 613).locator('.row-feedback-line');
    await dismissToasts(page);
    await expect(line).toBeVisible();
    await line.getByRole('button', { name: /^Dismiss/ }).click();

    const again = rowFor(page, 613).getByRole('button', {
      name: 'Update branch',
      exact: true,
    });
    await expect(again).not.toHaveAttribute('aria-disabled', 'true');
  });

  test('at phone width the line wraps, has no axe violations and stays through snapshots', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const both = [pr(613), pr(603)];
    await open(page, both);

    await rowFor(page, 613)
      .getByRole('button', { name: 'Update branch' })
      .click();
    const line = rowFor(page, 613).locator('.row-feedback-line');
    await dismissToasts(page);
    await expect(line).toBeVisible();
    await push(page, both);
    await push(page, [pr(613, { ci: 'pending' }), pr(603)]);
    await page.clock.runFor(300);
    await expect(line).toBeVisible();

    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});
