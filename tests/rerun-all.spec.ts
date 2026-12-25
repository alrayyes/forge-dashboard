import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionError } from './action-error-helper';
import { viaActionsDialog } from './actions-dialog-helper';
import { serveChecks } from './checks-feed-helper';
import { PIPELINE } from './ci-pill-name-helper';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// "Rerun failed checks" on the Pull requests and Bots pages (#3236). Who may
// rerun and the wording are pinned in rerun-all.test.ts; these cases pin the
// wiring: the header button, the two groups of the dialog, the requests made
// (none for a row that can't run), and the summary.

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Change number ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'ryankes',
    draft: false,
    ci: 'failure',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    allowedActions: [{ action: 'rerun_checks' }],
    ...overrides,
  };
}

// What GET .../rerunnable answers per pull request number.
type Probes = Record<number, { rerunnable: boolean; reason?: string }>;

async function open(
  page: Page,
  path: '/pull-requests.html' | '/bots.html',
  pullRequests: ReturnType<typeof pr>[],
  probes: Probes,
  opts: {
    forges?: Record<string, unknown>[];
    refuse?: Record<number, string>;
    hidden?: number;
    // Probe answers that fail with a 500 before the real ones.
    probeFailures?: number;
    // A probe waits for its promise before it answers (by pull request number).
    hold?: Record<number, Promise<void>>;
    // Pull requests whose held probe answers 500.
    failHeld?: number[];
  } = {},
) {
  const posts: number[] = [];
  const probed: number[] = [];
  const snapshot = () =>
    JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: opts.forges ?? [forgeHealth('github')],
        pullRequests,
        issues: [],
        repos: [],
        hiddenDrafts: 0,
        hiddenPullRequests: opts.hidden ?? 0,
      }),
    );
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route(/\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: snapshot(),
    }),
  );
  await page.route('**/api/v1/pull-requests/rerunnable*', (route: Route) => {
    const number = Number(
      new URL(route.request().url()).searchParams.get('number'),
    );
    probed.push(number);
    const held = opts.hold?.[number];
    if (held && probed.filter((n) => n === number).length === 1) {
      return held.then(() =>
        opts.failHeld?.includes(number)
          ? route.fulfill({ status: 500, body: 'boom' })
          : route.fulfill({
              status: 200,
              contentType: 'application/json',
              body: JSON.stringify(probes[number] ?? { rerunnable: true }),
            }),
      );
    }
    if (probed.length <= (opts.probeFailures ?? 0))
      return route.fulfill({ status: 500, body: 'boom' });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(probes[number] ?? { rerunnable: true }),
    });
  });
  await page.route('**/api/v1/pull-requests/rerun-checks', (route: Route) => {
    const { number } = route.request().postDataJSON();
    posts.push(number);
    const message = opts.refuse?.[number];
    if (message)
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify(actionError({ code: 'unknown', message })),
      });
    return route.fulfill({ status: 204 });
  });
  await page.goto(path);
  return { posts, probed, pullRequests };
}

const mixed = [
  pr(1),
  pr(2),
  pr(3, { ci: 'success', allowedActions: [] }),
  pr(4),
];
const mixedProbes: Probes = {
  2: {
    rerunnable: false,
    reason: 'no failed GitHub Actions job to rerun on this pull request',
  },
};

// #8419: a stacked pull request has checks of its own, so Rerun failed checks
// counts it and reruns it beside the one it is stacked on.
test('a failing pull request stacked on another is counted and rerun with it', async ({
  page,
}) => {
  const stack = (number: number, over: Record<string, unknown> = {}) =>
    pr(number, {
      stack: {
        position: Math.min(number, 2),
        size: 2,
        id: 'github:acme/app#1',
        members: [1, 2, 3],
        state: 'failure',
      },
      ...over,
    });
  const { posts } = await open(
    page,
    '/pull-requests.html',
    [
      stack(1, { stackChildren: [2] }),
      stack(2, {
        stackedOn: { number: 1, url: 'https://example.com/pull/1' },
        allowedActions: [
          {
            action: 'merge',
            blocked: {
              code: 'stacked',
              message: 'Stacked on #1. Merge that one first.',
            },
          },
          { action: 'rerun_checks', primary: true },
        ],
      }),
      stack(3, { ci: 'success', allowedActions: [] }),
    ],
    {},
  );
  await page.getByRole('button', { name: 'Rerun failed checks (2)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Rerun 2 pull requests?' });
  await expect(dialog.locator('#rerun-all-list > li')).toHaveCount(2);
  await dialog.getByRole('button', { name: 'Rerun 2 pull requests' }).click();
  await expect(page.locator('#rerun-all-status')).toHaveText(
    'Rerun queued for 2.',
  );
  expect(posts).toEqual([1, 2]);
});

