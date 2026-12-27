import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { laidOutWidths, widthJumpsWhile } from './pill-width-helper';
import { filtersInSheet, test } from './server-fixture';

// The status filter on the Main branches page draws the same glyphs and colours
// as the CI pills in its rows, so the filter reads as the key to them and a
// failing branch differs from a passing one by shape as well as colour (#4221).
// https://github.com/alrayyes/forge-dashboard/issues/4221
// https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html

const STATUSES = [
  { key: 'failed', label: 'Failing', glyph: 'cross' },
  { key: 'passed', label: 'Passing', glyph: 'check' },
  { key: 'running', label: 'Running', glyph: 'arc' },
  { key: 'queued', label: 'Queued', glyph: 'hourglass' },
  { key: 'cancelled', label: 'Cancelled', glyph: 'stop' },
  { key: 'awaiting_approval', label: 'Waiting for approval', glyph: 'pause' },
  { key: 'unknown', label: 'Unknown', glyph: 'question' },
  { key: 'none', label: 'No pipeline', glyph: 'slash' },
] as const;

async function seed(page: Page) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues: [],
          repos: [{ forge: 'github', fullName: 'acme/a', hasWebhook: true }],
          firstRefreshDone: true,
        }),
      ),
    }),
  );
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        mainBranchesBody({
          generatedAt: new Date().toISOString(),
          counts: {},
          branches: STATUSES.map(({ key }, i) => ({
            forge: 'github',
            fullName: `acme/r${i}`,
            url: `https://example.com/acme/r${i}`,
            branch: 'main',
            // Queued is a running branch that only waits for a runner.
            status: key === 'queued' ? 'running' : key,
            queuedOnly: key === 'queued',
            commit:
              key === 'none'
                ? null
                : {
                    sha: 'd98f3c2',
                    subject: 'fix: a change',
                    author: 'dev',
                    committedAt: new Date(
                      Date.now() - i * 60_000,
                    ).toISOString(),
                  },
            failingJobs: key === 'failed' ? ['lint'] : [],
            finishedAt: new Date().toISOString(),
            durationSeconds: 60,
            runUrl: `https://example.com/acme/r${i}/actions/runs/1`,
            staleSince: null,
          })),
        }),
      ),
    }),
  );
}

const statusGroup = (page: Page) =>
  page.getByRole('radiogroup', { name: 'Status', exact: true });
const pill = (page: Page, label: string) =>
  statusGroup(page).getByRole('radio', {
    name: new RegExp(`^${label}( \\d|$)`),
  });

async function open(
  page: Page,
  scheme: 'light' | 'dark' = 'light',
  width = 1280,
) {
  await page.emulateMedia({ colorScheme: scheme });
  await page.setViewportSize({ width, height: 800 });
  await seed(page);
  await page.goto('/');
  // On a phone the pills sit in the Filters sheet (#6820). Rows first: the
  // button is drawn with them, and a check made before would find none.
  await expect(page.getByTestId('main-branch-row').first()).toBeVisible();
  const button = page.getByRole('button', { name: /^Filters/ });
  if (await filtersInSheet(page)) {
    const sheet = page.locator('#filter-sheet');
    await expect(async () => {
      if (!(await sheet.isVisible())) await button.click();
      await expect(sheet).toBeVisible({ timeout: 1000 });
    }).toPass();
  }
  await expect(pill(page, 'Failing')).toBeVisible();
}

test('each status pill shows its glyph before the word, and nothing else does', async ({
  page,
}) => {
  await open(page);
  await expect(statusGroup(page).locator('.filter-pill')).toHaveCount(9);
  for (const { label, glyph } of STATUSES) {
    const button = pill(page, label);
    const svgs = button.locator('svg.check-glyph');
    await expect(svgs.filter({ visible: true })).toHaveCount(1);
    await expect(button.locator(`svg[data-glyph="${glyph}"]`)).toHaveCount(1);
    await expect(svgs.first()).toHaveAttribute('aria-hidden', 'true');
    // The glyph comes first, then the word and the count.
    const firstChild = await button.evaluate(
      (b) => b.firstElementChild?.tagName,
    );
    expect(firstChild?.toLowerCase()).toBe('svg');
  }
  await expect(pill(page, 'All').locator('svg')).toHaveCount(0);
  await expect(
    page.getByRole('radiogroup', { name: 'Forge', exact: true }).locator('svg'),
  ).toHaveCount(0);
});

