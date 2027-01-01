import {
  allowedActionsFixture,
  outputFor,
  type StandInPR,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { fullIssue, fullPullRequest } from '../../../../tests/full-rows-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/list-column-tightness.spec.ts (#5931): the real page is mounted over
// a stand-in server.

const table = generated as { forges: Record<string, object> };
const health = (forge: 'github' | 'forgejo') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

// What the server adds to a row, as the e2e fixtures' stand-in did on the
// spec's mocked snapshot. What the row states wins.
const answered = <T extends object>(row: T) => {
  const answer = outputFor(allowedActionsFixture, row as unknown as StandInPR);
  return fullPullRequest({
    allowedActions: answer.allowedActions,
    status: answer.status,
    kind: answer.kind,
    ...(row as T & { ci: string }),
    outOfDate: answer.outOfDate,
  });
};

// The stream never connects, as the spec's aborted request never did.
class DeadSource extends EventTarget {
  readyState = 2;
  onerror: ((e: Event) => void) | null = null;
  constructor() {
    super();
    queueMicrotask(() => {
      const failed = new Event('error');
      this.onerror?.(failed);
      this.dispatchEvent(failed);
    });
  }
  close() {}
}

// As tests/server-fixture.ts does (a reader who left the filters open), and
// with the app layout's `.wrap` around the page, which sets its width.
async function visit(page: Page, path: string) {
  window.EventSource = DeadSource as unknown as typeof EventSource;
  localStorage.setItem('forge-board-filters-open', 'yes');
  document.documentElement.setAttribute('data-filters-open', '');
  await page.goto(path);
  document.querySelector('body > main')?.classList.add('wrap');
}

// The list's fixed columns were each sized for their widest case, so at 1280px
// the author, check, comment and action columns held gaps of 15 to 80px while
// the title wrapped to two lines and the repository name was cut. The columns
// stay in line (every row starts them at the same x); only their widths
// follow what the widest row holds, and the title and the repository name get
// the rest. Measured with the widest rows a list holds: a Failing pill with
// its count and a comment pill, and an armed row behind its base, whose
// action column carries the Auto-merge switch and Update branch.

const GUTTER = 12;
// The longest repository name the mock holds.
const LONGEST_REPO = 'alrayyes/forge-dashboard';

const row = (number: number, over: Record<string, unknown>) =>
  ({
    forge: 'github',
    repo: LONGEST_REPO,
    number,
    title: `feat(web): a realistic pull request title that wraps ${number}`,
    url: `https://example.com/pull/${number}`,
    draft: false,
    labels: [],
    author: 'maintainer',
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    kind: 'regular',
    ...over,
  }) as unknown as { ci: string };

const PLAIN = {
  ci: 'success',
  autoMergeEnabled: false,
  behind: false,
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
};
const ARMED = {
  ci: 'pending',
  checks: { passed: 23, running: 3 },
  behind: true,
  autoMergeEnabled: true,
  allowedActions: [
    { action: 'merge' },
    { action: 'close' },
    { action: 'update_branch' },
    { action: 'cancel_auto_merge' },
  ],
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for the checks to finish.',
  },
};
const UNKNOWN_BLOCK = {
  code: 'status_unknown',
  message: 'Merge status not known yet',
};
// A row holding a wait chip: the forge has not said whether it merges.
const WAITING = {
  ci: 'success',
  autoMergeEnabled: false,
  mergeStatus: 'unknown',
  status: UNKNOWN_BLOCK,
  allowedActions: [
    { action: 'merge', blocked: UNKNOWN_BLOCK },
    { action: 'auto_merge' },
    { action: 'close' },
  ],
};
const FAILING = {
  ci: 'failure',
  checks: { passed: 38, running: 2, failed: 3 },
  reviewComments: 4,
  unresolvedThreads: 1,
  autoMergeEnabled: false,
  allowedActions: [{ action: 'close' }],
};

