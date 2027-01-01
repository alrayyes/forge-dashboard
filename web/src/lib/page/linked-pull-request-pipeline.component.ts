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
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// The pill on an issue row carries the pipeline of the pull request that will
// close it, drawn by the same code as the pull request's own row: the word,
// then a count per state. A pull request with no checks keeps the plain pill.
// Moved whole from tests/linked-pull-request-pipeline.spec.ts (#5931): the
// Issues page only reads what a stand-in /api/v1/dashboard answers.

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (forge: 'github') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

// What tests/fixtures.ts and tests/server-fixture.ts set up for every page: the
// stand-in for the server's `allowedActions`, the Related section open and the
// filters left open. The live stream fails, as the aborted request did.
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

const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();
const REPO = 'alrayyes/forge-dashboard';

const none = { passed: 0, running: 0, waiting: 0, failed: 0 };

const linked = (number: number, overrides: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci: 'none',
  checks: none,
  awaitingWorkflowApproval: false,
  ...overrides,
});

const issue = (number: number, linkedPullRequests: unknown[]) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Issue ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'ryankes',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  linkedPullRequests,
});

async function mockBoard(page: Page, issues: unknown[]) {
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues,
        }),
      ),
    }),
  );
}

const pill = (page: Page, number: number) =>
  page
    .locator('#issue-rows .row', { hasText: `Issue ${number}` })
    .locator('.linked-pr');

