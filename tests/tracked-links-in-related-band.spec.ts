import { expect, type Page, type Route } from '@playwright/test';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The Related band of a pop-up draws its own links to tracked items, with its
// own click handlers, so neither the shared rule's invented link nor the
// links in the written text reach them. Every pill is plain-clicked: it opens
// here, not on the forge.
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
const issuePage = (number: number) =>
  `/issues.html?issue=github/${REPO}/${number}`;
const pullPage = (number: number) =>
  `/pull-requests.html?pr=github/${REPO}/${number}`;
const closing = (number: number, relation: 'closes' | 'refs') => ({
  relation,
  tracked: true,
  state: 'open',
  repo: REPO,
  number,
  url: `${URL_OF}/issues/${number}`,
  pageUrl: issuePage(number),
  title: `Issue ${number}`,
});
const linked = (number: number) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  title: `Pull request ${number}`,
  pageUrl: pullPage(number),
  ci: 'success',
  checks: {
    passed: 1,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
  },
  awaitingWorkflowApproval: false,
  checksIncomplete: false,
  queuedOnly: false,
});

const pull = (number: number, extra: object = {}) => ({
  ...item(number, 'pull', `Pull request ${number}`),
  draft: false,
  ci: 'success',
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  ...extra,
});
// #42 closes #12 and references #13; #12 is closed by #42 and referenced by #43.
const pulls = [
  pull(42, {
    closesIssues: [closing(12, 'closes')],
    refsIssues: [closing(13, 'refs')],
  }),
  pull(43),
];
const issues = [
  {
    ...item(12, 'issues', 'Issue 12'),
    linkedPullRequests: [linked(42)],
    referencedByPullRequests: [linked(43)],
  },
  item(13, 'issues', 'Issue 13'),
];

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const details = {
  description: {
    text: 'Text.',
    format: 'markdown',
    truncated: false,
    edited: false,
    reactions: noReactions,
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
        ...fullDashboard(pulls, issues),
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
          },
        ],
      },
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({ json: pullRequestDetailsBody(details) }),
  );
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({ json: issueDetailsBody(details) }),
  );
}

const popup = (page: Page) => page.locator('dialog.details-dialog[open]');
const PILLS = '.related-band a[href]:not([data-forge-link])';

const OPENERS = [
  {
    name: 'the pull request pop-up',
    path: '/pull-requests.html',
    open: (page: Page) => page.getByRole('button', { name: /^#42 / }).click(),
    // What the heading says once each pill's item shows.
    titles: [/Issue 12/, /Issue 13/],
  },
  {
    name: 'the issue pop-up',
    path: '/issues.html',
    open: (page: Page) => page.getByRole('button', { name: /^#12 / }).click(),
    titles: [/Pull request 42/, /Pull request 43/],
  },
];

for (const { name, path, open, titles } of OPENERS) {
  test(`every pill in the Related band of ${name} opens here (#7205)`, async ({
    page,
  }) => {
    await serve(page);
    await page.goto(path);
    await open(page);
    await expect(popup(page).locator(PILLS)).toHaveCount(titles.length);

    for (let i = 0; i < titles.length; i++) {
      if (i > 0) {
        await page.keyboard.press('Escape');
        await expect(popup(page)).toHaveCount(0);
        await open(page);
        await expect(popup(page).locator(PILLS)).toHaveCount(titles.length);
      }
      const link = popup(page).locator(PILLS).nth(i);
      const href = await link.getAttribute('href');
      const tabs: Page[] = [];
      const onPage = (opened: Page) => tabs.push(opened);
      page.context().on('page', onPage);
      // A reload would drop this: the click must not leave the page.
      await page.evaluate(() => {
        (window as unknown as { stayed: boolean }).stayed = true;
      });
      await link.click();
      await expect(popup(page).locator('.details-title')).toContainText(
        titles[i],
      );
      page.context().off('page', onPage);
      expect(tabs, `pill ${i} (${href}) opened a tab`).toHaveLength(0);
      expect(
        await page.evaluate(
          () => (window as unknown as { stayed?: boolean }).stayed,
        ),
        `pill ${i} (${href}) left the page`,
      ).toBe(true);
    }
  });
}
