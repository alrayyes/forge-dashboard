import { expect, type Page, type Route } from '@playwright/test';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// Every link to a tracked issue or pull request inside a pop-up is plain-clicked
// where the pop-up draws it, not where the page puts one: it opens here, not on
// the forge. tracked-links-open-here.spec.ts adds one invented link to each
// page, which cannot see a link a component draws itself.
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
const other = item(13, 'issues', 'Colours are dim');
const nextPull = {
  ...pullRequest,
  ...item(43, 'pull', 'Tidy the colours'),
};

const reactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};
const markdown = (text: string) => ({
  text,
  format: 'markdown',
  truncated: false,
  edited: false,
  reactions,
});
// The same links in the description and in a comment, in the three forms
// markdown gives: a labelled link, a bare address and a pull request. None is
// the item a pop-up opens on (#42, #12), so a click has to change what shows.
const WRITTEN = `See [the colours](${other.url}), ${other.url} and [the fix](${nextPull.url}).`;
// What the pop-up's heading says once it shows each item.
const TITLES: Record<number, RegExp> = {
  13: /Colours are dim/,
  43: /Tidy the colours|Issue #43/,
};
// The notes say it their own way, so a link read from them is the notes' own.
const NOTES = `Notes: [the colours](${other.url}), ${other.url} and [the fix](${nextPull.url}).`;
const FORMS = 3;
const POPUP_TEXTS = 2;
const details = {
  description: markdown(WRITTEN),
  comments: [
    {
      id: 'c1',
      author: {
        login: 'alice',
        avatarUrl: '',
        url: 'https://github.com/alice',
      },
      createdAt: now,
      updatedAt: null,
      edited: false,
      text: WRITTEN,
      format: 'markdown',
      truncated: false,
      reactions,
    },
  ],
  commentCount: 1,
  commentsTruncated: false,
  releaseNotes: null,
};

// A release pull request shows its release notes where the description would be.
async function serve(page: Page, releaseNotes = false) {
  const served = releaseNotes
    ? { ...details, releaseNotes: markdown(NOTES) }
    : details;
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      json: {
        ...fullDashboard([pullRequest, nextPull], [issue, other]),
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
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({ json: pullRequestDetailsBody(served) }),
  );
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({ json: issueDetailsBody(details) }),
  );
}

const popup = (page: Page) => page.locator('dialog.details-dialog[open]');

// Every link in the open pop-up to a tracked item, as its address says.
// A link the page rewrites to its own address still carries the forge's.
// Not the ones that mean to leave (`data-forge-link`).
const TRACKED = [
  `a[href^="${URL_OF}/issues/"]`,
  `a[href^="${URL_OF}/pull/"]`,
  `a[data-ref-url^="${URL_OF}/"]`,
]
  .map((selector) => `${selector}:not([data-forge-link])`)
  .join(', ');

const OPENERS = [
  {
    name: 'the release notes of a pull request pop-up',
    path: '/pull-requests.html',
    releaseNotes: true,
    open: (page: Page) => page.getByRole('button', { name: /^#42 / }).click(),
  },
  {
    name: 'the pull request pop-up',
    path: '/pull-requests.html',
    releaseNotes: false,
    open: (page: Page) => page.getByRole('button', { name: /^#42 / }).click(),
  },
  {
    name: 'the issue pop-up',
    path: '/issues.html',
    releaseNotes: false,
    open: (page: Page) => page.getByRole('button', { name: /^#12 / }).click(),
  },
];

for (const { name, path, releaseNotes, open } of OPENERS) {
  test.describe(`a link to a tracked item in ${name} opens here (#7205)`, () => {
    test('every one of them', async ({ page }) => {
      await serve(page, releaseNotes);
      await page.goto(path);
      await open(page);
      await expect(popup(page)).toBeVisible();
      // The right branch drew the text: notes replace the description.
      await expect(
        popup(page).getByRole('heading', {
          name: releaseNotes ? 'Release notes' : 'Description',
          exact: true,
        }),
      ).toBeVisible();
      if (releaseNotes) await expect(popup(page)).toContainText('Notes: ');
      const count = FORMS * POPUP_TEXTS;
      await expect(popup(page).locator(TRACKED)).toHaveCount(count);

      for (let i = 0; i < count; i++) {
        if (i > 0) {
          await page.keyboard.press('Escape');
          await expect(popup(page)).toHaveCount(0);
          await open(page);
          await expect(popup(page).locator(TRACKED)).toHaveCount(count);
        }
        const link = popup(page).locator(TRACKED).nth(i);
        const href = await link.getAttribute('href');
        const number = href?.match(/(\d+)$/)?.[1];
        const popups: Page[] = [];
        const onPage = (opened: Page) => popups.push(opened);
        page.context().on('page', onPage);
        // A reload would drop this: the click must not leave the page.
        await page.evaluate(() => {
          (window as unknown as { stayed: boolean }).stayed = true;
        });
        await link.click();
        // The pop-up now shows the item clicked, so a tab would have opened by now.
        await expect(popup(page).locator('.details-title')).toContainText(
          TITLES[Number(number)],
        );
        page.context().off('page', onPage);
        expect(popups, `link ${i} (${href}) opened a tab`).toHaveLength(0);
        expect(
          await page.evaluate(
            () => (window as unknown as { stayed?: boolean }).stayed,
          ),
          `link ${i} (${href}) left the page`,
        ).toBe(true);
      }
    });
  });
}