test('the button is named by its word and count, not by the glyph', async ({
  page,
}) => {
  await open(page);
  await expect(
    statusGroup(page).getByRole('radio', { name: 'Failing 1', exact: true }),
  ).toBeVisible();
});

test('only the glyph is coloured until the pill is pressed', async ({
  page,
}) => {
  await open(page);
  const readColours = () =>
    statusGroup(page)
      .locator('.filter-pill[data-status]')
      .evaluateAll((pills) =>
        pills.map((p) => ({
          status: p.getAttribute('data-status'),
          glyph: getComputedStyle(p.querySelector('svg') as Element).color,
          word: getComputedStyle(p).color,
          bg: getComputedStyle(p).backgroundColor,
        })),
      );
  // Retries until every pill is painted, so one unstyled read can't decide it.
  await expect
    .poll(async () => {
      const colours = await readColours();
      const [first] = colours;
      const glyphOf = (s: string) => colours.find((c) => c.status === s)?.glyph;
      return {
        count: colours.length,
        sameWord: colours.every((c) => c.word === first.word),
        sameBg: colours.every((c) => c.bg === first.bg),
        manyGlyphs: new Set(colours.map((c) => c.glyph)).size > 3,
        neutralShared:
          glyphOf('cancelled') === glyphOf('unknown') &&
          glyphOf('none') === glyphOf('unknown'),
        activeShared: glyphOf('running') === glyphOf('awaiting_approval'),
        failedApart: glyphOf('failed') !== glyphOf('passed'),
      };
    })
    .toEqual({
      count: 8,
      sameWord: true,
      sameBg: true,
      manyGlyphs: true,
      neutralShared: true,
      activeShared: true,
      failedApart: true,
    });
});

for (const scheme of ['light', 'dark'] as const) {
  test(`a pressed Failing pill takes the critical pair and an inset ring in ${scheme}`, async ({
    page,
  }) => {
    await open(page, scheme);
    await pill(page, 'Failing').click();
    await expect(pill(page, 'Failing')).toHaveAttribute('aria-checked', 'true');
    const read = () =>
      statusGroup(page)
        .locator('.filter-pill[data-status]')
        .evaluateAll((pills) => {
          const probe = document.createElement('i');
          document.body.append(probe);
          const resolved = (v: string) => {
            probe.style.color = `var(${v})`;

            return getComputedStyle(probe).color;
          };
          const out = {
            critical: resolved('--critical'),
            criticalBg: resolved('--critical-bg'),
            pills: pills.map((p) => ({
              status: p.getAttribute('data-status'),
              color: getComputedStyle(p).color,
              bg: getComputedStyle(p).backgroundColor,
              shadow: getComputedStyle(p).boxShadow,
            })),
          };
          probe.remove();

          return out;
        });
    // Retries until the pressed pill is painted and the others have let go.
    await expect
      .poll(async () => {
        const styles = await read();
        const failing = styles.pills.find((p) => p.status === 'failed');
        const others = styles.pills.filter((p) => p.status !== 'failed');
        return {
          bg: failing?.bg === styles.criticalBg,
          color: failing?.color === styles.critical,
          ring:
            !!failing?.shadow.includes('inset') &&
            failing.shadow.includes(styles.critical),
          othersQuiet: others.every(
            (o) => o.bg !== styles.criticalBg && o.shadow === 'none',
          ),
        };
      })
      .toEqual({ bg: true, color: true, ring: true, othersQuiet: true });
  });
}

test('All keeps the accent tint when pressed', async ({ page }) => {
  await open(page);
  await pill(page, 'All').click();
  const tint = await page.evaluate(() => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--accent-tint)';
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();

    return c;
  });
  await expect(pill(page, 'All')).toHaveCSS('background-color', tint);
});

