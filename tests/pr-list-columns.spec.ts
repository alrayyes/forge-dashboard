import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// The pull request list is one grid and every row a subgrid of it, so a column
// is sized once for all rows: author, dates, check pill, comment pill and
// action start at the same x whatever a row holds. Before, each row was a grid
// of its own and a long check pill or a waiting chip moved that row's columns.
// https://github.com/alrayyes/forge-dashboard/issues/5006

const COMMENTS = { reviewComments: 4, unresolvedThreads: 1 };
const LABELS = [
  { name: 'bug', color: 'd73a4a' },
  { name: 'needs-review', color: 'fbca04' },
];
const WAIT_BLOCK = {
  code: 'checks_pending',
  message: 'Waiting for CI to finish',
};
const MERGE = {
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
};
const RUNNING = {
  ci: 'pending',
  checks: { passed: 4, running: 2, waiting: 0, failed: 0 },
};
// A pill with more counts than the 10.25rem slot holds.
const LONG_PILL = {
  ci: 'failure',
  checks: { passed: 128, running: 17, waiting: 12, failed: 23, skipped: 9 },
};

function pr(number: number, title: string, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'example-org/api-gateway',
    number,
    title,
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
    ...MERGE,
    ...over,
  };
}

const offered = {
  ...RUNNING,
  mergeStatus: 'blocked',
  status: WAIT_BLOCK,
  allowedActions: [
    { action: 'merge', blocked: WAIT_BLOCK },
    { action: 'auto_merge' },
    { action: 'close' },
  ],
};
const armed = {
  ...offered,
  autoMergeEnabled: true,
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for the checks to finish.',
  },
  allowedActions: [
    { action: 'merge', blocked: WAIT_BLOCK },
    { action: 'cancel_auto_merge' },
    { action: 'close' },
  ],
};

const ROWS = [
  pr(1, 'Plain row'),
  pr(2, 'Long check pill', { ...LONG_PILL, ...COMMENTS }),
  pr(3, 'Waiting chip', offered),
  pr(4, 'Waiting chip with comments', { ...offered, ...COMMENTS }),
  pr(5, 'Armed chip', armed),
  pr(6, 'Labels and comments', { labels: LABELS, ...COMMENTS }),
  pr(7, 'Update branch beside Merge', {
    behind: true,
    allowedActions: [
      { action: 'merge', primary: true },
      { action: 'update_branch' },
      { action: 'close' },
    ],
  }),
  pr(8, 'Conflicting with comments', {
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
    ...COMMENTS,
  }),
  pr(9, 'No action', {
    ci: 'failure',
    checks: { passed: 8, running: 0, waiting: 0, failed: 3 },
    allowedActions: [{ action: 'close' }],
  }),
  pr(
    10,
    'fix(parser): handle nested lists with mixed indentation and a very long title that has to be cut somewhere along the row',
    { author: 'a-very-long-author-name-indeed', ...COMMENTS },
  ),
];

// The stream is kept so a test can push a second snapshot into the same page,
// as the server does.
function snapshot(pullRequests: unknown[]) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    pullRequests,
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
  });
}

async function open(
  page: Page,
  width: number,
  prs: unknown[] = ROWS,
  path = '/pull-requests.html',
) {
  await page.setViewportSize({ width, height: 1200 });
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
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(snapshot(prs)),
    }),
  );
  await page.goto(path);
  await expect(page.locator('#pr-rows .row')).toHaveCount(prs.length);
  await fontsSettled(page);
}

// The badge's font is asked for only once a row draws it, so the rows are first
// measured with the fallback face, 2px wider. The list measures again a frame
// after the font arrives; until then --repo-need is 3px too long (#5590).
function fontsSettled(page: Page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    // The refit's frame, then one more so it has run.
    await new Promise((done) =>
      requestAnimationFrame(() => requestAnimationFrame(done)),
    );
  });
}

async function push(page: Page, prs: unknown[]) {
  await page.evaluate(
    (data) => {
      const w = window as unknown as { __streams: EventSource[] };
      for (const stream of w.__streams)
        stream.onmessage?.(new MessageEvent('message', { data }));
    },
    JSON.stringify(snapshot(prs)),
  );
}

