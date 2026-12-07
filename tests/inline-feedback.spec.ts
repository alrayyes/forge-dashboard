import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { pickedValues, pickOnly } from './label-filter-helper';
import { test } from './server-fixture';
import { settle } from './settle-helper';

// #714: per-pull-request action feedback lives on the row (an inline
// status line) and in a bottom-right toast stack.
// The top banner is left for global conditions.

interface MockUpdateRequest {
  phase: 'queued';
  requestedAt: string;
  expiresAt: string;
}

interface MockPR {
  updateRequest?: MockUpdateRequest;
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  draft: boolean;
  ci: string;
  labels: { name: string; color: string }[];
  createdAt: string;
  updatedAt: string;
  mergeStatus: string;
  behind: boolean;
}

function makePR(number: number, overrides: Partial<MockPR> = {}): MockPR {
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
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: true,
    ...overrides,
  };
}

function snapshot(prs: MockPR[]) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github')],
    pullRequests: prs,
    issues: [],
  });
}

const toasts = (page: Page) => page.locator('#feedback-toasts .feedback-toast');
const rowFor = (page: Page, n: number) =>
  page.locator('#pr-rows .row', {
    hasText: new RegExp(`Pull request ${n}(?!\\d)`),
  });

interface Mocks {
  hits: Record<number, number>;
  // PR numbers whose update-branch call should fail.
  failing: Set<number>;
  // What the dashboard serves now: the server records an accepted update
  // on the pull request until a fetch shows it landed (#982).
  served: () => MockPR[];
}

// Serves the given pull requests (which stay behind, so a queued branch
// update keeps waiting) and an update-branch endpoint that answers after
// `delayMs`.
async function setup(
  page: Page,
  prs: MockPR[],
  opts: { delayMs?: number; failing?: number[]; fakeClock?: boolean } = {},
): Promise<Mocks> {
  const recorded = new Set<number>();
  const served = () =>
    prs.map((pr) =>
      recorded.has(pr.number)
        ? {
            ...pr,
            updateRequest: {
              phase: 'queued' as const,
              requestedAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
            },
          }
        : pr,
    );
  const mocks: Mocks = {
    hits: {},
    failing: new Set(opts.failing ?? []),
    served,
  };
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
      body: JSON.stringify(snapshot(served())),
    }),
  );
  await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(served())),
    }),
  );
  await page.route(
    '**/api/v1/pull-requests/update-branch',
    async (route: Route) => {
      const body = route.request().postDataJSON() as { number: number };
      mocks.hits[body.number] = (mocks.hits[body.number] ?? 0) + 1;
      await new Promise((resolve) => setTimeout(resolve, opts.delayMs ?? 200));
      if (mocks.failing.has(body.number))
        return route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'github: PUT /x: upstream broke',
            message: 'upstream broke',
          }),
        });
      recorded.add(body.number);
      return route.fulfill({ status: 202 });
    },
  );
  // Installed before the reload so the page's timers run on the fake clock; a
  // test then moves time with page.clock.runFor instead of sleeping (#1378).
  // Don't combine this with a spec's own Date.now script (addInitScript): the
  // order they install in would matter.
  if (opts.fakeClock) await page.clock.install();
  await page.goto('/pull-requests.html');
  return mocks;
}

async function updateBranch(row: Locator) {
  await row.getByRole('button', { name: 'Update branch' }).click();
}

