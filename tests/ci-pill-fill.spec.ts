import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { navCountsFor } from './nav-counts-helper';
import { test } from './server-fixture';

// The CI pill is one fixed-width fill pill. While a run goes it shows the word
// and one count, "12/44", and its fill grows as checks finish; when it is done
// it shows the word alone. Its size never changes with the state, so a poll
// moves nothing. The count is only drawn when the list of checks is complete,
// because the total is not final until then.

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

type Counts = Record<string, number>;

function pr(number: number, title: string, ci: string, checks?: Counts) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.test/alrayyes/app/pull/${number}`,
    author: 'ryankes',
    draft: false,
    ci,
    ...(checks ? { checks } : {}),
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    kind: 'regular',
  };
}

const PRS = [
  pr(1, 'zz Going', 'pending', {
    passed: 12,
    running: 2,
    waiting: 30,
    failed: 0,
  }),
  pr(2, 'zz Passed', 'success', {
    passed: 44,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
  pr(3, 'zz Failed', 'failure', {
    passed: 40,
    running: 0,
    waiting: 0,
    failed: 4,
  }),
  pr(4, 'zz Failing', 'failure', {
    passed: 10,
    running: 3,
    waiting: 28,
    failed: 3,
  }),
  pr(5, 'zz Skipped', 'success', {
    passed: 3,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 3,
  }),
  pr(6, 'zz Cancelled', 'cancelled', {
    passed: 4,
    running: 0,
    waiting: 0,
    failed: 0,
    cancelled: 9,
  }),
  pr(7, 'zz No counts', 'pending'),
  pr(8, 'zz Nothing', 'none'),
  {
    ...pr(9, 'zz Incomplete', 'pending', {
      passed: 1,
      running: 1,
      waiting: 2,
      failed: 0,
    }),
    checksIncomplete: true,
  },
  {
    ...pr(10, 'zz Approval', 'pending', {
      passed: 1,
      running: 0,
      waiting: 2,
      failed: 0,
    }),
    awaitingWorkflowApproval: true,
    runAwaitingApproval: 'waiting',
  },
];

async function open(page: Page, pullRequests: unknown[] = PRS) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests,
        issues: [],
        openIssueCount: 0,
        navCounts: navCountsFor(pullRequests, 0),
      }),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(
    pullRequests.length,
  );
}

const pill = (page: Page, title: string) =>
  page
    .locator('#pr-rows > .row', { hasText: `zz ${title}` })
    .locator('.ci-pill');
const word = (page: Page, title: string) =>
  pill(page, title).locator('.ci-label:not(.ci-label-over) .ci-word');
const count = (page: Page, title: string) =>
  pill(page, title).locator('.ci-count');

test.describe('CI pill fill', () => {
  test('a running pill shows the word, one count and a fill of the done share', async ({
    page,
  }) => {
    await open(page);

    await expect(word(page, 'Going')).toHaveText('Running');
    await expect(count(page, 'Going')).toHaveText('12/44');
    // 12 of 44 checks have finished.
    await expect(pill(page, 'Going')).toHaveCSS('--fill', '27.3%');
    await expect(pill(page, 'Going')).toHaveClass(/\bfilled\b/);
  });

  test('a finished pill fills whole and draws no count', async ({ page }) => {
    await open(page);

    await expect(word(page, 'Passed')).toHaveText('Passed');
    await expect(count(page, 'Passed')).toHaveText('');
    await expect(pill(page, 'Passed')).toHaveCSS('--fill', '100%');
    await expect(word(page, 'Failed')).toHaveText('Failed');
    await expect(count(page, 'Failed')).toHaveText('');
  });

  test('a failure with checks still going says Failing and keeps its marker', async ({
    page,
  }) => {
    await open(page);

    await expect(word(page, 'Failing')).toHaveText('Failing');
    await expect(count(page, 'Failing')).toHaveText('13/44');
    await expect(
      pill(page, 'Failing').locator('.ci-label:not(.ci-label-over) .ci-live'),
    ).toBeVisible();
    await expect(pill(page, 'Failed').locator('.ci-live')).toHaveCount(0);
  });

  test('a fully skipped pass says Skipped and draws no fill', async ({
    page,
  }) => {
    await open(page);

    await expect(word(page, 'Skipped')).toHaveText('Skipped');
    await expect(pill(page, 'Skipped')).not.toHaveClass(/\bfilled\b/);
  });

  test('a cancelled pill keeps its word and draws no count', async ({
    page,
  }) => {
    await open(page);

    await expect(word(page, 'Cancelled')).toHaveText('Cancelled');
    await expect(count(page, 'Cancelled')).toHaveText('');
    await expect(pill(page, 'Cancelled')).not.toHaveClass(/\bfilled\b/);
    await expect(pill(page, 'Cancelled')).toHaveAccessibleName(
      /^Cancelled 4 passed, 9 cancelled$/,
    );
  });

  test('a pill with no counts, or no checks, is the plain pill', async ({
    page,
  }) => {
    await open(page);

    await expect(word(page, 'No counts')).toHaveText('Running');
    await expect(count(page, 'No counts')).toHaveText('');
    await expect(pill(page, 'No counts')).not.toHaveClass(/\bfilled\b/);
    await expect(word(page, 'Nothing')).toHaveText('No checks');
  });

  test('an incomplete list draws no count and no fill, and the name says why', async ({
    page,
  }) => {
    await open(page);

    await expect(word(page, 'Incomplete')).toHaveText('Running');
    await expect(count(page, 'Incomplete')).toHaveText('');
    await expect(pill(page, 'Incomplete')).not.toHaveClass(/\bfilled\b/);
    await expect(pill(page, 'Incomplete')).toHaveAccessibleName(
      /The list of checks is not complete yet/,
    );
  });

  test('awaiting approval shows the short word and says the whole phrase in its name', async ({
    page,
  }) => {
    await open(page);

    await expect(word(page, 'Approval')).toHaveText('Approval');
    await expect(pill(page, 'Approval')).toHaveAccessibleName(
      /Waiting for workflow approval/,
    );
  });

  test('the name starts with the visible word and adds the count in words', async ({
    page,
  }) => {
    await open(page);

    await expect(pill(page, 'Going')).toHaveAccessibleName(
      'Running 12 of 44 checks done',
    );
    await expect(pill(page, 'Going')).toHaveAccessibleDescription(
      'Open pipeline',
    );
    await expect(pill(page, 'Passed')).toHaveAccessibleName(
      'Passed 44 checks passed',
    );
    await expect(pill(page, 'Failed')).toHaveAccessibleName(
      'Failed 4 of 44 checks failed',
    );
  });

  for (const [motion, expected] of [
    ['reduce', '0s'],
    ['no-preference', '0.4s'],
  ] as const) {
    test(`the fill and the word's overlay transition for ${expected} when motion is ${motion}`, async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: motion });
      await open(page);

      const durations = await pill(page, 'Going')
        .locator('.ci-fill, .ci-label-over')
        .evaluateAll((els) =>
          els.map((e) => getComputedStyle(e).transitionDuration),
        );

      expect(durations).toEqual([expected, expected]);
    });
  }

  test('a pill has no hover-only tooltip', async ({ page }) => {
    await open(page);

    await pill(page, 'Going').hover();
    await pill(page, 'Going').focus();

    await expect(
      page.locator('.ci-pill-tip, .ci-pill [role="tooltip"]'),
    ).toHaveCount(0);
    await expect(pill(page, 'Going')).not.toHaveAttribute('title', /.+/);
  });
});

