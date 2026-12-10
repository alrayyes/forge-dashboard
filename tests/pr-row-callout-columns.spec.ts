import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// A pull request row with a callout under its title (a merge conflict, or
// "Behind the base branch") and a long repository name keeps the columns of
// the rows around it: repo, title, check pill and actions start at the same x,
// the repo is cut with an ellipsis in every row, and equal titles wrap at the
// same word.
// https://github.com/alrayyes/forge-dashboard/issues/6707

const TITLE =
  'fix(web): keep the pull request list columns aligned when a row carries a callout under its title';
const MERGE = {
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
};

function pr(number: number, repo: string, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo,
    number,
    title: TITLE,
    url: `https://example.com/pull/${number}`,
    author: 'demo-user',
    draft: false,
    ci: 'success',
    checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
    labels: [],
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    reviewComments: 2,
    unresolvedThreads: 1,
    ...MERGE,
    ...over,
  };
}

const BEHIND = { code: 'behind', message: 'Behind the base branch' };
const CONFLICT = {
  code: 'conflict',
  message: 'Merge conflict',
  next: 'Resolve it on the forge to unlock Merge',
};
const LONG_REPO = 'alrayyes/forge-dashboard-with-an-unreasonably-long-name';
const ROWS = [
  pr(1, 'alrayyes/forge-dashboard'),
  pr(2, LONG_REPO),
  pr(3, LONG_REPO, {
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
    status: CONFLICT,
    readyToMerge: false,
    allowedActions: [
      { action: 'merge', blocked: CONFLICT },
      { action: 'close' },
    ],
  }),
  pr(4, LONG_REPO, {
    behind: true,
    mergeStatus: 'blocked',
    status: BEHIND,
    outOfDate: true,
    readyToMerge: false,
    allowedActions: [{ action: 'merge', blocked: BEHIND }, { action: 'close' }],
  }),
  pr(5, 'alrayyes/forge-dashboard'),
];

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 1200 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(ROWS)),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(ROWS.length);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
  });
}

function measure(page: Page) {
  return page.locator('#pr-rows > .row').evaluateAll((rows) =>
    rows.map((r) => {
      const left = (selector: string) => {
        const e = r.querySelector(selector);
        const box = e?.getBoundingClientRect();
        return box && box.width > 0 ? Math.round(box.left * 10) / 10 : null;
      };
      const title = r.querySelector('.title-text') as HTMLElement;
      // The word each line of the title starts with.
      const range = document.createRange();
      const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
      const node = walker.nextNode() as Text;
      const starts: string[] = [];
      let top = -1;
      let word = '';
      for (let i = 0; i < node.length; i++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const rect = range.getBoundingClientRect();
        if (rect.top > top + 2) {
          if (top >= 0) starts.push(word.trim());
          top = rect.top;
          word = '';
        }
        word += node.data[i];
      }
      starts.push(word.trim());
      const repo = r.querySelector('.repo') as HTMLElement;
      const name = (r.querySelector('.repo-name') ?? repo) as HTMLElement;
      return {
        repo: left('.repo'),
        title: left('.title-cell'),
        ci: left('.ci-pill'),
        actions: left('.row-action-bar'),
        lines: starts
          .map((s) => s.replace(/^#\d+\s*/, '').slice(0, 12))
          .join(' | '),
        truncated: name.scrollWidth > name.clientWidth,
        callout: /Merge conflict|Behind the base branch/.test(
          r.textContent ?? '',
        ),
      };
    }),
  );
}

for (const width of [1280, 768, 390]) {
  test(`the columns of a row with a callout match the others at ${width}px`, async ({
    page,
  }) => {
    await open(page, width);
    const rows = await measure(page);
    expect(rows.filter((r) => r.callout).length).toBeGreaterThan(1);
    // Sideways overflow and axe, at every width.
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      ),
    ).toBe(false);
    const axe = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(axe.violations).toEqual([]);
    if (width < 1280) return;
    const first = rows[0];
    for (const r of rows) {
      for (const cell of ['repo', 'title', 'ci', 'actions'] as const) {
        const a = r[cell];
        const b = first[cell];
        // A row whose Merge is held back has no action to place.
        if (cell === 'actions' && a === null) continue;
        expect(a, cell).not.toBeNull();
        expect(
          Math.abs((a ?? 0) - (b ?? 0)),
          `${cell}: ${a} vs ${b}`,
        ).toBeLessThanOrEqual(1);
      }
      // Equal titles wrap at the same word whether or not a callout sits below.
      expect(r.lines).toBe(first.lines);
    }
    // A long repository is cut in every row that has one.
    for (const r of rows.slice(1, 4)) expect(r.truncated).toBe(true);
  });
}
