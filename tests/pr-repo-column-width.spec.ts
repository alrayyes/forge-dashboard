import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { routeImage } from './proxied-image';
import { test } from './server-fixture';

// The one-line pull request row gave the repo column 168px at every width, so
// a 1920px window cut repository names beside a title track of about 800px.
// The column now grows with the list once the title has room to spare, which
// under the 1400px page cap (#6144) is 12px for a pull request.
// https://github.com/alrayyes/forge-dashboard/issues/470

// 34 characters each, the longest the column has to show whole.
const NAME_34 = 'example-org/payment-webhook-worker';
const OTHER_34 = 'example-org/customer-export-runner';
const TOO_LONG =
  'example-org/an-unusually-long-repository-name-that-no-column-should-hold';

const LOGO_URL = 'https://example.com/logo.png';
const LOGO = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function pr(number: number, repo: string, over: Record<string, unknown> = {}) {
  return {
    forge: 'forgejo',
    repo,
    number,
    title: `fix(api): retry a webhook delivery that timed out (${number})`,
    url: `https://example.com/pull/${number}`,
    author: 'demo-user',
    draft: false,
    ci: 'success',
    checks: { passed: 8, running: 0, waiting: 0, failed: 0 },
    labels: [],
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
    ...over,
  };
}

// An armed row with a comment pill: the widest status cell the one-line row
// draws, so the one that leaves the title the least.
const ARMED = {
  ci: 'pending',
  checks: { passed: 4, running: 2, waiting: 3, failed: 0 },
  mergeStatus: 'blocked',
  reviewComments: 4,
  unresolvedThreads: 1,
  autoMergeEnabled: true,
  autoMerge: {
    state: 'waiting',
    code: 'checks_pending',
    message: 'Auto-merge is waiting for checks to finish.',
  },
  allowedActions: [
    { action: 'merge' },
    { action: 'cancel_auto_merge' },
    { action: 'close' },
  ],
};

const PRS = [
  pr(1, NAME_34),
  pr(2, OTHER_34, ARMED),
  pr(3, 'demo/api'),
  pr(4, TOO_LONG),
];
const BOT_PRS = PRS.map((p) => ({
  ...p,
  author: 'renovate[bot]',
  kind: 'dependency',
}));
const RELEASE_PRS = PRS.map((p, i) => ({
  ...p,
  title: `chore(main): release 1.2.${i}`,
  kind: 'release',
}));
const ISSUES = [NAME_34, OTHER_34, 'demo/api', TOO_LONG].map((repo, i) => ({
  forge: 'forgejo',
  repo,
  number: i + 1,
  title: `Webhook deliveries time out under load (${i + 1})`,
  url: `https://example.com/issues/${i + 1}`,
  author: 'demo-user',
  labels: [],
  createdAt: new Date(Date.now() - 86_400_000).toISOString(),
  updatedAt: new Date(Date.now() - (i + 1) * 1000).toISOString(),
}));

// A stack four deep, the most the list indents, all with the same long name.
const STACK = [1, 2, 3, 4].map((position) =>
  pr(position, NAME_34, {
    stack: { position, size: 4 },
    stackChildren: position < 4 ? [position + 1] : [],
    stackedOn:
      position > 1
        ? {
            number: position - 1,
            url: `https://example.com/pull/${position - 1}`,
          }
        : undefined,
  }),
);

const ROWS = '#pr-rows .row, #issue-rows .row';

