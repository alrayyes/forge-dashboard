import { expect, type Page, type Route } from '@playwright/test';
import { mainBranchesBody } from './main-branches-body-helper';
import { test } from './server-fixture';

// The Main branches page draws the same fixed-width CI pill as the pull request
// pages. On a phone it sits above the repository name, still a 44px target, and
// a name wraps at a hyphen. The pill's words and counts are pinned in
// web/src/routes/(app)/pull-requests/dashboard-ci-pill-fill.component.ts.

type Status =
  | 'failed'
  | 'running'
  | 'passed'
  | 'cancelled'
  | 'awaiting_approval'
  | 'unknown'
  | 'none';
type Counts = {
  passed: number;
  running: number;
  waiting: number;
  failed: number;
};

const none: Counts = { passed: 0, running: 0, waiting: 0, failed: 0 };

// A row can be removed and drawn again after it first shows, so an element that
// was there a moment ago may have no box now (#5081). Every layout measurement
// goes through here: `read` takes it in one evaluate and answers null while
// something is missing, and the poll waits for two reads that match.
async function settled<T>(read: () => Promise<T | null>): Promise<T> {
  let last: string | undefined;
  let value: T | undefined;
  await expect
    .poll(
      async () => {
        const now = await read();
        const key = now === null ? undefined : JSON.stringify(now);
        const stable = key !== undefined && key === last;
        last = key;
        value = now ?? undefined;
        return stable;
      },
      { message: 'the measurement holds still' },
    )
    .toBe(true);
  return value as T;
}

type Rect = { x: number; y: number; width: number; height: number };

// The rects of `selectors` inside the first main branch row whose text includes
// `hasText`. An element with no box counts as missing, as it does for
// boundingBox, so a hidden name can't pass a height limit with a height of 0.
function settledRects<K extends string>(
  page: Page,
  selectors: Record<K, string>,
  hasText = '',
): Promise<Record<K, Rect>> {
  return settled(() =>
    page.evaluate(
      ([sels, text]) => {
        const row = [
          ...document.querySelectorAll('[data-testid="main-branch-row"]'),
        ].find((e) => e.textContent?.includes(text));
        const out: Record<string, Rect> = {};
        for (const [key, sel] of sels) {
          const el = row?.querySelector(sel);
          if (!el?.getClientRects().length) return null;
          const { x, y, width, height } = el.getBoundingClientRect();
          out[key] = { x, y, width, height };
        }
        return out as Record<K, Rect>;
      },
      [Object.entries<string>(selectors), hasText] as const,
    ),
  );
}

function row(fullName: string, status: Status, checks: Counts | undefined) {
  return {
    forge: 'github',
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status,
    commit: {
      sha: 'd98f3c2',
      subject: `fix: change in ${fullName}`,
      author: 'sre-dev',
      committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
    },
    failingJobs: status === 'failed' ? ['lint'] : [],
    finishedAt: null,
    durationSeconds: null,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    // The server always sends the counts; a row with none says so with zeros.
    checks: { ...none, skipped: 0, unknown: 0, ...checks },
    latestRelease: null,
    staleSince: null,
  };
}

const BRANCHES = [
  row('acme/red', 'failed', { passed: 8, running: 1, waiting: 2, failed: 3 }),
  row('acme/going', 'running', {
    passed: 5,
    running: 2,
    waiting: 3,
    failed: 0,
  }),
  row('acme/green', 'passed', {
    passed: 12,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
  row('acme/plain', 'passed', none),
  row('acme/older', 'failed', undefined),
  row('acme/stopped', 'cancelled', {
    passed: 2,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
];

async function open(page: Page, branches: unknown[] = BRANCHES) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/main-branches', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        mainBranchesBody({
          generatedAt: new Date().toISOString(),
          branches,
        }),
      ),
    }),
  );
  await page.goto('/');
  await expect(page.locator('[data-testid="main-branch-row"]')).toHaveCount(
    branches.length,
  );
}

