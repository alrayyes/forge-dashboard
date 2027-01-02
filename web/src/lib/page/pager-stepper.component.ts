// #3450: on a phone the pager is Previous, "Page N of M" and Next instead of a
// row of page numbers, and a polite live region announces the new page. The
// shared .pagination-* markup is on the pull request and issue boards and on
// Webhooks. Wide screens keep the row of numbers.
// https://github.com/alrayyes/forge-dashboard/issues/3450
//
// Moved whole from tests/pager-stepper.spec.ts (#5931): the boards only read
// what a stand-in server answers. The real Dashboard is mounted with the app's
// styles. The harness gives the test bodies the part of Playwright's API they
// were written in.

import { vi } from 'vitest';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import {
  issueDetailsBody,
  pullRequestDetailsBody,
} from '../../../../tests/details-body-helper';
import { fullIssue } from '../../../../tests/full-rows-helper';
import capabilities from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// The stream never connects, as when the spec aborted it.
class QuietStream {
  readyState = 0;
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

test.beforeEach(async () => {
  vi.stubGlobal('EventSource', QuietStream);
});

const now = new Date().toISOString();

const prs = Array.from({ length: 60 }, (_, i) => ({
  forge: 'forgejo',
  repo: 'alrayyes/dotfiles',
  number: i + 1,
  title: `Pull request ${i + 1}`,
  url: `https://example.com/pulls/${i + 1}`,
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: now,
  updatedAt: now,
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  allowedActions: [],
}));

const issues = Array.from({ length: 60 }, (_, i) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: i + 1,
  title: `Issue ${i + 1}`,
  url: `https://example.com/issues/${i + 1}`,
  author: 'alrayyes',
  labels: [],
  createdAt: now,
  updatedAt: now,
})).map(fullIssue);

const repos = Array.from({ length: 60 }, (_, i) => ({
  forge: 'github',
  fullName: `alrayyes/repo-${String(i).padStart(2, '0')}`,
  url: 'https://github.com/alrayyes',
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
}));

// `forge-health-helper` imports Playwright, so the entry is built here.
const forge = {
  forge: 'forgejo',
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges.forgejo },
};

// A row under a resting pointer reads its details after a short dwell, so the
// boards need an answer for them even where no test opens a dialog.
const details = pullRequestDetailsBody({
  description: {
    text: 'Body.',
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

async function mock(page: Page) {
  for (const [endpoint, body] of [
    ['pull-requests', details],
    ['issues', issueDetailsBody(details)],
  ] as const)
    await page.route(`**/api/v1/${endpoint}/details*`, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(body),
      }),
    );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          ...fullDashboard(prs),
          forges: [forge],
          issues,
          repos,
          openIssueCount: issues.length,
        }),
      ),
    }),
  );
}

const boards = [
  {
    name: 'pull requests',
    path: '/pull-requests.html',
    id: 'pr-pagination',
    rows: 'pr-rows',
  },
  {
    name: 'issues',
    path: '/issues.html',
    id: 'issue-pagination',
    rows: 'issue-rows',
  },
];

