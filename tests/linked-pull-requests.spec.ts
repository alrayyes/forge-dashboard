import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// An issue that an open pull request will close shows a pill linking to it,
// and the link opens that pull request's pop-up on its page. Mocks
// /api/v1/dashboard and the details endpoints only and writes no saved state.
// https://github.com/alrayyes/forge-dashboard/issues/2082

const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

const REPO = 'alrayyes/forge-dashboard';
const address = (number: number, page = 'pull-requests') =>
  `/${page}.html?pr=github/${REPO}/${number}`;

const linked = (number: number, draft = false, repo = REPO) => ({
  forge: 'github',
  repo,
  number,
  draft,
  pageUrl: `/pull-requests.html?pr=github/${repo}/${number}`,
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

const pullRequest = (
  number: number,
  overrides: Record<string, unknown> = {},
) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/pull/${number}`,
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  ...overrides,
});

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const details = pullRequestDetailsBody({
  description: {
    text: 'Closes the **issue**.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: noReactions,
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
});

type Board = { shown: unknown[]; everything?: unknown[]; issues?: unknown[] };

// What the page asks for with drafts and hidden pull requests included gets
// the longer list, as the real endpoint would answer.
async function mockBoard(page: Page, board: Board) {
  const asked: string[] = [];
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) => {
    const url = route.request().url();
    asked.push(url);
    const all = url.includes('includeHidden=true');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: all ? (board.everything ?? board.shown) : board.shown,
          issues: board.issues ?? [],
        }),
      ),
    });
  });
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(issueDetailsBody({ ...details })),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(details),
    }),
  );
  return asked;
}

const pills = (page: Page, number: number) =>
  page
    .locator('#issue-rows .row', { hasText: `Issue ${number}` })
    .locator('.linked-pr');
const dialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Pull request details/ });

test.describe('the pill on an issue row', () => {
  test('shows the pull request number and state, and says what it is to a screen reader', async ({
    page,
  }) => {
    await mockBoard(page, {
      shown: [],
      issues: [
        issue(1, [linked(12)]),
        issue(2, []),
        issue(3, [linked(13, true)]),
      ],
    });
    await page.goto('/issues.html');

    await expect(pills(page, 1)).toHaveCount(1);
    await expect(pills(page, 1)).toHaveText('#12');
    await expect(pills(page, 1)).toHaveAccessibleName(
      'Closed by #12, pull request, closes this issue',
    );
    await expect(pills(page, 3)).toHaveText('#13 draft');
    await expect(pills(page, 2)).toHaveCount(0);
  });

  test('names the repository when the pull request is in another one', async ({
    page,
  }) => {
    await mockBoard(page, {
      shown: [],
      issues: [issue(1, [linked(4, false, 'alrayyes/other')])],
    });
    await page.goto('/issues.html');

    await expect(pills(page, 1)).toHaveText('alrayyes/other#4');
    await expect(pills(page, 1)).toHaveAccessibleName(
      'Closed by alrayyes/other#4, pull request, closes this issue',
    );
  });

  test('shows three of several and a +N that opens the related list', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await mockBoard(page, {
      shown: [],
      issues: [
        issue(1, [linked(10), linked(11), linked(12), linked(13)]),
        issue(2, [linked(14)]),
      ],
    });
    await page.goto('/issues.html');

    await expect(pills(page, 1)).toHaveCount(3);
    const more = page.getByRole('button', { name: /^1 more/ });
    await expect(more).toHaveText('+1');
    await expect(more).toHaveAccessibleName(
      '1 more linked pull request, opens the related list',
    );
    // Many references take no more room than one.
    const heightOf = async (n: number) =>
      (
        await page
          .locator('#issue-rows .row', { hasText: `Issue ${n}` })
          .boundingBox()
      )?.height ?? 0;
    expect(
      Math.abs((await heightOf(1)) - (await heightOf(2))),
    ).toBeLessThanOrEqual(2);

    await more.click();

    await expect(
      page.locator('.related-band .related-head-button').first(),
    ).toHaveAttribute('aria-expanded', 'true');
  });

  test('the +N lands on the Related band with focus on its header', async ({
    page,
  }) => {
    await mockBoard(page, {
      shown: [],
      issues: [
        issue(1, [linked(10), linked(11), linked(12), linked(13), linked(14)]),
      ],
    });
    await page.goto('/issues.html');

    await page.getByRole('button', { name: /^2 more/ }).click();

    const head = page.locator('.related-band .related-head-button').first();
    await expect(head).toBeFocused();
    await expect(head).toBeInViewport();
  });

  for (const width of [1280, 390]) {
    test(`a row is as tall with eight references as with one at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockBoard(page, {
        shown: [],
        issues: [
          issue(1, [linked(10)]),
          issue(
            2,
            [10, 11, 12, 13, 14, 15, 16, 17].map((n) => linked(n)),
          ),
        ],
      });
      await page.goto('/issues.html');
      const heightOf = async (n: number) =>
        (
          await page
            .locator('#issue-rows .row', { hasText: `Issue ${n}` })
            .boundingBox()
        )?.height ?? 0;

      // Sub-pixel rounding may differ by a hair; a wrapped line is far more.
      expect(
        Math.abs((await heightOf(2)) - (await heightOf(1))),
      ).toBeLessThanOrEqual(1);
    });
  }

  test('has no accessibility violations in light, dark and at 390 px', async ({
    page,
  }) => {
    await mockBoard(page, {
      shown: [],
      issues: [issue(1, [linked(10), linked(11, true), linked(12)])],
    });
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.goto('/issues.html');
        await expect(pills(page, 1).first()).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations, `${scheme} at ${width}px`).toEqual([]);
      }
    }
  });
});