test.describe('the pipeline on an issue row pill', () => {
  test('shows the word and the counts, and says them in the name', async ({
    page,
  }) => {
    await mockBoard(page, [
      issue(1, [
        linked(12, {
          ci: 'pending',
          checks: { passed: 3, running: 2, waiting: 0, failed: 1 },
        }),
      ]),
    ]);
    await page.goto('/issues.html');

    await expect(pill(page, 1)).toHaveText('#12 Running', {
      useInnerText: true,
    });
    await expect(pill(page, 1)).toHaveAccessibleName(
      'Closed by #12 Running 4/6. 4 of 6 checks done, pull request, closes this issue',
    );
  });

  // The forge's fact rides on the entry, so the pill words it as the row does
  // (#4299, following #4253).
  test('says Running, with no count, while the check list is incomplete', async ({
    page,
  }) => {
    await mockBoard(page, [
      issue(1, [
        linked(12, {
          ci: 'pending',
          checks: { passed: 1, running: 1, waiting: 2, failed: 0 },
          checksIncomplete: true,
        }),
      ]),
    ]);
    await page.goto('/issues.html');

    await expect(pill(page, 1)).toHaveText('#12 Running');
    await expect(pill(page, 1)).toHaveAccessibleName(
      /^Closed by #12 Running\. The list of checks is not complete yet\., pull request, closes this issue$/,
    );
  });

  test('a passed and a failed pipeline read in their own words', async ({
    page,
  }) => {
    await mockBoard(page, [
      issue(1, [
        linked(12, {
          ci: 'success',
          checks: { passed: 4, running: 0, waiting: 0, failed: 0 },
        }),
      ]),
      issue(2, [
        linked(13, {
          ci: 'failure',
          checks: { passed: 1, running: 0, waiting: 0, failed: 2 },
        }),
      ]),
    ]);
    await page.goto('/issues.html');

    await expect(pill(page, 1)).toHaveText('#12 Passed');
    await expect(pill(page, 2)).toHaveText('#13 Failed');
  });

  test('says a run held for approval in the pull request row’s words', async ({
    page,
  }) => {
    await mockBoard(page, [
      issue(1, [linked(12, { ci: 'failure', awaitingWorkflowApproval: true })]),
    ]);
    await page.goto('/issues.html');

    await expect(pill(page, 1)).toHaveText('#12 Approval');
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 768, 1280]) {
      test(`says Queued for a queued-only pipeline, ${scheme} at ${width}px`, async ({
        page,
      }) => {
        await mockBoard(page, [
          issue(1, [
            linked(12, {
              ci: 'pending',
              checks: { ...none, waiting: 2, queued: 2 },
              queuedOnly: true,
            }),
          ]),
        ]);
        await page.setViewportSize({ width, height: 800 });
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto('/issues.html');

        await expect(pill(page, 1)).toHaveText('#12 Queued', {
          useInnerText: true,
        });
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }

  test('keeps the plain pill for no checks even while the list is incomplete', async ({
    page,
  }) => {
    await mockBoard(page, [
      issue(1, [linked(12, { ci: 'none', checksIncomplete: true })]),
    ]);
    await page.goto('/issues.html');

    await expect(pill(page, 1)).toHaveText('#12');
    await expect(pill(page, 1)).toHaveAccessibleName(
      'Closed by #12, pull request, closes this issue',
    );
    await expect(page.locator('.linked-pr .ci-pill')).toHaveCount(0);
  });

  test('a cancelled and an all-skipped pipeline keep their words', async ({
    page,
  }) => {
    await mockBoard(page, [
      issue(1, [
        linked(12, {
          ci: 'cancelled',
          checks: { ...none, passed: 4, cancelled: 9 },
        }),
      ]),
      issue(2, [
        linked(13, {
          ci: 'success',
          checks: { ...none, passed: 3, skipped: 3 },
        }),
      ]),
    ]);
    await page.goto('/issues.html');

    await expect(pill(page, 1)).toHaveText('#12 Cancelled');
    await expect(pill(page, 1)).toHaveAccessibleName(
      /^Closed by #12 Cancelled\. 4 passed, 9 cancelled, pull request, closes this issue$/,
    );
    await expect(pill(page, 2)).toHaveText('#13 Skipped');
  });

  test('keeps the plain pill when the pull request has no checks', async ({
    page,
  }) => {
    await mockBoard(page, [
      issue(1, [linked(12), linked(13, { ci: 'success' })]),
    ]);
    await page.goto('/issues.html');

    await expect(pill(page, 1).first()).toHaveText('#12');
    await expect(pill(page, 1).first()).toHaveAccessibleName(
      'Closed by #12, pull request, closes this issue',
    );
    await expect(pill(page, 1).nth(1)).toHaveText('#13');
    await expect(page.locator('.linked-pr .ci-pill')).toHaveCount(0);
  });

  test('shows the pipeline on the third number, and a +1 after it', async ({
    page,
  }) => {
    await mockBoard(page, [
      issue(1, [
        linked(10),
        linked(11),
        linked(12, {
          ci: 'failure',
          checks: { passed: 1, running: 0, waiting: 0, failed: 2 },
        }),
        linked(13),
      ]),
    ]);
    await page.goto('/issues.html');

    await expect(pill(page, 1)).toHaveCount(3);
    await expect(pill(page, 1).nth(2).locator('.ci-glyph')).toHaveCount(1);
    await expect(pill(page, 1).nth(2)).toHaveAccessibleName(/#12 Failed/);
    await expect(page.getByRole('button', { name: /^1 more/ })).toHaveText(
      '+1',
    );
  });

  test('cuts a long cross-repo name short instead of scrolling sideways at 390 px', async ({
    page,
  }) => {
    const longRepo =
      'some-organisation/a-very-long-repository-name-for-a-phone';
    await mockBoard(page, [
      issue(1, [
        linked(123, {
          repo: longRepo,
          ci: 'pending',
          checks: { passed: 3, running: 2, waiting: 1, failed: 1 },
        }),
        linked(124, {
          repo: longRepo,
          ci: 'failure',
          awaitingWorkflowApproval: true,
        }),
      ]),
    ]);
    for (const scheme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width: 390, height: 800 });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto('/issues.html');
      const first = pill(page, 1).first();
      await expect(first).toBeVisible();

      // The visible text and the name still carry the whole repo.
      await expect(first).toContainText(`${longRepo}#123 Running`);
      await expect(first).toHaveAccessibleName(
        new RegExp(`^Closed by ${longRepo}#123 Running`),
      );
      // Only the repo is cut: the number, state and pipeline sit inside the pill.
      const pillBox = await first.boundingBox();
      for (const part of [
        first.locator('.linked-pr-number'),
        first.locator('.ci-glyph'),
      ]) {
        const inner = await part.boundingBox();
        expect(inner?.x ?? 0, scheme).toBeGreaterThanOrEqual(pillBox?.x ?? 0);
        expect(
          (inner?.x ?? 0) + (inner?.width ?? 0),
          scheme,
        ).toBeLessThanOrEqual((pillBox?.x ?? 0) + (pillBox?.width ?? 0) + 1);
      }
      await expect(first.locator('.linked-pr-number')).toHaveText('#123');
      // The box fitting is not enough: a squeezed pipeline clips its own counts.
      const clipped = await first
        .locator('.ci-glyph')
        .evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(clipped, scheme).toBeLessThanOrEqual(0);
      const box = await first.boundingBox();
      expect(box?.x ?? 0, scheme).toBeGreaterThanOrEqual(0);
      expect((box?.x ?? 0) + (box?.width ?? 0), scheme).toBeLessThanOrEqual(
        390,
      );
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow, scheme).toBeLessThanOrEqual(0);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations, scheme).toEqual([]);
    }
  });

  test('has no accessibility violations in light, dark and at 390 px, and does not scroll sideways', async ({
    page,
  }) => {
    await mockBoard(page, [
      issue(1, [
        linked(10, {
          ci: 'pending',
          checks: { passed: 3, running: 2, waiting: 1, failed: 1 },
        }),
        linked(11, { ci: 'failure', awaitingWorkflowApproval: true }),
      ]),
      issue(2, [
        linked(12, {
          draft: true,
          ci: 'success',
          checks: { passed: 4, running: 0, waiting: 0, failed: 0 },
        }),
      ]),
    ]);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto('/issues.html');
        await expect(pill(page, 1).first()).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations, `${scheme} at ${width}px`).toEqual([]);
        const overflow = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        expect(overflow, `${scheme} at ${width}px`).toBeLessThanOrEqual(0);
      }
    }
  });
});
