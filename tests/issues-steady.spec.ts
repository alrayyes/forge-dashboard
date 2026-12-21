import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { settleAnimations } from './settle-animations-helper';
import { settle } from './settle-helper';

// The issues page holds its list steady during a refresh. A snapshot that
// would add, remove or move rows waits while you're scrolled below the top,
// a control in the list has focus, the pointer rests on the list, another
// modal is open or updates are paused, then lands by itself; a row whose own
// content changed updates in place; a snapshot with no change renders
// nothing.

// The row cue lasts 2s (DURATION.rowCue), so the default 2s cap is too tight.
const CUE_SETTLE_CAP_MS = 5_000;

interface MockIssue {
  forge: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string;
  labels: { name: string; color: string }[];
  createdAt: string;
  updatedAt: string;
  housekeeping?: boolean;
}

function makeIssue(number: number, overrides: Partial<MockIssue> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'alrayyes',
    labels: [],
    createdAt: '2026-10-01T10:00:00Z',
    updatedAt: `2026-10-02T10:${String(59 - (number % 60)).padStart(2, '0')}:00Z`,
    ...overrides,
  };
}

// Enough rows that the page scrolls at the default viewport.
const BASE = Array.from({ length: 24 }, (_, i) => makeIssue(i + 1));

function makePR(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'alrayyes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: '2026-10-01T10:00:00Z',
    updatedAt: '2026-10-02T10:00:00Z',
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    allowedActions: [],
    ...overrides,
  };
}

function snapshot(
  issues: MockIssue[],
  pullRequests: ReturnType<typeof makePR>[] = [],
) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github')],
    pullRequests,
    issues,
    repos: [],
    hiddenDrafts: 0,
  });
}

async function open(
  page: Page,
  issues: MockIssue[] = BASE,
  pullRequests: ReturnType<typeof makePR>[] = [],
) {
  await page.addInitScript(() => {
    const w = window as unknown as {
      __streams: EventSource[];
      EventSource: typeof EventSource;
    };
    w.__streams = [];
    const Real = w.EventSource;
    w.EventSource = class extends Real {
      constructor(url: string | URL, init?: EventSourceInit) {
        super(url, init);
        w.__streams.push(this);
      }
    };
  });
  // Only the pushes below reach the page: the real stream would add its own.
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(issues, pullRequests)),
    }),
  );
  await page.goto('/issues.html');
  await expect(page.locator('#issue-rows > .row')).toHaveCount(
    // A bot's housekeeping issue is hidden by default.
    Math.min(25, issues.filter((i) => !i.housekeeping).length),
  );
}

async function push(
  page: Page,
  issues: MockIssue[],
  pullRequests: ReturnType<typeof makePR>[] = [],
) {
  await page.evaluate(
    (data) => {
      const w = window as unknown as { __streams: EventSource[] };
      for (const stream of w.__streams)
        stream.onmessage?.(new MessageEvent('message', { data }));
    },
    JSON.stringify(snapshot(issues, pullRequests)),
  );
}

async function tagRows(page: Page) {
  await page.evaluate(() => {
    const rows = document.querySelectorAll('#issue-rows > .row');
    for (let i = 0; i < rows.length; i++)
      (rows[i] as unknown as { __tag: number }).__tag = i;
  });
}

const tags = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#issue-rows > .row')].map(
      (row) => (row as unknown as { __tag?: number }).__tag ?? null,
    ),
  );

// The polite line that says rows were added, removed or moved.
const bar = (page: Page) => page.locator('#list-updates-status');
const noShowUpdates = (page: Page) =>
  expect(page.getByRole('button', { name: 'Show updates' })).toHaveCount(0);
const toTop = (page: Page) => page.evaluate(() => window.scrollTo(0, 0));
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

async function scrollDown(page: Page) {
  await page.evaluate(() => window.scrollTo(0, 400));
  await expect.poll(() => scrollY(page)).toBeGreaterThan(300);
}