test.describe('the address of a pull request', () => {
  test('opening the address directly still opens it', async ({ page }) => {
    await mockBoard(page, { shown: [pullRequest(12)] });

    await page.goto(address(12));

    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page).locator('strong')).toHaveText('issue');
  });

  test('opens when the filter bar leaves the row out', async ({
    page,
    context,
    baseURL,
  }) => {
    // The page clears a saved author pick it does not offer, so the board
    // has to offer "someone-else": through a second pull request they wrote.
    await mockBoard(page, {
      shown: [pullRequest(12), pullRequest(13, { author: 'someone-else' })],
    });
    await context.addCookies([
      {
        name: 'forge-board-filters',
        value: encodeURIComponent(
          JSON.stringify({
            rev: 2_000_000_000,
            shared: { author: 'github:someone-else' },
          }),
        ),
        url: baseURL,
      },
    ]);

    await page.goto(address(12));

    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(
      page.locator('#pr-rows .row', { hasText: 'Pull request 12' }),
    ).toHaveCount(0);
    await expect(dialog(page)).toBeVisible();
    await context.clearCookies({ name: 'forge-board-filters' });
  });

  test('opens a draft while drafts are hidden, read only', async ({ page }) => {
    const draft = pullRequest(14, { draft: true });
    const asked = await mockBoard(page, {
      shown: [pullRequest(12)],
      everything: [pullRequest(12), draft],
    });

    await page.goto(address(14));

    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toHaveAccessibleName(
      `Pull request details: ${REPO} #14`,
    );
    await expect(
      dialog(page).getByRole('button', { name: /^(Merge|Close pull request)/ }),
    ).toHaveCount(0);
    expect(asked.some((u) => u.includes('includeHidden=true'))).toBe(true);
  });

  test("closing the pop-up opened from the address puts focus on that pull request's title", async ({
    page,
  }) => {
    await mockBoard(page, { shown: [pullRequest(12), pullRequest(13)] });

    await page.goto(address(13));
    await expect(dialog(page)).toBeVisible();
    const open = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(open.violations, 'pop-up open').toEqual([]);
    await page.keyboard.press('Escape');

    await expect(dialog(page)).toBeHidden();
    await expect(
      page.getByRole('button', { name: '#13 Pull request 13' }),
    ).toBeFocused();
    const closed = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(closed.violations, 'pop-up closed').toEqual([]);
  });

  test('closing a read only pop-up opened from the address puts focus on the title filter, not the page', async ({
    page,
  }) => {
    const draft = pullRequest(14, { draft: true });
    await mockBoard(page, {
      shown: [pullRequest(12), pullRequest(13)],
      everything: [pullRequest(12), pullRequest(13), draft],
    });

    await page.goto(address(14));
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(dialog(page)).toBeHidden();
    await expect(page.getByLabel('Filter by title')).toBeFocused();
  });

  test('a pop-up opened from a row still returns focus to that row', async ({
    page,
  }) => {
    await mockBoard(page, { shown: [pullRequest(12), pullRequest(13)] });
    await page.goto('/pull-requests.html');

    const title = page.getByRole('button', { name: '#13 Pull request 13' });
    await title.click();
    await expect(dialog(page)).toBeVisible();
    await page.keyboard.press('Escape');

    await expect(title).toBeFocused();
  });

  test('says so, and keeps the address, when the lookup fails', async ({
    page,
  }) => {
    await mockBoard(page, { shown: [pullRequest(12)] });
    await page.route('**/api/v1/dashboard?includeDrafts=true*', (route) =>
      route.fulfill({ status: 500, body: '{}' }),
    );

    await page.goto(address(99));

    await expect(
      page.getByRole('status').filter({ hasText: '#99' }),
    ).toContainText('Could not look up pull request');
    expect(new URL(page.url()).search).toBe(`?pr=github/${REPO}/99`);
  });

  test('says plainly when the pull request is not open any more', async ({
    page,
  }) => {
    await mockBoard(page, { shown: [pullRequest(12)] });

    await page.goto(address(99));

    await expect(dialog(page)).toBeHidden();
    await expect(
      page.getByRole('status').filter({ hasText: '#99' }),
    ).toHaveText(
      `Pull request ${REPO} #99 is not open any more, or this dashboard does not track it.`,
    );
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
  });

  test('a release pull request opens on the releases page', async ({
    page,
  }) => {
    await mockBoard(page, {
      shown: [
        pullRequest(20, {
          kind: 'release',
          title: 'chore(main): release 1.2.3',
        }),
      ],
    });

    await page.goto(address(20, 'releases'));

    await expect(dialog(page)).toBeVisible();
  });

  test('a malformed address opens nothing', async ({ page }) => {
    await mockBoard(page, { shown: [pullRequest(12)] });

    await page.goto('/pull-requests.html?pr=github/nonsense');

    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(dialog(page)).toBeHidden();
  });
});
