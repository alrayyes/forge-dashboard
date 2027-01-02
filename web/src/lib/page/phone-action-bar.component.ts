import {
  allowedActionsFixture,
  allowedActionsFor,
  outputFor,
  type StandInPR,
} from '../../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import { fullPullRequest } from '../../../../tests/full-rows-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../data/pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from './pipeline-run-output-harness';

// #4099: on a phone a locked Merge took the whole line and pushed Update
// branch under it, so a row with both spent 107px on its action bar where 55px
// was enough. The locked Merge takes its content width like the plain one, and
// the pair share a line at every phone width, 320px included. The 52px wait
// slot above the bar stays (#1229); only the bar's own height is pinned here.
// The real page is mounted over a stand-in server. Moved whole from
// tests/phone-action-bar.spec.ts (#5931).
const TAP = 44;
// 330 and 333 fit only because of the narrow rule; 340 and 341 sit either side
// of its breakpoint.
const WIDTHS = [320, 330, 333, 340, 341, 360, 390, 412];
const BREAKPOINT = 340;

const table = generated as { forges: Record<string, object> };
const health = () => ({
  forge: 'github',
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges.github },
});

// What a pull request's raw fields leave out, the server works out: the same
// generated table tests/fixtures.ts fills a mock from.
function pr(overrides: Record<string, unknown> = {}) {
  const raw = {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 7,
    title: 'A pull request',
    url: 'https://example.com/pull/7',
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    ...overrides,
  };
  const answer = outputFor(allowedActionsFixture, raw as StandInPR);
  return fullPullRequest({
    allowedActions: allowedActionsFor(raw as StandInPR),
    ...('allowedActions' in overrides && {
      allowedActions: overrides.allowedActions,
    }),
    ...raw,
    status: answer.status,
    kind: answer.kind,
    outOfDate: answer.outOfDate,
  });
}

const snapshot = (pullRequest: ReturnType<typeof pr>) =>
  dashboardBody({
    ...fullDashboard([pullRequest]),
    generatedAt: new Date().toISOString(),
    forges: [health()],
    issues: [],
    repos: [],
    hiddenDrafts: 0,
  });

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

// A reason a person can act on, so Merge stays drawn locked. A plain wait for
// CI draws one line of text instead (#4528).
const LOCKED_MERGE = {
  code: 'blocked_by_protection',
  message: 'A required review is missing',
  next: 'Ask a reviewer to approve',
};

const shapes = {
  'locked Merge + Update branch': {
    ci: 'pending',
    mergeStatus: 'blocked',
    behind: true,
    allowedActions: [
      { action: 'merge', blocked: LOCKED_MERGE },
      { action: 'update_branch' },
    ],
  },
  'plain Merge + Update branch': {
    behind: true,
    allowedActions: [
      { action: 'merge', primary: true },
      { action: 'update_branch' },
    ],
  },
  'only Merge': {},
  'only Update branch': {
    ci: 'pending',
    mergeStatus: 'blocked',
    behind: true,
    allowedActions: [{ action: 'update_branch', primary: true }],
  },
} as const;

async function open(page: Page, pullRequest: ReturnType<typeof pr>) {
  window.EventSource = DeadSource as unknown as typeof EventSource;
  // As tests/server-fixture.ts does: a reader who left the filters open.
  await page.addInitScript(() => {
    localStorage.setItem('forge-board-filters-open', 'yes');
    document.documentElement.setAttribute('data-filters-open', '');
  });
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({ json: snapshot(pullRequest) }),
  );
  await page.goto('/pull-requests.html');
  const row = page.locator('#pr-rows > .row').first();
  await expect(row).toBeVisible();
  return row;
}

const measure = (page: Page) =>
  page.evaluate(() => {
    const row = document.querySelector('#pr-rows > .row');
    if (!row) return { barHeight: 0, buttons: [], overflow: false };
    const rowBox = row.getBoundingClientRect();
    const bar = row.querySelector('.row-action-bar')?.getBoundingClientRect();
    const buttons = [
      ...row.querySelectorAll('.row-action-bar button, .status-cell button'),
    ]
      .map((b) => ({
        el: b,
        label: b.textContent?.trim(),
      }))
      .filter(({ label }) => /^(Merge|Update branch)/.test(label ?? ''))
      .map(({ el: b, label }) => {
        const r = b.getBoundingClientRect();
        return {
          label,
          inBar: !!b.closest('.row-action-bar'),
          x: r.x,
          y: r.y,
          w: r.width,
          h: r.height,
          inside: r.left >= rowBox.left - 0.5 && r.right <= rowBox.right + 0.5,
        };
      });
    return {
      barHeight: bar?.height ?? 0,
      buttons,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    };
  });

