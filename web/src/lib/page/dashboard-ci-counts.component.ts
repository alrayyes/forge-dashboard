import {
  AxeBuilder,
  expect,
  type Locator,
  onHarness,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import * as checksFeed from '../../../../tests/checks-feed-helper';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import { beforeOpening, board, forgeHealth } from './moved-spec-server';

// A row says what its checks did without a hover (#6158): a glyph and a number
// per state, beside the CI pill. What only a whole page proves is where they
// sit: under the pill without making the row taller, beside it on a phone, over
// nothing. Order, words and colours are the component's own tests
// (ui/ci-tally). The real Dashboard and Main branches pages are mounted with
// the app's styles over a stand-in server. Moved from tests/ci-counts.spec.ts
// (#5931).

const serveChecks = onHarness(checksFeed.serveChecks);

test.beforeEach(async ({ page }) => {
  await beforeOpening(page);
  await page.route('**/api/v1/forge-notifications*', (route: Route) =>
    route.fulfill({ json: { forgejo: 'off', notifications: [] } }),
  );
});

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

function pr(number: number, title: string, ci: string, checks: object) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.test/alrayyes/app/pull/${number}`,
    author: 'ryankes',
    draft: false,
    ci,
    checks,
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    kind: 'regular',
  };
}

const PRS = [
  pr(1, 'zz Failing', 'failure', {
    passed: 10,
    running: 3,
    waiting: 28,
    failed: 3,
  }),
  pr(2, 'zz Failed', 'failure', {
    passed: 43,
    running: 0,
    waiting: 0,
    failed: 1,
  }),
  pr(3, 'zz Passed', 'success', {
    passed: 44,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
];

async function open(
  page: Page,
  prs: object[] = PRS,
  path = '/pull-requests.html',
  rows = '#pr-rows > .row',
) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(board({ pullRequests: prs })),
    }),
  );
  await page.goto(path);
  await expect(page.locator(rows)).toHaveCount(prs.length);
}

const row = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: `zz ${title}` });

// Chips and buttons drawn past the edge of their card.
const offCard = (page: Page) =>
  page.locator('#pr-rows .row').evaluateAll((rows) =>
    rows.flatMap((row) => {
      const edge = row.getBoundingClientRect().right;

      return [
        ...row.querySelectorAll<HTMLElement>(
          '.merge-pill, .merge-state, .ci-pill, .ci-tally, button',
        ),
      ]
        .filter((el) => el.checkVisibility({ visibilityProperty: true }))
        .filter((el) => el.getBoundingClientRect().right > edge + 0.5)
        .map((el) => `${el.className} ${el.textContent?.trim()}`);
    }),
  );

async function scan(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations).toEqual([]);
}

async function expectNoSideScroll(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

// How much the counts add to each row's height.
const rowGrowth = (page: Page, rows: string) =>
  page.locator(rows).evaluateAll((all) =>
    all.map((el) => {
      const counts = el.querySelector<HTMLElement>('.ci-tally');
      if (!counts) return 0;
      const drawn = el.getBoundingClientRect().height;
      counts.style.display = 'none';
      const bare = el.getBoundingClientRect().height;
      counts.style.display = '';

      return Math.round(drawn - bare);
    }),
  );

// Every visible element of the row the counts touch, the pill among them.
const overlapped = (counts: Locator) =>
  counts.evaluate((el) => {
    const row = el.closest('.row, .mb-row');
    if (!row) return ['no row'];
    const mine = el.querySelector('.ci-tally-marks')?.getBoundingClientRect();
    if (!mine?.width) return ['no counts drawn'];

    return [...row.querySelectorAll<HTMLElement>('*')]
      .filter((other) => !el.contains(other) && !other.contains(el))
      .filter((other) =>
        other.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        }),
      )
      .filter((other) => !other.matches('.stretched, .sr-only'))
      .filter(
        (other) =>
          other.matches('button, a') ||
          (other.children.length === 0 && other.textContent?.trim() !== ''),
      )
      .filter((other) => {
        const r = other.getBoundingClientRect();

        return (
          r.width > 1 &&
          r.left < mine.right - 1 &&
          r.right > mine.left + 1 &&
          r.top < mine.bottom - 1 &&
          r.bottom > mine.top + 1
        );
      })
      .map((other) => `${other.tagName}.${other.getAttribute('class')}`);
  });

// Rows with something under or beside the CI slot: a status block, a wait and
// the chips, which the counts must not be drawn over.
const BUSY = [
  {
    ...PRS[0],
    number: 4,
    title: 'zz Behind',
    behind: true,
    allowedActions: [
      { action: 'merge' },
      { action: 'update_branch' },
      { action: 'close' },
    ],
  },
  {
    ...PRS[0],
    number: 5,
    title: 'zz Conflict',
    status: {
      code: 'conflict',
      message: 'Conflict not confirmed',
      next: "The forge hasn't confirmed it. Update the branch to find out",
      tone: 'warning',
    },
  },
  {
    ...PRS[0],
    number: 6,
    title: 'zz Armed',
    autoMerge: {
      state: 'waiting',
      code: 'not_mergeable',
      message: 'Waiting for a required review before this can merge',
    },
  },
].map((p) => ({ ...p, url: `https://example.test/pull/${p.number}` }));

test.describe('check counts on a list', () => {
  test('a row reads its counts, hovering opens nothing and the pill opens the pipeline', async ({
    page,
  }) => {
    await serveChecks(page, () => []);
    await open(page);
    const failing = row(page, 'Failing');

    await expect(failing.locator('.ci-tally-item')).toHaveText([
      '3',
      '3',
      '28',
      '10',
    ]);
    await expect(failing.locator('.ci-tally .sr-only')).toHaveText(
      'Checks: 3 failed, 3 running, 28 waiting, 10 passed',
    );

    // Drawn as outlines, as in the pipeline panel, not as solid discs.
    await expect(failing.locator('.ci-tally .check-glyph').first()).toHaveCSS(
      'fill',
      'none',
    );

    await failing.locator('button.ci-pill').hover();
    await expect(page.locator('.ci-tip')).toHaveCount(0);

    await failing.locator('button.ci-pill').click();
    await expect(page.locator('#pipeline-dialog')).toBeVisible();
  });

  // Only the assembled row has the stretched link over its title, which the
  // counts must sit above (#8351).
  for (const width of [1280, 390]) {
    test(`at ${width}px a click on the counts opens the pipeline, not the details`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await serveChecks(page, () => []);
      await open(page);
      const counts = row(page, 'Failing').locator('.ci-tally');
      const box = await counts.boundingBox();

      if (width <= 760) expect(box?.height).toBeGreaterThanOrEqual(44);
      await counts.click();
      await expect(page.locator('#pipeline-dialog')).toBeVisible();
      await expect(page.locator('dialog.details-dialog')).toBeHidden();
      await scan(page);
    });
  }

  for (const width of [1280, 1000, 768]) {
    test(`at ${width}px the counts sit under the pill and no row is taller`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      const failing = row(page, 'Failing');
      const pill = await failing.locator('button.ci-pill').boundingBox();
      const counts = await failing.locator('.ci-tally-marks').boundingBox();

      expect(counts?.y).toBeGreaterThanOrEqual(
        (pill?.y ?? 0) + (pill?.height ?? 0) - 1,
      );
      expect(await rowGrowth(page, '#pr-rows > .row')).toEqual([0, 0, 0]);
      expect(await overlapped(failing.locator('.ci-tally'))).toEqual([]);
      await expectNoSideScroll(page);
      await scan(page);
    });

    // Counts hung flush on the pill's edge read as part of its border
    // (#7676): a gap, and centred under the pill, for one count to four.
    test(`at ${width}px the counts hang 4px under the pill, centred on it`, async ({
      page,
    }) => {
      if (width < 768) return;
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      for (const name of ['Failing', 'Failed', 'Passed']) {
        const one = row(page, name);
        const pill = await one.locator('button.ci-pill').boundingBox();
        const counts = await one.locator('.ci-tally').boundingBox();
        if (!pill || !counts) throw new Error(`${name}: nothing drawn`);

        expect(counts.y - (pill.y + pill.height), name).toBeGreaterThanOrEqual(
          4,
        );
        expect(
          Math.abs(counts.x + counts.width / 2 - (pill.x + pill.width / 2)),
          name,
        ).toBeLessThanOrEqual(1);
      }
    });

    test(`at ${width}px the counts under the pill pass axe in the dark theme`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      await scan(page);
    });

    test(`at ${width}px the counts overlap nothing on rows with more to say`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, BUSY);

      const tallies = page.locator('#pr-rows .ci-tally');
      await expect(tallies).toHaveCount(BUSY.length);
      for (let i = 0; i < BUSY.length; i++)
        expect(await overlapped(tallies.nth(i))).toEqual([]);
      await expectNoSideScroll(page);
    });
  }

  for (const width of [390, 320]) {
    test(`at ${width}px the counts sit beside the pill and overlap nothing`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await open(page);
      const failing = row(page, 'Failing');
      const pill = await failing.locator('button.ci-pill').boundingBox();
      const counts = await failing.locator('.ci-tally-marks').boundingBox();

      expect(counts?.x).toBeGreaterThanOrEqual(
        (pill?.x ?? 0) + (pill?.width ?? 0),
      );
      expect(await overlapped(failing.locator('.ci-tally'))).toEqual([]);
      await expectNoSideScroll(page);
      await scan(page);
    });
  }

  for (const width of [390, 320]) {
    test(`at ${width}px rows with more to say keep everything on the card`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page, BUSY);

      const tallies = page.locator('#pr-rows .ci-tally');
      await expect(tallies).toHaveCount(BUSY.length);
      for (let i = 0; i < BUSY.length; i++)
        expect(await overlapped(tallies.nth(i))).toEqual([]);
      expect(await offCard(page)).toEqual([]);
    });
  }
});

