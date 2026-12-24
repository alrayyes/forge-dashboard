import { expect, type Page, type Route } from '@playwright/test';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The one link rule, on every page and pop-up that draws the board: a plain
// click on a link to a tracked item opens here, a link with no handler of its
// own too. So the test adds a link nothing knows about and clicks it.
// https://github.com/alrayyes/forge-dashboard/issues/7205

const REPO = 'alrayyes/forge-dashboard';
const URL_OF = `https://github.com/${REPO}`;
const now = new Date().toISOString();

const item = (number: number, path: string, title: string) => ({
  forge: 'github',
  repo: REPO,
  number,
  title,
  url: `${URL_OF}/${path}/${number}`,
  author: 'claude',
  labels: [],
  createdAt: now,
  updatedAt: now,
});
const pullRequest = {
  ...item(42, 'pull', 'Add structured logging'),
  draft: false,
  ci: 'success',
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
};
const issue = item(12, 'issues', 'Logging is noisy');
const details = {
  description: {
    text: 'Text.',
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
};

async function serve(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      json: {
        ...fullDashboard([pullRequest], [issue]),
        repos: [
          {
            forge: 'github',
            fullName: REPO,
            url: URL_OF,
            logoUrl: `${URL_OF}.png`,
            hasWebhook: true,
            canManageWebhooks: false,
            ignored: false,
            ignoredPRs: false,
            ignoredIssues: false,
            autoUpdateBranch: false,
            rebaseBots: false,
            autoUpdateBranchOwn: false,
            rebaseBotsOwn: false,
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      json: mainBranchesBody({
        generatedAt: now,
        counts: { failed: 0, passed: 1, running: 0, none: 0, total: 1 },
        branches: [
          {
            forge: 'github',
            fullName: REPO,
            url: URL_OF,
            branch: 'main',
            status: 'passed',
            commit: {
              sha: 'd98f3c2',
              subject: 'fix: a change',
              author: 'claude',
              committedAt: now,
            },
            failingJobs: [],
            finishedAt: now,
            durationSeconds: 60,
            runUrl: `${URL_OF}/actions/runs/1`,
            staleSince: null,
            checks: {
              passed: 1,
              running: 0,
              waiting: 0,
              failed: 0,
              skipped: 0,
              unknown: 0,
            },
            latestRelease: null,
          },
        ],
      }),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({ json: pullRequestDetailsBody(details) }),
  );
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({ json: issueDetailsBody(details) }),
  );
}

// A link to issue #12 nothing has wired, put into `into`, then plain-clicked.
async function clickNewLink(page: Page, into: string) {
  await page.locator(into).evaluate((host, href) => {
    const link = document.createElement('a');
    link.href = href;
    link.target = '_blank';
    link.textContent = 'a new link';
    for (const old of host.querySelectorAll('[data-new-link]')) old.remove();
    link.dataset.newLink = '';
    host.prepend(link);
  }, issue.url);
  await page.getByRole('link', { name: 'a new link' }).click();
}

const issueDialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Issue details/ });

// The list pages know the issue's title; the other two only its number.
async function expectOpenedHere(page: Page, shows = 'Logging is noisy') {
  await expect(issueDialog(page)).toContainText(shows);
  expect(page.context().pages()).toHaveLength(1);
}

const PAGES = [
  { path: '/', shows: '#12' },
  { path: '/pull-requests.html', shows: 'Logging is noisy' },
  { path: '/issues.html', shows: 'Logging is noisy' },
  { path: '/bots.html', shows: 'Logging is noisy' },
  { path: '/releases.html', shows: 'Logging is noisy' },
  { path: '/changelog.html', shows: '#12' },
];

test.describe('a new link to a tracked item opens here (#7205)', () => {
  for (const { path, shows } of PAGES) {
    test(`on ${path}`, async ({ page }) => {
      await serve(page);
      await page.goto(path);
      await expect(page.getByRole('main')).toBeVisible();

      await expect(async () => {
        await clickNewLink(page, 'main');
        await expectOpenedHere(page, shows);
      }).toPass({ timeout: 10_000 });
    });
  }

  test('in the pull request pop-up', async ({ page }) => {
    await serve(page);
    await page.goto('/pull-requests.html');
    await page.getByRole('button', { name: /^#42 / }).click();
    const dialog = 'dialog.details-dialog[open]';
    await expect(page.locator(dialog)).toBeVisible();

    await clickNewLink(page, `${dialog} .details-meta`);

    await expectOpenedHere(page);
  });
});
