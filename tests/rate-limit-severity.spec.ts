import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { rateLimit } from './rate-limit-mock';
import { test } from './server-fixture';

// #806, #2929: the page grades each rate limit from its numbers (the grading
// itself is covered in web/src/lib/rate-limit.test.ts), and a locked action
// offers Retry from the refusal's `code`, not from the words in its message.

const FUTURE = () => new Date(Date.now() + 20 * 60_000).toISOString();

async function open(
  page: Page,
  health: Record<string, unknown>,
  prs: Record<string, unknown>[] = [],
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
          forges: [forgeHealth('github', health)],
          pullRequests: prs,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
}

test.describe('rate limits are graded by the page (#2929)', () => {
  test('a spent budget shows the rate-limited banner', async ({ page }) => {
    await open(page, { restBudget: rateLimit(5000, 0, FUTURE()) });
    await expect(page.locator('#rate-limit-banner')).toContainText(
      'GitHub is rate limited',
    );
  });

  test('a nearly spent budget shows the running-low banner', async ({
    page,
  }) => {
    await open(page, { graphqlBudget: rateLimit(5000, 100, FUTURE()) });
    await expect(page.locator('#rate-limit-banner')).toContainText(
      'Rate limit running low',
    );
  });

  // #6344: no later snapshot is needed to drop it.
  test('a running-low row goes away at its reset', async ({ page }) => {
    await page.clock.install();
    await open(page, { graphqlBudget: rateLimit(5000, 100, FUTURE()) });
    const banner = page.locator('#rate-limit-banner');
    await expect(banner).toContainText('Rate limit running low');

    await page.route('**/api/v1/dashboard*', (route: Route) => route.abort());
    await page.clock.fastForward(21 * 60_000);
    await expect(banner).toHaveCount(0);
  });

  test('a coded refusal offers Retry whatever words its message holds', async ({
    page,
  }) => {
    await page.route('**/api/v1/pull-requests/update-branch', (route: Route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'x',
          code: 'conflict',
          // Mentions a rate limit, but the code says it isn't one.
          message: 'Hit a rate limit of conflicting changes',
        }),
      }),
    );
    await open(page, {}, [
      {
        forge: 'github',
        repo: 'alrayyes/forge-dashboard',
        number: 42,
        title: 'Behind',
        url: 'https://example.com/42',
        author: 'claude',
        draft: false,
        ci: 'success',
        labels: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        mergeStatus: 'blocked',
        behind: true,
      },
    ]);

    const row = page.locator('#pr-rows .row').first();
    await row.getByRole('button', { name: 'Update branch' }).click();
    await expect(row).toContainText('Hit a rate limit of conflicting changes');
    await expect(
      row.getByRole('button', { name: /Retry/ }).first(),
    ).toBeVisible();
  });
});

