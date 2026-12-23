import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// One placement rule for the three bulk actions (#3755): Update all, Rerun
// failed checks and Rebase all sit in the header's controls block, before the
// live control (#5896), as secondary (outlined) buttons. No strip under the
// header. On a phone they stack, one full-width 44px button a line.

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
    behind: true,
    allowedActions: [{ action: 'update_branch' }, { action: 'rerun_checks' }],
    ...overrides,
  };
}

async function open(
  page: Page,
  path: '/pull-requests.html' | '/bots.html',
  rows: ReturnType<typeof pr>[],
  hold?: Promise<void>,
  hidden = 0,
) {
  const snapshot = () =>
    JSON.stringify(
      dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [forgeHealth('github')],
        pullRequests: rows,
        issues: [],
        repos: [],
        hiddenDrafts: 0,
        hiddenPullRequests: hidden,
      }),
    );
  await page.route('**/api/v1/dashboard/stream*', (r: Route) => r.abort());
  await page.route(/\/api\/v1\/dashboard(\/refresh)?(\?.*)?$/, (r: Route) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: snapshot(),
    }),
  );
  await page.route('**/api/v1/pull-requests/rerunnable*', (r: Route) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ rerunnable: true }),
    }),
  );
  await page.route(
    '**/api/v1/pull-requests/update-branch',
    async (r: Route) => {
      if (hold) await hold;
      await r.fulfill({ status: 204 });
    },
  );
  await page.goto(path);
}

const SIZES = [360, 390, 820, 1280];
const bots = [
  pr(1, {
    author: 'dependabot[bot]',
    allowedActions: [
      { action: 'rerun_checks' },
      { action: 'bot_rebase' },
      { action: 'bot_recreate' },
    ],
  }),
];

