import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { type Fixture, outputFor } from './allowed-actions-stand-in';
import allowedActions from './generated/allowed-actions.json';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// One check per row of #5886's state table: which buttons the row draws, which one is
// filled, and what the switch says. Dummy data only. The slot positions and
// the phone line are pinned by fixed-action-slots.spec.ts and
// phone-card-action-row.spec.ts; this is the per-state spec the ticket asks
// for, at 1280px and 390px. A browser is the layer that sees it: the fill is
// the computed accent from the real stylesheet, and the slots come from the
// cascade.
// https://github.com/alrayyes/forge-dashboard/issues/5886

const WIDTHS = [1280, 390] as const;

function pr(number: number, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'example/app',
    number,
    title: `Row ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'someone',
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

// The row as the server sends it: what it offers comes from the table the Go
// tests generate from the real rules, not from this spec.
function served(raw: ReturnType<typeof pr>) {
  const {
    allowedActions: actions,
    status,
    kind,
    outOfDate,
  } = outputFor(allowedActions as Fixture, raw);
  return { ...raw, allowedActions: actions, status, kind, outOfDate };
}

type Entry = {
  state: string;
  pr: ReturnType<typeof pr>;
  // The row's one filled control, by its text; none when empty.
  solid: string[];
  has?: (string | RegExp)[];
  lacks?: (string | RegExp)[];
  // The Auto-merge switch's aria-checked, when the row draws one.
  switchChecked?: 'true' | 'false';
  // Links the row draws, by accessible name (the Open link on a stopped row).
  links?: (string | RegExp)[];
  // Switches the row draws, by accessible name.
  switches?: (string | RegExp)[];
};

const ROWS: Entry[] = [
  {
    state: 'Ready',
    pr: pr(1),
    solid: ['Merge'],
    has: ['Merge'],
    lacks: ['Update branch'],
  },
  {
    state: 'Behind, update not required',
    pr: pr(2, { behind: true }),
    solid: ['Merge'],
    has: ['Update branch', 'Merge'],
  },
  {
    state: 'Behind, update required',
    pr: pr(3, { behind: true, mergeStatus: 'blocked' }),
    solid: ['Update branch'],
    has: ['Update branch'],
    lacks: ['Merge'],
  },
  {
    state: 'CI still running',
    pr: pr(4, { ci: 'pending' }),
    solid: [],
    lacks: ['Update branch', /^Rerun/],
    switchChecked: 'false',
  },
  {
    state: 'Armed and behind',
    pr: pr(5, {
      behind: true,
      mergeStatus: 'blocked',
      autoMergeEnabled: true,
    }),
    solid: ['Update branch'],
    has: ['Update branch'],
    switchChecked: 'true',
  },
  {
    state: 'Conflict',
    pr: pr(6, { mergeStatus: 'conflicting', conflictConfirmed: true }),
    solid: ['Resolve ↗'],
    lacks: ['Merge', 'Update branch'],
  },
  {
    // The server marks Rerun failed primary, but the row draws no button for
    // it (the pop-up and the pipeline dialog do): row-rerun-primary.spec.ts.
    state: 'CI failing',
    pr: pr(7, { ci: 'failure' }),
    solid: [],
    lacks: ['Merge', /^Rerun/],
  },
  {
    // A refused merge: the Stopped chip, and Open as the row's one solid (#7723).
    // No Merge, no Update branch, no Rerun. Open yields to a primary the row
    // draws (a live Merge keeps the fill, #7727), so the row has none: failing
    // checks make Rerun failed the primary, which the row draws no button for.
    state: 'Stopped',
    pr: pr(10, {
      ci: 'failure',
      autoMergeEnabled: true,
      autoMerge: {
        state: 'stopped',
        code: 'merge_refused',
        message: 'Auto-merge stopped: the forge refused the merge.',
      },
    }),
    solid: ['Open ↗'],
    links: [/^Open on GitHub/],
    lacks: ['Merge', 'Update branch', /^Rerun/],
    switchChecked: 'true',
  },
  {
    // The forge is checking: only the switches, no button of any kind.
    state: 'Waiting for the forge',
    pr: pr(11, {
      mergeStatus: 'checking',
      autoMergeEnabled: true,
      autoMerge: {
        state: 'waiting',
        code: '',
        message: 'Auto-merge is waiting for the forge.',
      },
    }),
    solid: [],
    switches: [/^Auto-update/],
    lacks: ['Merge', 'Update branch', /^Rerun/, 'Close pull request'],
    switchChecked: 'true',
  },
  {
    state: 'Nothing to merge',
    pr: pr(8, { empty: true, behindBase: true }),
    has: ['Close pull request'],
    solid: [],
  },
  {
    state: 'Draft',
    pr: pr(9, { draft: true }),
    solid: [],
    lacks: ['Update branch', /^Rerun/],
  },
];

const TABLE: Entry[] = ROWS.map((e) => ({
  ...e,
  pr: { ...e.pr, title: e.state },
}));

async function open(page: Page, rows: unknown[]) {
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
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(rows.length);
}

const rowOf = (page: Page, title: string) =>
  page.locator('#pr-rows > .row', { hasText: title });

// The text of the row's controls whose fill is the accent colour.
async function solids(page: Page, title: string): Promise<string[]> {
  return rowOf(page, title)
    .first()
    .evaluate((row) => {
      const probe = document.createElement('div');
      probe.style.background = 'var(--accent)';
      document.body.append(probe);
      const accent = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return [...row.querySelectorAll<HTMLElement>('button, a.row-action')]
        .filter((el) => !el.closest('.row-feedback'))
        .filter((el) => getComputedStyle(el).backgroundColor === accent)
        .map((el) => el.textContent?.trim() ?? '');
    });
}

for (const width of WIDTHS) {
  test.describe(`row state table at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(
        page,
        TABLE.map((e) => served(e.pr)),
      );
    });

    for (const entry of TABLE) {
      test(`${entry.state}: its buttons, its one solid and its switch`, async ({
        page,
      }) => {
        const row = rowOf(page, entry.state);
        for (const name of entry.has ?? [])
          await expect(
            row.getByRole('button', { name, exact: true }).first(),
          ).toBeVisible();
        for (const name of entry.lacks ?? [])
          await expect(
            row.getByRole('button', {
              name,
              exact: typeof name === 'string',
            }),
          ).toHaveCount(0);
        for (const name of entry.links ?? [])
          await expect(row.getByRole('link', { name })).toHaveCount(1);
        for (const name of entry.switches ?? [])
          await expect(row.getByRole('switch', { name })).toHaveCount(1);
        // At most one filled control, and the one the table names.
        expect(await solids(page, entry.state)).toEqual(entry.solid);
        const toggle = row.getByRole('switch', { name: /^Auto-merge/ });
        if (entry.switchChecked) {
          await expect(toggle).toHaveCount(1);
          await expect(toggle).toHaveAttribute(
            'aria-checked',
            entry.switchChecked,
          );
          // The label never changes with state.
          await expect(toggle).toHaveAccessibleName(/^Auto-merge/);
        }
      });
    }

    test('nothing overflows the page', async ({ page }) => {
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
    });

    for (const scheme of ['light', 'dark'] as const) {
      test(`axe finds nothing in ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        const result = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(result.violations).toEqual([]);
      });
    }
  });
}