const CELLS = {
  author: '.author',
  activity: '.activity',
  'check pill': '.ci-pill',
  'comment pill': '.status-flags',
  action: '.row-action-bar',
};

interface Row {
  title: string;
  // Rows share columns when they fill the same ones (#5126): a row with no
  // comment pill or no action drops that column and is a grid of its own.
  // A row with both, or with a wait chip or a note, keeps the list's.
  group: string;
  height: number;
  titleWidth: number;
  lefts: Record<string, number>;
  boxes: { name: string; l: number; r: number; t: number; b: number }[];
}

function measure(page: Page): Promise<Row[]> {
  return page.locator('#pr-rows .row').evaluateAll((rows, cells) => {
    return rows.map((r) => {
      const rowBox = r.getBoundingClientRect();
      const lefts: Record<string, number> = {};
      for (const [name, selector] of Object.entries(cells)) {
        const e = r.querySelector(selector);
        const box = e?.getBoundingClientRect();
        if (box && box.width > 0) lefts[name] = box.left;
      }
      // What a person sees side by side. None of them may cover another.
      const boxes = [
        '.repo',
        '.title-cell',
        '.author',
        '.activity-when',
        '.ci-pill',
        '.wait-chip',
        '.status-flags .review-pill',
        '.status-flags .merge-pill',
        '.row-action-bar .row-action',
        '.go',
      ].flatMap((selector) =>
        Array.from(r.querySelectorAll(selector))
          .map((e) => e.getBoundingClientRect())
          .filter((b) => b.width > 0 && b.height > 0)
          .map((b) => ({
            name: selector,
            l: b.left - rowBox.left,
            r: b.right - rowBox.left,
            t: b.top - rowBox.top,
            b: b.bottom - rowBox.top,
          })),
      );
      const flags = !!r.querySelector('.status-cell > .status-flags');
      const action = !!r.querySelector('.status-cell > .row-action-bar > *');
      const lines = !!r.querySelector(
        '.status-cell-armed, .status-cell > .wait-slot > *, .status-cell > .status-area, .status-cell > .auto-merge-status, .status-cell > .approve-link, .status-cell > .row-lock-cue',
      );
      return {
        group:
          lines || (flags && action)
            ? 'shared'
            : `flags ${flags}, action ${action}`,
        title: r.querySelector('.title-text')?.textContent?.slice(0, 30) ?? '',
        height: rowBox.height,
        titleWidth: r.querySelector('.title-cell')?.clientWidth ?? 0,
        lefts,
        boxes,
      };
    });
  }, CELLS);
}

// Each cell whose left edge differs from the first row of its group that has
// that cell.
function misaligned(rows: Row[]): string[] {
  return Object.keys(CELLS).flatMap((name) => {
    return [...new Set(rows.map((r) => r.group))].flatMap((group) => {
      const have = rows.filter((r) => r.group === group && name in r.lefts);
      return have
        .filter((r) => Math.abs(r.lefts[name] - have[0].lefts[name]) > 0.5)
        .map(
          (r) =>
            `${r.title}: ${name} ${r.lefts[name]} ${have[0].lefts[name]} (${group})`,
        );
    });
  });
}

function overlaps(rows: Row[]): string[] {
  return rows.flatMap((row) =>
    row.boxes.flatMap((a, i) =>
      row.boxes
        .slice(i + 1)
        .filter(
          (b) =>
            a.l < b.r - 0.5 &&
            b.l < a.r - 0.5 &&
            a.t < b.b - 0.5 &&
            b.t < a.b - 0.5,
        )
        .map((b) => `${row.title}: ${a.name} covers ${b.name}`),
    ),
  );
}