test.describe('inline feedback and toasts', () => {
  test('two pull requests in flight each show their own waiting chip', async ({
    page,
  }) => {
    await setup(page, [makePR(1), makePR(2)], { delayMs: 1500 });
    await updateBranch(rowFor(page, 1));
    await updateBranch(rowFor(page, 2));

    for (const n of [1, 2]) {
      const chip = rowFor(page, n).locator('.wait-chip');
      await expect(chip.locator('.wait-chip-label')).toHaveText(
        'Updating branch',
      );
      await expect(chip).toContainText(/next refresh in \d+s/i);
    }
    // The top banner is not used for per-pull-request actions.
    await expect(page.locator('#status-banner')).toHaveCount(0);
    await expect(page.locator('#error-banner')).toHaveCount(0);
  });

  test('the chip shows a countdown outside the announced text, then Refreshing…', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __skew: number };
      w.__skew = 0;
      const real = Date.now.bind(Date);
      Date.now = () => real() + w.__skew;
    });
    await setup(page, [makePR(1)]);
    await updateBranch(rowFor(page, 1));

    const countdown = rowFor(page, 1).locator('.feedback-countdown');
    await expect(countdown).toHaveText(/next refresh in \d+s/i);
    await expect(countdown).toHaveAttribute('aria-hidden', 'true');

    await page.evaluate(() => {
      (window as unknown as { __skew: number }).__skew = 60_000;
    });
    await expect(countdown).toHaveText(/Refreshing…/);
  });

  test('Show row moves the list to the page the row is on (#723)', async ({
    page,
  }) => {
    const prs = Array.from({ length: 30 }, (_, i) =>
      makePR(i + 1, {
        updatedAt: new Date(Date.now() - i * 1000).toISOString(),
      }),
    );
    await setup(page, prs);
    await updateBranch(rowFor(page, 1));
    await page.getByRole('button', { name: '2', exact: true }).click();
    await expect(rowFor(page, 1)).toHaveCount(0);

    await toasts(page)
      .first()
      .getByRole('button', { name: 'Show row' })
      .click();

    await expect(rowFor(page, 1)).toBeFocused();
    await expect(page.locator('#feedback-live')).toContainText(
      'Moved to page 1',
    );
  });

  test('Show row says so when the pull request is merged or closed (#723)', async ({
    page,
  }) => {
    const prs = [makePR(1), makePR(2)];
    await setup(page, prs);
    await updateBranch(rowFor(page, 2));
    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot([prs[0]])),
      }),
    );
    await page.click('#force-refresh-button');
    await expect(rowFor(page, 2)).toHaveCount(0);

    await toasts(page)
      .first()
      .getByRole('button', { name: 'Show row' })
      .click();

    await expect(page.locator('#feedback-live')).toContainText(
      'merged or closed',
    );
  });

  test('inline lines and toasts survive a snapshot and a forced refresh', async ({
    page,
  }) => {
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
    const prs = [makePR(1), makePR(2)];
    const mocks = await setup(page, prs, { failing: [2] });
    await updateBranch(rowFor(page, 1));
    await updateBranch(rowFor(page, 2));
    await expect(rowFor(page, 2).locator('.row-feedback')).toContainText(
      'Failed',
    );

    await page.evaluate(
      (data) => {
        const w = window as unknown as { __streams: EventSource[] };
        for (const stream of w.__streams)
          stream.onmessage?.(new MessageEvent('message', { data }));
      },
      JSON.stringify(snapshot(mocks.served())),
    );
    const answered = page.waitForResponse('**/api/v1/dashboard/refresh');
    await page.click('#force-refresh-button');
    await answered;
    await settle(page);

    await expect(rowFor(page, 1).locator('.wait-chip-label')).toHaveText(
      'Updating branch',
    );
    await expect(rowFor(page, 2).locator('.row-feedback')).toContainText(
      'Failed',
    );
    await expect(toasts(page).first()).toContainText('upstream broke');
  });

  test('a snapshot that shows the update landed finishes the entry with a toast', async ({
    page,
  }) => {
    const pr = makePR(9);
    await setup(page, [pr]);
    await updateBranch(rowFor(page, 9));
    await expect(rowFor(page, 9).locator('.wait-chip-label')).toHaveText(
      'Updating branch',
    );

    await page.route('**/api/v1/dashboard/refresh', (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(snapshot([{ ...pr, behind: false }])),
      }),
    );
    await page.click('#force-refresh-button');

    await expect(rowFor(page, 9).locator('.wait-chip-label')).toHaveText(
      'Settled',
    );
    await expect(rowFor(page, 9).locator('.row-feedback')).toHaveCount(0);
    await expect(toasts(page).first()).toContainText('Branch updated.');
    // The real list must not be a live region, or a toast is announced twice.
    await expect(
      page.locator('#feedback-toasts[aria-live], #feedback-toasts [aria-live]'),
    ).toHaveCount(0);
  });

  test('the banner still reports a global condition', async ({ page }) => {
    await setup(page, [makePR(1)]);
    await page.route('**/api/v1/dashboard*', (route: Route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'down' }),
      }),
    );
    await page.goto('/pull-requests.html');
    await expect(page.locator('#error-banner')).toContainText(
      'The backend answered with an error (500)',
    );
  });

  test('with prefers-reduced-motion, toasts appear without animation', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await setup(page, [makePR(1)]);
    await updateBranch(rowFor(page, 1));
    const toast = toasts(page).first();
    await expect(toast).toBeVisible();
    await expect(toast).toHaveCSS('animation-name', 'none');
    await expect(toast).toHaveCSS('transition-duration', /^0s(, 0s)*$/);
  });
});