for (const [name, path, rows] of [
  ['Pull requests', '/pull-requests.html', mixed],
  [
    'Bots',
    '/bots.html',
    mixed.map((r) => ({ ...r, author: 'dependabot[bot]' })),
  ],
] as const) {
  test.describe(name, () => {
    test('the button counts the failing rows and asks the forge nothing until it is pressed', async ({
      page,
    }) => {
      const { probed } = await open(page, path, [...rows], mixedProbes);
      await expect(
        page.getByRole('button', { name: 'Rerun failed checks (3)' }),
      ).toBeVisible();
      await page.waitForTimeout(300);
      expect(probed).toEqual([]);
    });

    test('the dialog sorts the rows, and confirming asks only the first group', async ({
      page,
    }) => {
      const { posts } = await open(page, path, [...rows], mixedProbes, {
        refuse: { 4: 'The run is too old to rerun.' },
      });
      await page
        .getByRole('button', { name: 'Rerun failed checks (3)' })
        .click();
      const dialog = page.getByRole('dialog', {
        name: 'Rerun 2 pull requests?',
      });
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole('heading', { name: 'Will rerun (2)' }),
      ).toBeVisible();
      await expect(
        dialog.getByRole('heading', { name: "Can't rerun (1)" }),
      ).toBeVisible();
      const will = dialog.locator('#rerun-all-list > li');
      await expect(will).toHaveCount(2);
      await expect(will.nth(0)).toContainText('acme/app #1');
      await expect(will.nth(0)).toContainText('Change number 1');
      const left = dialog.locator('#rerun-all-left-out-list > li');
      await expect(left).toHaveCount(1);
      await expect(left.first()).toContainText('#2');
      await expect(left.first()).toContainText(
        "Failing on an external CI, or no job ran. It can't be rerun from here.",
      );

      await dialog
        .getByRole('button', { name: 'Rerun 2 pull requests' })
        .click();
      await expect(page.locator('#rerun-all-status')).toHaveText(
        'Rerun queued for 1 of 2. 1 refused.',
      );
      expect(posts).toEqual([1, 4]);
      // The run's line is on the page by now (#6190). The refusal is told in
      // a dialog, so no row moves any further.
      const rowTop = (await page.locator('.row').first().boundingBox())?.y;
      // Nothing opens by itself; the notice offers the refusals (#6192).
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.getByRole('button', { name: 'View details' }).click();
      const refusal = page.getByRole('dialog', {
        name: 'Rerun queued for 1 of 2. 1 refused.',
      });
      await expect(refusal.locator('#rerun-all-result')).toContainText(
        'acme/app #4: The run is too old to rerun.',
      );
      await refusal.getByRole('button', { name: 'Close' }).click();
      await expect(refusal).toBeHidden();
      expect((await page.locator('.row').first().boundingBox())?.y).toBe(
        rowTop,
      );
    });
  });
}

test('when no failing row can run the dialog says so and sends nothing', async ({
  page,
}) => {
  const none = { rerunnable: false, reason: 'no failed GitHub Actions job x' };
  const { posts } = await open(
    page,
    '/pull-requests.html',
    [pr(1), pr(2), pr(3)],
    { 1: none, 2: none, 3: none },
  );
  await page.getByRole('button', { name: 'Rerun failed checks (3)' }).click();
  const dialog = page.getByRole('dialog', { name: 'Nothing to rerun' });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('heading', { name: "Can't rerun (3)" }),
  ).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Rerun \d/ })).toBeHidden();
  await expect(page.locator('#rerun-all-button')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  // Now the answers are in, nothing is left to press: the button is gone, and
  // focus moved to a quick filter instead of dropping to the body.
  await expect(page.locator('#rerun-all-button')).toBeHidden();
  // The pill groups stay drawn (#6171), so focus goes to the first one's
  // checked pill (#8585); one forge is configured, so that is CI.
  await expect(
    page.locator(
      '.filter-bar .quick-pills[data-group="ci"] .quick-pill[aria-checked="true"]',
    ),
  ).toBeFocused();
  await expect(page.locator('.rerun-all')).toBeHidden();
  expect(posts).toEqual([]);
});

