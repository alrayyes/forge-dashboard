import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A kept details answer marked `current: true` is the whole open: the dialog
// paints it and makes no live details read. Without the mark, or with it
// false, the live read follows. Mocks /api/v1/dashboard and the details
// endpoints only.

const NOW = new Date();
const ago = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();
const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const body = (text: string) => ({
  text,
  format: 'markdown',
  truncated: false,
  edited: false,
  reactions: noReactions,
});

const pr = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 42,
  title: 'Add structured logging',
  url: 'https://example.com/42',
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
};
const issue = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 7,
  title: 'Logging is noisy',
  url: 'https://example.com/7',
  author: 'ryankes',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  authorAvatarUrl: '',
  authorUrl: '',
  housekeeping: false,
  linkedPullRequests: [],
  mentionedByPullRequests: [],
  referencedByPullRequests: [],
  shippedIn: [],
};

const shared = (text: string) => ({
  description: body(text),
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  readAt: ago(1),
});
const answers = {
  pr: (text: string, over: object = {}) =>
    pullRequestDetailsBody({
      ...shared(text),
      releaseNotes: null,
      ...over,
    }),
  issue: (text: string, over: object = {}) =>
    issueDetailsBody({ ...shared(text), ...over }),
};

type Subject = 'pr' | 'issue';
const route = { pr: 'pull-requests', issue: 'issues' } as const;

async function mock(page: Page, subject: Subject, kept: object) {
  const live: string[] = [];
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  await page.route('**/api/v1/dashboard*', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          ...fullDashboard([pr]),
          issues: [issue],
          openIssueCount: 1,
        }),
      ),
    }),
  );
  await page.route(`**/api/v1/${route[subject]}/details*`, (r) => {
    const cached = r.request().url().includes('cached=true');
    if (!cached) live.push(r.request().url());
    return r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        cached ? kept : answers[subject]('The live description.'),
      ),
    });
  });
  return live;
}

const axe = async (page: Page) =>
  (
    await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
  ).violations;

for (const subject of ['pr', 'issue'] as const) {
  const dialog = (page: Page) =>
    page.getByRole('dialog', {
      name: subject === 'pr' ? /^Pull request details/ : /^Issue details/,
    });
  const open = async (page: Page) => {
    await page.goto(subject === 'pr' ? '/pull-requests.html' : '/issues.html');
    await page
      .locator(subject === 'pr' ? '#pr-rows .row' : '#issue-rows .row')
      .first()
      .getByRole('button', { name: /^#\d+ / })
      .click();
  };

  test.describe(`kept ${subject} details`, () => {
    test('a current kept answer is painted and no live read goes out', async ({
      page,
    }) => {
      const live = await mock(
        page,
        subject,
        answers[subject]('The kept description.', { current: true }),
      );
      await open(page);

      await expect(dialog(page)).toContainText('The kept description.');
      await expect(page.getByTestId('details-kept')).toHaveCount(0);
      await page.waitForTimeout(500);
      expect(live).toEqual([]);
      expect(await axe(page)).toEqual([]);
    });

    for (const flag of [{}, { current: false }]) {
      test(`a kept answer with ${JSON.stringify(flag)} is read live behind`, async ({
        page,
      }) => {
        const live = await mock(
          page,
          subject,
          answers[subject]('The kept description.', flag),
        );
        await open(page);

        await expect(dialog(page)).toContainText('The live description.');
        expect(live.length).toBe(1);
        expect(await axe(page)).toEqual([]);
      });
    }
  });
}