test.describe('inline feedback and a saved filter', () => {
  test('Show row clears the filter that hides the row, says which, and focuses it (#723)', async ({
    page,
  }) => {
    await setup(page, [makePR(1), makePR(2, { author: 'alice' }), makePR(3)]);
    await updateBranch(rowFor(page, 2));
    await pickOnly(page, 'author', 'github:claude');
    await expect(rowFor(page, 2)).toHaveCount(0);

    await toasts(page)
      .first()
      .getByRole('button', { name: 'Show row' })
      .click();

    await expect.poll(() => pickedValues(page, 'author')).toEqual([]);
    await expect(rowFor(page, 2)).toBeFocused();
    await expect(page.locator('#feedback-live')).toContainText(
      'Cleared the Author filter',
    );
  });
});

test.describe('feedback leaves the page layout alone', () => {
  const sizes = [
    { width: 360, height: 740 },
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ];

  // #6052: the Activity button and its panel are gone, so the first action on
  // a phone has nothing to reveal and moves nothing (#4591).
  for (const width of [320, 390]) {
    test(`${width}px: the first action moves nothing above the list and draws no Activity control`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await setup(page, [makePR(1), makePR(2)]);
      // The first row's own status line may grow it; nothing above it may move.
      const top = () =>
        rowFor(page, 1).evaluate((r) => r.getBoundingClientRect().top);
      const before = await top();
      await rowFor(page, 1)
        .getByRole('button', { name: 'Update branch' })
        .evaluate((b: HTMLElement) => b.click());
      await expect(rowFor(page, 1).locator('.wait-chip-label')).toHaveText(
        'Updating branch',
      );
      expect(await top()).toBe(before);
      await expect(
        page.locator('#activity-toggle, #activity-panel, .activity-bar'),
      ).toHaveCount(0);
    });
  }

  for (const path of [
    '/pull-requests.html',
    '/issues.html',
    '/releases.html',
    '/bots.html',
  ]) {
    test(`${path} draws no Activity control, before or after an action`, async ({
      page,
    }) => {
      await setup(page, [makePR(1)]);
      await updateBranch(rowFor(page, 1));
      await expect(rowFor(page, 1).locator('.wait-chip')).toBeVisible();
      await page.goto(path);
      await expect(page.locator('#force-refresh-button')).toBeVisible();
      await expect(
        page.locator('#activity-toggle, #activity-panel, .activity-bar'),
      ).toHaveCount(0);
    });
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`has no axe violations before and after an action, ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await setup(page, [makePR(1)]);
      await expect(rowFor(page, 1)).toBeVisible();
      for (const phase of ['before', 'after']) {
        if (phase === 'after') {
          await updateBranch(rowFor(page, 1));
          await expect(rowFor(page, 1).locator('.wait-chip-label')).toHaveText(
            'Updating branch',
          );
        }
        for (const size of sizes) {
          await page.setViewportSize(size);
          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations, `${phase} at ${size.width}px`).toEqual([]);
        }
      }
    });
  }
});