for (const b of boards) {
  const root = `#${b.id}`;

  test.describe(`${b.name} pager stepper (#3450)`, () => {
    for (const scheme of ['light', 'dark'] as const) {
      test(`390px shows Previous, Page N of M and Next (${scheme})`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width: 390, height: 800 });
        await mock(page);
        await page.goto(b.path);

        const status = page.locator(`${root} .pagination-status`);
        await expect(status).toBeVisible();
        await expect(status).toHaveText('Page 1 of 3');
        await expect(
          page.locator(`${root} .pagination-page`).first(),
        ).toBeHidden();
        await expect(
          page
            .locator(`${root} .pagination-nav`)
            .filter({ hasText: 'Previous' }),
        ).toBeVisible();

        const buttons = page.locator(`${root} .pagination-nav`).all();
        expect(buttons.length).toBe(2);
        for (const btn of buttons) {
          expect(btn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
        }

        await page
          .locator(`${root} .pagination-nav`)
          .filter({ hasText: 'Next' })
          .click();
        await expect(status).toHaveText('Page 2 of 3');

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }

    for (const width of [360, 320]) {
      test(`${width}px does not scroll sideways`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await mock(page);
        await page.goto(b.path);
        await expect(page.locator(`${root} .pagination-status`)).toBeVisible();
        const [scroll, client] = await page.evaluate(() => [
          document.documentElement.scrollWidth,
          document.documentElement.clientWidth,
        ]);
        expect(scroll).toBeLessThanOrEqual(client);
      });
    }

    test('paging announces the new page once and leaves focus alone', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 800 });
      await mock(page);
      await page.goto(b.path);

      const live = page.locator(`${root} [role="status"][aria-live="polite"]`);
      await expect(live).toHaveCount(1);
      await expect(live).toHaveText('');

      // Record every text the region takes, to prove it speaks once per move.
      await live.evaluate((el) => {
        const w = window as unknown as { __said: string[] };
        w.__said = [];
        new MutationObserver(() => {
          if (el.textContent) w.__said.push(el.textContent);
        }).observe(el, { childList: true, characterData: true, subtree: true });
      });

      const next = page
        .locator(`${root} .pagination-nav`)
        .filter({ hasText: 'Next' });
      await next.focus();
      await page.keyboard.press('Enter');
      await expect(live).toHaveText('Page 2 of 3');
      await expect(
        page.locator(`${root} .pagination-nav`).filter({ hasText: 'Next' }),
      ).toBeFocused();
      expect(
        await page.evaluate(
          () => (window as unknown as { __said: string[] }).__said,
        ),
      ).toEqual(['Page 2 of 3']);
    });

    // One test loops both themes: the stepper is the same code in each.
    test('first and last page disable the end button and pass axe (light and dark)', async ({
      page,
    }) => {
      for (const scheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width: 390, height: 800 });
        await mock(page);
        await page.goto(b.path);

        const status = page.locator(`${root} .pagination-status`);
        const prev = page
          .locator(`${root} .pagination-nav`)
          .filter({ hasText: 'Previous' });
        const next = page
          .locator(`${root} .pagination-nav`)
          .filter({ hasText: 'Next' });
        const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

        await expect(status).toHaveText('Page 1 of 3');
        await expect(prev).toBeDisabled();
        await expect(next).toBeEnabled();
        const first = await new AxeBuilder({ page }).withTags(tags).analyze();
        expect(first.violations, `first page, ${scheme}`).toEqual([]);

        await next.click();
        await expect(status).toHaveText('Page 2 of 3');
        await next.click();
        await expect(status).toHaveText('Page 3 of 3');
        await expect(next).toBeDisabled();
        await expect(prev).toBeEnabled();
        const last = await new AxeBuilder({ page }).withTags(tags).analyze();
        expect(last.violations, `last page, ${scheme}`).toEqual([]);

        // The last page is shorter, so a row can slide under the resting
        // pointer and read its details early. Do that here on purpose.
        const read = page.waitForResponse('**/details*');
        await page.locator(`#${b.rows} .title`).first().hover();
        await read;
      }
    });

    test('761px keeps the row of page numbers', async ({ page }) => {
      await page.setViewportSize({ width: 761, height: 800 });
      await mock(page);
      await page.goto(b.path);
      await expect(page.locator(`${root} .pagination-page`)).toHaveCount(3);
      await expect(
        page.locator(`${root} .pagination-page`).first(),
      ).toBeVisible();
      await expect(page.locator(`${root} .pagination-status`)).toBeHidden();
    });
  });
}

// #3569: only a person's page move speaks. A filter or a page size change
// re-renders the pager without touching the live region.
test('pull requests pager stays quiet on a filter or size change (#3569)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await mock(page);
  await page.goto('/pull-requests.html');

  const root = '#pr-pagination';
  const live = page.locator(`${root} [role="status"][aria-live="polite"]`);
  const status = page.locator(`${root} .pagination-status`);

  await page
    .locator(`${root} .pagination-nav`)
    .filter({ hasText: 'Next' })
    .click();
  await expect(live).toHaveText('Page 2 of 3');

  await live.evaluate((el) => {
    const w = window as unknown as { __said: number };
    w.__said = 0;
    new MutationObserver(() => {
      w.__said += 1;
    }).observe(el, { childList: true, characterData: true, subtree: true });
  });

  await page.selectOption('#pr-page-size', '10');
  await expect(status).toHaveText(/of 6$/);
  await page.locator('#title-filter').fill('Pull request 1');
  await expect(status).toHaveText(/of 2$/);

  await expect(live).toHaveText('Page 2 of 3');
  expect(
    await page.evaluate(() => (window as unknown as { __said: number }).__said),
  ).toBe(0);
});
