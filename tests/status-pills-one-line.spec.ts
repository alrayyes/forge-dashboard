import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #6480: a note under the title does not move the status pills off the height
// they have in a row without one. The comment pill sits under the title now
// (#8473), so the line it shared with the check pill is gone. Stopped is the merge-state chip (#6482), which sits in its
// own slot under them, so it is checked for overlap only. Earlier fixes covered
// other cases (#4502, #4517, #4602).
// https://github.com/alrayyes/forge-dashboard/issues/6480

type MockPR = Record<string, unknown>;

const TOLERANCE = 2;

const makePR = (number: number, overrides: MockPR = {}): MockPR => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title: `feat(api): pull request ${number}`,
  url: `https://example.com/${number}`,
  author: 'claude',
  draft: false,
  ci: 'failure',
  checks: { passed: 8, running: 0, waiting: 0, failed: 3 },
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  allowedActions: [{ action: 'merge' }, { action: 'close' }],
  ...overrides,
});

const STOPPED = {
  autoMergeEnabled: true,
  autoMerge: {
    state: 'stopped',
    code: 'merge_refused',
    message: 'Auto-merge stopped: the forge refused the merge.',
  },
  reviewComments: 3,
  unresolvedThreads: 1,
  allowedActions: [
    { action: 'merge' },
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
};

// A row with all three pills, and one with a note under its title.
// The note test leaves the comment pill off both: it is a line under the title
// of its own, and the test is about the note's.
const QUIET = { ...STOPPED, reviewComments: 0, unresolvedThreads: 0 };
const ALL_THREE = makePR(1, STOPPED);
const WITH_NOTE = makePR(2, {
  ...STOPPED,
  mergeStatus: 'blocked',
  status: {
    code: 'ci_failing',
    message: 'CI is failing',
    next: 'Fix the failing check',
  },
});
const PLAIN = makePR(3, STOPPED);

async function open(page: Page, width: number, prs: MockPR[]) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(prs as never[])),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(prs.length);
}

interface Box {
  top: number;
  bottom: number;
  height: number;
}

async function pills(page: Page, index: number) {
  return page
    .locator('#pr-rows > .row')
    .nth(index)
    .evaluate((r) => {
      const get = (s: string) => {
        const b = r.querySelector(s)?.getBoundingClientRect();
        return b && b.height > 0
          ? { top: b.top, bottom: b.bottom, height: b.height }
          : null;
      };
      const rowBox = r.getBoundingClientRect();
      return {
        ci: get('.ci-pill'),
        stopped: get('.merge-pill.stopped'),
        review: get('.review-pill'),
        rowTop: rowBox.top,
        rowHeight: rowBox.height,
      };
    });
}

const mid = (b: Box) => (b.top + b.bottom) / 2;

for (const width of [390, 768, 1280]) {
  test.describe(`at ${width}px`, () => {
    test('a note under the title leaves the pills at the height they have without one', async ({
      page,
    }) => {
      await open(page, width, [
        makePR(2, { ...WITH_NOTE, reviewComments: 0, unresolvedThreads: 0 }),
        makePR(3, QUIET),
      ]);
      const note = await pills(page, 0);
      const plain = await pills(page, 1);
      if (!note.ci || !plain.ci) throw new Error('no CI pill');
      // Where the status pill sits in its row, measured from the row's top.
      const fromTop = (p: typeof note, b: Box) => mid(b) - p.rowTop;
      if (width > 760) {
        // Wide rows centre the pill on the first line of the title.
        expect(
          Math.abs(fromTop(note, note.ci) - fromTop(plain, plain.ci)),
        ).toBeLessThanOrEqual(TOLERANCE + 12);
      }
      expect(note.ci.height).toBeCloseTo(plain.ci.height, 0);
    });

    test('no pill overlaps another, and axe reports nothing', async ({
      page,
    }) => {
      await open(page, width, [ALL_THREE, WITH_NOTE, PLAIN]);
      for (const i of [0, 1, 2]) {
        const p = await pills(page, i);
        const boxes = [p.ci, p.stopped, p.review].filter(
          (b): b is Box => b !== null,
        );
        const xs = await page
          .locator('#pr-rows > .row')
          .nth(i)
          .evaluate((r) =>
            ['.ci-pill', '.merge-pill', '.review-pill']
              .map((s) => r.querySelector(s)?.getBoundingClientRect())
              .filter((b): b is DOMRect => !!b && b.height > 0)
              .map((b) => [b.left, b.right, b.top, b.bottom]),
          );
        for (let a = 0; a < xs.length; a++)
          for (let b = a + 1; b < xs.length; b++) {
            const [l1, r1, t1, b1] = xs[a];
            const [l2, r2, t2, b2] = xs[b];
            const overlap =
              Math.min(r1, r2) - Math.max(l1, l2) > 1 &&
              Math.min(b1, b2) - Math.max(t1, t2) > 1;
            expect(overlap, `row ${i} pills ${a} and ${b} overlap`).toBe(false);
          }
        expect(boxes.length).toBeGreaterThan(0);
      }
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    });
  });
}
