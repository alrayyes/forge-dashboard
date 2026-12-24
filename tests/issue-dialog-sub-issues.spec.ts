import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { issueDetailsBody } from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The issue dialog lists an issue's sub-issues after the description and what
// blocks it above (#8047). Mocks /api/v1/dashboard and the details endpoint
// only. Why not a lower layer: the sections' markup is covered by the bun and
// component tests; this proves the dialog draws them in order from the
// endpoint's answer, and that a row opens that issue in place.

const NOW = new Date().toISOString();
const REPO = 'demo-lab/portal';

const issue = (number: number, title: string, over: object = {}) => ({
  forge: 'github',
  repo: REPO,
  number,
  title,
  url: `https://example.com/issues/${number}`,
  author: 'demo-user',
  authorAvatarUrl: '',
  labels: [],
  createdAt: NOW,
  updatedAt: NOW,
  ...over,
});

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

const body = (text: string, over: object = {}) =>
  issueDetailsBody({
    description: {
      text,
      format: 'markdown',
      truncated: false,
      edited: false,
      reactions: noReactions,
    },
    comments: [],
    commentCount: 0,
    commentsTruncated: false,
    ...over,
  });

const link = (number: number, state: 'open' | 'closed', over: object = {}) => ({
  repo: REPO,
  number,
  title: `Step ${number}`,
  state,
  ...over,
});

const PARENT = body('The parent.', {
  subIssueProgress: { done: 2, total: 4 },
  subIssues: [
    link(61, 'open', {
      blockedBy: { open: 1, blockers: [{ repo: REPO, number: 62 }] },
    }),
    link(62, 'open'),
    link(63, 'closed'),
    link(64, 'closed'),
    link(12, 'open', { repo: 'demo-lab/other', title: 'Elsewhere' }),
  ],
  blockers: [link(9, 'open', { title: 'Ship the API' })],
});

async function mock(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        fullDashboard(
          [],
          [
            issue(7, 'Parent', {
              subIssues: { done: 2, total: 4 },
              blockedBy: { open: 1, blockers: [{ repo: REPO, number: 9 }] },
            }),
            issue(61, 'Step 61'),
          ],
        ),
      ),
    }),
  );
  await page.route('**/api/v1/issues/details*', (route: Route) => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('cached') === 'true') {
      return route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'nothing kept' }),
      });
    }
    const payload =
      url.searchParams.get('number') === '7' ? PARENT : body('A step.');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    });
  });
}

const dialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Issue details/ });
const open = async (page: Page) => {
  await mock(page);
  await page.goto('/issues.html');
  await page
    .locator('#issue-rows .row')
    .getByRole('button', { name: /^#7 / })
    .click();
  await expect(dialog(page)).toBeVisible();
};

test.describe('the issue dialog lists sub-issues and blockers', () => {
  test('Blocked by sits above the description and Sub-issues below it', async ({
    page,
  }) => {
    await open(page);
    await expect(dialog(page).locator('.details-section > h3')).toHaveText([
      'Blocked by',
      'Description',
      'Sub-issues',
      'Comments (0)',
    ]);
    await expect(
      dialog(page).getByRole('link', { name: /^#9 Ship the API/ }),
    ).toBeVisible();
    await expect(dialog(page).getByText('2 of 4 done')).toBeVisible();
  });

  test('open sub-issues are listed, the blocked one says what blocks it', async ({
    page,
  }) => {
    await open(page);
    const rows = dialog(page).getByRole('link', { name: /Step|Elsewhere/ });
    await expect(rows).toHaveCount(3);
    await expect(
      dialog(page).getByRole('link', { name: /#61 Step 61/ }),
    ).toContainText('Blocked by #62');
    await expect(
      dialog(page).getByRole('link', { name: /demo-lab\/other#12/ }),
    ).toBeVisible();
    await expect(dialog(page).getByText('Step 63')).toHaveCount(0);
  });

  test('the fold shows the finished ones crossed out, and hides them again', async ({
    page,
  }) => {
    await open(page);
    const fold = dialog(page).getByRole('button', { name: 'Show 2 done' });
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await fold.click();
    const done = dialog(page).getByRole('link', { name: /#63 Step 63/ });
    await expect(done).toBeVisible();
    await expect(done.locator('.crossed')).toHaveCSS(
      'text-decoration-line',
      'line-through',
    );
    await dialog(page).getByRole('button', { name: 'Hide 2 done' }).click();
    await expect(done).toHaveCount(0);
  });

  test('pressing a sub-issue opens that issue in the dialog', async ({
    page,
  }) => {
    await open(page);
    await dialog(page)
      .getByRole('link', { name: /#61 Step 61/ })
      .click();
    await expect(dialog(page)).toHaveAccessibleName(
      `Issue details: ${REPO} #61`,
    );
    await expect(dialog(page).getByText('A step.')).toBeVisible();
  });

  test('the row chips open the dialog at their section', async ({ page }) => {
    await mock(page);
    await page.goto('/issues.html');
    const row = page.locator('#issue-rows .row').first();
    await row.getByRole('button', { name: '2 of 4 done' }).click();
    await expect(dialog(page)).toBeVisible();
    const heading = dialog(page).getByRole('heading', { name: 'Sub-issues' });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
    await dialog(page).getByRole('button', { name: 'Close details' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(
      row.getByRole('button', { name: '2 of 4 done' }),
    ).toBeFocused();
    await row.getByRole('button', { name: /^Blocked by/ }).click();
    await expect(
      dialog(page).getByRole('heading', { name: 'Blocked by' }),
    ).toBeFocused();
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [390, 768, 1280]) {
      test(`has no axe violations, ${scheme} at ${width}px`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        await open(page);
        await dialog(page).getByRole('button', { name: 'Show 2 done' }).click();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
      });
    }
  }
});