const issue = (number: number, over: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: LONGEST_REPO,
  number,
  title: `a realistic issue title that is long enough to wrap ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'maintainer',
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  updatedAt: new Date(Date.now() - number * 1000).toISOString(),
  ...over,
});

type Page_ = {
  name: string;
  path: string;
  list: string;
  rows: unknown[];
  issues?: ReturnType<typeof issue>[];
};

const PAGES: Page_[] = [
  {
    name: 'Pull requests',
    path: '/pull-requests.html',
    list: '#pr-rows',
    rows: [row(1, PLAIN), row(2, ARMED), row(3, FAILING)],
  },
  {
    name: 'Bots',
    path: '/bots.html',
    list: '#pr-rows',
    rows: [
      row(4, { ...PLAIN, author: 'dependabot[bot]', kind: 'dependency' }),
      row(5, { ...FAILING, author: 'renovate[bot]', kind: 'dependency' }),
    ],
  },
  {
    name: 'Issues',
    path: '/issues.html',
    list: '#issue-rows',
    rows: [],
    issues: [issue(1), issue(2, { author: 'dependabot[bot]' })],
  },
];

async function open(page: Page, width: number, p: Page_) {
  await page.setViewportSize({ width, height: 1000 });
  await page.route('**/api/v1/dashboard*', (r: Route) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          ...fullDashboard([]),
          forges: [health('github')],
          pullRequests: fullDashboard(
            (p.rows as { ci: string }[]).map((r) => answered(r)),
          ).pullRequests,
          issues: (p.issues ?? []).map((i) => fullIssue(i)),
        }),
      ),
    }),
  );
  await visit(page, p.path);
  await expect(page.locator(`${p.list} > .row`)).toHaveCount(
    p.rows.length + (p.issues?.length ?? 0),
  );
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((d) =>
      requestAnimationFrame(() => requestAnimationFrame(d)),
    );
  });
}

// The widest any row's cell is, as wide as its content wants.
async function measure(page: Page, listSelector = '#pr-rows') {
  return page.locator(listSelector).evaluate((list) => {
    const rows = [...list.querySelectorAll(':scope > .row')];
    const widest = (selector: string) =>
      Math.max(
        0,
        ...rows.flatMap((r) => {
          const e = r.querySelector<HTMLElement>(selector);
          if (!e) return [];
          const before = [e.style.width, e.style.justifySelf];
          e.style.width = 'max-content';
          e.style.justifySelf = 'start';
          const w = e.getBoundingClientRect().width;
          [e.style.width, e.style.justifySelf] = before;
          return [w];
        }),
      );
    // The pull request lists are one grid; an issue row is its own.
    const grid = getComputedStyle(list).display === 'grid' ? list : rows[0];
    const tracks = getComputedStyle(grid)
      .gridTemplateColumns.split(' ')
      .map(Number.parseFloat);
    const cut = rows
      .map((r) => r.querySelector<HTMLElement>('.repo-name'))
      .filter((e) => e && e.scrollWidth > e.clientWidth)
      .map((e) => e?.textContent?.trim());
    return {
      tracks,
      cut,
      titles: rows.map(
        (r) => r.querySelector('.title-cell')?.getBoundingClientRect().width,
      ),
      heights: rows.map((r) => r.getBoundingClientRect().height),
      content: {
        activity: widest('.activity'),
        ci: widest('.ci-pill'),
        comments: widest('.review-pill'),
      },
    };
  });
}

// What the same lists measured at 1280px before the columns were tightened: the
// repository track and the title track. The title is no narrower now in any of
// them, and the repository track is wider.
const BEFORE = {
  plain: { repo: 186, title: 334, rows: [row(1, PLAIN)] },
  armed: { repo: 186, title: 290, rows: [row(2, ARMED)] },
  mixed: { repo: 186, title: 290, rows: [row(1, PLAIN), row(2, ARMED)] },
  bots: { repo: 186, title: 334, rows: PAGES[1].rows },
};

for (const [name, before] of Object.entries(BEFORE)) {
  test(`the ${name} list's title and repository track are no narrower than before`, async ({
    page,
  }) => {
    await open(page, 1280, {
      ...PAGES[name === 'bots' ? 1 : 0],
      rows: before.rows,
    });
    const m = await measure(page);
    expect(m.tracks[1], 'title track').toBeGreaterThanOrEqual(before.title);
    expect(m.tracks[0], 'repository track').toBeGreaterThan(before.repo);
  });
}

// The wait chip beside the CI pill ("Still waiting" is 173px, with the 144px
// pill 329px) is the widest thing the two tracks hold, so they are sized for it
// whether or not a row has one: 152px, a gutter and 140px. The Behind chip's
// label no longer wraps (#8383), so beside its Update button it holds its
// words on one line, 163px at the shortest base name: the comment track's
// allowance is 168px.
const COMMENTS_FOR_CHIP = 168;

for (const p of PAGES) {
  test(`${p.name}: 1280px gives the title and the repository name the spare width`, async ({
    page,
  }) => {
    await open(page, 1280, p);
    const m = await measure(page, p.list);

    const [repo, title, activity, ci, comments] = m.tracks;
    // The repository track is wider than it was, but at 1280px it is not
    // wide enough for the longest name: that one is cut, as it was before,
    // and only that one. The 20px the wait chip's room costs came from this
    // column, so the title is no narrower than it was (asserted below).
    expect(m.cut.every((n) => n === LONGEST_REPO)).toBe(true);
    // Each fixed column is no wider than its widest content and a gutter.
    expect(activity, 'activity track').toBeLessThanOrEqual(
      Math.max(m.content.activity, 132) + GUTTER,
    );
    if (p.list === '#pr-rows') {
      expect(ci, 'check track').toBeLessThanOrEqual(m.content.ci + GUTTER);
      expect(comments, 'comments track').toBeLessThanOrEqual(
        Math.max(m.content.comments + GUTTER, COMMENTS_FOR_CHIP),
      );
    }
    // The title has what the columns gave back, and no row's title is
    // narrower than the list's.
    expect(title, 'title track').toBeGreaterThanOrEqual(
      p.name === 'Issues' ? 700 : p.name === 'Bots' ? 334 : 290,
    );
    expect(repo, 'repository track').toBeGreaterThanOrEqual(
      p.name === 'Issues' ? 280 : 180 + 18,
    );
    // The computed track is rounded to three decimals and the cell's box is not.
    for (const t of m.titles) expect(t).toBeCloseTo(title, 1);
  });
}

