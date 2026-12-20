import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { pushChecks, serveChecks } from './checks-feed-helper';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { fullDashboard, fullPullRequest } from './server-fields-helper';
import { test } from './server-fixture';

// A linked pull request's pipeline on an issue row is a glyph in its state's
// colour with the state in hidden text, not the full pill with its count and
// fill. The dialog's Related band keeps the full pill. Mocks /api/v1/dashboard and the details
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
          [
            pullRequest(12, 'pending', CHECKS),
            pullRequest(13, 'none'),
            pullRequest(14, 'success', { passed: 4 }),
            pullRequest(15, 'failure', { passed: 3, failed: 1 }),
          ],
          [
            issue(1, [linked(12, 'pending', CHECKS)]),
            issue(2, [linked(13, 'none')]),
            issue(3, [linked(14, 'success', { passed: 4 })]),
            issue(4, [linked(15, 'failure', { passed: 3, failed: 1 })]),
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
    .locator('.linked-pr .ci-glyph');
for (const [width, scheme] of [390, 768, 1280].flatMap((w) =>
  (['light', 'dark'] as const).map((c) => [w, c] as const),
)) {
  test.describe(`at ${width}px, ${scheme}`, () => {
    test.use({ viewport: { width, height: 900 }, colorScheme: scheme });

    test('the issue dialog draws the pill of its pull request the same', async ({
      page,
    }) => {
      await mockBoard(page);
      await page.goto(`/issues.html?issue=github/${REPO}/1`);
      const dialog = page.getByRole('dialog', { name: /^Issue details/ });
      const pill = dialog.locator('.linked-pr .ci-pill').first();
      await expect(
        pill.locator('.ci-label:not(.ci-label-over) .ci-count'),
      ).toBeVisible();
      await expect(
        pill.locator('.ci-label:not(.ci-label-over) .ci-count'),
      ).toHaveAttribute('data-count', '12/44');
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
      await expect(
        pill.locator('.ci-label:not(.ci-label-over) .ci-count'),
      ).toBeVisible();
      await expect(
        pill.locator('.ci-label:not(.ci-label-over) .ci-count'),
      ).toHaveText('12/44');
      await expect(pill.locator('.ci-fill')).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });

    test('a check fact that arrives changes the glyph on the row', async ({
      page,
    }) => {
      const subject = {
        kind: 'pull_request' as const,
        forge: 'github',
        fullName: REPO,
        number: 12,
      };
      const job = (name: string, status: string, conclusion?: string) => ({
        name,
        status,
        ...(conclusion ? { conclusion } : {}),
        url: `https://example.com/r/${name}`,
      });
      const checks = await serveChecks(page, () => [
        job('a', 'completed', 'success'),
        job('b', 'in_progress'),
        job('c', 'in_progress'),
        job('d', 'queued'),
      ]);
      await mockBoard(page);
      await page.goto('/issues.html');
      const word = issuePill(page, 1).locator('.sr-only');
      await expect(word).toHaveText('Running');
      // The snapshot says Running before the page has watched the pull
      // request. A list pushed before the first listing has landed is dropped,
      // or overwritten by that listing.
      await expect.poll(() => checks.asked.map((s) => s.number)).toContain(12);
      await checks.idle();

      await pushChecks(page, subject, [
        job('a', 'completed', 'success'),
        job('b', 'completed', 'success'),
        job('c', 'completed', 'success'),
        job('d', 'completed', 'success'),
      ]);
      await expect(word).toHaveText('Passed');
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