// The ticket's own case: every failing row already has a rerun queued. The
// button is gone, with no dialog to open and nothing asked of the forge.
test('once every failing row has a rerun queued the button is gone', async ({
  page,
}) => {
  const { posts, probed } = await open(
    page,
    '/pull-requests.html',
    [pr(1), pr(2)],
    {},
  );
  const button = page.locator('#rerun-all-button');
  await button.click();
  await page.getByRole('button', { name: 'Rerun 2 pull requests' }).click();
  await expect.poll(() => posts).toEqual([1, 2]);
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible()) await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeHidden();
  await expect(
    page.getByRole('dialog', { name: 'Nothing to rerun' }),
  ).toHaveCount(0);
  expect(probed).toEqual([1, 2]);
});

// A row's updatedAt moving drops the remembered "no", so after the next
// refresh the button is back with the row counted.
test('the button comes back when an answered row changes and can run', async ({
  page,
}) => {
  const no = { rerunnable: false, reason: 'no failed job to rerun' };
  const probes: Probes = { 1: no };
  const { pullRequests } = await open(
    page,
    '/pull-requests.html',
    [pr(1)],
    probes,
  );
  const button = page.locator('#rerun-all-button');
  await button.click();
  await page.locator('#rerun-all-cancel').click();
  await expect(button).toBeHidden();
  probes[1] = { rerunnable: true };
  pullRequests[0] = pr(1, {
    updatedAt: new Date(Date.now() + 60_000).toISOString(),
  });
  await page.locator('#force-refresh-button').click();
  await expect(
    page.getByRole('button', { name: 'Rerun failed checks (1)' }),
  ).toBeVisible();
});

// A forge that can't be asked: its rows are filed under Can't rerun with the
// reason, and neither the probe nor the rerun is sent.
const spent = {
  limit: 5000,
  remaining: 0,
  resetsAt: new Date(Date.now() + 20 * 60_000).toISOString(),
};
for (const [name, forge] of [
  ['unreachable', forgeHealth('github', { reachable: false })],
  ['rate limited', forgeHealth('github', { restBudget: spent })],
] as const) {
  test(`with a ${name} forge the button is gone and nothing is sent`, async ({
    page,
  }) => {
    const { posts, probed } = await open(
      page,
      '/pull-requests.html',
      [pr(1), pr(2)],
      {},
      { forges: [forge] },
    );
    // Every failing row is left out before any probe, so there is nothing to
    // press and the reason stays on the rows.
    await expect(page.locator('.row').first()).toBeVisible();
    await expect(page.locator('#rerun-all-button')).toBeHidden();
    expect(probed).toEqual([]);
    expect(posts).toEqual([]);
  });
}

test("a Forgejo with no rerun route goes under Can't rerun with its reason, unasked", async ({
  page,
}) => {
  const reason = 'Rerunning checks needs Forgejo 17 or later.';
  const { probed } = await open(
    page,
    '/pull-requests.html',
    [
      pr(1),
      pr(2, {
        forge: 'forgejo',
        repo: 'home/app',
        // The server sends the block on the action itself (#5241).
        allowedActions: [
          {
            action: 'rerun_checks',
            blocked: actionError({
              code: 'rerun_unsupported',
              message: reason,
            }),
          },
        ],
      }),
    ],
    {},
    { forges: [forgeHealth('github'), forgeHealth('forgejo')] },
  );
  await page.getByRole('button', { name: 'Rerun failed checks (1)' }).click();
  await expect(page.locator('#rerun-all-left-out-list > li')).toContainText(
    reason,
  );
  expect(probed).toEqual([1]);
});