async function open(
  page: Page,
  width: number,
  {
    path = '/pull-requests.html',
    groupBy = '',
    stacked = false,
    stackOver = {},
    mixed = false,
  }: {
    path?: string;
    groupBy?: string;
    stacked?: boolean;
    stackOver?: Record<string, unknown>;
    // Rows with and without a comment pill and an action, as a real list has.
    mixed?: boolean | 'bare';
  } = {},
) {
  await page.setViewportSize({ width, height: 900 });
  const base =
    path === '/bots.html'
      ? BOT_PRS
      : path === '/releases.html'
        ? RELEASE_PRS
        : PRS;
  // A row with an empty comment or action column is a grid of its own, whose
  // repository column takes what that frees (#5126). These pin the list's own
  // column, so they fill both. The stack stays as it is, and so covers rows of
  // their own grid under an indent.
  const filled = base.map((p, i) =>
    mixed && (mixed === 'bare' || i % 2)
      ? { ...p, allowedActions: [] }
      : { reviewComments: 2, unresolvedThreads: 1, ...p },
  );
  // The stack takes the view's author, kind and title from its first row. A
  // second repository keeps the Group rows by control on the page.
  const prs = stacked
    ? [
        ...STACK.map((p) => ({
          ...p,
          author: base[0].author,
          kind: (base[0] as { kind?: string }).kind,
          title: base[0].title.replace(/\d(?=\)?$)/, String(p.number)),
          ...stackOver,
        })),
        { ...base[2], number: 5, url: 'https://example.com/pull/5' },
      ]
    : filled;
  const issues = path === '/issues.html' ? ISSUES : [];
  await routeImage(
    page,
    LOGO_URL,
    (route: Route) => route.fulfill({ contentType: 'image/png', body: LOGO }),
    'forgejo',
  );
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('forgejo')],
          pullRequests: prs,
          issues,
          // A logo takes room from the name, so measure with one.
          repos: prs.map((p) => ({
            forge: p.forge,
            fullName: p.repo,
            logoUrl: LOGO_URL,
          })),
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto(path);
  await expect(page.locator(ROWS)).toHaveCount(prs.length);
  if (groupBy) {
    await page.locator('#shared-group-select').selectOption(groupBy);
    await expect(page.locator('.group-heading').first()).toBeVisible();
  }
  // A grouped list leaves the logo with the name to the heading (#5857).
  await expect(
    page.locator('#pr-rows .repo-logo, #issue-rows .repo-logo'),
  ).toHaveCount(groupBy ? 0 : prs.length);
  await page.evaluate(() => document.fonts.ready);
}

function measure(page: Page) {
  return page.locator(ROWS).evaluateAll((rows) =>
    rows.map((row) => {
      // A list grouped by repo leaves the name to its heading (#5857).
      const name = (row.querySelector('.repo-name') ??
        document.createElement('span')) as HTMLElement;
      return {
        name: name.textContent ?? '',
        cut: name.scrollWidth > name.clientWidth,
        ellipsis: getComputedStyle(name).textOverflow,
        hover: name.getAttribute('title'),
        repo: (
          row.querySelector('.repo') as HTMLElement
        ).getBoundingClientRect().width,
        title: (
          row.querySelector('.title-cell') as HTMLElement
        ).getBoundingClientRect().width,
        overflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      };
    }),
  );
}

const oneWidth = (rows: { repo: number }[]) =>
  new Set(rows.map((r) => Math.round(r.repo))).size;

// The view, how to open it, and the repo column's width at 1280px: what it
// was before it grew. A grouped list leaves the name to its heading but keeps
// the forge's mark in the cell, so the column holds its width and the grid
// does not move between a flat and a grouped list (#8382).
const VIEWS = [
  ['Pull requests', {}, 180],
  ['grouped by repository', { groupBy: 'repo' }, 180],
  ['Bots', { path: '/bots.html' }, 180],
  ['Releases', { path: '/releases.html' }, 180],
  ['Issues', { path: '/issues.html' }, 280],
  ['Issues grouped', { path: '/issues.html', groupBy: 'repo' }, 280],
] as const;

// The page column stops at 1400px (#6144), which leaves a pull request's repo
// column 12px to grow by and an issue's none, so a 34 character name is cut on
// any screen, with the full name on hover.
for (const [view, options, narrow] of VIEWS) {
  for (const width of [1920, 2560]) {
    // A grouped list leaves the name to the heading.
    if (!('groupBy' in options)) {
      test(`${view}: at ${width}px a 34 character repository name is cut, whole on hover`, async ({
        page,
      }) => {
        await open(page, width, options);
        await expect
          .poll(async () =>
            (await measure(page))
              .filter((r) => r.name.length === 34)
              .map((r) => ({ cut: r.cut, hover: r.hover })),
          )
          .toEqual([
            { cut: true, hover: NAME_34 },
            { cut: true, hover: OTHER_34 },
          ]);
        const rows = await measure(page);
        expect(rows.map((r) => Math.round(r.repo))).toEqual(
          Array(4).fill(Math.max(narrow, 192)),
        );
        expect(rows[0].overflow).toBeLessThanOrEqual(0);
      });
    }
  }

  test(`${view}: at 1280px the repo column is ${narrow}px`, async ({
    page,
  }) => {
    await open(page, 1280, options);
    const rows = await measure(page);
    expect(rows.map((r) => Math.round(r.repo))).toEqual(Array(4).fill(narrow));
  });
}

