import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import {
  branchFields,
  countFields,
  draftFields,
  navCountsFor,
} from './nav-counts-helper';
import { test } from './server-fixture';

// A fenced block in the details pop-up is coloured by its language and stays
// readable in light, dark and forced colours. Why a browser journey: the
// colours come from the real stylesheet's cascade, forced colours is a browser
// emulation, and axe needs the live dialog. The renderer, the palette ratios
// and the copy of the text are unit and component tests.
// https://github.com/alrayyes/forge-dashboard/issues/6841
// Mocks /api/v1/dashboard and /api/v1/pull-requests/details only.

const reactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

const GO = `package main\n\nfunc main() {\n\tprintln("a < b && c ${'and a long tail that scrolls inside its block '.repeat(4)}")\n}`;
const DESCRIPTION = [
  'Before and after:',
  '',
  '```go',
  GO,
  '```',
  '',
  '```diff',
  '-old',
  '+new',
  '```',
  '',
  '```',
  'no language',
  '```',
].join('\n');

const PULLS = [
  {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number: 42,
    title: 'Add structured logging',
    url: 'https://example.com/42',
    author: 'ryankes',
    authorUrl: 'https://example.com/ryankes',
    draft: false,
    ci: 'success',
    checks: {
      passed: 1,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 0,
      unknown: 0,
    },
    labels: [],
    createdAt: new Date(Date.now() - 3_600_000).toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    kind: 'regular',
    authorAvatarUrl: '',
    behind: false,
    navBehind: false,
    navConflict: false,
    editedByOthers: false,
    headSha: 'abc1234',
    baseBranch: 'main',
    headBranch: 'logging',
    crossRepository: false,
    stack: null,
    stackedOn: null,
    stackChildren: [],
    requestedReviewerLogins: [],
    reviewComments: 0,
    conversationComments: 0,
    closesIssues: [],
    refsIssues: [],
    mentionsIssues: [],
    unresolvedThreads: null,
    awaitingWorkflowApproval: false,
    runAwaitingApproval: 'not_waiting',
    checksIncomplete: false,
    reviewRequestedFromMe: false,
    empty: false,
    allowedActions: [],
    status: null,
    readyToMerge: false,
    failingCi: false,
    outOfDate: false,
    greenBehindBase: false,
    needsReview: false,
    autoUpdate: { enabled: false, source: 'repo', unavailable: null },
  },
];

async function openDialog(page: Page, description = DESCRIPTION) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests: PULLS,
        issues: [],
        openIssueCount: 0,
        ...countFields(navCountsFor(PULLS, 0)),
        repos: [],
        hiddenDrafts: 0,
        ...draftFields({ pullRequests: 0, releases: 0, bots: 0 }),
        ...branchFields({
          generatedAt: new Date().toISOString(),
          forges: [],
          branches: [],
        }),
        autoMerged: [],
        queuedActions: [],
        readIntervalSeconds: 60,
        recentlyStarted: false,
        hideDependencyDashboard: false,
        ignoredTitlesSet: false,
        firstRefreshDone: true,
      }),
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: description,
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions,
          },
          comments: [],
          commentCount: 0,
          commentsTruncated: false,
          releaseNotes: null,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await page
    .locator('#pr-rows .row')
    .first()
    .getByRole('button', { name: /^#\d+ / })
    .click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect(dialog).toBeVisible();
  return dialog;
}

const SIZES = [
  { width: 1280, height: 800 },
  { width: 390, height: 844 },
];

const MODES = [
  { name: 'light', media: { colorScheme: 'light' as const } },
  { name: 'dark', media: { colorScheme: 'dark' as const } },
  { name: 'forced colours', media: { forcedColors: 'active' as const } },
];

for (const mode of MODES) {
  for (const size of SIZES) {
    test(`go and diff blocks are coloured, contained and axe is clean (${mode.name}, ${size.width}px)`, async ({
      page,
    }) => {
      await page.emulateMedia(mode.media);
      await page.setViewportSize(size);
      const dialog = await openDialog(page);

      const code = dialog.locator('pre > code.language-go');
      const keyword = code.locator('.tok-keyword').first();
      await expect(keyword).toBeVisible();
      // The palette's colour differs from the block's plain colour, except in
      // forced colours, where the block is plain.
      const [kept, plain] = await Promise.all([
        keyword.evaluate((el) => getComputedStyle(el).color),
        code.evaluate((el) => getComputedStyle(el).color),
      ]);
      if (mode.name === 'forced colours') expect(kept).toBe(plain);
      else expect(kept).not.toBe(plain);
      await expect(code).toHaveText(`${GO}\n`);

      const diff = dialog.locator('pre > code.language-diff');
      await expect(diff.locator('[class^="tok-"]').first()).toBeVisible();
      await expect(diff).toHaveText('-old\n+new\n');

      // The plain block stays plain.
      await expect(
        dialog.locator('pre > code:not([class])').locator('span'),
      ).toHaveCount(0);

      // A long line scrolls inside its block; the pop-up and the page don't.
      await expect
        .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBe(0);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);

      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    });
  }
}