test('a wait chip arriving or going moves no column and no row', async ({
  page,
}) => {
  // A waiting row draws two switches (Auto-merge and Auto-update, #5886), so
  // the action column is as wide for it as for a running row. The quiet list
  // holds an armed running row for that reason: only the chip may differ.
  // A running row has the two switches, which is as wide as the wait chip
  // (#5886).
  const raw = row(2, { ...PLAIN, ci: 'pending', allowedActions: undefined });
  const served = outputFor(allowedActionsFixture, raw as never);
  const RUNNING = {
    ...PLAIN,
    ci: 'pending',
    allowedActions: served.allowedActions,
    status: served.status,
  };
  const quiet = {
    ...PAGES[0],
    rows: [
      row(1, {
        ...PLAIN,
        title: 'a title close to the end of a line '.repeat(2),
      }),
      row(2, RUNNING),
    ],
  };
  const chipped = { ...quiet, rows: [quiet.rows[0], row(2, WAITING)] };
  await open(page, 1280, quiet);
  const without = await measure(page);
  await open(page, 1280, chipped);
  await expect(page.locator('#pr-rows .wait-chip')).toHaveCount(1);
  const withChip = await measure(page);
  // Same tracks, so the same title width, so the same wrapping of every title.
  expect(withChip.tracks).toEqual(without.tracks);
  expect(withChip.titles).toEqual(without.titles);
  // The first row, which nobody touched, keeps its height.
  expect(withChip.heights[0]).toBe(without.heights[0]);
});

// #5064: from 820px to 860px a waiting row that draws Enable auto-merge takes a
// 282px status track, so the chip and the button share a line.
for (const width of [820, 840, 860]) {
  test(`a waiting row with Enable auto-merge has the 282px track at ${width}px`, async ({
    page,
  }) => {
    await open(page, width, { ...PAGES[0], rows: [row(1, WAITING)] });
    const tracks = await page
      .locator('#pr-rows > .row')
      .first()
      .evaluate((r) =>
        getComputedStyle(r)
          .gridTemplateColumns.split(' ')
          .map(Number.parseFloat),
      );
    expect(tracks[2]).toBe(282);
  });
}

test('a lone Close button fits the action floor, so Merge turning into Close moves no column', async ({
  page,
}) => {
  // "Close pull request" (132px) is the widest button a row can have alone, so
  // the action floor is as wide as it. A list whose only action flips between
  // Merge and Close keeps every track.
  const merge = { ...PAGES[0], rows: [row(1, PLAIN)] };
  const close = {
    ...PAGES[0],
    rows: [
      row(1, {
        ...PLAIN,
        allowedActions: [{ action: 'close', primary: true }],
      }),
    ],
  };
  await open(page, 1280, merge);
  const a = await measure(page);
  await open(page, 1280, close);
  const button = await page
    .locator('#pr-rows .row-action-bar button')
    .first()
    .boundingBox();
  const b = await measure(page);
  expect(button?.width, 'Close pull request').toBeLessThanOrEqual(
    a.tracks.at(-2) ?? 0,
  );
  expect(b.tracks).toEqual(a.tracks);
});

test('the compact band keeps the author, the bot chip and the dated line in the cell', async ({
  page,
}) => {
  const long = 'a-maintainer-with-a-very-long-name';
  const lists: Page_[] = [
    {
      ...PAGES[1],
      rows: [row(4, { ...PLAIN, author: `${long}[bot]`, kind: 'dependency' })],
    },
    { ...PAGES[2], issues: [issue(1, { author: `${long}[bot]` })] },
  ];
  for (const width of [1000, 1150]) {
    for (const p of lists) {
      await open(page, width, p);
      const fits = await page
        .locator(`${p.list} .activity`)
        .evaluate((cell) => {
          const box = cell.getBoundingClientRect();
          const outside = [...cell.querySelectorAll<HTMLElement>('*')]
            .filter((e) => e.getBoundingClientRect().width > 0)
            .filter((e) => e.getBoundingClientRect().right > box.right + 0.5)
            .map((e) => e.className);
          const when = cell.querySelector<HTMLElement>('.activity-when');
          return {
            outside,
            whenCut: when ? when.scrollWidth > when.clientWidth + 1 : false,
            page: document.documentElement.scrollWidth - window.innerWidth,
          };
        });
      expect(fits.outside, `${p.name} at ${width}px`).toEqual([]);
      expect(fits.whenCut, `${p.name} date cut at ${width}px`).toBe(false);
      expect(fits.page).toBeLessThanOrEqual(0);
    }
  }
});

for (const p of PAGES) {
  for (const width of [768, 390]) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`${p.name} at ${width}px in ${scheme}: no sideways overflow, no axe violations`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, width, p);
        const over = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(over).toBeLessThanOrEqual(0);
        const res = await new AxeBuilder({ page }).analyze();
        expect(res.violations).toEqual([]);
      });
    }
  }
}