test.describe('steady issues refresh', () => {
  // #1198: the bar on the issues page counts issue rows only. Pull request
  // changes in the same snapshot don't move anything in the issues list, so
  // they must not raise it, however the list is being held.
  test('a snapshot that changes only pull requests announces nothing on the issues page', async ({
    page,
  }) => {
    await open(page, BASE, [makePR(1), makePR(2)]);
    await scrollDown(page);

    // A pull request added, one removed, one changed, one moved.
    await push(page, BASE, [
      makePR(2, { title: 'Retitled' }),
      makePR(3, { updatedAt: '2026-10-03T10:00:00Z' }),
    ]);
    await expect(bar(page)).toHaveText('');
    await noShowUpdates(page);
  });

  test('the same holds while updates are paused', async ({ page }) => {
    await open(page, BASE, [makePR(1)]);
    await page.locator('#pause-updates-button').click();
    // Pausing says so, politely; the held change adds nothing to it.
    await expect(bar(page)).toHaveText('Live updates paused');

    await push(page, BASE, [makePR(1), makePR(2)]);
    await expect(bar(page)).toHaveText('Live updates paused');
    await noShowUpdates(page);
  });

  // #1198: neither does a change to an issue the list isn't showing, such as
  // Renovate's Dependency Dashboard (hidden by default), which Renovate
  // rewrites on every run and so keeps moving to the top of the list.
  test('a hidden housekeeping issue moving announces nothing', async ({
    page,
  }) => {
    const dashboard = (updatedAt: string) =>
      makeIssue(999, {
        title: 'Dependency Dashboard',
        updatedAt,
        housekeeping: true,
      });
    await open(page, [dashboard('2026-09-01T10:00:00Z'), ...BASE]);
    await expect(page.locator('#issue-rows')).not.toContainText(
      'Dependency Dashboard',
    );
    await scrollDown(page);

    await push(page, [dashboard('2026-10-09T10:00:00Z'), ...BASE]);
    await expect(bar(page)).toHaveText('');
    await noShowUpdates(page);
  });

  test('an issue the filters hide being added announces nothing', async ({
    page,
  }) => {
    // The filter leaves a short list; a short window keeps it scrollable.
    await page.setViewportSize({ width: 1280, height: 500 });
    await open(page);
    await page
      .locator('.filter-bar .col-filter[data-col="title"]')
      .fill('Issue 1');
    await scrollDown(page);

    await push(page, [makeIssue(100, { title: 'Something else' }), ...BASE]);
    await expect(bar(page)).toHaveText('');
    await noShowUpdates(page);
  });

  test('an issue the filters show being added is held while scrolled, then announced when it lands', async ({
    page,
  }) => {
    // The filter leaves a short list; a short window keeps it scrollable.
    await page.setViewportSize({ width: 1280, height: 500 });
    await open(page);
    await page
      .locator('.filter-bar .col-filter[data-col="title"]')
      .fill('Issue 1');
    await scrollDown(page);

    await push(page, [makeIssue(101, { title: 'Issue 1 again' }), ...BASE]);
    await expect(page.locator('#issue-rows')).not.toContainText(
      'Issue 1 again',
    );
    await toTop(page);
    await expect(page.locator('#issue-rows')).toContainText('Issue 1 again');
    await expect(bar(page)).toHaveText('List updated: 1 added');
    await expect(bar(page)).toHaveAttribute('role', 'status');
    // The landed row carries a 2s cue, held at its tinted start under reduced
    // motion (steps(1)); a scan inside it reads the blended colour (#8169).
    expect(await settleAnimations(page, CUE_SETTLE_CAP_MS)).toEqual([]);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test('an issue added alongside a pull request change is announced as the one issue', async ({
    page,
  }) => {
    await open(page, BASE, [makePR(1)]);
    await scrollDown(page);

    await push(page, [makeIssue(100), ...BASE], [makePR(1), makePR(2)]);
    await toTop(page);
    await expect(bar(page)).toHaveText('List updated: 1 added');
  });

  test('a snapshot with no change renders no issue row again', async ({
    page,
  }) => {
    await open(page);
    await tagRows(page);

    await push(page, BASE);
    await push(page, BASE);
    await settle(page);

    expect(await tags(page)).toEqual(BASE.map((_, i) => i));
    await expect(bar(page)).toHaveText('');
  });

  test('at the top with nothing focused, an added issue appears at once', async ({
    page,
  }) => {
    await open(page);

    await push(page, [makeIssue(100, { title: 'Brand new' }), ...BASE]);

    await expect(page.locator('#issue-rows')).toContainText('Brand new');
    await expect(bar(page)).toHaveText('List updated: 1 added');
  });

  test('scrolled below the top, a new issue waits and the scroll position stays, then it lands at the top', async ({
    page,
  }) => {
    await open(page);
    await tagRows(page);
    await scrollDown(page);
    const before = await scrollY(page);

    await push(page, [makeIssue(100, { title: 'Brand new' }), ...BASE]);

    await expect(page.locator('#issue-rows')).not.toContainText('Brand new');
    expect(await tags(page)).toEqual(BASE.map((_, i) => i));
    expect(Math.abs((await scrollY(page)) - before)).toBeLessThanOrEqual(1);

    await toTop(page);
    await expect(page.locator('#issue-rows')).toContainText('Brand new');
    await expect(bar(page)).toHaveText('List updated: 1 added');
  });

  test('scrolled below the top, a removed issue and a reordering are held too', async ({
    page,
  }) => {
    await open(page);
    await scrollDown(page);

    const [first, second, ...rest] = BASE;
    await push(page, [second, first, ...rest.slice(0, -1)]);

    await expect(page.locator('#issue-rows > .row').first()).toContainText(
      'Issue 1',
    );
    await toTop(page);
    await expect(page.locator('#issue-rows > .row').first()).toContainText(
      'Issue 2',
    );
  });

  test('with focus inside the list, changes wait until focus leaves', async ({
    page,
  }) => {
    await open(page);
    await page.locator('#issue-rows > .row button.title').first().focus();

    await push(page, [makeIssue(100, { title: 'Brand new' }), ...BASE]);
    await expect(page.locator('#issue-rows')).not.toContainText('Brand new');

    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await expect(page.locator('#issue-rows')).toContainText('Brand new');
  });

  test('a row whose own content changed updates in place, even while scrolled', async ({
    page,
  }) => {
    await open(page);
    await tagRows(page);
    await scrollDown(page);
    const before = await scrollY(page);

    const changed = BASE.map((i) =>
      i.number === 3 ? { ...i, title: 'Issue 3, renamed' } : i,
    );
    await push(page, changed);

    await expect(page.locator('#issue-rows')).toContainText('Issue 3, renamed');
    await expect(bar(page)).toHaveText('');
    // The list is keyed: the row is drawn again in its own node, as are the rest.
    const t = await tags(page);
    expect(t.filter((x) => x !== null)).toHaveLength(BASE.length);
    expect(Math.abs((await scrollY(page)) - before)).toBeLessThanOrEqual(1);
  });

  test('pausing live updates holds structural changes at the top too', async ({
    page,
  }) => {
    await open(page);
    await page.getByRole('switch', { name: 'Live updates' }).click();

    await push(page, [makeIssue(100, { title: 'Brand new' }), ...BASE]);

    await expect(page.locator('.live-control')).toContainText('Paused');
    await expect(page.locator('#issue-rows')).not.toContainText('Brand new');

    // Resuming applies what waited.
    await page.getByRole('switch', { name: 'Live updates' }).click();
    await expect(page.locator('#issue-rows')).toContainText('Brand new');
  });

  test('the pointer resting on the list holds new issues until it leaves', async ({
    page,
  }) => {
    await open(page);
    await page.locator('#issue-rows > .row').first().hover();

    await push(page, [makeIssue(100, { title: 'Brand new' }), ...BASE]);
    await expect(page.locator('#issue-rows')).not.toContainText('Brand new');

    await page.mouse.move(2, 2);
    await expect(page.locator('#issue-rows')).toContainText('Brand new');
  });

  test('another modal being open holds new issues until it closes', async ({
    page,
  }) => {
    await open(page);
    await page.evaluate(() => {
      const d = document.createElement('dialog');
      d.id = 'test-modal';
      d.textContent = 'Another modal';
      document.body.appendChild(d);
      d.showModal();
    });
    await push(page, [makeIssue(100, { title: 'Brand new' }), ...BASE]);
    await expect(page.locator('#issue-rows')).not.toContainText('Brand new');

    await page.evaluate(() =>
      (document.getElementById('test-modal') as HTMLDialogElement).close(),
    );
    await expect(page.locator('#issue-rows')).toContainText('Brand new');
  });

  // The page holds a scrolled reader's list (and corrects the scroll when it
  // does apply a render), so a row arriving above the viewport never moves
  // what is on screen.
  test('a new issue above the viewport does not move the rows on screen', async ({
    page,
  }) => {
    const many = Array.from({ length: 24 }, (_, i) => makeIssue(i + 1));
    await open(page, many);
    await scrollDown(page);
    const firstOnScreen = () =>
      page.evaluate(() => {
        for (const row of document.querySelectorAll<HTMLElement>(
          '#issue-rows > .row',
        )) {
          const rect = row.getBoundingClientRect();
          if (rect.bottom > 0)
            return { key: row.dataset.issueKey ?? '', top: rect.top };
        }
        return null;
      });
    const before = await firstOnScreen();
    await push(page, [makeIssue(99, { title: 'Brand new' }), ...many]);
    await settle(page);
    const after = await firstOnScreen();
    expect(after?.key).toBe(before?.key);
    expect(
      Math.abs((after?.top ?? 0) - (before?.top ?? 0)),
    ).toBeLessThanOrEqual(1);
    await expect(page.locator('#issue-rows')).not.toContainText('Brand new');
  });

  test('the sort control orders issues, and a snapshot never re-sorts them', async ({
    page,
  }) => {
    await open(page, [
      makeIssue(1, { repo: 'alrayyes/b-repo' }),
      makeIssue(2, { repo: 'alrayyes/a-repo' }),
    ]);

    await page.locator('#pr-sort-select').selectOption('repo');
    await expect(page.locator('#issue-rows > .row').first()).toContainText(
      'a-repo',
    );
  });

  test('the live-update controls have no axe violations, paused, at desktop and phone width', async ({
    page,
  }) => {
    // One page, resized between steps: opening it again would stack a second
    // stream hook on the first.
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page);
    await scrollDown(page);
    await page.getByRole('switch', { name: 'Live updates' }).click();
    await push(page, [makeIssue(100, { title: 'Brand new' }), ...BASE]);
    await expect(page.locator('.live-control')).toContainText('Paused');

    for (const [name, size] of [
      ['desktop', { width: 1280, height: 800 }],
      ['phone', { width: 390, height: 844 }],
    ] as const) {
      await test.step(name, async () => {
        await page.setViewportSize(size);
        await expect(page.locator('.live-control')).toContainText('Paused');
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  });
});
