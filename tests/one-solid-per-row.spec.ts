import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { type Fixture, outputFor } from './allowed-actions-stand-in';
import allowedActions from './generated/allowed-actions.json';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// One solid accent button per row (#6851): the action that finishes the job.
// Merge when it is offered; Update branch only when it is the row's one
// finishing action, outlined when Merge or a bot's rebase sits beside it.
// A row component test pins which button takes the outlined look from the
// offers (update-branch-button.component.ts). This spec is the layer that sees
// what a person sees: the fill is computed from the real stylesheet (the
// cascade, var(--accent), the theme), and a locked, armed or phone-width row
// can restyle a button through selectors no component test mounts, so only a
// browser counting filled buttons per row catches a second solid one.
// https://primer.style/product/components/button/guidelines

const SCHEMES = ['light', 'dark'] as const;
const WIDTHS = [1440, 768, 390] as const;

function pr(number: number, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    ...over,
  };
}

// The row as the server sends it: what it offers and says come from the table
// the Go tests generate from the real rules, not from this spec.
function served(raw: ReturnType<typeof pr>) {
  const {
    allowedActions: actions,
    status,
    kind,
    outOfDate,
  } = outputFor(allowedActions as Fixture, raw);
  return { ...raw, allowedActions: actions, status, kind, outOfDate };
}

// What each row should draw filled, by its title.
const PEOPLE = [
  { pr: pr(1, { title: 'Ready' }), solid: ['Merge'] },
  {
    pr: pr(2, {
      title: 'Behind, update required',
      mergeStatus: 'blocked',
      behind: true,
    }),
    solid: ['Update branch'],
  },
  {
    pr: pr(3, { title: 'Behind, not required', behind: true }),
    solid: ['Merge'],
    outlined: true,
  },
  { pr: pr(4, { title: 'Running', ci: 'pending' }), solid: [] as string[] },
  {
    pr: pr(5, { title: 'Passed, blocked', mergeStatus: 'blocked' }),
    solid: [] as string[],
  },
  {
    pr: pr(6, {
      title: 'Armed, behind',
      behind: true,
      autoMergeEnabled: true,
      mergeStatus: 'blocked',
    }),
    solid: ['Update branch'],
  },
];

const BOTS = [
  {
    pr: pr(11, {
      title: 'Bump a from 1 to 2',
      author: 'dependabot',
      behind: true,
      mergeStatus: 'blocked',
    }),
    solid: ['Dependabot: Rebase'],
  },
  {
    pr: pr(12, {
      title: 'Bump b from 1 to 2',
      author: 'dependabot',
      mergeStatus: 'mergeable',
    }),
    solid: ['Merge'],
  },
];

async function open(page: Page, path: string, rows: unknown[]) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        fullDashboard(rows as Parameters<typeof fullDashboard>[0]),
      ),
    }),
  );
  await page.goto(path);
  await expect(page.locator('#pr-rows > .row')).toHaveCount(rows.length);
}

// The Update branch of a row: its size, whether its label is whole, and the
// contrast of its text against its fill and of its border against the row.
async function outlinedUpdate(page: Page, index: number) {
  return page.evaluate((i) => {
    const row = document.querySelectorAll('#pr-rows > .row')[i];
    const el = [...row.querySelectorAll<HTMLElement>('button')].find(
      (b) => b.textContent?.trim() === 'Update branch',
    );
    if (!el) return null;
    const ctx = document.createElement('canvas').getContext('2d', {
      willReadFrequently: true,
    }) as CanvasRenderingContext2D;
    const rgb = (css: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    };
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => {
        const x = v / 255;
        return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: number[], b: number[]) => {
      const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    let surface = row as HTMLElement | null;
    while (
      surface &&
      getComputedStyle(surface).backgroundColor.match(
        /rgba\(.*, 0\)|transparent/,
      )
    )
      surface = surface.parentElement;
    const cs = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      whole: el.scrollWidth <= el.clientWidth,
      text: ratio(rgb(cs.color), rgb(cs.backgroundColor)),
      border: ratio(
        rgb(cs.borderTopColor),
        rgb(getComputedStyle(surface ?? document.body).backgroundColor),
      ),
    };
  }, index);
}

// The labels of the buttons in a row whose fill is the accent colour.
async function solids(page: Page, index: number) {
  return page.evaluate((i) => {
    const probe = document.createElement('div');
    probe.style.background = 'var(--accent)';
    document.body.append(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const row = document.querySelectorAll('#pr-rows > .row')[i];
    // A split button's chevron is part of the one control it opens.
    return [...row.querySelectorAll<HTMLElement>('button, a.row-action')]
      .filter((el) => !el.classList.contains('split-button-toggle'))
      .filter((el) => getComputedStyle(el).backgroundColor === accent)
      .map((el) => el.textContent?.trim() ?? '');
  }, index);
}

for (const [path, list] of [
  ['/pull-requests.html', PEOPLE],
  ['/bots.html', BOTS],
] as const) {
  test.describe(`one solid button per row on ${path}`, () => {
    for (const scheme of SCHEMES) {
      for (const width of WIDTHS) {
        test(`${scheme} at ${width}px`, async ({ page }) => {
          await page.emulateMedia({ colorScheme: scheme });
          await page.setViewportSize({ width, height: 900 });
          await open(
            page,
            path,
            list.map((entry) => served(entry.pr)),
          );
          for (const [i, entry] of list.entries()) {
            expect
              .soft(await solids(page, i), entry.pr.title)
              .toEqual(entry.solid);
          }
          for (const [i, entry] of list.entries()) {
            if (!('outlined' in entry)) continue;
            const update = await outlinedUpdate(page, i);
            expect
              .soft(update, `${entry.pr.title} has Update branch`)
              .not.toBeNull();
            if (!update) continue;
            expect.soft(update.width).toBeGreaterThanOrEqual(24);
            expect.soft(update.height).toBeGreaterThanOrEqual(24);
            expect.soft(update.whole, 'label is whole').toBe(true);
            expect.soft(update.text).toBeGreaterThanOrEqual(4.5);
            expect.soft(update.border).toBeGreaterThanOrEqual(3);
          }
          const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
          expect(results.violations).toEqual([]);
        });
      }
    }
  });
}
