import { beforeOpening, board, forgeHealth } from './moved-spec-server';
import {
  AxeBuilder,
  expect,
  Locator,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// Moved whole from tests/status-block-height.spec.ts (#5931): the real Pull
// requests page is mounted over a stand-in server.

// On a list narrower than the one-line row (761px to 1190px) the status block
// of a behind, draft or conflicting pull request (today a row
// draws it for other states, such as blocked by the forge) was as wide as the whole
// status cell and its text wrapped in the cell's width, so the block was
// taller than its words need. It now takes the height of its text and the fix
// button's 30px target and no more.
// https://github.com/alrayyes/forge-dashboard/issues/4600

test.beforeEach(({ page }) => beforeOpening(page));

function pr(number: number, over: Record<string, unknown>) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `PR ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    ...over,
  };
}

const PRS = [
  pr(1, { title: 'Plain' }),
  pr(2, { title: 'Behind', mergeStatus: 'blocked', behind: true }),
  pr(3, { title: 'Blocked', mergeStatus: 'blocked' }),
  pr(4, { title: 'Conflicting', mergeStatus: 'conflicting' }),
];

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        board({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: PRS,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(PRS.length);
}

// Playwright's `filter({ has })`, which the harness does not have.
const rowFor = (page: Page, title: string) => {
  const rows = page.locator('#pr-rows > .row');
  const own = new RegExp(`${title}$`);
  return new Locator(
    () =>
      rows
        .all()
        .filter((el) =>
          [...el.querySelectorAll('.title-text')].some((text) =>
            own.test((text.textContent ?? '').replace(/\s+/g, ' ').trim()),
          ),
        ),
    `row ${title}`,
  );
};

// The row's list is narrower than the one-line layout from 761px to 1190px of
// list width, which is a viewport of 761px up to about 1190px plus the page's
// gutters. 1000px is the audit's measurement.
for (const width of [800, 1000]) {
  test.describe(`status block height at ${width}px (#4600)`, () => {
    for (const title of ['Blocked']) {
      test(`${title}: the block is its text, its fix button and 4px above and below, no more`, async ({
        page,
      }) => {
        await open(page, width);
        const area = rowFor(page, title).locator('.status-area');
        await expect(area).toHaveCount(1);
        const m = await area.evaluate((el) => {
          const text = el.querySelector('.status-area-text') as HTMLElement;
          const fix = el.querySelector(
            '.status-area-fix',
          ) as HTMLElement | null;
          const lines = Array.from(
            text.querySelectorAll('.status-area-message, .status-area-next'),
          ).reduce((sum, n) => sum + n.getBoundingClientRect().height, 0);
          return {
            block: el.getBoundingClientRect().height,
            words: lines,
            fix: fix ? fix.getBoundingClientRect().height : 0,
          };
        });
        // Words and button, with 4px of padding above and below and nothing
        // between them.
        expect(m.block).toBeLessThanOrEqual(m.words + m.fix + 8 + 0.5);
      });
    }

    test('Conflicting is the Conflict chip, with no block', async ({
      page,
    }) => {
      await open(page, width);
      const row = rowFor(page, 'Conflicting');
      await expect(row.locator('.status-area')).toHaveCount(0);
      await expect(row.locator('.merge-pill.conflicting')).toBeVisible();
    });

    test('Update branch keeps its 30px target, and a behind row has no pill and no block', async ({
      page,
    }) => {
      await open(page, width);
      const row = rowFor(page, 'Behind');
      await expect(row.locator('.status-area')).toHaveCount(0);
      await expect(row.locator('.merge-pill.behind')).toHaveCount(0);
      const btn = await row
        .locator('.row-action-bar')
        .getByRole('button', { name: 'Update branch' })
        .boundingBox();
      expect(btn!.height).toBeGreaterThanOrEqual(30);
    });
  });
}

test('the phone card keeps its block padding (#4600)', async ({ page }) => {
  await open(page, 390);
  const pad = await rowFor(page, 'Blocked')
    .locator('.status-area')
    .evaluate((el) => getComputedStyle(el).paddingTop);
  expect(pad).toBe('6px');
});

for (const [label, emulate] of [
  ['light', { colorScheme: 'light' }],
  ['dark', { colorScheme: 'dark' }],
  ['forced colors', { forcedColors: 'active' }],
] as const) {
  test(`axe finds nothing on the status blocks in ${label} (#4600)`, async ({
    page,
  }) => {
    await page.emulateMedia(emulate);
    // The emulation has taken, so the scheme in the name is the one drawn.
    expect(
      matchMedia(
        'forcedColors' in emulate
          ? '(forced-colors: active)'
          : `(prefers-color-scheme: ${emulate.colorScheme})`,
      ).matches,
    ).toBe(true);
    await open(page, 1000);
    await expect(rowFor(page, 'Blocked').locator('.status-area')).toHaveCount(
      1,
    );
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}
