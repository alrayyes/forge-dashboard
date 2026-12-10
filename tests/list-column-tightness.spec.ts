import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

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
const FAILING = {
  ci: 'failure',
  checks: { passed: 38, running: 2, failed: 3 },
  reviewComments: 4,
  unresolvedThreads: 1,
  autoMergeEnabled: false,
  allowedActions: [{ action: 'close' }],
};

const PAGES = [
  {
    name: 'Pull requests',
    path: '/pull-requests.html',
    rows: [row(1, PLAIN), row(2, ARMED), row(3, FAILING)],
  },
  {
    name: 'Bots',
    path: '/bots.html',
    rows: [
      row(4, { ...PLAIN, author: 'dependabot[bot]', kind: 'dependency' }),
      row(5, { ...FAILING, author: 'renovate[bot]', kind: 'dependency' }),
    ],
  },
];

async function open(page: Page, width: number, p: (typeof PAGES)[number]) {
  await page.setViewportSize({ width, height: 1000 });
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route('**/api/v1/dashboard*', (r: Route) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(p.rows)),
    }),
  );
  await page.goto(p.path);
  await expect(page.locator('#pr-rows > .row')).toHaveCount(p.rows.length);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((d) =>
      requestAnimationFrame(() => requestAnimationFrame(d)),
    );
  });
}

// The widest any row's cell is, as wide as its content wants.
async function measure(page: Page) {
  return page.locator('#pr-rows').evaluate((list) => {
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
    const tracks = getComputedStyle(list)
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
      content: {
        activity: widest('.activity'),
        ci: widest('.ci-pill'),
        comments: widest('.review-pill'),
      },
    };
  });
}

for (const p of PAGES) {
  test(`${p.name}: 1280px gives the title and the repository name the spare width`, async ({
    page,
  }) => {
    await open(page, 1280, p);
    const m = await measure(page);
    const [repo, title, activity, ci, comments] = m.tracks;
    // The longest name is whole. Bots rows lead with a forge badge that takes
    // 68px of the column, so only the Pull requests column is held to it.
    if (p.name !== 'Bots') expect(m.cut, 'repository names cut').toEqual([]);
    // Each fixed column is no wider than its widest content and a gutter.
    expect(activity, 'activity track').toBeLessThanOrEqual(
      Math.max(m.content.activity, 132) + GUTTER,
    );
    expect(ci, 'check track').toBeLessThanOrEqual(m.content.ci + GUTTER);
    if (m.content.comments) {
      expect(comments, 'comments track').toBeLessThanOrEqual(
        m.content.comments + GUTTER,
      );
    }
    // The title has what the columns gave back, and no row's title is
    // narrower than the list's.
    expect(title, 'title track').toBeGreaterThanOrEqual(
      p.name === 'Bots' ? 330 : 310,
    );
    expect(repo, 'repository track').toBeGreaterThanOrEqual(192 + 18);
    for (const t of m.titles) expect(t).toBe(title);
  });
}

test('a list with only Merge buttons keeps the action column to what it holds', async ({
  page,
}) => {
  const plain = {
    name: 'plain',
    path: '/pull-requests.html',
    rows: [row(1, PLAIN), row(2, PLAIN)],
  };
  await open(page, 1280, plain);
  const m = await measure(page);
  const action = m.tracks.at(-2) ?? 0;
  expect(action, 'action track').toBeLessThanOrEqual(96);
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