test('the Running glyph spins, and under reduced motion shows a still clock', async ({
  page,
}) => {
  await open(page);
  const running = pill(page, 'Running');
  const read = () =>
    running.evaluate((b) => {
      const style = (name: string) =>
        getComputedStyle(b.querySelector(`.check-glyph-${name}`) as Element);
      return {
        arc: style('arc').display,
        clock: style('clock').display,
        spin: style('arc').animationName,
      };
    });
  await expect.poll(read).toEqual({
    arc: 'block',
    clock: 'none',
    spin: 'check-spin',
  });

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect
    .poll(async () => {
      const still = await read();
      return { arc: still.arc, clock: still.clock };
    })
    .toEqual({ arc: 'none', clock: 'block' });
  await expect(running.locator('svg[data-glyph="clock"]')).toBeVisible();
  await expect(running.locator('svg[data-glyph="arc"]')).toBeHidden();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`a pressed pill shows the outer focus ring and the inner ring together in ${scheme}`, async ({
    page,
  }) => {
    await open(page, scheme);
    await pill(page, 'Failing').click();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const failing = pill(page, 'Failing');
    await expect(failing).toBeFocused();
    // Retries until both rings are painted; the focus ring can lag the focus.
    await expect
      .poll(() =>
        failing.evaluate((b) => {
          const s = getComputedStyle(b);
          return {
            outline: s.outlineStyle,
            wide: Number.parseFloat(s.outlineWidth) >= 2,
            offset: Number.parseFloat(s.outlineOffset) > 0,
            inner: s.boxShadow.includes('inset'),
          };
        }),
      )
      .toEqual({ outline: 'solid', wide: true, offset: true, inner: true });
  });
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [390, 1280]) {
    test(`the filter bar passes axe and keeps its layout in ${scheme} at ${width}px`, async ({
      page,
    }) => {
      await open(page, scheme, width);
      await pill(page, 'Running').click();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations).toEqual([]);

      const layout = () =>
        page.evaluate(() => {
          const bar = document.querySelector('.mb-bar') as HTMLElement;
          const group = document.querySelector('.filter-group') as HTMLElement;
          const el = document.documentElement;

          return {
            scrolls: el.scrollWidth > el.clientWidth,
            barDirection: getComputedStyle(bar).flexDirection,
            groupWrap: getComputedStyle(group).flexWrap,
            heights: [...document.querySelectorAll('.filter-pill')]
              // A hidden group's pills have no box (#8857).
              .filter((p) => p.checkVisibility())
              .map((p) => p.getBoundingClientRect().height),
          };
        });
      // Retries until the bar has laid out at this width.
      await expect
        .poll(async () => {
          const now = await layout();
          return {
            scrolls: now.scrolls,
            groupWrap: now.groupWrap,
            barDirection: now.barDirection,
            tall: Math.min(...now.heights) === 32,
          };
        })
        .toEqual({
          scrolls: false,
          groupWrap: 'wrap',
          barDirection: width <= 420 ? 'column' : 'row',
          tall: true,
        });
    });
  }
}

test('pills are 32px with a 44px hit area at 760px and 420px wide', async ({
  page,
}) => {
  for (const width of [760, 421, 420]) {
    await open(page, 'light', width);
    // Five pixels past the drawn edge is the pill's; seven and a
    // half is not.
    // Shown pills only: a hidden group's pills have no box (#8857).
    const reach = await page.locator('.filter-pill:visible').evaluateAll((ps) =>
      ps.map((p) => {
        p.scrollIntoView({ block: 'center' });
        const r = p.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const owns = (y: number) => {
          const e = document.elementFromPoint(x, y);
          return e === p || p.contains(e);
        };
        return [
          owns(r.top - 5),
          owns(r.bottom + 5),
          owns(r.top - 7.5),
          owns(r.bottom + 7.5),
          r.height,
        ];
      }),
    );
    for (const row of reach) {
      expect(row, `${width}px`).toEqual([true, true, false, false, 32]);
    }
  }
});

test('pressing a pill does not change its width', async ({ page }) => {
  await open(page);
  const pills = statusGroup(page).locator('.filter-pill');
  const before = await laidOutWidths(pills);
  for (const { label } of STATUSES) {
    const jumps = await widthJumpsWhile(pills, before, async () => {
      await pill(page, label).click();
      await expect(pill(page, label)).toHaveAttribute('aria-checked', 'true');
    });
    expect(jumps, `${label} pressed`).toEqual([]);
  }
});

test('a pill that animates its padding while pressed is caught', async ({
  page,
}) => {
  await open(page);
  // The mutant: a press plays a 0.4 s padding animation that ends where it began.
  await page.addStyleTag({
    content: `@keyframes jump { 50% { padding-inline: 40px; } }
      .filter-pill[aria-checked="true"] { animation: jump 0.4s; }`,
  });
  const pills = statusGroup(page).locator('.filter-pill');
  const before = await laidOutWidths(pills);
  const { label } = STATUSES[0];
  const jumps = await widthJumpsWhile(pills, before, async () => {
    await pill(page, label).click();
    await expect(pill(page, label)).toHaveAttribute('aria-checked', 'true');
  });
  expect(jumps.length).toBeGreaterThan(0);
});
