import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// #5127: that a forge isn't answering is said once above the list. An affected
// row carries a short "Earlier data" marker, and still says why to a screen
// reader.

const WHY =
  "Showing data. The forge isn't answering yet, so this may be an earlier answer, and no action can run until it does.";
const STALE = { code: 'forge_unreachable', message: WHY };
// The row's own words, which stay true on a held board (#5169).
const ROW_WHY =
  "This may be an earlier answer, shown because the forge hadn't answered. No action can run on this row until it updates.";
const HELD = {
  code: 'held',
  message:
    'Runs are held for approval. Approve the workflow runs on the forge first.',
};

const ago = () => new Date(Date.now() - 10 * 60_000).toISOString();
const starting = () =>
  forgeHealth('github', {
    reachable: false,
    starting: true,
    staleSince: ago(),
  });
const outage = () =>
  forgeHealth('github', {
    reachable: false,
    errorKind: 'unreachable',
    error: 'timeout',
    staleSince: ago(),
  });
const up = () => forgeHealth('github');

const pr = (n: number, over: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: 'alrayyes/demo',
  number: n,
  title: `Pull request ${n}`,
  url: `https://example.com/${n}`,
  author: 'claude',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date(Date.now() - n * 1000).toISOString(),
  mergeStatus: 'blocked',
  behind: false,
  kind: 'regular',
  ...over,
});
const stale = (n: number, over: Record<string, unknown> = {}) =>
  pr(n, {
    status: STALE,
    allowedActions: [{ action: 'merge', blocked: STALE }],
    ...over,
  });
const elsewhere = pr(3, { forge: 'forgejo', mergeStatus: 'mergeable' });

type State = { forges: unknown[]; prs: unknown[] };

async function open(
  page: Page,
  state: State,
  path = '/pull-requests.html',
  drawn = state.prs.length,
) {
  await page.route(
    /\/api\/v1\/dashboard(\/refresh|\/stream)?(\?.*)?$/,
    (route: Route) => {
      if (route.request().url().includes('/stream')) return route.abort();
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: state.forges,
            pullRequests: state.prs,
            issues: [],
            repos: [],
            hiddenDrafts: 0,
          }),
        ),
      });
    },
  );
  await page.goto(path);
  await expect(page.locator('#pr-rows .row')).toHaveCount(drawn);
}

const row = (page: Page, n: number) =>
  page.locator('#pr-rows .row', { hasText: `Pull request ${n}` });
const title = (page: Page, n: number) => row(page, n).locator('button.title');

async function expectAxeClean(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

// The refresh is sent from script, so nothing but the redraw could move focus.
const refresh = (page: Page) =>
  page.evaluate(() => document.getElementById('force-refresh-button')?.click());

for (const width of [390, 1280]) {
  test(`${width}px: a starting forge is said once above the list, and its rows are marked`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, {
      forges: [starting(), forgeHealth('forgejo')],
      prs: [stale(1), stale(2), elsewhere],
    });

    const notice = page.locator('#earlier-data-notice');
    await expect(notice).toHaveCount(1);
    await expect(notice).toHaveAttribute('role', 'status');
    await expect(notice).toHaveText(
      'Forge Board is starting up, so rows marked Earlier data are saved from 10m ago until GitHub answers, and no action can run on them until then.',
    );

    for (const n of [1, 2]) {
      await expect(row(page, n).locator('.earlier-data')).toContainText(
        'Earlier data',
      );
      await expect(row(page, n).locator('.status-area')).toHaveCount(0);
      await expect(title(page, n)).toHaveAccessibleDescription(ROW_WHY);
    }
    await expect(row(page, 3).locator('.earlier-data')).toHaveCount(0);
    await expectNoOverflow(page);
    await expectAxeClean(page);
  });

  test(`${width}px: an unreachable forge is named by the one notice`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, { forges: [outage()], prs: [stale(1), stale(2)] });

    await expect(page.locator('#earlier-data-notice')).toHaveCount(1);
    await expect(page.locator('#earlier-data-notice')).toContainText(
      "GitHub isn't answering yet",
    );
    await expect(page.locator('#pr-rows .earlier-data')).toHaveCount(2);
    await expectNoOverflow(page);
    await expectAxeClean(page);
  });

  test(`${width}px: a bot row's locked actions are described by its marker`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const bot = stale(1, {
      kind: 'dependency',
      author: 'dependabot',
      allowedActions: [
        { action: 'merge', blocked: STALE },
        { action: 'bot_rebase', blocked: STALE },
        { action: 'bot_recreate' },
      ],
    });
    // The second host of the kind still answers, so the buttons stay drawn.
    await open(page, { forges: [starting(), up()], prs: [bot] }, '/bots.html');

    await expect(row(page, 1).locator('.status-area')).toHaveCount(0);
    await expect(
      row(page, 1).getByRole('button', { name: /Dependabot: Rebase/ }),
    ).toHaveAccessibleDescription(ROW_WHY);
    // Current health says GitHub answers, so nothing above the list says
    // otherwise.
    await expect(page.locator('#earlier-data-notice')).toHaveCount(0);
    await expectAxeClean(page);
  });
}