const BRANCH_PILLS = [
  row('acme/red', 'failed', { passed: 8, running: 1, waiting: 2, failed: 3 }),
  row('acme/going', 'running', {
    passed: 5,
    running: 2,
    waiting: 3,
    failed: 0,
  }),
  row('acme/green', 'passed', {
    passed: 12,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
  row('acme/stopped', 'cancelled', {
    passed: 2,
    running: 0,
    waiting: 0,
    failed: 0,
  }),
];

const pill = (page: Page, repo: string) =>
  page
    .locator('[data-testid="main-branch-row"]', { hasText: repo })
    .locator('.ci-pill');

test.describe('Main branches pill', () => {
  test('a running branch shows the word and one count, a finished one the word alone', async ({
    page,
  }) => {
    await open(page, BRANCH_PILLS);

    await expect(
      pill(page, 'acme/going').locator(
        '.ci-label:not(.ci-label-over) .ci-count',
      ),
    ).toHaveText('5/10');
    await expect(pill(page, 'acme/going')).toHaveCSS('--fill', '50%');
    await expect(
      pill(page, 'acme/green').locator(
        '.ci-label:not(.ci-label-over) .ci-count',
      ),
    ).toHaveText('');
    await expect(pill(page, 'acme/red')).toHaveAccessibleName(
      'Failing 11 of 14 checks done, 3 failed',
    );
  });

  test('a failing branch with a job still running draws the failing glyph', async ({
    page,
  }) => {
    await open(page, BRANCH_PILLS);

    await expect(
      pill(page, 'acme/red').locator(
        '.ci-label:not(.ci-label-over) svg[data-glyph="failing"]',
      ),
    ).toBeVisible();
    for (const repo of ['acme/going', 'acme/older']) {
      await expect(
        pill(page, repo).locator('svg[data-glyph="failing"]'),
      ).toHaveCount(0);
    }
  });

  test('on a phone nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await open(page, BRANCH_PILLS);

    const { overflow } = await settled(() =>
      page.evaluate(() =>
        document.querySelector('[data-testid="main-branch-row"] .ci-pill')
          ? {
              overflow:
                document.documentElement.scrollWidth - window.innerWidth,
            }
          : null,
      ),
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test.describe('repo names beside the pill', () => {
    const capsule = { passed: 8, running: 1, waiting: 2, failed: 3 };
    const NAMES = [
      'example-org/api-gateway',
      'sandbox/dotfiles',
      'alrayyes/forge-dashboard',
    ];

    test('on a phone a name that fits stays on one line', async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await open(
        page,
        NAMES.map((n) => row(n, 'failed', capsule)),
      );
      for (const name of NAMES) {
        const { repo } = await settledRects(page, { repo: '.mb-repo' }, name);
        expect(repo.height, name).toBeLessThan(24);
      }
    });

    test('on a phone the capsule sits above the name and still opens the panel at 44px', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, [row(NAMES[1], 'failed', capsule)]);
      const { pill, name } = await settledRects(page, {
        pill: '.ci-pill',
        name: '.mb-repo',
      });
      expect(pill.y + pill.height).toBeLessThanOrEqual(name.y);
      expect(pill.height).toBeGreaterThanOrEqual(44);
    });

    test('a name longer than the row wraps at a hyphen, not inside a word', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await open(page, [
        row(
          'acme/very-long-repository-name-for-the-wrapping-check',
          'failed',
          capsule,
        ),
      ]);
      const lines = await settled(() =>
        page.evaluate(() => {
          const el = document.querySelector('.mb-repo');
          if (!el?.getClientRects().length) return null;
          const range = document.createRange();
          // The name sits beside the anchors the marker leaves in the link.
          const text = [...el.childNodes].find(
            (node) => node.nodeType === Node.TEXT_NODE && node.textContent,
          ) as Text;
          const out: string[] = [];
          let top = -1;
          let line = '';
          for (let i = 0; i < text.length; i++) {
            range.setStart(text, i);
            range.setEnd(text, i + 1);
            const y = Math.round(range.getBoundingClientRect().top);
            if (top !== -1 && y !== top) {
              out.push(line);
              line = '';
            }
            top = y;
            line += text.data[i];
          }
          out.push(line);
          return out;
        }),
      );
      expect(lines.length).toBeGreaterThan(1);
      for (const l of lines.slice(0, -1)) expect(l).toMatch(/[-/]$/);
    });

    test('above 420px the capsule stays top right of the row', async ({
      page,
    }) => {
      await page.setViewportSize({ width: 820, height: 800 });
      await open(page, [row(NAMES[1], 'failed', capsule)]);
      const { pill, name } = await settledRects(page, {
        pill: '.ci-pill',
        name: '.mb-repo',
      });
      expect(pill.x).toBeGreaterThan(name.x + name.width);
    });
  });

  // Every status the page can draw, the long phrase of a held run included: its
  // pill says "Approval" and keeps the whole phrase in its name, so no word is
  // clipped in the 6.25rem track at any width.
  const EVERY = [
    row('acme/red', 'failed', { passed: 8, running: 1, waiting: 2, failed: 3 }),
    row('acme/going', 'running', {
      passed: 5,
      running: 2,
      waiting: 3,
      failed: 0,
    }),
    row('acme/green', 'passed', {
      passed: 12,
      running: 0,
      waiting: 0,
      failed: 0,
    }),
    row('acme/stopped', 'cancelled', undefined),
    row('acme/held', 'awaiting_approval', undefined),
    row('acme/odd', 'unknown', {
      passed: 1,
      running: 0,
      waiting: 0,
      failed: 0,
    }),
  ];

  for (const [width, height, minHeight] of [
    [1280, 800, 24],
    [1920, 1080, 24],
    [390, 844, 44],
  ] as const) {
    test.describe(`every branch pill at ${width}px`, () => {
      test.use({ viewport: { width, height } });

      test('has one box, a big enough target, and no clipped word', async ({
        page,
      }) => {
        await open(page, EVERY);
        const read = () =>
          page.evaluate(() =>
            [
              ...document.querySelectorAll(
                '[data-testid="main-branch-row"] .ci-pill',
              ),
            ].map((e) => {
              const r = e.getBoundingClientRect();
              const label = e.querySelector('.ci-label:not(.ci-label-over)');

              return {
                w: Math.round(r.width),
                h: Math.round(r.height),
                clipped: label ? label.scrollWidth > label.clientWidth : true,
                word: e.querySelector('.ci-label:not(.ci-label-over) .ci-word')
                  ?.textContent,
              };
            }),
          );
        const boxes = await settled(async () => {
          const now = await read();

          return now.length === EVERY.length ? now : null;
        });

        expect(new Set(boxes.map((b) => b.w)).size).toBe(1);
        expect(new Set(boxes.map((b) => b.h)).size).toBe(1);
        expect(boxes[0].h).toBeGreaterThanOrEqual(minHeight);
        expect(boxes.filter((b) => b.clipped).map((b) => b.word)).toEqual([]);
        expect(boxes.map((b) => b.word)).toContain('Approval');
      });

      test('the held run says Approval and keeps the phrase in its name', async ({
        page,
      }) => {
        await open(page, EVERY);
        const held = pill(page, 'acme/held');

        await expect(
          held.locator('.ci-label:not(.ci-label-over) .ci-word'),
        ).toHaveText('Approval');
        await expect(held).toHaveAccessibleName(
          'Approval Waiting for approval',
        );
      });
    });
  }

  test('the fill has no transition when the reader asks for less motion', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, BRANCH_PILLS);
    const going = pill(page, 'acme/going');
    const durations = await going
      .locator('.ci-fill, .ci-label-over')
      .evaluateAll((els) =>
        els.map((e) => getComputedStyle(e).transitionDuration),
      );

    expect(durations).toEqual(['0s', '0s']);
  });

  test('the fill moves for a reader who has not asked for less motion', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await open(page, BRANCH_PILLS);
    const durations = await pill(page, 'acme/going')
      .locator('.ci-fill, .ci-label-over')
      .evaluateAll((els) =>
        els.map((e) => getComputedStyle(e).transitionDuration),
      );

    expect(durations).toEqual(['0.4s', '0.4s']);
  });

  // The count sits inside the capsule, on its track, so it is read against what
  // the track really draws behind it (the state's tint, or the sunken surface
  // under a fill), whatever tint a row's status gives it. The ink over the fill
  // is held in ci-pill-contrast.test.ts.
  for (const scheme of ['light', 'dark'] as const) {
    test(`the count reads at 4.5:1 on every capsule's own background, ${scheme}`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await open(page, EVERY);
      const ratios = await page.evaluate(() => {
        const rgb = (c: string) =>
          (c.match(/[\d.]+/g) ?? []).map(Number) as number[];
        const lum = ([r, g, b]: number[]) => {
          const [x, y, z] = [r, g, b].map((v) => {
            const c = v / 255;

            return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });

          return 0.2126 * x + 0.7152 * y + 0.0722 * z;
        };
        // The first background up the tree that is not transparent.
        const backdrop = (el: Element): number[] => {
          for (let e: Element | null = el; e; e = e.parentElement) {
            const c = rgb(getComputedStyle(e).backgroundColor);
            if (c.length >= 3 && (c[3] === undefined || c[3] > 0.99)) return c;
          }

          return [255, 255, 255];
        };

        return [...document.querySelectorAll('.mb-row[data-status]')].map(
          (row) => {
            const count = row.querySelector(
              '.ci-label:not(.ci-label-over) .ci-count',
            );
            if (!count) return { status: 'missing', ratio: 0 };
            const [a, b] = [
              lum(rgb(getComputedStyle(count).color)),
              lum(backdrop(count)),
            ].sort((x, y) => y - x);

            return {
              status: row.getAttribute('data-status'),
              ratio: (a + 0.05) / (b + 0.05),
            };
          },
        );
      });

      expect(ratios).toHaveLength(EVERY.length);
      expect(ratios.filter((r) => r.ratio < 4.5)).toEqual([]);
    });
  }
});
