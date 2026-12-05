import { expect, type Page, type Route } from '@playwright/test';
import { test } from './server-fixture';

// The Main branches page draws the same fixed-width CI pill as the pull request
// pages. On a phone it sits above the repository name, still a 44px target, and
// a name wraps at a hyphen. The pill's words and counts are pinned in
// ci-pill-fill.spec.ts.

type Status = 'failed' | 'running' | 'passed' | 'cancelled' | 'none';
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
    ...(checks ? { checks } : {}),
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
      body: JSON.stringify({
        generatedAt: new Date().toISOString(),
        counts: {
          failed: 2,
          passed: 2,
          running: 1,
          cancelled: 1,
          awaitingApproval: 0,
          none: 0,
          total: branches.length,
        },
        branches,
      }),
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

    await expect(pill(page, 'acme/going').locator('.ci-count')).toHaveText(
      '5/10',
    );
    await expect(pill(page, 'acme/going')).toHaveCSS('--fill', '50%');
    await expect(pill(page, 'acme/green').locator('.ci-count')).toHaveText('');
    await expect(pill(page, 'acme/red')).toHaveAccessibleName(
      'Failing 11 of 14 checks done, 3 failed',
    );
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
          const text = el.firstChild as Text;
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
});