// A stacked row is indented by its depth, and the indent comes out of the repo
// column, so the rows' titles still start at one x.
for (const [view, options] of VIEWS.slice(0, 4)) {
  for (const width of [1920, 2560]) {
    // A grouped list leaves the name to the heading.
    if (!('groupBy' in options)) {
      test(`${view}: stacked rows stay in line at ${width}px`, async ({
        page,
      }) => {
        await open(page, width, { ...options, stacked: true });
        await expect(page.locator('#pr-rows .stack-member > .row')).toHaveCount(
          4,
        );
        const lefts = await page
          .locator('#pr-rows .row .title-cell')
          .evaluateAll((cells) =>
            cells.map((c) => Math.round(c.getBoundingClientRect().left)),
          );
        expect(new Set(lefts).size).toBe(1);
        for (const r of await measure(page))
          expect(r.title).toBeGreaterThanOrEqual(439.5);
      });
    }
  }
}

// A grouped list keeps its repo cell for the mark, so a stack's band starts
// where it does in a flat list: with the cell, not with the title (#8382).
test('grouped by repository: a stack band starts like a flat list at 1280px', async ({
  page,
}) => {
  const bandOffsets = async (options: { groupBy?: 'repo' }) => {
    await open(page, 1280, { ...options, stacked: true });
    const rows = page.locator('#pr-rows .row:has(> .stack-band)');
    await expect(rows).toHaveCount(4);
    return rows.evaluateAll((all) =>
      all.map((row) => {
        const left = (selector: string) =>
          (row.querySelector(selector) as HTMLElement).getBoundingClientRect()
            .left;
        return Math.round(left(':scope > .stack-band') - left('.title-cell'));
      }),
    );
  };
  const flat = await bandOffsets({});
  const grouped = await bandOffsets({ groupBy: 'repo' });
  expect(grouped).toEqual(flat);
});

// The room a row's repository name has, from where it starts to the end of the
// column, and where the row and its title start.
function nameRooms(page: Page) {
  return page.locator('#pr-rows .row').evaluateAll((rows) =>
    rows.map((row) => {
      const box = (selector: string) =>
        (row.querySelector(selector) as HTMLElement).getBoundingClientRect();
      return {
        room: box('.repo').right - box('.repo-name').left,
        left: row.getBoundingClientRect().left,
        title: box('.title-cell').left,
        titleWidth: box('.title-cell').width,
        author: box('.author').left,
        overflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      };
    }),
  );
}