// Opens the page with a stream the test pushes snapshots into, so one can
// arrive that nobody asked for, which is what a paused board holds.
async function openStreamed(page: Page, state: State) {
  await page.addInitScript(() => {
    const stub = window as unknown as {
      EventSource: unknown;
      __es?: unknown;
    };
    stub.EventSource = class {
      onmessage: ((e: { data: string }) => void) | null = null;
      constructor() {
        stub.__es = this;
      }
      close() {}
      addEventListener() {}
    };
  });
  await open(page, state);
  await page.waitForFunction(
    () =>
      (window as unknown as { __es?: { onmessage: unknown } }).__es
        ?.onmessage != null,
  );
}

const push = (page: Page, state: State) =>
  page.evaluate(
    (data) => {
      (
        window as unknown as {
          __es: { onmessage: (e: { data: string }) => void };
        }
      ).__es.onmessage({ data });
    },
    JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: state.forges,
        pullRequests: state.prs,
        issues: [],
      }),
    ),
  );

for (const [name, down] of [
  ['starting', starting],
  ['unreachable', outage],
] as const) {
  test(`a ${name} forge that recovers while updates are paused is not said to be down`, async ({
    page,
  }) => {
    await openStreamed(page, { forges: [down()], prs: [stale(1), stale(2)] });
    await page.getByRole('switch', { name: 'Live updates' }).click();

    await push(page, { forges: [up()], prs: [pr(1), pr(2)] });

    await expect(page.locator('#earlier-data-notice')).toHaveCount(0);
    // The rows themselves are held, as paused rows are.
    await expect(page.locator('#pr-rows .earlier-data')).toHaveCount(2);
    // What a held row's marker says is still true (#5169).
    await expect(title(page, 1)).toHaveAccessibleDescription(ROW_WHY);
    await expect(row(page, 1).locator('.earlier-data')).not.toHaveAttribute(
      'title',
      /isn't answering/,
    );
  });
}

for (const width of [390, 1280]) {
  const behind = () =>
    stale(1, {
      behind: true,
      allowedActions: [{ action: 'update_branch', blocked: STALE }],
    });
  const updateBranch = (page: Page) =>
    row(page, 1).getByRole('button', { name: 'Update branch', exact: true });

  for (const [then, latest] of [
    ['is still listed', [pr(1, { behind: true })]],
    ['has gone', []],
  ] as const) {
    test(`${width}px: a held row's locked button stops naming a recovered forge when the row ${then}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await openStreamed(page, { forges: [outage()], prs: [behind()] });
      await page.getByRole('switch', { name: 'Live updates' }).click();

      await push(page, { forges: [up()], prs: [...latest] });

      await expect(updateBranch(page)).toHaveAccessibleDescription(ROW_WHY);
      await expect(updateBranch(page)).toHaveAttribute('aria-disabled', 'true');
      await expectNoOverflow(page);
      await expectAxeClean(page);
    });
  }

  test(`${width}px: a held row's locked button says why while the forge is still down`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openStreamed(page, { forges: [outage(), up()], prs: [behind()] });
    await page.getByRole('switch', { name: 'Live updates' }).click();

    await push(page, { forges: [outage(), up()], prs: [behind()] });

    await expect(updateBranch(page)).toHaveAccessibleDescription(WHY);
    await expectNoOverflow(page);
    await expectAxeClean(page);
  });
}