// #1791: a low budget moves on every poll. The banner node must stay put so a
// screen reader isn't told again each time, while the visible count follows.
test.describe('a low rate limit banner stays put while the count moves (#1791)', () => {
  type State = { remaining: number; requests: number; exhausted: boolean };

  async function openLow(page: Page, state: State) {
    await page.clock.install();
    await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
      route.abort(),
    );
    // One window: the reset time holds still while the count falls.
    const resetsAt = new Date(Date.now() + 20 * 60_000).toISOString();
    await page.route('**/api/v1/dashboard*', (route: Route) => {
      state.requests++;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [
              forgeHealth('github', {
                restBudget: rateLimit(
                  5000,
                  state.exhausted ? 0 : state.remaining,
                  resetsAt,
                ),
              }),
            ],
            pullRequests: [],
            issues: [],
            repos: [],
            hiddenDrafts: 0,
          }),
        ),
      });
    });
    await page.goto('/pull-requests.html');
    await expect(page.locator('#rate-limit-banner')).toBeVisible();
    await page.evaluate(() => {
      const w = window as unknown as { __bannerNode: Element | null };
      w.__bannerNode = document.getElementById('rate-limit-banner');
      // A rebuilt banner is a new node, so identity says whether it was.
    });
  }

  async function poll(page: Page, state: State) {
    const before = state.requests;
    for (let i = 0; i < 60 && state.requests === before; i++) {
      await page.clock.runFor(1000);
      await page.waitForTimeout(25);
    }
    expect(state.requests).toBeGreaterThan(before);
    await page.waitForTimeout(150);
  }

  test('the same node serves several polls and the number updates in place', async ({
    page,
  }) => {
    const state: State = { remaining: 200, requests: 0, exhausted: false };
    await openLow(page, state);
    const banner = page.locator('#rate-limit-banner');
    await expect(banner).toContainText('200 of 5,000');
    for (let i = 0; i < 3; i++) {
      state.remaining -= 10;
      await poll(page, state);
    }
    await expect(banner).toContainText('170 of 5,000');
    const result = await page.evaluate(() => {
      const w = window as unknown as {
        __bannerNode: Element | null;
      };
      return {
        same: w.__bannerNode === document.getElementById('rate-limit-banner'),
      };
    });
    expect(result.same).toBe(true);
    // A low budget is a status, not an alarm.
    await expect(banner).toHaveAttribute('role', 'status');
    // The spoken text names the reset time, and the moving count stays
    // out of it.
    await expect(banner.locator('.rate-limit-banner-timer')).toHaveAttribute(
      'aria-hidden',
      'true',
    );
    await expect(banner.locator('.rate-limit-banner-label')).toContainText(
      'Rate limit running low',
    );
  });

  test('guard: crossing to exhausted still announces again, assertively', async ({
    page,
  }) => {
    const state: State = { remaining: 200, requests: 0, exhausted: false };
    await openLow(page, state);
    state.exhausted = true;
    await poll(page, state);
    const banner = page.locator('#rate-limit-banner');
    await expect(banner).toContainText('GitHub is rate limited');
    await expect(banner).toHaveAttribute('role', 'alert');
  });

  // #1812: the share left reaches a screen reader as a band in the spoken
  // label, and the banner is rebuilt only when the band changes.
  test('the band is in the label, and the node is rebuilt only on a new band', async ({
    page,
  }) => {
    const state: State = { remaining: 200, requests: 0, exhausted: false };
    await openLow(page, state);
    const banner = page.locator('#rate-limit-banner');
    const label = banner.locator('.rate-limit-banner-label');
    await expect(label).toHaveText(/running low.*under 5% left/);
    // Not hidden from assistive tech, unlike the ticking count.
    await expect(label).not.toHaveAttribute('aria-hidden', 'true');
    await expect(banner.getByText('under 5% left')).toBeVisible();

    // Count only changes to the banner's spoken part: the label.
    await page.evaluate(() => {
      const w = window as unknown as { __labelMutations: number };
      w.__labelMutations = 0;
      const label = document.querySelector('.rate-limit-banner-label');
      if (!label) throw new Error('no label');
      new MutationObserver((l) => {
        w.__labelMutations += l.length;
      }).observe(label, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
      });
    });
    const labelMutations = () =>
      page.evaluate(
        () =>
          (window as unknown as { __labelMutations: number }).__labelMutations,
      );

    state.remaining = 150;
    await poll(page, state);
    state.remaining = 110;
    await poll(page, state);
    expect(await labelMutations()).toBe(0);

    // Crossing into a lower band rebuilds the banner once.
    state.remaining = 60;
    await poll(page, state);
    await expect(label).toHaveText(/under 2% left/);
    const same = await page.evaluate(
      () =>
        (window as unknown as { __bannerNode: Element | null }).__bannerNode ===
        document.getElementById('rate-limit-banner'),
    );
    expect(same).toBe(false);
  });
});

// #6349: a budget that is only running low blocks nothing, so its box takes
// the warning colours; a spent one keeps the critical ones.
for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 768, 1280]) {
    test.describe(`the banner's colours at ${width}px in ${scheme} (#6349)`, () => {
      test.use({ viewport: { width, height: 844 }, colorScheme: scheme });

      for (const [state, remaining, tone] of [
        ['low', 100, 'warning'],
        ['spent', 0, 'critical'],
      ] as const) {
        test(`a ${state} budget is boxed as ${tone}`, async ({ page }) => {
          await open(page, {
            graphqlBudget: rateLimit(5000, remaining, FUTURE()),
          });
          const banner = page.locator('#rate-limit-banner');
          await expect(banner).toBeVisible();
          const colours = await banner.evaluate((el, name) => {
            const token = el.appendChild(document.createElement('i'));
            token.style.color = `var(--${name})`;
            token.style.backgroundColor = `var(--${name}-bg)`;
            const want = getComputedStyle(token);
            const wanted = [want.backgroundColor, want.color];
            token.remove();
            const got = getComputedStyle(el);
            return {
              wanted,
              got: [got.backgroundColor, got.borderTopColor],
            };
          }, tone);
          expect(colours.got).toEqual(colours.wanted);

          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations).toEqual([]);
        });
      }
    });
  }
}