// The indent of a stack three deep left its name about 37px under 1600px, where
// the column doesn't grow, and ate into what it grew by until about 1890px.
// Short names, so that a row with an empty column can't pass on the room a long
// name asks for (#5126).
// https://github.com/alrayyes/forge-dashboard/issues/5137
const SHARED_COLUMNS = { reviewComments: 2, unresolvedThreads: 1 };
for (const [rows, over] of [
  ['rows with every column filled', SHARED_COLUMNS],
  ['rows with an empty column', {}],
] as const) {
  for (const width of [1280, 1440, 1600, 1750]) {
    test(`${rows}: a stack three deep keeps its repository names at ${width}px`, async ({
      page,
    }) => {
      await open(page, width);
      const unstacked = (await nameRooms(page))[0].room;

      await page.unrouteAll();
      await open(page, width, {
        stacked: true,
        stackOver: { repo: 'demo/web', ...over },
      });
      const stack = page.locator('#pr-rows .stack-member > .row');
      await expect(stack).toHaveCount(4);
      await expect
        .poll(async () =>
          (await nameRooms(page))
            .slice(0, 4)
            .filter((r) => r.room < unstacked - 0.5),
        )
        .toEqual([]);
      const measured = (await nameRooms(page)).slice(0, 4);
      // Each step is still indented, and the columns after the name line up.
      expect(
        measured.map((r) => Math.round(r.left - measured[0].left)),
      ).toEqual([0, 18, 36, 54]);
      for (const column of ['title', 'author'] as const)
        expect(new Set(measured.map((r) => Math.round(r[column]))).size).toBe(
          1,
        );
      for (const r of measured)
        expect(r.titleWidth).toBeGreaterThanOrEqual(150);
      expect(measured[0].overflow).toBeLessThanOrEqual(0);

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
}

// The column starts to grow at a list width set in rem, with a floor in px so
// that a small text size doesn't start it while the title has no room to spare.
for (const [size, percent] of [
  ['12px', 75],
  ['13px', 81.25],
] as const) {
  test(`at 1280px and a ${size} root font the title is no narrower than 220px`, async ({
    page,
  }) => {
    await open(page, 1280);
    await page.addStyleTag({
      content: `html { font-size: ${percent}% !important; }`,
    });
    const rows = await measure(page);
    expect(rows.find((r) => r.name === NAME_34)?.title).toBeGreaterThanOrEqual(
      220,
    );
    expect(Math.round(rows[0].repo)).toBe(180);
  });
}

test('at 1280px the title column is no narrower than 220px', async ({
  page,
}) => {
  await open(page, 1280);
  const rows = await measure(page);
  // The armed row's wider status cell takes from its own title (#4541), so
  // the plain rows carry this one.
  expect(rows.find((r) => r.name === NAME_34)?.title).toBeGreaterThanOrEqual(
    220,
  );
});

for (const width of [1280, 1600, 1920, 2560]) {
  test(`Issues at ${width}px: the columns line up and the title stays readable`, async ({
    page,
  }) => {
    await open(page, width, { path: '/issues.html' });
    const rows = await measure(page);
    expect(oneWidth(rows)).toBe(1);
    expect(rows[0].overflow).toBeLessThanOrEqual(0);
    // 560px is what the title had at 1280px, and it keeps at least that.
    for (const r of rows) expect(r.title).toBeGreaterThanOrEqual(559.5);
  });
}

// The page column is at its 1400px cap from about 1556px (#6144), so every
// width from there on draws the same list.
for (const width of [1280, 1503, 1600, 1601, 1664, 1700, 1800, 1920, 2560]) {
  test(`at ${width}px the columns line up and the title keeps its room`, async ({
    page,
  }) => {
    await open(page, width);
    const rows = await measure(page);
    expect(oneWidth(rows)).toBe(1);
    expect(rows[0].overflow).toBeLessThanOrEqual(0);
    // What the plain row's title had at each of these widths before the
    // column grew is 440px from 1600px up, and it keeps at least that.
    if (width >= 1600) expect(rows[0].title).toBeGreaterThanOrEqual(439.5);
    if (width >= 1600)
      for (const r of rows) expect(r.title).toBeGreaterThanOrEqual(200);
  });
}

for (const path of ['/pull-requests.html', '/issues.html']) {
  test(`${path}: a name too long for the column ends in an ellipsis, with the full name on hover`, async ({
    page,
  }) => {
    await open(page, 1920, { path });
    await expect
      .poll(async () => (await measure(page)).find((r) => r.name === TOO_LONG))
      .toMatchObject({ cut: true, ellipsis: 'ellipsis', hover: TOO_LONG });
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [1280, 1920]) {
      test(`${path}: no axe violations in ${scheme} at ${width}px`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await open(page, width, { path });
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
}

// A row with an empty comment or action column is a grid of its own and took
// its repository column from the longest name in the list, so beside a row
// with both it started its title at another x and cut a name the other row
// showed whole (#470). Every row has the one column, cut at its edge.
for (const [view, options] of [
  ['Pull requests', {}],
  ['Bots', { path: '/bots.html' }],
  ['Releases', { path: '/releases.html' }],
] as const) {
  for (const [width, mixed] of [
    [1280, true],
    [1920, true],
    [1280, 'bare'],
    [1440, 'bare'],
    [1920, 'bare'],
  ] as const) {
    test(`${view}: ${mixed === 'bare' ? 'rows with no comments or action' : 'rows with different columns filled'} share one repo column at ${width}px`, async ({
      page,
    }) => {
      await open(page, width, { ...options, mixed });
      const rows = await page.locator('#pr-rows .row').evaluateAll((list) =>
        list.map((row) => {
          const box = (selector: string) =>
            (
              row.querySelector(selector) as HTMLElement
            ).getBoundingClientRect();
          const name = row.querySelector('.repo-name') as HTMLElement;
          return {
            repo: Math.round(box('.repo').width),
            title: Math.round(box('.title-cell').left),
            cut: name.scrollWidth > name.clientWidth,
            gap: box('.repo').right - name.getBoundingClientRect().right,
            hover: name.getAttribute('title'),
            label: name.textContent?.trim(),
          };
        }),
      );
      expect(new Set(rows.map((r) => r.repo)).size).toBe(1);
      expect(new Set(rows.map((r) => r.title)).size).toBe(1);
      // A cut name runs to the column's edge, within a character's width, and
      // keeps its full name on hover.
      const cut = rows.filter((r) => r.cut);
      expect(cut.length).toBeGreaterThan(0);
      for (const r of cut) {
        expect(r.gap).toBeLessThanOrEqual(8);
        expect(r.hover).toBe(r.label);
      }
    });
  }
}
