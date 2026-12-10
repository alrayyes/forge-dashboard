import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { fullDashboard, fullPullRequest } from './server-fields-helper';
import { test } from './server-fixture';

// The CI pill on an issue row carries the same progress as the pull request's
// own row: its count and its fill. Mocks /api/v1/dashboard and the details
// endpoints only and writes no saved state.

const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString();
const REPO = 'alrayyes/forge-dashboard';
const CHECKS = { passed: 12, running: 2, waiting: 30, failed: 0 };

const linked = (number: number, ci: string, checks?: object) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci,
  checks: {
    passed: 0,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
    ...checks,
  },
  awaitingWorkflowApproval: false,
  checksIncomplete: false,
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

const pullRequest = (number: number, ci: string, checks?: object) =>
  fullPullRequest({
    forge: 'github',
    repo: REPO,
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'ryankes',
    draft: false,
    ci,
    checks,
    labels: [],
    createdAt: ago(60),
    updatedAt: ago(5),
    mergeStatus: 'blocked',
    behind: false,
    kind: 'regular',
  });

const details = pullRequestDetailsBody({
  description: {
    text: 'Closes the issue.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: {
      thumbsUp: { count: 0, logins: [] },
      thumbsDown: { count: 0, logins: [] },
    },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  releaseNotes: null,
});

const issueDetails = issueDetailsBody({
  description: details.description,
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
});

async function mockBoard(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        fullDashboard(
          [pullRequest(12, 'pending', CHECKS), pullRequest(13, 'none')],
          [
            issue(1, [linked(12, 'pending', CHECKS)]),
            issue(2, [linked(13, 'none')]),
          ],
        ),
      ),
    }),
  );
  for (const [endpoint, body] of [
    ['pull-requests', details],
    ['issues', issueDetails],
  ] as const)
    await page.route(`**/api/v1/${endpoint}/details*`, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      }),
    );
}

const issuePill = (page: Page, number: number) =>
  page
    .locator('#issue-rows .row', { hasText: `Issue ${number}` })
    .locator('.linked-pr .ci-pill');
const prPill = (page: Page, number: number) =>
  page
    .locator('#pr-rows .row', { hasText: `Pull request ${number}` })
    .locator('.ci-pill');

for (const [width, scheme] of [390, 768, 1280].flatMap((w) =>
  (['light', 'dark'] as const).map((c) => [w, c] as const),
)) {
  test.describe(`at ${width}px, ${scheme}`, () => {
    test.use({ viewport: { width, height: 900 }, colorScheme: scheme });

    test('the pill on an issue row shows the count and the fill of its pull request', async ({
      page,
    }) => {
      await mockBoard(page);
      await page.goto('/pull-requests.html');
      const own = prPill(page, 12);
      await expect(own.locator('.ci-count')).toHaveText('12/44');
      await page.goto('/issues.html');

      const pill = issuePill(page, 1);
      await expect(pill.locator('.ci-count')).toBeVisible();
      await expect(pill.locator('.ci-count')).toHaveAttribute(
        'data-count',
        '12/44',
      );
      await expect(pill.locator('.ci-fill')).toBeVisible();
      await expect(pill.locator('.ci-label-over')).toBeVisible();
      const box = await pill.locator('.ci-fill').boundingBox();
      expect(box?.width ?? 0).toBeGreaterThan(0);
    });

    test('the issue dialog draws the pill of its pull request the same', async ({
      page,
    }) => {
      await mockBoard(page);
      await page.goto(`/issues.html?issue=github/${REPO}/1`);
      const dialog = page.getByRole('dialog', { name: /^Issue details/ });
      const pill = dialog.locator('.linked-pr .ci-pill').first();
      await expect(pill.locator('.ci-count')).toBeVisible();
      await expect(pill.locator('.ci-count')).toHaveAttribute(
        'data-count',
        '12/44',
      );
      await expect(pill.locator('.ci-fill')).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });

    test('the pull request dialog header shows the count and the fill', async ({
      page,
    }) => {
      await mockBoard(page);
      await page.goto(`/pull-requests.html?pr=github/${REPO}/12`);
      const dialog = page.getByRole('dialog', {
        name: /^Pull request details/,
      });
      const pill = dialog.locator('.ci-pill').first();
      await expect(pill.locator('.ci-count')).toBeVisible();
      await expect(pill.locator('.ci-count')).toHaveText('12/44');
      await expect(pill.locator('.ci-fill')).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });

    test('a pull request with no checks keeps the plain pill', async ({
      page,
    }) => {
      await mockBoard(page);
      await page.goto('/issues.html');
      await expect(issuePill(page, 2)).toHaveCount(0);
      await expect(
        page
          .locator('#issue-rows .row', { hasText: 'Issue 2' })
          .locator('.linked-pr'),
      ).toHaveText('closes #13');
    });

    test('the row stays inside the screen and axe is clean', async ({
      page,
    }) => {
      await mockBoard(page);
      await page.goto('/issues.html');
      await expect(issuePill(page, 1)).toBeVisible();
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(over).toBe(false);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  });
}