test('a filter that hides a failing row takes it out of the count', async ({
  page,
}) => {
  await open(
    page,
    '/pull-requests.html',
    [pr(1), pr(2, { forge: 'forgejo', repo: 'home/app' })],
    {},
    {
      forges: [forgeHealth('github'), forgeHealth('forgejo')],
    },
  );
  await expect(
    page.getByRole('button', { name: 'Rerun failed checks (2)' }),
  ).toBeVisible();
  await page
    .locator('.quick-pills[data-group="forge"] [data-pill="forgejo"]')
    .click();
  await expect(
    page.getByRole('button', { name: 'Rerun failed checks (1)' }),
  ).toBeVisible();
});

for (const [scheme, width] of [
  ['light', 320],
  ['light', 390],
  ['dark', 390],
  ['light', 820],
  ['light', 1280],
  ['dark', 1280],
] as const) {
  test(`the control and dialog fit at ${width}px in ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 800 });
    await open(page, '/pull-requests.html', [...mixed], mixedProbes);
    const button = page.getByRole('button', {
      name: 'Rerun failed checks (3)',
    });
    await expect(button).toBeVisible();
    const axe = async () =>
      expect(
        (
          await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze()
        ).violations,
      ).toEqual([]);
    const fits = () =>
      page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      );
    await axe();
    expect(await fits()).toBe(true);
    if (width < 640) {
      expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await button.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#rerun-all-plan')).toBeVisible();
    await expect(page.locator('#rerun-all-cancel')).toBeFocused();
    await axe();
    expect(await fits()).toBe(true);
    expect(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(
      true,
    );
    if (width < 640) {
      for (const id of ['rerun-all-cancel', 'rerun-all-confirm']) {
        const box = await page.locator(`#${id}`).boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
      }
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('#rerun-all-button')).toBeFocused();
  });
}