const BRANCH = {
  forge: 'github',
  fullName: 'acme/repo-0',
  url: 'https://github.com/acme/repo-0',
  branch: 'main',
  status: 'failed',
  commit: null,
  failingJobs: [],
  queuedOnly: false,
  finishedAt: null,
  durationSeconds: null,
  runUrl: '',
  checks: {
    passed: 10,
    skipped: 2,
    running: 3,
    waiting: 28,
    failed: 3,
    unknown: 0,
  },
  latestRelease: null,
  staleSince: null,
};

test.describe('check counts on Main branches', () => {
  for (const width of [1280, 768, 390]) {
    test(`at ${width}px the counts overlap nothing`, async ({ page }) => {
      const branches = mainBranchesBody({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        branches: [BRANCH],
      });
      await page.setViewportSize({ width, height: 900 });
      await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
      await page.route('**/api/v1/dashboard*', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(board({ pullRequests: [] })),
        }),
      );
      await page.route('**/api/v1/main-branches', (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(branches),
        }),
      );
      await page.goto('/');
      const counts = page.locator('.mb-row .ci-tally');

      await expect(counts.locator('.ci-tally-item')).toHaveText([
        '3',
        '3',
        '28',
        '8',
        '2',
      ]);
      expect(await overlapped(counts)).toEqual([]);
      if (width > 760) expect(await rowGrowth(page, '.mb-row')).toEqual([0]);
      await expectNoSideScroll(page);
      await scan(page);
    });
  }
});