// A bot row's actions are the widest the column holds: Merge beside
// Dependabot's split button, or beside the cancel of a Renovate rebase.
const dependabot = {
  author: 'dependabot[bot]',
  kind: 'dependency',
  behind: true,
  allowedActions: [
    { action: 'merge', primary: true },
    { action: 'dependabot_rebase' },
    { action: 'dependabot_recreate' },
    { action: 'close' },
  ],
};
const renovate = {
  author: 'renovate[bot]',
  kind: 'dependency',
  behind: true,
  allowedActions: [
    { action: 'merge', primary: true },
    { action: 'cancel_renovate_rebase' },
    { action: 'close' },
  ],
};
const BOT_ROWS = [
  pr(30, 'Dependabot behind', dependabot),
  pr(31, 'Renovate rebase requested', renovate),
  pr(32, 'Dependabot with comments', { ...dependabot, ...COMMENTS }),
  pr(33, 'Renovate with a long pill', {
    ...renovate,
    ...LONG_PILL,
    ...COMMENTS,
  }),
  pr(34, 'Plain bot row', {
    author: 'renovate[bot]',
    kind: 'dependency',
  }),
  pr(35, 'Another plain bot row', {
    author: 'dependabot[bot]',
    kind: 'dependency',
    ...COMMENTS,
  }),
];

const LISTS = [
  { list: 'pull requests', path: '/pull-requests.html', prs: ROWS },
  { list: 'bots', path: '/bots.html', prs: BOT_ROWS },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const { list, path, prs } of LISTS) {
    for (const width of [1253, 1280, 1503, 1920]) {
      test.describe(`${list}, ${scheme}, ${width}px`, () => {
        test.beforeEach(async ({ page }) => {
          await page.emulateMedia({ colorScheme: scheme });
          await open(page, width, prs, path);
        });

        test('every column starts at the same x on every row', async ({
          page,
        }) => {
          // The wide layout is on, and every cell is on more than one row.
          await expect(page.locator('#pr-rows')).toHaveCSS('display', 'grid');
          const rows = await measure(page);
          for (const name of Object.keys(CELLS))
            expect(
              rows.filter((r) => name in r.lefts).length,
              name,
            ).toBeGreaterThan(2);
          await expect
            .poll(async () => misaligned(await measure(page)))
            .toEqual([]);
        });

        test('nothing overlaps, nothing scrolls sideways, titles keep 200px', async ({
          page,
        }) => {
          await expect
            .poll(async () => overlaps(await measure(page)))
            .toEqual([]);
          for (const selector of ['html', '#pr-rows'])
            expect(
              await page
                .locator(selector)
                .evaluate((e) => e.scrollWidth - e.clientWidth),
              selector,
            ).toBeLessThanOrEqual(0);
          for (const r of await measure(page))
            expect(r.titleWidth, r.title).toBeGreaterThanOrEqual(200);
        });

        test('the list has no axe violations', async ({ page }) => {
          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .analyze();
          expect(results.violations).toEqual([]);
        });
      });
    }
  }
}

