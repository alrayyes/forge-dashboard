import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { forgeHealth } from './forge-health-helper';
import { mainBranchesBody } from './main-branches-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// #6930: a row's leading edge carries its state's colour as a 4px rail.
//
// Why no lower layer can catch this: a component test proves which token each
// state picks, but where the rail lands on the assembled row, whether it
// reaches 3:1 against the themed surface, and whether it leaves the row's box
// alone only show in a laid-out page.

const now = () => new Date().toISOString();
const STALE = {
  code: 'forge_unreachable',
  message: "The forge isn't answering yet, so this may be an earlier answer.",
};

const pr = (number: number, over: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: 'demo/widgets',
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/${number}`,
  author: 'demo-owner',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: now(),
  updatedAt: new Date(Date.now() - number * 1000).toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  allowedActions: [{ action: 'merge' }],
  ...over,
});

const PULLS = [
  pr(1),
  pr(2, { ci: 'failure' }),
  pr(3, { mergeStatus: 'conflicting', conflictConfirmed: true }),
  pr(4, { ci: 'pending' }),
  pr(5, {
    status: STALE,
    allowedActions: [{ action: 'merge', blocked: STALE }],
  }),
  pr(6, { ci: 'none' }),
];

const branch = (name: string, status: string) => ({
  forge: 'github',
  fullName: `demo/${name}`,
  url: `https://example.com/demo/${name}`,
  branch: 'main',
  status,
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: retry a dropped connection',
    author: 'demo-owner',
    committedAt: now(),
  },
  failingJobs: status === 'failed' ? ['lint'] : [],
  finishedAt: now(),
  durationSeconds: 60,
  runUrl: status === 'none' ? '' : 'https://example.com/r/1',
  staleSince: null,
  checks: {
    passed: 0,
    running: 0,
    waiting: 0,
    failed: 0,
    skipped: 0,
    unknown: 0,
  },
  latestRelease: null,
});

const json = (body: unknown) => (route: Route) =>
  route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(body),
  });

interface Surface {
  path: string;
  rows: string;
  // Per row, found by its name: the token the rail takes and the words that
  // say the state.
  expected: [name: string, token: string, words: RegExp][];
  mock: (page: Page) => Promise<void>;
}

const SURFACES: Record<string, Surface> = {
  'Pull requests': {
    path: '/pull-requests.html',
    rows: '#pr-rows > .row',
    expected: [
      ['#1 ', '--good', /passed/i],
      ['#2 ', '--critical', /failed/i],
      ['#3 ', '--critical', /conflict/i],
      ['#4 ', '--warning', /running/i],
      ['#5 ', '--neutral', /waiting for the forge/i],
      ['#6 ', '--neutral', /no checks/i],
    ],
    mock: async (page) => {
      await page.route('**/api/v1/dashboard', json(fullDashboard(PULLS)));
    },
  },
  'Main branches': {
    path: '/',
    rows: '.mb-row',
    expected: [
      ['demo/failing', '--critical', /failed/i],
      ['demo/running', '--warning', /running/i],
      ['demo/passing', '--good', /passed/i],
      ['demo/quiet', '--neutral', /no pipeline/i],
    ],
    mock: async (page) => {
      await page.route(
        '**/api/v1/dashboard*',
        json({ ...fullDashboard([]), forges: [forgeHealth('github')] }),
      );
      await page.route(
        '**/api/v1/main-branches',
        json(
          mainBranchesBody({
            forges: [forgeHealth('github')],
            generatedAt: now(),
            counts: {},
            branches: [
              branch('failing', 'failed'),
              branch('running', 'running'),
              branch('passing', 'passed'),
              branch('quiet', 'none'),
            ],
          }),
        ),
      );
    },
  },
};

// The rail's box against its row's, its colour, the token's colour, and the
// contrast with the surface behind the row. Colours go through a canvas so any
// CSS colour syntax reads as sRGB.
const measure = (row: Locator, token: string) =>
  row.evaluate((row, token) => {
    const context = document.createElement('canvas').getContext('2d', {
      willReadFrequently: true,
    }) as CanvasRenderingContext2D;
    const rgb = (colour: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = colour;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    const luminance = (colour: string) => {
      const [r, g, b] = rgb(colour)
        .slice(0, 3)
        .map((v) => v / 255)
        .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrast = (a: string, b: string) => {
      const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
      return (high + 0.05) / (low + 0.05);
    };
    const surfaceOf = (element: Element | null): string => {
      if (!element) return 'white';
      const colour = getComputedStyle(element).backgroundColor;
      return rgb(colour)[3] === 255 ? colour : surfaceOf(element.parentElement);
    };
    const rail = row.querySelector(':scope > .state-rail') as HTMLElement;
    const style = getComputedStyle(rail);
    const box = row.getBoundingClientRect();
    const own = rail.getBoundingClientRect();
    rail.style.display = 'none';
    const bare = row.getBoundingClientRect();
    rail.style.display = '';
    return {
      width: style.borderLeftWidth,
      leftGap: Math.round(own.left - box.left),
      heightGap: Math.round(box.height - own.height),
      grew: [box.width - bare.width, box.height - bare.height],
      colour: rgb(style.borderLeftColor),
      token: rgb(
        getComputedStyle(document.documentElement).getPropertyValue(token),
      ),
      contrast: contrast(style.borderLeftColor, surfaceOf(row)),
    };
  }, token);

for (const [name, surface] of Object.entries(SURFACES)) {
  for (const width of [390, 768, 1280]) {
    for (const scheme of ['light', 'dark'] as const) {
      test(`${name}, ${scheme} at ${width}px: each row's rail carries its state, and axe is clean`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        await page.route('**/api/v1/dashboard/stream*', (route) =>
          route.abort(),
        );
        await surface.mock(page);
        await page.goto(surface.path);
        const rows = page.locator(surface.rows);
        await expect(rows).toHaveCount(surface.expected.length);
        for (const [row, token, words] of surface.expected) {
          const own = rows.filter({ hasText: row });
          await expect(own).toContainText(words);
          const rail = await measure(own, token);
          expect(rail.width).toBe('4px');
          expect(rail.leftGap).toBe(0);
          // A list's divider under a row is the row's, not the rail's.
          expect(rail.heightGap).toBeLessThanOrEqual(1);
          expect(rail.grew).toEqual([0, 0]);
          expect(rail.colour).toEqual(rail.token);
          expect(rail.contrast).toBeGreaterThanOrEqual(3);
        }

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
}