const markedThenNot = [
  ...Array.from({ length: 25 }, (_, i) => stale(i + 1)),
  pr(26),
];

for (const [name, down, said] of [
  ['starting', starting, '#earlier-data-notice'],
  ['unreachable', outage, '#earlier-data-notice'],
] as const) {
  test(`filtering and paging leave the sentence of a ${name} forge where it is`, async ({
    page,
  }) => {
    await open(
      page,
      { forges: [down()], prs: markedThenNot },
      '/pull-requests.html',
      25,
    );
    const sentence = page.locator(said);
    await sentence.evaluate((el) => {
      el.dataset.seen = 'yes';
    });
    const filter = page.locator('#title-filter');
    const top = (await filter.boundingBox())?.y;
    const unmoved = async () => {
      await expect(sentence).toHaveAttribute('data-seen', 'yes');
      // The filter box itself settles by half a pixel once typed into.
      const now = (await filter.boundingBox())?.y ?? 0;
      expect(Math.abs(now - (top ?? 0))).toBeLessThan(2);
    };

    await filter.fill('Pull request 26');
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(page.locator('#pr-rows .earlier-data')).toHaveCount(0);
    await unmoved();

    await filter.fill('');
    await expect(page.locator('#pr-rows .row')).toHaveCount(25);
    await unmoved();

    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.locator('#pr-rows .row')).toHaveCount(1);
    await expect(sentence).toHaveAttribute('data-seen', 'yes');
  });
}

test('a starting forge beside an unreachable one names each once', async ({
  page,
}) => {
  await open(page, {
    forges: [
      outage(),
      forgeHealth('forgejo', {
        reachable: false,
        starting: true,
        staleSince: ago(),
      }),
    ],
    prs: [stale(1), stale(3, { forge: 'forgejo' })],
  });

  await expect(page.locator('#earlier-data-notice')).toHaveCount(1);
  await expect(page.locator('#earlier-data-notice')).toContainText(
    "GitHub isn't answering yet, and Forgejo is still starting up",
  );
});

test('a row-specific status stays on its row, unmarked', async ({ page }) => {
  await open(page, {
    forges: [starting()],
    prs: [stale(1), pr(2, { status: HELD })],
  });

  await expect(row(page, 2).locator('.status-area-message')).toHaveText(
    HELD.message,
  );
  await expect(row(page, 2).locator('.earlier-data')).toHaveCount(0);
});

test('an unconfirmed conflict says why, and leaves the earlier answer to the notice', async ({
  page,
}) => {
  await open(page, {
    forges: [starting()],
    prs: [stale(1, { mergeStatus: 'conflicting', conflictConfirmed: false })],
  });

  const reason = row(page, 1).locator('.merge-where');
  await expect(reason).toContainText('No merge or update has been refused');
  await expect(reason).not.toContainText("isn't answering");
});

test('the notice is not redrawn by the same news, and goes with the markers without moving focus', async ({
  page,
}) => {
  const state: State = { forges: [starting()], prs: [stale(1), stale(2)] };
  await open(page, state);
  const notice = page.locator('#earlier-data-notice');
  await expect(notice).toHaveCount(1);
  await notice.evaluate((el) => {
    el.dataset.seen = 'yes';
  });

  // Filtering redraws the rows with the same news.
  await page.locator('#title-filter').fill('Pull request 1');
  await expect(page.locator('#pr-rows .row')).toHaveCount(1);
  await expect(notice).toHaveAttribute('data-seen', 'yes');
  await page.locator('#title-filter').fill('');
  await expect(page.locator('#pr-rows .row')).toHaveCount(2);

  const navLink = page.getByRole('navigation').getByRole('link').first();
  await navLink.focus();
  state.forges = [up()];
  state.prs = [pr(1), pr(2)];
  await refresh(page);

  await expect(notice).toHaveCount(0);
  await expect(page.locator('#pr-rows .earlier-data')).toHaveCount(0);
  await expect(navLink).toBeFocused();
});