for (const [name, extra] of Object.entries(shapes)) {
  for (const width of WIDTHS) {
    test(`${width}px, ${name}: one line, 44px tall, no overflow`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await open(page, pr(extra));
      await expect
        .poll(async () => (await measure(page)).buttons.length)
        .toBeGreaterThan(0);
      const m = await measure(page);
      const msg = JSON.stringify(m);
      expect(m.overflow, msg).toBe(false);
      for (const b of m.buttons) {
        expect(b.h, msg).toBeGreaterThanOrEqual(TAP);
        expect(b.inside, msg).toBe(true);
      }
      // Update branch is a bar button, on Merge's line (#8472).
      const inBar = m.buttons.filter((b) => b.inBar);
      expect(inBar, msg).toHaveLength(m.buttons.length);
      expect(new Set(inBar.map((b) => b.y)).size, msg).toBe(1);
      const merge = m.buttons.find((b) => b.label === 'Merge');
      // A lone action is as wide as its label, in the right-hand slot, not
      // a slab across the card (#5886, which replaced #4502).
      if (merge) expect(merge.w, msg).toBeLessThan(200);
      if (inBar.length === 1 && m.barHeight > 0) {
        expect(m.barHeight, msg).toBeLessThanOrEqual(TAP + 10 + 1 + 4 + 1);
      }
    });
  }
}

test('a locked Merge keeps its height and moves to the right-hand slot when Update branch goes away', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, pr(shapes['locked Merge + Update branch']));
  await expect.poll(async () => (await measure(page)).buttons.length).toBe(2);
  const both = (await measure(page)).buttons.find((b) => b.label === 'Merge')!;
  await page.unroute('**/api/v1/dashboard*');
  const onlyMerge = pr({
    ci: 'pending',
    mergeStatus: 'blocked',
    allowedActions: [{ action: 'merge', blocked: LOCKED_MERGE }],
  });
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({ json: snapshot(onlyMerge) }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row').first()).toBeVisible();
  await expect.poll(async () => (await measure(page)).buttons.length).toBe(1);
  const alone = (await measure(page)).buttons[0];
  expect(alone.label).toBe('Merge');
  // A lone action takes the right-hand slot (#5886): its height holds and it is
  // no wider than a slab across the card, ending where the pair ended.
  expect(alone.w).toBeLessThan(200);
  expect(alone.h).toBeCloseTo(both.h, 0);
  expect(alone.x + alone.w).toBeGreaterThanOrEqual(both.x + both.w);
});

test('axe finds nothing on the locked Merge + Update row in light and dark', async ({
  page,
}) => {
  for (const scheme of ['light', 'dark'] as const) {
    await test.step(scheme, async () => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 320, height: 844 });
      await open(page, pr(shapes['locked Merge + Update branch']));
      const results = await new AxeBuilder({ page })
        .include('#pr-rows')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }
});

const OWN_NOTE = {
  ci: 'success',
  behind: true,
  allowedActions: [
    {
      action: 'merge',
      blocked: {
        code: 'review_required',
        message: 'A review is required',
        next: 'Ask for an approval',
      },
    },
    { action: 'update_branch' },
  ],
};

for (const width of [320, 390]) {
  test(`${width}px: a locked Merge that prints its own note keeps the full line`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const row = await open(page, pr(OWN_NOTE));
    await expect(row.locator('.row-action-locked-visible')).toBeVisible();
    const m = await measure(page);
    const wrap = await row.locator('.row-action-locked-visible').boundingBox();
    const bar = await row.locator('.row-action-bar').boundingBox();
    const msg = JSON.stringify({ m, wrap, bar });
    expect(wrap?.width, msg).toBeGreaterThanOrEqual((bar?.width ?? 0) - 1);
    const update = m.buttons.find((b) => b.label === 'Update branch');
    const merge = m.buttons.find((b) => b.label === 'Merge');
    expect(update?.inside, msg).toBe(true);
    expect(update?.inBar, msg).toBe(true);
    expect(merge?.inBar, msg).toBe(true);
    expect(m.overflow, msg).toBe(false);
  });
}

test('1280px: the desktop row bar sits in its own slot', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const row = await open(page, pr(shapes['locked Merge + Update branch']));
  await expect(row.locator('.row-action-bar')).toHaveCSS('display', 'flex');
  const m = await measure(page);
  expect(m.buttons.length).toBeGreaterThan(0);
  for (const b of m.buttons) expect(b.h).toBeLessThan(TAP);
});
