import { userEvent } from 'vitest/browser';
import { pullRequestDetailsBody } from '../../../../tests/details-body-helper';
import {
  installFakeStream,
  pushStream,
} from '../../../../tests/fake-stream-helper';
import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  AxeBuilder,
  expect,
  onHarness,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/repo-name-hover.spec.ts (#5931): the real Pull requests
// page is mounted over a stand-in server.

// A repo name cut with an ellipsis carries its whole owner/name as hover text
// on the pull request pages, as a pull request title does.
// https://github.com/alrayyes/forge-dashboard/issues/2627

test.beforeEach(({ page }) => beforeOpening(page));

const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();

const LONG = 'alrayyes/an-unusually-long-repository-name-that-gets-truncated';
// Short enough to fit beside the forge badge in the 168px repo column (#4502).
const SHORT = 'a/dots';

function makePR(number: number, repo: string) {
  return {
    forge: 'github',
    repo,
    number,
    title: `Change ${number}`,
    url: `https://example.com/${number}`,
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
}

const snapshot = (pullRequests: object[]) =>
  board({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github', { repoCount: 2 })],
    pullRequests,
    issues: [],
  });

async function mockDashboard(page: Page, pullRequests: object[]) {
  await onHarness(installFakeStream)(page);
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(pullRequests)),
    }),
  );
}

const none = { count: 0, logins: [] };
const noReactions = {
  thumbsUp: none,
  thumbsDown: none,
};

async function mockDetails(page: Page) {
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: '',
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions: noReactions,
          },
          comments: [],
          commentCount: 0,
          commentsTruncated: false,
          releaseNotes: null,
        }),
      ),
    }),
  );
}

const repoName = (page: Page, n: number) =>
  page.locator('#pr-rows .row', { hasText: `#${n}` }).locator('.repo-name');

for (const [label, width] of [
  ['desktop', 1280],
  ['phone', 360],
] as const) {
  test.describe(`repo names on the pull request page at ${label} width`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockDashboard(page, [makePR(1, LONG), makePR(2, SHORT)]);
    });

    test('a cut repo name carries its full name as hover text', async ({
      page,
    }) => {
      await page.goto('/pull-requests.html');
      await expect(repoName(page, 1)).toBeVisible();
      await expect(repoName(page, 1)).toHaveAttribute('title', LONG);
    });

    test('a name that fits carries none, as a short title does', async ({
      page,
    }) => {
      await page.goto('/pull-requests.html');
      await expect(repoName(page, 2)).toBeVisible();
      await expect(repoName(page, 2)).not.toHaveAttribute('title');
    });

    test('a live update that redraws the rows keeps the hover text', async ({
      page,
    }) => {
      await page.goto('/pull-requests.html');
      await expect(repoName(page, 1)).toHaveAttribute('title', LONG);
      await onHarness(pushStream)(
        page,
        snapshot([makePR(1, LONG), makePR(2, SHORT), makePR(3, LONG)]),
      );
      await expect(repoName(page, 3)).toHaveAttribute('title', LONG);
      await expect(repoName(page, 1)).toHaveAttribute('title', LONG);
      await expect(repoName(page, 2)).not.toHaveAttribute('title');
    });

    test('the cut text is what the pointer hits, and a click on it still opens the dialog', async ({
      page,
    }) => {
      await mockDetails(page);
      await page.goto('/pull-requests.html');
      const span = repoName(page, 1);
      await expect(span).toHaveAttribute('title', LONG);
      const box = await span.boundingBox();
      if (!box) throw new Error('no repo name box');
      const y = box.y + box.height / 2;
      // A native tooltip comes from the element under the pointer and its
      // ancestors, so the stretched-link overlay must not sit on top of it.
      for (const x of [
        box.x + 10,
        box.x + box.width / 2,
        box.x + box.width - 4,
      ]) {
        const hit = await page.evaluate(
          ([px, py]) => {
            const el = document.elementFromPoint(px, py);
            return el?.closest('.repo-name') ? 'text' : (el?.tagName ?? 'none');
          },
          [x, y],
        );
        expect(hit).toBe('text');
      }
      // The row stays clickable all over, the repo name included.
      await page.mouse.click(box.x + box.width / 2, y);
      await expect(
        page.getByRole('dialog', { name: /^Pull request details/ }),
      ).toBeVisible();
    });

    test('dragging across a cut name selects it and opens nothing', async ({
      page,
    }) => {
      await mockDetails(page);
      await page.goto('/pull-requests.html');
      const span = repoName(page, 1);
      await expect(span).toHaveAttribute('title', LONG);
      const box = await span.boundingBox();
      if (!box) throw new Error('no repo name box');
      const y = box.y + box.height / 2;
      await page.mouse.move(box.x + 6, y);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width - 6, y, { steps: 8 });
      await page.mouse.up();
      await expect(
        page.getByRole('dialog', { name: /^Pull request details/ }),
      ).toHaveCount(0);
    });

    test('a modifier held on the click reaches the row title', async ({
      page,
    }) => {
      await mockDetails(page);
      await page.goto('/pull-requests.html');
      const span = repoName(page, 1);
      await expect(span).toHaveAttribute('title', LONG);
      await page.evaluate(() => {
        const w = window as unknown as { __titleClicks: boolean[] };
        w.__titleClicks = [];
        for (const t of document.querySelectorAll('#pr-rows .row .title'))
          t.addEventListener('click', (e) =>
            w.__titleClicks.push((e as MouseEvent).ctrlKey),
          );
      });
      const box = await span.boundingBox();
      if (!box) throw new Error('no repo name box');
      // The harness's mouse holds no keys; Playwright's own click does, at the
      // middle of the name, and fails if anything lies over it there.
      await userEvent.click(await span.one(), { modifiers: ['Control'] });
      const seen = await page.evaluate(
        () => (window as unknown as { __titleClicks: boolean[] }).__titleClicks,
      );
      expect(seen).toEqual([true]);
    });

    test('the accessible name is the text and axe passes', async ({ page }) => {
      await page.goto('/pull-requests.html');
      await expect(repoName(page, 1)).toHaveText(LONG);
      const scan = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(scan.violations).toEqual([]);
    });
  });
}