// The pill has one size in every state, at every width: a poll that changes a
// word or a count must not move a neighbour.
for (const [width, height, minHeight] of [
  [1280, 800, 24],
  [1920, 1080, 24],
  [390, 844, 44],
] as const) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height } });

    test('every state draws the same box, and a button is a big enough target', async ({
      page,
    }) => {
      await open(page);
      const boxes = await page.locator('#pr-rows .ci-pill').evaluateAll((els) =>
        els.map((e) => {
          const r = e.getBoundingClientRect();
          return {
            button: e.tagName === 'BUTTON',
            w: Math.round(r.width),
            h: Math.round(r.height),
          };
        }),
      );
      const buttons = boxes.filter((b) => b.button);

      expect(boxes).toHaveLength(PRS.length);
      // A plain badge (no checks) opens nothing, so the phone's taller target
      // is for the buttons; its width is the same.
      expect(new Set(boxes.map((b) => b.w)).size).toBe(1);
      expect(buttons.length).toBeGreaterThan(5);
      expect(new Set(buttons.map((b) => b.h)).size).toBe(1);
      expect(buttons[0].h).toBeGreaterThanOrEqual(minHeight);
      expect(Math.min(...boxes.map((b) => b.h))).toBeGreaterThanOrEqual(24);
    });

    test('no word is clipped and the page does not scroll sideways', async ({
      page,
    }) => {
      await open(page);
      const clipped = await page
        .locator('#pr-rows .ci-label:not(.ci-label-over)')
        .evaluateAll((els) =>
          els
            .filter((e) => e.scrollWidth > e.clientWidth)
            .map((e) => e.textContent),
        );
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );

      expect(clipped).toEqual([]);
      expect(overflow).toBeLessThanOrEqual(0);
    });

    for (const scheme of ['light', 'dark'] as const) {
      test(`has no axe violations, ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page);
        const results = await new AxeBuilder({ page })
          .withTags(AXE_TAGS)
          .analyze();

        expect(results.violations).toEqual([]);
      });
    }
  });
}