// On a desktop the header is as tall with the button as without it, so a row
// turning red moves nothing below it (#3236). At 760px and narrower the bulk
// actions stack under the controls by design (#3755), so a button appearing
// adds its line there; bulk-actions-header.spec.ts pins that layout.
for (const [name, path] of [
  ['Pull requests', '/pull-requests.html'],
  ['Bots', '/bots.html'],
] as const) {
  // The Bots view has no Hidden toggle: those pull requests can't be hidden.
  for (const hidden of name === 'Bots' ? [0] : [0, 2, 12]) {
    for (const width of [820, 1280]) {
      test(`${name}: the header keeps its height when the button appears at ${width}px${hidden ? ` with the Hidden toggle (${hidden} hidden)` : ''}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 800 });
        const author = name === 'Bots' ? 'dependabot[bot]' : 'ryankes';
        const rows = (ci: string) => [
          pr(1, { ci, author }),
          pr(2, { ci, author }),
        ];
        await open(page, path, rows('success'), {}, { hidden });
        await expect(page.locator('.row').first()).toBeVisible();
        await expect(page.locator('#rerun-all-button')).toBeHidden();
        if (hidden)
          await expect(page.locator('#hidden-prs-toggle')).toBeVisible();
        const head = page.locator('.board-head');
        const without = (await head.boundingBox())?.height;
        const rowTop = (await page.locator('.row').first().boundingBox())?.y;

        const withIt = await page.context().newPage();
        await withIt.setViewportSize({ width, height: 800 });
        await open(withIt, path, rows('failure'), {}, { hidden });
        const button = withIt.locator('#rerun-all-button');
        await expect(button).toBeVisible();
        expect(
          (await withIt.locator('.board-head').boundingBox())?.height,
        ).toBe(without);
        expect((await withIt.locator('.row').first().boundingBox())?.y).toBe(
          rowTop,
        );
        // The target never lands on the heading above it.
        const h2 = await withIt.locator('.board-head h1').boundingBox();
        const b = await button.boundingBox();
        if (width <= 560) expect(h2 && b && b.y >= h2.y + h2.height).toBe(true);
        await withIt.close();
      });
    }
  }
}

// Rebase all stays with nothing to do (#8611), so from 761px to 999px the Bots
// header lays out on two lines, as #5896 does for Pull requests: the bulk
// actions share the second with Live. One line more than before, never two.
test('Bots: at 820px the header wraps to two lines with nothing overlapping', async ({
  page,
}) => {
  await page.setViewportSize({ width: 820, height: 800 });
  const rows = [
    pr(1, { ci: 'failure', author: 'dependabot[bot]' }),
    pr(2, { ci: 'failure', author: 'dependabot[bot]' }),
  ];
  await open(page, '/bots.html', rows, {});
  await expect(page.locator('#rerun-all-button')).toBeVisible();
  const box = async (selector: string) => {
    const b = await page.locator(selector).first().boundingBox();
    if (!b) throw new Error(`${selector} is not drawn`);
    return b;
  };
  const sort = await box('select.result-sort');
  const line = [
    await box('#rebase-all-button'),
    await box('#rerun-all-button'),
    await box('.live-control'),
  ];
  const head = await box('.board-head');
  const [rebase, rerun, live] = line;
  expect(rerun.x).toBeGreaterThanOrEqual(rebase.x + rebase.width);
  expect(live.x).toBeGreaterThanOrEqual(rerun.x + rerun.width - 1);
  for (const b of line) {
    // Below Sort, the controls' own 12px away, and nothing below them.
    expect(b.y).toBeGreaterThanOrEqual(sort.y + sort.height);
    expect(b.y - (sort.y + sort.height)).toBeLessThanOrEqual(16);
    expect(head.y + head.height - (b.y + b.height)).toBeLessThanOrEqual(20);
  }
});

// A probe that failed is not remembered: the next press asks again, and the
// button count is right once the dialog is closed.
test('a failed probe is asked again on the next press', async ({ page }) => {
  const { probed } = await open(
    page,
    '/pull-requests.html',
    [pr(1)],
    { 1: { rerunnable: false, reason: 'no failed job to rerun' } },
    { probeFailures: 1 },
  );
  const button = page.locator('#rerun-all-button');
  await button.click();
  const dialog = page.getByRole('dialog');
  await expect(page.locator('#rerun-all-plan')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toHaveText('Rerun failed checks (1)');
  expect(probed).toEqual([1]);
  await button.click();
  await expect(
    page.getByRole('dialog', { name: 'Nothing to rerun' }),
  ).toBeVisible();
  expect(probed).toEqual([1, 1]);
});

// Closing the dialog while a probe is out: the button count is right at once,
// and a probe that then fails is not remembered.
test('closing the dialog mid-probe keeps the count right and retries a failed probe', async ({
  page,
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { probed } = await open(
    page,
    '/pull-requests.html',
    [pr(1), pr(2)],
    { 1: { rerunnable: false, reason: 'no failed job to rerun' } },
    { hold: { 2: held }, failHeld: [2] },
  );
  const button = page.locator('#rerun-all-button');
  await expect(button).toHaveText('Rerun failed checks (2)');
  await button.click();
  await expect(page.locator('#rerun-all-checking')).toBeVisible();
  await expect.poll(() => probed).toEqual([1, 2]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  // Row 1 is answered and cannot run; row 2 is still out.
  await expect(button).toHaveText('Rerun failed checks (1)');
  release();
  await page.waitForTimeout(200);
  await button.click();
  await expect(page.locator('#rerun-all-plan')).toBeVisible();
  expect(probed).toEqual([1, 2, 2]);
});

// An answer that lands after the dialog closed still updates the count.
test('an answer that lands after the dialog closed updates the count', async ({
  page,
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await open(
    page,
    '/pull-requests.html',
    [pr(1)],
    { 1: { rerunnable: false, reason: 'no failed job to rerun' } },
    { hold: { 1: held } },
  );
  const button = page.locator('#rerun-all-button');
  await button.click();
  await expect(page.locator('#rerun-all-checking')).toBeVisible();
  await page.keyboard.press('Escape');
  release();
  await expect(button).toBeHidden();
});

// The count follows a row's own rerun while the forge has yet to answer, and
// takes the row back when the rerun is refused (#5122).
test("a row's own rerun leaves the count until it is refused", async ({
  page,
}) => {
  await open(
    page,
    '/pull-requests.html',
    [pr(1), pr(2)],
    {},
    { refuse: { 1: 'Try again.' } },
  );
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    '**/api/v1/pull-requests/rerun-checks',
    async (route: Route) => {
      await gate;
      await route.fallback();
    },
  );
  const all = page.locator('#rerun-all-button');
  await expect(all).toHaveText('Rerun failed checks (2)');

  await viaActionsDialog(
    page.locator('#pr-rows .row', { hasText: 'Change number 1' }),
    (footer) =>
      footer.getByRole('button', { name: 'Rerun failed checks' }).click(),
  );
  await expect(all).toHaveText('Rerun failed checks (1)');
  release();
  await expect(all).toHaveText('Rerun failed checks (2)');
});

// Holds each rerun request open until the spec lets it go, by number.
async function holdReruns(page: Page) {
  const sent: number[] = [];
  const gates = new Map<number, { open: () => void; done: Promise<void> }>();
  const gate = (n: number) => {
    let found = gates.get(n);
    if (!found) {
      let open = () => {};
      const done = new Promise<void>((resolve) => {
        open = resolve;
      });
      found = { open, done };
      gates.set(n, found);
    }
    return found;
  };
  await page.route('**/api/v1/pull-requests/rerun-checks', async (route) => {
    const { number } = route.request().postDataJSON();
    sent.push(number);
    await gate(number).done;
    await route.fulfill({ status: 204 });
  });
  return { sent, release: (n: number) => gate(n).open() };
}

async function startRerunAll(page: Page, count: number) {
  await page
    .getByRole('button', { name: `Rerun failed checks (${count})` })
    .click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: `Rerun ${count} pull requests` })
    .click();
}

const rowOf = (page: Page, n: number) =>
  page.locator('#pr-rows .row', { hasText: `Change number ${n}` });

// While the run asks for a row, that row's dialog can't ask again, and a row
// asked by hand mid-run is not sent a second time (#5134). The run asks for
// two at once, so rows 1 and 2 are held in flight and row 3 is the one asked
// by hand before the run reaches it.
test('a row is sent once, by the run or by hand', async ({ page }) => {
  await open(page, '/pull-requests.html', [pr(1), pr(2), pr(3), pr(4)], {});
  const { sent, release } = await holdReruns(page);
  await startRerunAll(page, 4);
  await expect.poll(() => sent).toEqual([1, 2]);

  await viaActionsDialog(rowOf(page, 1), async (footer) => {
    await expect(
      footer.getByRole('button', { name: 'Queuing the rerun…' }),
    ).toHaveAttribute('aria-disabled', 'true');
  });
  await viaActionsDialog(rowOf(page, 3), (footer) =>
    footer.getByRole('button', { name: 'Rerun failed checks' }).click(),
  );
  await expect.poll(() => sent).toEqual([1, 2, 3]);
  release(3);
  release(2);
  release(1);
  release(4);

  await expect(page.locator('#rerun-all-status')).toHaveText(
    'Rerun queued for 3.',
  );
  expect(sent).toEqual([1, 2, 3, 4]);
});

// The pipeline dialog does not redraw with the board, so the run has to tell
// its rerun control (#5134).
test('an open pipeline dialog follows the run asking for its row', async ({
  page,
}) => {
  await open(page, '/pull-requests.html', [pr(1), pr(2), pr(3)], {});
  await serveChecks(page, () => [
    {
      name: 'build',
      status: 'completed',
      conclusion: 'failure',
      url: '',
      runId: 1,
    },
  ]);
  await page.reload();
  const { sent, release } = await holdReruns(page);
  await startRerunAll(page, 3);
  await expect.poll(() => sent).toEqual([1, 2]);
  await rowOf(page, 3).getByRole('button', PIPELINE).click();
  const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
  const button = dialog.locator('.pipeline-rerun button');
  await expect(button).toHaveText('Rerun failed checks (1)');

  release(1);
  await expect.poll(() => sent).toEqual([1, 2, 3]);
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  await expect(dialog.locator('.pipeline-rerun-status')).toHaveText(
    'Queuing the rerun…',
  );
  release(3);
  release(2);
  await expect(button).toHaveText('Rerun queued');
});

for (const touch of [false, true]) {
  test.describe(`the dialog on a ${touch ? 'touch screen' : 'desktop'} (#6214)`, () => {
    test.use({ hasTouch: touch, isMobile: touch });

    test(`${touch ? 'names no key' : 'says Esc closes it'}`, async ({
      page,
    }) => {
      await open(page, '/pull-requests.html', [...mixed], mixedProbes);
      await page
        .getByRole('button', { name: 'Rerun failed checks (3)' })
        .click();
      const hint = page.getByRole('dialog').getByText('Esc closes this.');
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(hint).toBeVisible({ visible: !touch });
    });
  });
}