// WCAG relative luminance contrast of two CSS rgb() strings.
function ratio(a: string, b: string): number {
  const lum = (c: string) => {
    const [r, g, bl] = (c.match(/[\d.]+/g) ?? []).slice(0, 3).map((v) => {
      const s = Number(v) / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of SIZES) {
    test(`Update all and Rerun sit in the header controls at ${width}px, ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 900 });
      await open(page, '/pull-requests.html', [pr(1), pr(2)]);
      const update = page.getByRole('button', { name: 'Update all (2)' });
      const rerun = page.getByRole('button', {
        name: 'Rerun failed checks (2)',
      });
      await expect(update).toBeVisible();
      await expect(rerun).toBeVisible();
      await expect(page.locator('section.board > .update-all')).toHaveCount(0);

      const read = () =>
        page.evaluate(() => {
          const r = (s: string) =>
            document.querySelector(s)!.getBoundingClientRect();
          const css = (s: string) =>
            getComputedStyle(document.querySelector(s)!);
          const surface = getComputedStyle(document.body)
            .getPropertyValue('--surface')
            .trim();
          return {
            controls: r('.board-head-controls'),
            head: r('.board-head'),
            live: r('.live-control'),
            update: r('#update-all-button'),
            rerun: r('#rerun-all-button'),
            color: css('#update-all-button').color,
            bg: css('#update-all-button').backgroundColor,
            border: css('#update-all-button').borderTopColor,
            surfaceVar: surface,
            scrollW: document.documentElement.scrollWidth,
            innerW: window.innerWidth,
          };
        });
      // Re-read until every check holds, so a header still laying out after
      // the render doesn't fail the spec on one read.
      await expect
        .poll(async () => {
          const m = await read();
          const checks: [string, boolean][] = [
            // Inside the header, after the live control.
            ['update above the header', m.update.top >= m.head.top],
            ['update below the header', m.update.bottom <= m.head.bottom + 8],
            ['page scrolls sideways', m.scrollW <= m.innerW],
            // Contrast: text 4.5:1, border 3:1 against the button's own fill.
            ['text contrast under 4.5', ratio(m.color, m.bg) >= 4.5],
            ['border contrast under 3', ratio(m.border, m.bg) >= 3],
          ];
          if (width <= 760) {
            // Stacked: one per line, full width, at least 44px.
            checks.push(
              ['update under 44px', m.update.height >= 44],
              ['rerun under 44px', m.rerun.height >= 44],
              ['rerun not below update', m.rerun.top >= m.update.bottom],
              ['update not full width', m.update.width > width - 80],
              ['live not below rerun', m.live.top > m.rerun.bottom - 1],
            );
          } else {
            // Desktop: the buttons, then the live control.
            checks.push(
              // Below 1000px "N hidden" leaves no room for the live control on
              // the buttons' line, so it wraps below them, as in the mockups.
              // At 1280px it stays strictly after them.
              [
                'live not after rerun',
                m.live.left > m.rerun.right - 1 ||
                  (width < 1000 && m.live.top >= m.rerun.bottom - 1),
              ],
              ['rerun not after update', m.rerun.left > m.update.right - 1],
              ['update under 28px', m.update.height >= 28],
            );
          }
          return checks
            .filter(([, ok]) => !ok)
            .map(([what]) => `${what} (${JSON.stringify(m)})`);
        })
        .toEqual([]);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });
  }

  test(`Rebase all sits in the Bots header at 390px, ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 390, height: 900 });
    await open(page, '/bots.html', bots);
    const rebase = page.getByRole('button', { name: /^Rebase all/ });
    await expect(rebase).toBeVisible();
    await expect
      .poll(async () => (await rebase.boundingBox())?.height ?? 0)
      .toBeGreaterThanOrEqual(44);
    await expect(page.locator('section.board > .rebase-all')).toHaveCount(0);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test('Updating 2 of 2 keeps the idle width and full-contrast text', async ({
  page,
}) => {
  let release!: () => void;
  const hold = new Promise<void>((res) => {
    release = res;
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, '/pull-requests.html', [pr(1), pr(2)], hold);
  const button = page.locator('#update-all-button');
  await expect(button).toBeVisible();
  const idle = (await button.boundingBox())!;
  await button.click();
  await page
    .getByRole('button', { name: /^Update \d+ pull requests?$/ })
    .click();
  await expect(button).toHaveText(/Updating 0 of 2/);
  const busy = (await button.boundingBox())!;
  expect(Math.abs(busy.width - idle.width)).toBeLessThan(1);
  expect(Math.abs(busy.x - idle.x)).toBeLessThan(1);
  await expect(button).toHaveCSS('opacity', '1');
  release();
});

// The tab order is the reading order (WCAG 2.4.3, 1.3.2): the focusable
// controls of the header, in DOM order, are also in visual order (top to
// bottom, then left to right).
for (const width of [390, 1280]) {
  test(`the header's tab order is its visual order at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/pull-requests.html', [pr(1), pr(2)], undefined, 2);
    await expect(page.locator('#hidden-prs-toggle')).toBeVisible();
    await expect(page.locator('#update-all-button')).toBeVisible();
    const readOrder = () =>
      page.evaluate(() => {
        const items = [
          ...document.querySelectorAll<HTMLElement>(
            '.board-head-controls button, .board-head-controls a',
          ),
        ].filter((el) => el.getClientRects().length > 0);
        const dom = items.map((el) => el.id || el.textContent?.trim() || '?');
        const visual = [...items]
          .sort((a, b) => {
            const ra = a.getBoundingClientRect();
            const rb = b.getBoundingClientRect();
            // Same line within a few pixels counts as one row.
            return Math.abs(ra.top - rb.top) > 8
              ? ra.top - rb.top
              : ra.left - rb.left;
          })
          .map((el) => el.id || el.textContent?.trim() || '?');
        return { dom, visual };
      });
    // Re-read until the DOM and visual orders agree, so a header still
    // laying out doesn't fail it on one read.
    await expect
      .poll(async () => {
        const o = await readOrder();
        return o.dom.join('|') === o.visual.join('|') ? 'same' : o;
      })
      .toBe('same');
    const order = await readOrder();
    expect(order.dom).toContain('update-all-button');
    expect(order.dom).toContain('hidden-prs-toggle');
    expect(order.dom).toEqual(order.visual);
    // And Tab really walks it.
    await page.locator('#hidden-prs-toggle').focus();
    const walked: string[] = [];
    while (walked.length < order.dom.length) {
      const stop = await page.evaluate(() => {
        const el = document.activeElement;
        // Sort and Group are selects, outside the list being walked.
        if (el?.tagName === 'SELECT') return null;
        return el?.id || el?.textContent?.trim() || '?';
      });
      if (stop !== null) walked.push(stop);
      await page.keyboard.press('Tab');
    }
    expect(walked).toEqual(order.dom);
  });
}

// A header with the buttons is as tall as one without them, on a desktop, so
// a row turning failing or behind moves nothing below it. A tablet header
// wraps the buttons to a second line, as the design draws it (#5896).
for (const width of [1280, 1440]) {
  test(`the header height doesn't change when the buttons appear at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const quiet = pr(1, { ci: 'success', behind: false, allowedActions: [] });
    await open(page, '/pull-requests.html', [quiet, { ...quiet, number: 2 }]);
    await expect(page.locator('#result-count')).toHaveText(/pull requests/);
    await expect(page.locator('.bulk-action:not([hidden])')).toHaveCount(0);
    const without = (await page.locator('.board-head').boundingBox())?.height;
    const rowTop = (await page.locator('.row').first().boundingBox())?.y;

    const other = await page.context().newPage();
    await other.setViewportSize({ width, height: 900 });
    await open(other, '/pull-requests.html', [pr(1), pr(2)]);
    await expect(other.locator('#update-all-button')).toBeVisible();
    await expect(other.locator('#rerun-all-button')).toBeVisible();
    const withIt = (await other.locator('.board-head').boundingBox())?.height;
    expect(withIt).toBe(without);
    expect((await other.locator('.row').first().boundingBox())?.y).toBe(rowTop);
    await other.close();
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`an unavailable Rebase all looks unavailable and stays readable, ${scheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 900 });
    // Out of date, but no rebase is offered: shown and unavailable.
    await open(page, '/bots.html', [
      pr(1, {
        author: 'dependabot[bot]',
        allowedActions: [{ action: 'rerun_checks' }],
      }),
    ]);
    const button = page.locator('#rebase-all-button');
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    const read = () =>
      button.evaluate((el) => {
        const c = getComputedStyle(el);
        return {
          color: c.color,
          bg: c.backgroundColor,
          border: c.borderTopColor,
          style: c.borderTopStyle,
          accent: getComputedStyle(document.documentElement)
            .getPropertyValue('--accent')
            .trim(),
          // The tokens, resolved, so the test names the colours and not only
          // a ratio any grey could pass.
          ink2: resolve('--ink-2'),
          ink3: resolve('--ink-3'),
        };
        function resolve(token: string) {
          const probe = document.createElement('i');
          probe.style.color = `var(${token})`;
          document.body.append(probe);
          const value = getComputedStyle(probe).color;
          probe.remove();
          return value;
        }
      });
    // Re-read until the dashed, tokened button settles, so a late theme
    // paint doesn't fail it on one read.
    await expect
      .poll(async () => {
        const m = await read();
        const checks: [string, boolean][] = [
          ['border not dashed', m.style === 'dashed'],
          ['text is not ink-2', m.color === m.ink2],
          ['border is not ink-3', m.border === m.ink3],
          ['text contrast under 4.5', ratio(m.color, m.bg) >= 4.5],
          ['border contrast under 3', ratio(m.border, m.bg) >= 3],
        ];
        return checks
          .filter(([, ok]) => !ok)
          .map(([what]) => `${what} (${JSON.stringify(m)})`);
      })
      .toEqual([]);
    // Not the accent of an available button.
    const live = page.locator('#rerun-all-button');
    await expect(live).toBeVisible();
    const accent = await live.evaluate((el) => getComputedStyle(el).color);
    await expect.poll(async () => (await read()).color !== accent).toBe(true);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test('both actions and the Hidden toggle fit 320px without overlap', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await open(page, '/pull-requests.html', [pr(1), pr(2)], undefined, 2);
  // Re-read until nothing overlaps and the page doesn't scroll sideways.
  await expect
    .poll(async () => {
      const boxes = await page.evaluate(() =>
        [
          '.live-control',
          '#hidden-prs-toggle',
          '#update-all-button',
          '#rerun-all-button',
        ].map((s) => {
          const r = document.querySelector(s)?.getBoundingClientRect();
          return {
            s,
            l: r?.left ?? 0,
            r: r?.right ?? 0,
            t: r?.top ?? 0,
            b: r?.bottom ?? 0,
          };
        }),
      );
      const problems: string[] = [];
      for (const [i, a] of boxes.entries())
        for (const b of boxes.slice(i + 1))
          if (
            !(
              a.r <= b.l + 0.5 ||
              b.r <= a.l + 0.5 ||
              a.b <= b.t + 0.5 ||
              b.b <= a.t + 0.5
            )
          )
            problems.push(`${a.s} overlaps ${b.s} (${JSON.stringify([a, b])})`);
      const [scrollW, clientW] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      if (scrollW > clientW)
        problems.push(`page scrolls sideways (${scrollW} > ${clientW})`);
      return problems;
    })
    .toEqual([]);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});

test('forced colors keep the buttons visible with a border', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, '/pull-requests.html', [pr(1), pr(2)]);
  for (const id of ['#update-all-button', '#rerun-all-button']) {
    await expect
      .poll(async () => {
        const m = await page.locator(id).evaluate((el) => {
          const c = getComputedStyle(el);
          return {
            width: Number.parseFloat(c.borderTopWidth),
            style: c.borderTopStyle,
            color: c.color,
            bg: c.backgroundColor,
          };
        });
        // Forced colors map text and fill to different system colors.
        const checks: [string, boolean][] = [
          ['border under 1px', m.width >= 1],
          ['no border style', m.style !== 'none'],
          ['text and fill match', m.color !== m.bg],
        ];
        return checks
          .filter(([, ok]) => !ok)
          .map(([what]) => `${id}: ${what} (${JSON.stringify(m)})`);
      })
      .toEqual([]);
  }
});

// A phone held sideways is 375px tall: stacked 44px buttons would push the
// first list row off the screen (#3406). In a short landscape viewport the
// buttons share one line.
for (const size of [
  { width: 667, height: 375 },
  { width: 844, height: 390 },
]) {
  test(`both actions share one line and a row shows at ${size.width}x${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await open(page, '/pull-requests.html', [pr(1), pr(2)]);
    const update = page.locator('#update-all-button');
    const rerun = page.locator('#rerun-all-button');
    await expect(update).toBeVisible();
    await expect(rerun).toBeVisible();
    await expect
      .poll(async () => {
        const u = await update.boundingBox();
        const r = await rerun.boundingBox();
        const row = await page.locator('#pr-rows > .row').first().boundingBox();
        return {
          sameLine: Math.abs((u?.y ?? 0) - (r?.y ?? 99)) < 2,
          rowShows: (row?.y ?? size.height) + 24 <= size.height,
          updateY: u?.y,
          rerunY: r?.y,
          rowY: row?.y,
        };
      })
      .toMatchObject({ sameLine: true, rowShows: true });
  });
}

// From 761px to 999px the Pull requests header lays out as in the #5896
// mockups: the heading shares the first line with the count, "N hidden", Sort
// and Group, and the second holds the bulk actions with the live control.
for (const width of [768, 820]) {
  test(`the heading and Sort share a line, and Live shares the next with the bulk actions at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(
      page,
      '/pull-requests.html',
      [pr(1), pr(2), pr(3), pr(4)],
      undefined,
      1,
    );
    await expect(
      page.getByRole('button', { name: 'Update all (4)' }),
    ).toBeVisible();
    await expect(page.locator('#hidden-prs-toggle')).toBeVisible();
    const box = async (selector: string) => {
      const b = await page.locator(selector).first().boundingBox();
      if (!b) throw new Error(`${selector} is not drawn`);
      return b;
    };
    const h1 = await box('.board-head h1');
    const sort = await box('select.result-sort');
    const update = await box('#update-all-button');
    const rerun = await box('#rerun-all-button');
    const live = await box('.live-control');
    const head = await box('.board-head');
    const overlap = (a: { y: number; height: number }, b: typeof a) =>
      a.y < b.y + b.height && b.y < a.y + a.height;
    // First line: the heading with Sort.
    expect(overlap(h1, sort)).toBe(true);
    expect(sort.x).toBeGreaterThan(h1.x + h1.width);
    // Second line: the buttons and Live, below Sort, side by side.
    expect(overlap(update, live)).toBe(true);
    expect(overlap(rerun, live)).toBe(true);
    expect(update.y).toBeGreaterThanOrEqual(sort.y + sort.height);
    expect(live.x).toBeGreaterThan(rerun.x + rerun.width - 1);
    // No taller than the two lines need: the gap between them is the
    // controls' own 12px, and the header's padding is all that is left.
    expect(update.y - (sort.y + sort.height)).toBeLessThanOrEqual(16);
    expect(head.y + head.height - (live.y + live.height)).toBeLessThanOrEqual(
      20,
    );
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
}

// On a phone every control in the header is a 44px target (#5896), "N hidden"
// among them. It stays the 30px control it is from 761px up, and axe is clean
// at each width with the hidden list closed and then open.
for (const [width, min] of [
  [390, 44],
  [768, 30],
  [1280, 30],
] as const) {
  test(`"N hidden" has a ${min}px hit area and axe is clean at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/pull-requests.html', [pr(1), pr(2)], undefined, 2);
    const toggle = page.locator('#hidden-prs-toggle');
    await expect(toggle).toBeVisible();
    // A filter pill is 32px tall and reaches 44px on a phone through its
    // ::after, so measure what a finger hits, not the drawn box.
    const size = await toggle.boundingBox();
    const reach = await toggle.evaluate(
      (el, box) => {
        const hit = (y: number) =>
          document.elementFromPoint(box.x + box.width / 2, y) === el;
        let up = 0;
        while (hit(box.y - up - 1)) up++;
        let down = 0;
        while (hit(box.y + box.height + down)) down++;
        return box.height + up + down;
      },
      {
        x: size?.x ?? 0,
        y: size?.y ?? 0,
        width: size?.width ?? 0,
        height: size?.height ?? 0,
      },
    );
    expect(reach).toBeGreaterThanOrEqual(min);
    if (width > 760) expect(reach).toBeLessThan(44);
    for (const state of ['closed', 'open']) {
      if (state === 'open') await toggle.click();
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(violations.map((v) => v.id)).toEqual([]);
    }
  });
}

// A divider stands between the page's actions and the live control (#5896),
// and only while an action is drawn: with none there is nothing to divide. A
// phone stacks the buttons, so no line hangs there.
for (const width of [820, 1280]) {
  test(`a divider sits between the actions and Live at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/pull-requests.html', [pr(1), pr(2)]);
    await expect(page.locator('#rerun-all-button')).toBeVisible();
    const divider = () =>
      page.evaluate(() => {
        const actions = document.querySelector('.bulk-actions')!;
        const css = getComputedStyle(actions);
        return {
          line: Number.parseFloat(css.borderInlineEndWidth),
          style: css.borderInlineEndStyle,
          gapToLive:
            document.querySelector('.live-control')!.getBoundingClientRect()
              .left - actions.getBoundingClientRect().right,
        };
      });
    const m = await divider();
    expect(m.line).toBe(1);
    expect(m.style).toBe('solid');
    expect(m.gapToLive).toBeGreaterThanOrEqual(8);
  });

  test(`no divider hangs when a page has no action at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, '/pull-requests.html', [
      pr(1, { ci: 'success', behind: false, allowedActions: [] }),
    ]);
    await expect(page.locator('.live-control')).toBeVisible();
    await expect(page.locator('.bulk-action:not([hidden])')).toHaveCount(0);
    const line = await page.evaluate(() =>
      Number.parseFloat(
        getComputedStyle(document.querySelector('.bulk-actions')!)
          .borderInlineEndWidth,
      ),
    );
    expect(line).toBe(0);
  });
}

test('a phone draws no divider beside its stacked actions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await open(page, '/pull-requests.html', [pr(1), pr(2)]);
  await expect(page.locator('#rerun-all-button')).toBeVisible();
  const line = await page.evaluate(() =>
    Number.parseFloat(
      getComputedStyle(document.querySelector('.bulk-actions')!)
        .borderInlineEndWidth,
    ),
  );
  expect(line).toBe(0);
});
