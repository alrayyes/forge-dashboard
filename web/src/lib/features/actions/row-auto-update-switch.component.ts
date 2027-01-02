// The row's Auto-update switch (#5886): beside Auto-merge on a row whose CI is
// running, right of it on the same line, with a fixed name and its state in
// aria-checked. A behind row has Update branch instead. A running row whose
// forge allows Merge while checks run has the switch left of Merge (#7714).
// Dummy data only. The pull requests page over a stand-in server.
//
// Moved from tests/row-auto-update-switch.spec.ts (#5931). The harness gives the
// test bodies the part of Playwright's API they were written in.
// https://github.com/alrayyes/forge-dashboard/issues/5886

import { fullDashboard } from '#lib/data/pull-dashboard-fixture.js';
import {
  AxeBuilder,
  expect,
  Locator,
  type Page,
  type Route,
  test,
} from '#lib/page/pipeline-run-output-harness.js';
import {
  type Fixture,
  outputFor,
} from '../../../../../tests/allowed-actions-stand-in';
import allowedActions from '../../../../../tests/generated/allowed-actions.json';

const WIDTHS = [1280, 390] as const;
const FOLLOWS_REPO = { enabled: false, source: 'repo', unavailable: null };

function pr(number: number, title: string, over: Record<string, unknown> = {}) {
  const raw = {
    forge: 'github',
    repo: 'example/app',
    number,
    title,
    url: `https://example.com/pull/${number}`,
    author: 'someone',
    draft: false,
    ci: 'pending',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    autoUpdate: FOLLOWS_REPO,
    ...over,
  };
  const out = outputFor(allowedActions as Fixture, raw);
  return {
    ...raw,
    allowedActions: out.allowedActions,
    status: out.status,
    kind: out.kind,
    outOfDate: out.outOfDate,
  };
}

// A running row the forge lets you merge: Merge is live and solid, so the
// server offers no Auto-merge switch to sit in the left slot (#7714).
function mergeable(
  number: number,
  title: string,
  over: Record<string, unknown> = {},
) {
  return {
    ...pr(number, title, over),
    allowedActions: [
      { action: 'merge', primary: true },
      { action: 'close' },
      { action: 'cancel_run' },
    ],
    status: null,
  };
}