// The Releases page draws the same rows, with the version under the title. The
// shape that gave it away: one release running with a waiting chip beside
// Auto-merge, the next with more counts and Cancel auto-merge, so each row sized
// its own status area and the author and dates sat at different x on each.
const release = {
  author: 'release-please[bot]',
  kind: 'release',
  labels: [{ name: 'autorelease: pending', color: 'ededed' }],
};
const RELEASE_ROWS = [
  pr(40, 'chore(main): release 9.140.0', { ...release, ...offered }),
  pr(41, 'chore(main): release 2.3.1', {
    ...release,
    ...armed,
    repo: 'example-org/web',
    checks: { passed: 21, running: 9, waiting: 4, failed: 0, skipped: 3 },
  }),
];

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 1720, 1920]) {
    test(`releases line up with differing status areas, ${scheme}, ${width}px`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, width, RELEASE_ROWS, '/releases.html');
      // Both halves of the shape are drawn, or equal columns prove nothing.
      const rows = page.locator('#pr-rows > .row');
      await expect(rows.locator('.wait-chip')).toHaveCount(2);
      await expect(
        rows.getByRole('button', { name: 'Enable auto-merge' }),
      ).toBeVisible();
      await expect(
        rows.getByRole('button', { name: 'Cancel auto-merge' }),
      ).toBeVisible();

      await expect
        .poll(async () => misaligned(await measure(page)))
        .toEqual([]);
      for (const name of ['author', 'activity', 'check pill'])
        expect(
          (await measure(page)).filter((r) => name in r.lefts).length,
          name,
        ).toBe(2);
      expect(overlaps(await measure(page))).toEqual([]);
      for (const selector of ['html', '#pr-rows'])
        expect(
          await page
            .locator(selector)
            .evaluate((e) => e.scrollWidth - e.clientWidth),
          selector,
        ).toBeLessThanOrEqual(0);
      for (const r of await measure(page))
        expect(r.titleWidth, r.title).toBeGreaterThanOrEqual(200);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

for (const width of [1280, 1503, 1920]) {
  test(`a live update to one row's counts leaves the others where they were, ${width}px`, async ({
    page,
  }) => {
    await open(page, width, [
      pr(1, 'Changes', RUNNING),
      pr(2, 'Stays', COMMENTS),
    ]);
    const lefts = async () =>
      (await measure(page)).find((r) => r.title === 'Stays')?.lefts;
    const before = await lefts();

    await push(page, [
      pr(1, 'Changes', {
        ci: 'pending',
        checks: { passed: 5, running: 1, waiting: 0, failed: 0 },
      }),
      pr(2, 'Stays', COMMENTS),
    ]);

    await expect(
      page
        .locator('#pr-rows > .row', { hasText: 'Changes' })
        .locator('.ci-pill'),
    ).toContainText('5');
    expect(await lefts()).toEqual(before);
  });
}

// A stack nests its rows in a list and a grouped list adds headings, and both
// still share the list's columns.
const STACKED = [
  pr(20, 'Not stacked', COMMENTS),
  pr(21, 'Bottom of the stack', {
    stack: { position: 1, size: 2 },
    stackChildren: [22],
    ...LONG_PILL,
    ...COMMENTS,
  }),
  pr(22, 'Top of the stack', {
    stack: { position: 2, size: 2 },
    stackedOn: { number: 21, url: 'https://example.com/pull/21' },
    ...COMMENTS,
  }),
  pr(23, 'Another repository', { repo: 'example-org/web', ...offered }),
];

for (const width of [1280, 1920]) {
  test(`stacked and grouped rows keep the list's columns, ${width}px`, async ({
    page,
  }) => {
    await open(page, width, STACKED);
    await expect(page.locator('#pr-rows .stack-member > .row')).toHaveCount(2);
    await expect.poll(async () => misaligned(await measure(page))).toEqual([]);

    await page.getByLabel('Group rows by').selectOption('repo');
    await expect(page.locator('#pr-rows > .group-heading')).toHaveCount(2);
    await expect.poll(async () => misaligned(await measure(page))).toEqual([]);
    expect(overlaps(await measure(page))).toEqual([]);
  });
}

// Row heights of these rows before the change, in the order of ROWS. Under
// 1191px of list width and on a phone no row may grow. The one Activity cell
// (the author over one dated line, in place of three cells) is two lines tall,
// so the rows that held a single line there (a row with no action, and a
// phone's meta line) are 8px taller than before; the others are unchanged.
// At 820px the long pill's row is the exception: its pill ran past the
// status track and now wraps inside it (#5118).
const HEIGHTS = {
  1190: [85, 78, 85, 85, 85, 85, 85, 127, 62, 84],
  1024: [85, 78, 85, 85, 85, 85, 85, 127, 49, 84],
  861: [85, 78, 85, 85, 85, 85, 85, 127, 49, 84],
  820: [85, 92, 85, 114, 85, 85, 85, 144.5, 49, 84],
  390: [233, 218, 233, 233, 233, 257, 233, 221, 168, 299],
};

for (const [width, before] of Object.entries(HEIGHTS)) {
  test(`rows are no taller than before at ${width}px`, async ({ page }) => {
    await open(page, Number(width));
    await expect
      .poll(async () =>
        (await measure(page)).flatMap((r, i) =>
          r.height > before[i] + 1
            ? [`${r.title}: ${r.height} was ${before[i]}`]
            : [],
        ),
      )
      .toEqual([]);
  });
}

// The forge has not said whether it merges (#4666) and the server offers
// Enable auto-merge. The row keeps the height it had before the verb left the
// chip (#5064), at every width, with no tolerance beyond the 1px above.
const UNKNOWN_BLOCK = {
  code: 'status_unknown',
  message: 'Merge status not known yet',
};
const UNKNOWN_STATUS = pr(60, 'Merge status not known yet', {
  mergeStatus: 'unknown',
  status: UNKNOWN_BLOCK,
  allowedActions: [
    { action: 'merge', blocked: UNKNOWN_BLOCK },
    { action: 'auto_merge' },
    { action: 'close' },
  ],
});
const UNKNOWN_HEIGHTS = {
  1280: 60,
  1190: 85,
  1024: 85,
  861: 85,
  860: 85,
  820: 85,
  390: 231,
};

for (const [width, before] of Object.entries(UNKNOWN_HEIGHTS)) {
  test(`a row with an unknown merge status is no taller than before at ${width}px`, async ({
    page,
  }) => {
    await open(page, Number(width), [UNKNOWN_STATUS]);
    await expect
      .poll(async () => (await measure(page))[0].height)
      .toBeLessThanOrEqual(before + 1);
  });
}

// Known limit: from 761px to 819px the status track is 232px and the chip
// (139px) and Enable auto-merge (131px) do not fit side by side, so the button
// wraps and the row is 120px, not the 85px it was with the verb in the chip.
// A wider track would take the title under its 160px floor (it is 153px at
// 761px already). The heights are recorded here so a change to them is
// deliberate; #5064's "no taller than before" holds from 820px up only.
for (const width of [761, 780, 800, 819]) {
  test(`a row with an unknown merge status keeps its recorded height at ${width}px`, async ({
    page,
  }) => {
    await open(page, width, [UNKNOWN_STATUS]);
    await expect
      .poll(async () => (await measure(page))[0].height)
      .toBeLessThanOrEqual(121);
  });
}

function named(rows: Row[], title: string): Row {
  const row = rows.find((r) => r.title.replace(/^#\d+ /, '') === title);
  if (!row) throw new Error(`no row titled ${title}`);
  return row;
}

// A row with nothing in the comments column or the action column gives that
// room back: its other columns move to the arrow and the title and repository
// name take what is freed, decided per row. Layout only a browser sees.
// https://github.com/alrayyes/forge-dashboard/issues/5126
const NO_COMMENTS = pr(50, 'Action only', {});
const NO_ACTION = pr(51, 'Comments only', { ...COMMENTS, allowedActions: [] });
const BARE = pr(52, 'Bare', { allowedActions: [] });
const BARE_LONG_NAME = pr(53, 'Bare, long repository name', {
  allowedActions: [],
  repo: 'example-organisation/payments-gateway',
});
const FULL = pr(54, 'Full', COMMENTS);
const LONG_TITLE =
  'fix(parser): handle nested lists with mixed indentation, trailing whitespace, tabs and unicode bullets. ' +
  'A title this long is far too long for any row to show on one line, so it has to wrap before it is cut. '
    .repeat(4)
    .trim();
const BARE_LONG_TITLE = pr(55, LONG_TITLE, { allowedActions: [] });
const EMPTY_ROWS = [
  FULL,
  NO_COMMENTS,
  NO_ACTION,
  BARE,
  BARE_LONG_NAME,
  BARE_LONG_TITLE,
  // The one row of another forge keeps the forge pill on every row (#5857),
  // so the rows have the room they had when each drew its pill.
  pr(56, 'Another bare row', {
    allowedActions: [],
    repo: 'example-org/web',
    forge: 'forgejo',
  }),
];

for (const width of [1280, 1920]) {
  test.describe(`rows with empty columns, ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await open(page, width, EMPTY_ROWS);
    });

    test('each empty column gives its room to the columns before it', async ({
      page,
    }) => {
      const rows = await measure(page);
      const by = (title: string) => named(rows, title);
      const full = by('Full');
      const arrow = (r: Row) => r.boxes.find((b) => b.name === '.go')?.r ?? 0;
      // Same arrow on every row, and the author sits closer to it as columns
      // empty: no comments frees the 120px column, no action the 144px one.
      for (const r of rows)
        expect(arrow(r), r.title).toBeCloseTo(arrow(full), 0);
      expect(by('Action only').lefts.author).toBeGreaterThan(
        full.lefts.author + 40,
      );
      expect(by('Comments only').lefts.author).toBeGreaterThan(
        full.lefts.author + 130,
      );
      expect(by('Bare').lefts.author).toBeGreaterThan(
        by('Action only').lefts.author + 100,
      );
      expect(by('Bare').lefts.author).toBeGreaterThan(
        by('Comments only').lefts.author + 100,
      );
    });

    test('rows that fill the same columns line up and show their repository whole', async ({
      page,
    }) => {
      await expect
        .poll(async () => misaligned(await measure(page)))
        .toEqual([]);
      // At 1280px a row that keeps the list's tracks has no room to give its
      // repository: it fills both columns, or spans them with a line of its
      // own. Nor has a row whose title is down to the 200px it keeps. From
      // 1920px every row has room. The rows left out are named, so a layout
      // change can't quietly empty the check.
      const names = await page.locator('#pr-rows .row').evaluateAll(
        (rows, all) =>
          rows.map((r) => {
            const name = r.querySelector('.repo-name') as HTMLElement;
            const skipped =
              !all &&
              ((r.querySelector('.title-cell')?.clientWidth ?? 0) <= 200 ||
                !!r.querySelector(
                  '.status-cell-armed, .status-cell > .wait-slot > *, .status-cell > .status-area, .status-cell > .auto-merge-status, .status-cell > .approve-link, .status-cell > .row-lock-cue',
                ) ||
                (!!r.querySelector('.status-cell > .status-flags') &&
                  !!r.querySelector('.status-cell > .row-action-bar > *')));
            return {
              title: (
                r.querySelector('.title-text')?.textContent?.slice(0, 30) ?? ''
              ).replace(/^#\d+ /, ''),
              skipped,
              cut: name.scrollWidth > name.clientWidth,
            };
          }),
        width >= 1920,
      );
      expect(names.filter((n) => n.skipped).map((n) => n.title)).toEqual(
        width >= 1920 ? [] : ['Full', 'Action only'],
      );
      expect(names.filter((n) => !n.skipped && n.cut)).toEqual([]);
      const bare = (await measure(page)).filter(
        (r) => r.group === 'flags false, action false',
      );
      expect(bare.length).toBeGreaterThan(2);
    });

    test('a title too long for its row wraps to a second line before it is cut', async ({
      page,
    }) => {
      const text = page
        .locator('#pr-rows .row', { hasText: 'fix(parser)' })
        .locator('.title-text');
      const lines = await text.evaluate((e) => {
        const one = document.querySelector('#pr-rows .row .title-text');
        return e.clientHeight / (one?.getBoundingClientRect().height ?? 1);
      });
      expect(lines).toBeGreaterThan(1.5);
      expect(lines).toBeLessThan(2.5);
      await expect(text).toHaveAttribute('title', LONG_TITLE);
      for (const r of await measure(page))
        expect(r.titleWidth, r.title).toBeGreaterThanOrEqual(200);
      expect(overlaps(await measure(page))).toEqual([]);
    });

    test('a live update that fills a column changes that row alone', async ({
      page,
    }) => {
      const keys = () =>
        page
          .locator('#pr-rows .row')
          .evaluateAll((rows) =>
            rows.map((r) => r.getAttribute('data-pr-key')),
          );
      const others = async () =>
        (await measure(page))
          .filter((r) => !r.title.endsWith(' Bare'))
          .map((r) => r.lefts);
      const before = await others();
      const bareBefore = named(await measure(page), 'Bare');
      const order = await keys();
      const stays = page
        .locator('#pr-rows .row', { hasText: 'Action only' })
        .locator('button.title');
      await stays.focus();

      await push(
        page,
        EMPTY_ROWS.map((p) =>
          (p as { number: number }).number === 52
            ? { ...(p as object), ...COMMENTS }
            : p,
        ),
      );
      await expect(
        page
          .locator('#pr-rows .row', { hasText: 'Bare' })
          .first()
          .locator('.status-flags'),
      ).toBeVisible();

      const bareAfter = named(await measure(page), 'Bare');
      expect(bareAfter.lefts.author).toBeLessThan(
        bareBefore.lefts.author - 100,
      );
      expect(await others()).toEqual(before);
      expect(await keys()).toEqual(order);
      await expect(stays).toBeFocused();
    });

    test('a live update that empties a column changes that row alone', async ({
      page,
    }) => {
      const keys = () =>
        page
          .locator('#pr-rows .row')
          .evaluateAll((rows) =>
            rows.map((r) => r.getAttribute('data-pr-key')),
          );
      const others = async () =>
        (await measure(page))
          .filter((r) => !r.title.endsWith(' Full'))
          .map((r) => r.lefts);
      const before = await others();
      const fullBefore = named(await measure(page), 'Full');
      const order = await keys();
      const stays = page
        .locator('#pr-rows .row', { hasText: 'Action only' })
        .locator('button.title');
      await stays.focus();

      await push(
        page,
        EMPTY_ROWS.map((p) =>
          (p as { number: number }).number === 54 ? pr(54, 'Full', {}) : p,
        ),
      );
      await expect(
        page
          .locator('#pr-rows .row', { hasText: 'Full' })
          .locator('.status-flags'),
      ).toHaveCount(0);

      const fullAfter = named(await measure(page), 'Full');
      expect(fullAfter.lefts.author).toBeGreaterThan(
        fullBefore.lefts.author + 40,
      );
      expect(await others()).toEqual(before);
      expect(await keys()).toEqual(order);
      await expect(stays).toBeFocused();
    });

    test('the list has no axe violations', async ({ page }) => {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  });
}

// A pill with every count is far wider than the slot. Rows that fill the same
// columns still start theirs at the same place, so one such pill widens the CI
// track for all of them.
const long = (number: number, title: string, over: Record<string, unknown>) =>
  pr(number, title, { ...LONG_PILL, ...over });
const LONG_PILL_ROWS = [
  pr(60, 'Bare, short pill', { allowedActions: [] }),
  long(61, 'Bare, long pill', { allowedActions: [] }),
  pr(62, 'Action only, short pill', {}),
  long(63, 'Action only, long pill', {
    allowedActions: [{ action: 'close', primary: true }],
  }),
  pr(64, 'Comments only, short pill', { ...COMMENTS, allowedActions: [] }),
  long(65, 'Comments only, long pill', { ...COMMENTS, allowedActions: [] }),
];

for (const width of [1280, 1920]) {
  test(`rows with the same filled columns line up beside a long CI pill at ${width}px`, async ({
    page,
  }) => {
    await open(page, width, LONG_PILL_ROWS);
    await expect.poll(async () => misaligned(await measure(page))).toEqual([]);
    const rows = await measure(page);
    expect(rows.map((r) => r.group)).toEqual(
      [
        'flags false, action false',
        'flags false, action true',
        'flags true, action false',
      ].flatMap((group) => [group, group]),
    );
    expect(overlaps(rows)).toEqual([]);
    for (const r of rows)
      expect(r.titleWidth, r.title).toBeGreaterThanOrEqual(200);
  });
}

// The repository column takes what its longest name needs and no more.
function repoRooms(page: Page) {
  return page.locator('#pr-rows .row').evaluateAll((rows) =>
    rows.map((r) => {
      const repo = (
        r.querySelector('.repo') as HTMLElement
      ).getBoundingClientRect();
      const name = r.querySelector('.repo-name') as HTMLElement;
      return {
        name: name.textContent?.trim(),
        width: repo.width,
        spare: repo.right - name.getBoundingClientRect().right,
        cut: name.scrollWidth > name.clientWidth,
        title:
          r.querySelector('.title-cell')?.getBoundingClientRect().width ?? 0,
      };
    }),
  );
}

test('a short repository name keeps the narrow column and the title takes the rest', async ({
  page,
}) => {
  await open(page, 1280, [
    pr(54, 'Full', { ...COMMENTS, repo: 'demo/web' }),
    pr(52, 'Bare', { allowedActions: [], repo: 'demo/web' }),
  ]);
  const [full, bare] = await repoRooms(page);
  expect(Math.abs(bare.width - full.width)).toBeLessThanOrEqual(1);
  // All it gets back from the two empty columns.
  expect(bare.title).toBeGreaterThan(full.title + 250);
});

test('the repository column grows to the longest name and stops there', async ({
  page,
}) => {
  await open(page, 1280, [BARE, BARE_LONG_NAME]);
  await expect
    .poll(async () => (await repoRooms(page)).map((r) => r.cut))
    .toEqual([false, false]);
  const [short, longest] = await repoRooms(page);
  expect(short.width).toBeCloseTo(longest.width, 0);
  expect(longest.spare).toBeLessThanOrEqual(3);
});

test('the repository column is measured again once a font arrives late', async ({
  page,
}) => {
  // A second forge keeps the forge pill on the rows (#5857); the long name
  // stays first, as repoRooms reads that row.
  await open(page, 1280, [
    BARE_LONG_NAME,
    pr(55, 'Other forge', { allowedActions: [], forge: 'forgejo' }),
  ]);
  // A wider face for the badge beside the name, which the page asks for only
  // now. Nothing in the list changes, nor its size.
  await page.route('**/late-badge.woff2', (route) =>
    route.fulfill({
      contentType: 'font/woff2',
      path: require.resolve(
        '@fontsource/ibm-plex-sans/files/ibm-plex-sans-latin-500-normal.woff2',
        { paths: [path.join(__dirname, '..', 'web')] },
      ),
    }),
  );
  await page.evaluate(() => {
    document.fonts.add(
      new FontFace('Late badge', 'url(/late-badge.woff2)', {
        sizeAdjust: '130%',
      } as FontFaceDescriptors),
    );
    for (const badge of document.querySelectorAll<HTMLElement>('.forge-badge'))
      badge.style.fontFamily = 'Late badge';
    if (!document.querySelector('.forge-badge')) throw new Error('no badge');
  });
  await expect
    .poll(async () => {
      const [row] = await repoRooms(page);
      return !row.cut && row.spare < 2;
    })
    .toBe(true);
});

// The length the list hands CSS (own-columns-fit.ts). The CI track has no
// measure of its own: the pill has one width in every state.
function needs(page: Page) {
  return page.locator('#pr-rows').evaluate((list: HTMLElement) => ({
    repo: Number.parseFloat(list.style.getPropertyValue('--repo-need')),
    ci: list.style.getPropertyValue('--ci-need'),
  }));
}

test('a long CI pill on a row with both columns leaves the other rows alone', async ({
  page,
}) => {
  // A failing row draws no Merge, so Close fills its action column.
  const filled = {
    ...COMMENTS,
    allowedActions: [{ action: 'close', primary: true }],
  };
  const full = pr(54, 'Full', filled);
  await open(page, 1280, [full, BARE]);
  const bare = async () => named(await measure(page), 'Bare').lefts;
  const before = await bare();
  expect((await needs(page)).ci).toBe('');

  await push(page, [pr(54, 'Full', { ...filled, ...LONG_PILL }), BARE]);
  await expect(
    page.locator('#pr-rows .row', { hasText: 'Full' }).locator('.ci-pill'),
  ).toContainText('151/180');
  // A frame for the refit.
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => done(null))),
  );

  await expect(
    page.locator('#pr-rows .row', { hasText: 'Full' }).locator('.row-action'),
  ).toBeVisible();
  expect((await needs(page)).ci).toBe('');
  expect(await bare()).toEqual(before);
});

test('the repository length follows a pill that changes in place and a resize', async ({
  page,
}) => {
  const action = pr(62, 'Action only, short pill', {});
  await open(page, 1280, [BARE, action]);
  const before = await needs(page);

  await push(page, [
    pr(52, 'Bare', { allowedActions: [], ...LONG_PILL }),
    action,
  ]);
  await expect(
    page.locator('#pr-rows .row', { hasText: 'Bare' }).locator('.ci-pill'),
  ).toContainText('151/180');
  // The pill has one width in every state, so a long count asks for no more.
  const long = await needs(page);
  expect(long.ci).toBe('');
  // A cut name and a whole one are a pixel or two apart in the measure.
  expect(Math.abs(long.repo - before.repo)).toBeLessThanOrEqual(2);

  await page.setViewportSize({ width: 1920, height: 1200 });
  await expect.poll(async () => misaligned(await measure(page))).toEqual([]);
  expect(await needs(page)).toEqual(long);

  // Larger text makes the name longer, and only the list's size says so.
  await page.addStyleTag({ content: 'html { font-size: 125% !important; }' });
  await expect
    .poll(async () => (await needs(page)).repo)
    .toBeGreaterThan(long.repo + 20);
});