const ROWS = [
  pr(1, 'Running'),
  pr(2, 'Running armed', { autoMergeEnabled: true }),
  pr(3, 'Running unavailable', {
    autoUpdate: {
      ...FOLLOWS_REPO,
      unavailable: { code: 'draft', reason: 'Not allowed here.' },
    },
  }),
  pr(4, 'Ready', { ci: 'success' }),
  pr(5, 'Behind armed', {
    ci: 'success',
    behind: true,
    mergeStatus: 'blocked',
    autoMergeEnabled: true,
  }),
  pr(6, 'Running own choice', {
    autoUpdate: { enabled: true, source: 'pullRequest', unavailable: null },
  }),
  pr(7, 'Ready own choice', {
    ci: 'success',
    autoUpdate: { enabled: true, source: 'pullRequest', unavailable: null },
  }),
  mergeable(8, 'Running with Merge'),
  mergeable(9, 'Running with Merge own choice', {
    autoUpdate: { enabled: true, source: 'pullRequest', unavailable: null },
  }),
  mergeable(10, 'Running with Merge unavailable', {
    autoUpdate: {
      ...FOLLOWS_REPO,
      unavailable: { code: 'draft', reason: 'Not allowed here.' },
    },
  }),
  mergeable(11, 'Ready with Merge', { ci: 'success' }),
];

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(fullDashboard(ROWS)),
    }),
  );
  // A save is answered, and the board read that follows it carries the choice,
  // as the server's would.
  const chosen = new Map<number, boolean>();
  await page.route('**/api/v1/pull-requests/auto-update', (route: Route) => {
    const { number, enabled } = route.request().postDataJSON() as {
      number: number;
      enabled: boolean;
    };
    chosen.set(number, enabled);
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api/v1/dashboard/refresh*', (route: Route) =>
    route.fulfill({
      json: fullDashboard(
        ROWS.map((row) => {
          const enabled = chosen.get(row.number);
          return enabled === undefined
            ? row
            : {
                ...row,
                autoUpdate: {
                  enabled,
                  source: 'pullRequest',
                  unavailable: null,
                },
              };
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(ROWS.length);
}

// The row with this title. The harness has no `has` option, so the title is
// read from each row here.
const rowOf = (_page: Page, title: string) =>
  new Locator(
    () =>
      [...document.querySelectorAll('#pr-rows > .row')].filter((row) =>
        new RegExp(`^(#\\d+\\s*)?${title}$`).test(
          (row.querySelector('.title-text')?.textContent ?? '')
            .replace(/\s+/g, ' ')
            .trim(),
        ),
      ),
    `row "${title}"`,
  );

for (const width of WIDTHS) {
  test.describe(`Auto-update switch at ${width}px`, () => {
    test.beforeEach(async ({ page }) => open(page, width));

    test('a running row has it right of Auto-merge on the same line', async ({
      page,
    }) => {
      const row = rowOf(page, 'Running armed');
      const merge = row.getByRole('switch', { name: 'Auto-merge' });
      const update = row.getByRole('switch', { name: 'Auto-update' });
      await expect(update).toHaveAttribute('aria-checked', 'false');
      const [a, b] = await Promise.all([
        merge.boundingBox(),
        update.boundingBox(),
      ]);
      expect(b?.x).toBeGreaterThan((a?.x ?? 0) + (a?.width ?? 0) - 1);
      expect(Math.abs((b?.y ?? 0) - (a?.y ?? 0))).toBeLessThan(8);
      // Neither is a filled button.
      await expect(row.getByRole('button', { name: 'Merge' })).toHaveCount(0);
    });

    test('a running row with Merge has the switch left of it on the same line', async ({
      page,
    }) => {
      const row = rowOf(page, 'Running with Merge');
      const update = row.getByRole('switch', { name: 'Auto-update' });
      const merge = row.getByRole('button', { name: 'Merge', exact: true });
      await expect(update).toHaveAttribute('aria-checked', 'false');
      await expect(row.getByRole('switch', { name: 'Auto-merge' })).toHaveCount(
        0,
      );
      const [a, b] = await Promise.all([
        update.boundingBox(),
        merge.boundingBox(),
      ]);
      expect((a?.x ?? 0) + (a?.width ?? 0)).toBeLessThanOrEqual(
        (b?.x ?? 0) + 1,
      );
      expect(Math.abs((b?.y ?? 0) - (a?.y ?? 0))).toBeLessThan(16);
    });

    test('Merge keeps its x and width with or without the switch', async ({
      page,
    }) => {
      // The ready row has no switch; the running one has it beside Merge.
      const box = (title: string) =>
        rowOf(page, title)
          .getByRole('button', { name: 'Merge', exact: true })
          .boundingBox();
      const [ready, running] = await Promise.all([
        box('Ready with Merge'),
        box('Running with Merge'),
      ]);
      expect(Math.round(running?.x ?? 0)).toBe(Math.round(ready?.x ?? -1));
      expect(Math.round(running?.width ?? 0)).toBe(
        Math.round(ready?.width ?? -1),
      );
      await expect(
        rowOf(page, 'Ready with Merge').getByRole('switch', {
          name: 'Auto-update',
        }),
      ).toHaveCount(0);
    });

    test('a running row with Merge is no taller than a ready one', async ({
      page,
    }) => {
      const height = async (title: string) =>
        (await rowOf(page, title).boundingBox())?.height ?? 0;
      expect(await height('Running with Merge')).toBeLessThanOrEqual(
        (await height('Ready with Merge')) + 1,
      );
    });

    test('beside Merge it saves, shows the choice and has no chip', async ({
      page,
    }) => {
      const sent: unknown[] = [];
      await page.route('**/api/v1/pull-requests/auto-update', (route) => {
        sent.push(route.request().postDataJSON());
        return route.fallback();
      });
      const row = rowOf(page, 'Running with Merge');
      const update = row.getByRole('switch', { name: 'Auto-update' });
      await update.click();
      await expect(update).toHaveAttribute('aria-checked', 'true');
      expect(sent).toEqual([
        { forge: 'github', fullName: 'example/app', number: 8, enabled: true },
      ]);
      const own = rowOf(page, 'Running with Merge own choice');
      await expect(
        own.getByRole('switch', { name: 'Auto-update' }),
      ).toHaveAttribute('aria-checked', 'true');
      await expect(own.getByText('Auto-update on')).toHaveCount(0);
      // An unavailable one beside Merge is inert and still focusable.
      const blocked = rowOf(page, 'Running with Merge unavailable').getByRole(
        'switch',
        { name: 'Auto-update' },
      );
      await expect(blocked).toHaveAttribute('aria-disabled', 'true');
      await blocked.focus();
      await expect(blocked).toBeFocused();
    });

    test('a row never shows the switch and the Auto-update chip together', async ({
      page,
    }) => {
      // The switch says it: no chip beside it.
      const running = rowOf(page, 'Running own choice');
      await expect(
        running.getByRole('switch', { name: 'Auto-update' }),
      ).toHaveAttribute('aria-checked', 'true');
      await expect(running.getByText('Auto-update on')).toHaveCount(0);
      // No switch is drawn on a ready row, so the chip stays.
      const ready = rowOf(page, 'Ready own choice');
      await expect(
        ready.getByRole('switch', { name: 'Auto-update' }),
      ).toHaveCount(0);
      await expect(ready.getByText('Auto-update on').first()).toBeVisible();
      // Over every row: never both.
      for (let i = 0; i < ROWS.length; i++) {
        const row = page.locator('#pr-rows > .row').nth(i);
        const switches = row
          .getByRole('switch', { name: 'Auto-update' })
          .all().length;
        const chips = row.getByText(/^Auto-update (on|off)$/).all().length;
        expect(switches > 0 && chips > 0, `row ${i}`).toBe(false);
      }
    });

    test('a ready row and a behind row have none', async ({ page }) => {
      await expect(
        rowOf(page, 'Ready').getByRole('switch', { name: 'Auto-update' }),
      ).toHaveCount(0);
      const behind = rowOf(page, 'Behind armed');
      await expect(
        behind.getByRole('switch', { name: 'Auto-update' }),
      ).toHaveCount(0);
      await expect(
        behind.getByRole('button', { name: 'Update branch' }),
      ).toBeVisible();
    });

    test('pressing it saves the choice, keeps its name and focus', async ({
      page,
    }) => {
      const sent: unknown[] = [];
      await page.route('**/api/v1/pull-requests/auto-update', (route) => {
        sent.push(route.request().postDataJSON());
        return route.fallback();
      });
      const update = rowOf(page, 'Running').getByRole('switch', {
        name: 'Auto-update',
      });
      await update.click();
      await expect(update).toHaveAttribute('aria-checked', 'true');
      await expect(update).toHaveAccessibleName('Auto-update');
      expect(sent).toEqual([
        {
          forge: 'github',
          fullName: 'example/app',
          number: 1,
          enabled: true,
        },
      ]);
    });

    test('an unavailable one is inert, still focusable', async ({ page }) => {
      let posted = false;
      await page.route('**/api/v1/pull-requests/auto-update', (route) => {
        posted = true;
        return route.fulfill({ status: 204 });
      });
      const update = rowOf(page, 'Running unavailable').getByRole('switch', {
        name: 'Auto-update',
      });
      await expect(update).toHaveAttribute('aria-disabled', 'true');
      await update.focus();
      await expect(update).toBeFocused();
      await update.click({ force: true });
      expect(posted).toBe(false);
    });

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
