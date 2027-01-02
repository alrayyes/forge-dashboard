// The Bots page header asks every listed, out-of-date bot pull request to
// rebase through the per-row actions. The plan (who counts, the labels) is
// pinned in bot-rebase-all.test.ts; these cases pin the wiring: the header,
// the confirm dialog, the requests made and a refusal staying on its row.
//
// Moved whole from tests/bot-rebase-all.spec.ts (#5931): the Bots view only
// reads what a stand-in server answers. The real Dashboard is mounted with the
// app's styles. The harness gives the test bodies the part of Playwright's API
// they were written in.

import { vi } from 'vitest';
import {
  allowedActionsFixture,
  outputFor,
} from '../../../../../tests/allowed-actions-stand-in';
import capabilities from '../../../../../tests/generated/forge-capabilities.json';
import { fullDashboard } from '../../data/pull-dashboard-fixture';
import {
  AxeBuilder,
  expect,
  Locator,
  openActionsDialog,
  type Page,
  type Route,
  test,
} from '../../page/pipeline-run-output-harness';

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (forge: 'github' | 'forgejo') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...capabilities.forges[forge] },
});

// `actions-dialog-helper` imports Playwright too: the parts used here.
const detailsDialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Pull request details/ });

const moreActions = (page: Page) =>
  detailsDialog(page).getByRole('button', { name: 'More actions' });

async function chooseFromMenu(page: Page, name: string) {
  await moreActions(page).click();
  await page.getByRole('menuitem', { name }).click();
}

// Opens the ⋯ menu if it is closed, so a run of checks can follow.
async function openMoreActions(page: Page) {
  const button = moreActions(page);
  // No actions for it, no button: the checks that follow find nothing.
  if (button.all().length === 0) return;
  if ((await button.getAttribute('aria-expanded')) !== 'true')
    await button.click();
}

async function viaActionsDialog(
  row: Locator,
  act: (footer: Locator, dialog: Locator) => Promise<void>,
) {
  const dialog = await openActionsDialog(row);
  await act(dialog.locator('.details-footer'), dialog);
  await dialog.getByRole('button', { name: 'Close details' }).click();
  await expect(dialog).toBeHidden();
}

// The row whose title button starts with its number.
const rowNumbered = (page: Page, n: number) => {
  const button = page.getByRole('button', { name: new RegExp(`^#${n} `) });
  return new Locator(
    () =>
      page
        .locator('#pr-rows .row')
        .all()
        .filter((row) => button.all().some((b) => row.contains(b))),
    `row #${n}`,
  );
};

// The stream never connects, as when the spec aborted it.
class QuietStream {
  readyState = 0;
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

test.beforeEach(async () => {
  vi.stubGlobal('EventSource', QuietStream);
});

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Bump dependency ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'dependabot[bot]',
    draft: false,
    ci: 'pending',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: true,
    allowedActions: [{ action: 'bot_rebase' }, { action: 'bot_recreate' }],
    ...overrides,
  };
}

// What the server sends on a Dependabot row when the forge's credential can't
// send its commands (#5241): the block is on the action itself.
const noToken = (message: string) => ({
  allowedActions: [
    {
      action: 'bot_rebase',
      blocked: { code: 'dependabot_unavailable', message },
    },
    { action: 'bot_recreate' },
  ],
});

const renovate = (number: number) =>
  pr(number, {
    forge: 'forgejo',
    repo: 'acme/site',
    author: 'renovate[bot]',
    allowedActions: [{ action: 'bot_rebase' }],
  });

type Row = Parameters<typeof fullDashboard>[0][number] & { forge: string };

const dashboardRead = (url: URL) =>
  /^\/api\/v1\/dashboard(\/refresh)?$/.test(url.pathname);

async function open(page: Page, pullRequests: unknown[], forges?: unknown[]) {
  const posts: { url: string; body: Record<string, unknown> }[] = [];
  await page.route(dashboardRead, (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ...fullDashboard(
          // Per read, as the e2e stand-in did: a row changed by the test is
          // judged again.
          (pullRequests as Row[]).map((row) => ({
            ...outputFor(allowedActionsFixture, row),
            ...row,
          })),
        ),
        forges: forges ?? [forgeHealth('github'), forgeHealth('forgejo')],
      }),
    }),
  );
  await page.route('**/api/v1/pull-requests/bot-rebase', (route: Route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    posts.push({ url: route.request().url(), body });
    if (body.number === 3) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'Not rebasable',
          code: 'not_mergeable',
          message: 'The pull request is not rebasable.',
        }),
      });
    }
    return route.fulfill({ status: 204 });
  });
  await page.goto('/bots.html');
  return posts;
}

async function expectNoAxeViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

test('Rebase all counts the rows behind and asks each bot to rebase', async ({
  page,
}) => {
  const posts = await open(page, [
    pr(1),
    pr(2),
    renovate(4),
    pr(5, { behind: false }),
  ]);
  const button = page.getByRole('button', { name: 'Rebase all (3)' });
  await expect(button).toBeVisible();
  await expect(page.getByText('3 of 4 are out of date.')).toBeVisible();

  await button.click();
  const dialog = page.getByRole('dialog', { name: 'Rebase 3 pull requests?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('listitem')).toHaveCount(3);
  await expectNoAxeViolations(page);

  await dialog.getByRole('button', { name: 'Rebase', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => posts.length).toBe(3);
  expect(
    posts.map((p) => [p.url.split('/').pop(), p.body.number]).sort(),
  ).toEqual([
    ['bot-rebase', 1],
    ['bot-rebase', 2],
    ['bot-rebase', 4],
  ]);
  expect(posts.find((p) => p.body.number === 1)?.body.action).toBe('rebase');
  // Nothing left to ask: the button stays, without a count (#8611).
  await expect(
    page.getByRole('button', { name: 'Auto-rebase all…', exact: true }),
  ).toBeVisible();
});

test('Cancel in the dialog asks for nothing', async ({ page }) => {
  const posts = await open(page, [pr(1)]);
  await page.getByRole('button', { name: 'Rebase all (1)' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(posts).toEqual([]);
});

test('a refused request stays on its row and the others go through', async ({
  page,
}) => {
  const posts = await open(page, [pr(1), pr(3), pr(2)]);
  await page.getByRole('button', { name: 'Rebase all (3)' }).click();
  await page.getByRole('button', { name: 'Rebase', exact: true }).click();
  await expect.poll(() => posts.length).toBe(3);
  const refused = page.locator('#pr-rows > .row', {
    hasText: 'Bump dependency 3',
  });
  await expect(refused).toContainText('not rebasable');
  await expect(page.locator('#rebase-all-status')).toHaveText(
    'Rebase requested for 2 of 3. 1 failed.',
  );
});

test('Rebase all drops its count once nothing listed is out of date', async ({
  page,
}) => {
  await open(page, [pr(1, { behind: false }), renovate(4)]);
  const button = page.locator('#rebase-all-button');
  await expect(button).toHaveText('Rebase all (1)');

  // The filter hides the one row that is behind, while the button has focus.
  await button.focus();
  await page
    .locator('.quick-pills[data-group="forge"] [data-pill="github"]')
    .evaluate((el) => {
      (el as HTMLElement).click();
    });
  await expect(button).toHaveText('Auto-rebase all…');
  await expect(button).toBeFocused();
  await expectNoAxeViolations(page);
});

test('Rebase all is hidden from the moment it is rendered', async ({
  page,
}) => {
  // Watch the block land in the DOM, before the first snapshot decides.
  await page.addInitScript(() => {
    const seen: boolean[] = [];
    (window as unknown as { rebaseAllHidden: boolean[] }).rebaseAllHidden =
      seen;
    new MutationObserver(() => {
      const block = document.querySelector<HTMLElement>('.rebase-all');
      if (block && seen.length === 0) seen.push(block.hidden === true);
    }).observe(document, { childList: true, subtree: true });
  });
  await open(page, [pr(1, { behind: false })]);
  await expect(page.locator('#rebase-all-button')).toBeAttached();
  const seen = await page.evaluate(
    () => (window as unknown as { rebaseAllHidden: boolean[] }).rebaseAllHidden,
  );
  expect(seen).toEqual([true]);
  await expect(page.locator('#rebase-all-button')).toHaveText(
    'Auto-rebase all…',
  );
  await expectNoAxeViolations(page);
});

test('Rebase all shows its progress through a run, then goes', async ({
  page,
}) => {
  const rows = [pr(1), pr(2)];
  await open(page, rows);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/pull-requests/bot-rebase', async (route) => {
    await held;
    await route.fulfill({ status: 204 });
  });
  await page.getByRole('button', { name: 'Rebase all (2)' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Rebase', exact: true })
    .click();
  await expect(page.locator('#rebase-all-button')).toHaveText(
    'Rebasing 0 of 2',
  );

  await expectNoAxeViolations(page);

  release();
  await expect(page.locator('#rebase-all-status')).toHaveText(
    'Rebase requested for 2.',
  );

  // The snapshot that follows finds nothing behind: no reload needed.
  for (const row of rows) row.behind = false;
  await page.locator('#force-refresh-button').click();
  await expect(page.locator('#rebase-all-button')).toHaveText(
    'Auto-rebase all…',
  );
});

test('Dependabot rows on a GitHub App with no token are not counted', async ({
  page,
}) => {
  await open(
    page,
    [pr(1, noToken('Dependabot needs a personal token.')), renovate(4)],
    [forgeHealth('github'), forgeHealth('forgejo')],
  );
  await expect(
    page.getByRole('button', { name: 'Rebase all (1)' }),
  ).toBeVisible();
  await expect(
    page.getByText('Dependabot needs a personal token.').first(),
  ).toBeVisible();
});

test(`the header and dialog fit a phone in light and dark and pass axe`, async ({
  page,
}) => {
  for (const scheme of ['light', 'dark'] as const) {
    await test.step(`${scheme}`, async () => {
      await page.emulateMedia({ colorScheme: scheme });

      await page.setViewportSize({ width: 360, height: 800 });

      await open(page, [pr(1), renovate(4)]);

      await page.getByRole('button', { name: 'Rebase all (2)' }).click();

      await expect(page.getByRole('dialog')).toBeVisible();

      await expectNoAxeViolations(page);

      await expectFitsSideways(page);
    });
  }
});

// Retries until the page has width and nothing pokes past it, so a layout
// still settling doesn't fail it and a page with no width can't pass.
const expectFitsSideways = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          document.documentElement.clientWidth > 0 &&
          document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
      ),
    )
    .toBe(true);

// The summary as a status strip (#3276): a headline, an optional reason line,
// two count chips and the button. The chips repeat the headline's numbers for
// scanning, so they sit outside the element the button's aria-describedby
// reads. The ready count is the button's label, not a chip (#3639).
// Within half a pixel, the threshold toBeCloseTo(x, 0) used. Compared as a
// boolean so a small negative offset can't round to -0.
const near = (a: number, b: number) => Math.abs(a - b) < 0.5;

// The button's label carries the ready count (#3639), so no chip repeats it.
const noChip = (page: Page) => page.getByText(/ready to rebase/);

const chipTexts = (page: Page) =>
  page
    .locator('.rebase-all-chips > li')
    // biome-ignore lint/performance/useDomNodeTextContent: the rendered text, as Playwright's allInnerTexts reads it
    .evaluateAll((els) => els.map((el) => el.innerText));

test('the strip shows two count chips beside the headline', async ({
  page,
}) => {
  await open(page, [pr(1), pr(2)]);
  await expect(page.locator('.rebase-all-chips > li')).toHaveText([
    '2 out of date',
    '0 failing',
  ]);
  await expect(noChip(page)).toHaveCount(0);
  await expect(page.locator('.rebase-all-headline')).toHaveText(
    '2 of 2 are out of date.',
  );
  await expect(page.locator('#rebase-all-summary')).toContainText(
    '2 of 2 are out of date.',
  );
  // The chips repeat the counts, so the description leaves them out.
  await expect(
    page.locator('#rebase-all-summary .rebase-all-chips'),
  ).toHaveCount(0);
  await expect(page.locator('#rebase-all-button')).toHaveAttribute(
    'aria-describedby',
    'rebase-all-summary',
  );
});

test('the chips count the rows the filters leave, not held CI or waiting requests', async ({
  page,
}) => {
  const posts = await open(
    page,
    [
      // A: out of date and rebasable.
      renovate(1),
      // B: out of date, on a forge that refuses Dependabot commands.
      pr(2, noToken('Dependabot needs a personal token.')),
      // C: current, failing.
      pr(3, { behind: false, ci: 'failure', failingCi: true }),
      // D: current, failing only for a workflow held for approval.
      pr(4, { behind: false, ci: 'failure', failingCi: false }),
      // E: out of date, a rebase already asked for below.
      pr(5, {
        forge: 'forgejo',
        repo: 'acme/site',
        author: 'renovate[bot]',
        allowedActions: [{ action: 'bot_rebase', primary: true }],
      }),
    ],
    [forgeHealth('github'), forgeHealth('forgejo')],
  );
  await page
    .locator('#pr-rows > .row', { hasText: 'Bump dependency 5' })
    .getByRole('button', { name: 'Renovate: Rebase' })
    .click();
  await expect.poll(() => posts.length).toBe(1);
  await expect(page.locator('.rebase-all-chips > li')).toHaveText([
    '3 out of date',
    '1 failing',
  ]);
  await expect(
    page.getByRole('button', { name: 'Rebase all (1)' }),
  ).toBeVisible();
  expect(posts).toHaveLength(1);
});

test('the reason is its own line and a narrower view narrows the chips and the button', async ({
  page,
}) => {
  await open(
    page,
    [pr(1, noToken('Dependabot needs a personal token.')), renovate(4)],
    [forgeHealth('github'), forgeHealth('forgejo')],
  );
  const reason = page.locator('.rebase-all-reason');
  await expect(reason).toHaveText(
    '1 can be rebased. 1 is left out: Dependabot needs a personal token.',
  );
  await expect(
    page.locator('#rebase-all-summary').locator('.rebase-all-reason'),
  ).toHaveCount(1);
  await expect(page.locator('.rebase-all-chips > li')).toHaveText([
    '2 out of date',
    '0 failing',
  ]);
  await expect(
    page.getByRole('button', { name: 'Rebase all (1)' }),
  ).toBeVisible();
  await page
    .locator('.quick-pills[data-group="forge"] [data-pill="github"]')
    .evaluate((el) => {
      (el as HTMLElement).click();
    });
  await expect(page.locator('.rebase-all-chips > li')).toHaveText([
    '1 out of date',
    '0 failing',
  ]);
  await expect(page.locator('#rebase-all-button')).toHaveText(
    'Auto-rebase all…',
  );
});

test('with nothing rebasable the reason sits under the headline and describes the button', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  const reason =
    'Dependabot commands need a personal token on this forge, so these pull requests cannot be asked to rebase from here, and this sentence is long enough to wrap.';
  await open(page, [pr(1, noToken(reason))], [forgeHealth('github')]);
  const button = page.locator('#rebase-all-button');
  await expect(button).toHaveText('Auto-rebase all…');
  await expect(button).toHaveAttribute(
    'aria-describedby',
    'rebase-all-summary',
  );
  await expect(page.locator('.rebase-all-reason')).toHaveText(reason);
  const measure = () =>
    page.evaluate(() => {
      const r = (el: Element | null) => el!.getBoundingClientRect();
      const card = document.querySelector('section.board')!;
      const reason = document.querySelector('.rebase-all-reason')!;
      const headline = document.querySelector('.rebase-all-headline')!;
      return {
        headlineBottom: r(headline).bottom,
        reasonTop: r(reason).top,
        reasonLeft: r(reason).left,
        reasonRight: r(reason).right,
        cardLeft: r(card).left,
        cardRight: r(card).right,
        color: getComputedStyle(reason).color,
        ink2: getComputedStyle(document.documentElement)
          .getPropertyValue('--ink-2')
          .trim(),
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      };
    });
  await expect
    .poll(async () => {
      const m = await measure();
      const checks: [string, boolean][] = [
        ['reason has a box', m.reasonRight > m.reasonLeft],
        ['reason under the headline', m.reasonTop >= m.headlineBottom],
        ['reason 18px inside the left edge', m.reasonLeft - m.cardLeft >= 18],
        [
          'reason 18px inside the right edge',
          m.cardRight - m.reasonRight >= 18,
        ],
        ['no sideways scroll', m.scrollW <= m.innerW],
      ];
      return checks
        .filter(([, ok]) => !ok)
        .map(([what]) => `${what} (${JSON.stringify(m)})`);
    })
    .toEqual([]);
  await expectNoAxeViolations(page);
});

test('on a phone the chips keep their words and the button fills the strip', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await open(page, [pr(1), pr(2)]);
  await expect(page.locator('.rebase-all-chips > li')).toHaveCount(2);
  expect(await chipTexts(page)).toEqual(['2 out of date', '0 failing']);
  const measure = () =>
    page.evaluate(() => {
      const r = (el: Element) => el.getBoundingClientRect();
      const block = document.querySelector('.rebase-all')!;
      const button = document.getElementById('rebase-all-button')!;
      const style = getComputedStyle(block);
      const left =
        r(block).left + Number.parseFloat(style.paddingLeft) + block.clientLeft;
      const right =
        r(block).right -
        Number.parseFloat(style.paddingRight) -
        block.clientLeft;
      return {
        buttonLeft: r(button).left,
        buttonRight: r(button).right,
        buttonHeight: r(button).height,
        left,
        right,
        chipLines: [...document.querySelectorAll('.rebase-all-chips > li')].map(
          (li) => Math.round(r(li).height),
        ),
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
      };
    });
  await expect
    .poll(async () => {
      const m = await measure();
      const checks: [string, boolean][] = [
        ['two chips', m.chipLines.length === 2],
        ['button starts at the strip', near(m.buttonLeft, m.left)],
        ['button ends at the strip', near(m.buttonRight, m.right)],
        ['button at least 44 tall', m.buttonHeight >= 44],
        // A chip is one line tall: its words never break mid-word.
        ['chips one line tall', m.chipLines.every((h) => h > 0 && h < 40)],
        ['no sideways scroll', m.scrollW <= m.innerW],
      ];
      return checks
        .filter(([, ok]) => !ok)
        .map(([what]) => `${what} (${JSON.stringify(m)})`);
    })
    .toEqual([]);
});

test('with nothing out of date the chips say so', async ({ page }) => {
  await open(page, [pr(1, { behind: false })]);
  await expect(page.locator('#rebase-all-button')).toHaveText(
    'Auto-rebase all…',
  );
  await expect(page.locator('.rebase-all-chips > li')).toHaveText([
    '0 out of date',
    '0 failing',
  ]);
});

test('the chips follow a run, one snapshot at a time', async ({ page }) => {
  const rows = [pr(1), pr(2)];
  await open(page, rows);
  let release: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/pull-requests/bot-rebase', async (route) => {
    await held;
    await route.fulfill({ status: 204 });
  });
  await page.getByRole('button', { name: 'Rebase all (2)' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Rebase', exact: true })
    .click();
  await expect(page.locator('#rebase-all-button')).toHaveText(
    'Rebasing 0 of 2',
  );
  await expect(page.locator('.rebase-all-chips')).toBeVisible();
  await expect(page.locator('.rebase-all-chips > li')).toHaveText([
    '2 out of date',
    '0 failing',
  ]);
  await expect(noChip(page)).toHaveCount(0);
  release();
  await expect(page.locator('#rebase-all-status')).toHaveText(
    'Rebase requested for 2.',
  );
  for (const row of rows) row.behind = false;
  await page.locator('#force-refresh-button').click();
  await expect(page.locator('#rebase-all-button')).toHaveText(
    'Auto-rebase all…',
  );
  await expect(page.locator('.rebase-all-chips > li')).toHaveText([
    '0 out of date',
    '0 failing',
  ]);
});

test(`the strip passes axe in light and dark with every chip tint`, async ({
  page,
}) => {
  for (const scheme of ['light', 'dark'] as const) {
    await test.step(`${scheme}`, async () => {
      await page.emulateMedia({ colorScheme: scheme });

      await open(page, [
        pr(1),
        pr(2, { behind: false, ci: 'failure', failingCi: true }),
      ]);

      await expect(page.locator('.rebase-all-chips > li')).toHaveText([
        '1 out of date',
        '1 failing',
      ]);
      await expect(noChip(page)).toHaveCount(0);

      await expectNoAxeViolations(page);
    });
  }
});

test(`the strip passes axe in light and dark with zero chips`, async ({
  page,
}) => {
  for (const scheme of ['light', 'dark'] as const) {
    await test.step(`${scheme}`, async () => {
      await page.emulateMedia({ colorScheme: scheme });

      await open(
        page,
        [pr(1, noToken('Dependabot needs a personal token.'))],
        [forgeHealth('github')],
      );

      await expect(page.locator('.rebase-all-chips > li')).toHaveText([
        '1 out of date',
        '0 failing',
      ]);
      await expect(noChip(page)).toHaveCount(0);

      await expectNoAxeViolations(page);
    });
  }
});

// An overflowing list is reachable by keyboard (#3402): without a tab stop a
// keyboard user can't scroll it to read every pull request before confirming.
const longTitle = (n: number) =>
  `Bump a dependency with a very long name and a longer version range ${n}`;

test(`an overflowing rebase list is a named tab stop that scrolls with the keys at every width in light and dark`, async ({
  page,
}) => {
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [320, 390]) {
      await test.step(`${scheme} ${width}px`, async () => {
        await page.emulateMedia({ colorScheme: scheme });

        await page.setViewportSize({ width, height: 520 });

        await open(
          page,
          [1, 2, 3, 4, 5, 6].map((n) => pr(n, { title: longTitle(n) })),
        );

        await page.getByRole('button', { name: 'Rebase all (6)' }).click();

        const list = page.locator('#rebase-all-list');

        await expect(list).toBeVisible();

        await expect
          .poll(() =>
            list.evaluate(
              (el) => el.clientHeight > 0 && el.scrollHeight > el.clientHeight,
            ),
          )
          .toBe(true);

        await expect(list).toHaveAttribute('tabindex', '0');

        await expect(list).toHaveAccessibleName('Pull requests to rebase (6)');

        // Initial focus stays on Cancel; the list is the stop before it.
        await expect(
          page.getByRole('button', { name: 'Cancel' }),
        ).toBeFocused();

        await page.keyboard.press('Shift+Tab');

        await expect(list).toBeFocused();

        await expect(list).not.toHaveCSS('outline-style', 'none');

        await page.keyboard.press('PageDown');

        await expect
          .poll(() => list.evaluate((el) => el.scrollTop))
          .toBeGreaterThan(0);

        await expectNoAxeViolations(page);

        await page.keyboard.press('Tab');

        await expect(
          page.getByRole('button', { name: 'Cancel' }),
        ).toBeFocused();
      });
    }
  }
});

test('a rebase list that fits is not an extra tab stop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, [pr(1), pr(2)]);
  await page.getByRole('button', { name: 'Rebase all (2)' }).click();
  await expect(page.locator('#rebase-all-list')).toBeVisible();
  await expect(page.locator('#rebase-all-list')).not.toHaveAttribute(
    'tabindex',
    /.*/,
  );
});

test('initial focus is Cancel whether or not the list overflows', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, [pr(1), pr(2)]);
  await page.getByRole('button', { name: 'Rebase all (2)' }).click();
  await expect(
    page.getByRole('button', { name: 'Cancel', exact: true }),
  ).toBeFocused();
});

// The tab stop follows the list while the dialog is open (#3402).
test('the tab stop appears when the list starts to overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(
    page,
    [1, 2, 3].map((n) => pr(n, { title: longTitle(n) })),
  );
  await page.getByRole('button', { name: 'Rebase all (3)' }).click();
  const list = page.locator('#rebase-all-list');
  await expect(list).not.toHaveAttribute('tabindex', /.*/);
  await page.setViewportSize({ width: 320, height: 400 });
  await expect(list).toHaveAttribute('tabindex', '0');
  await expect(list).toHaveAccessibleName('Pull requests to rebase (3)');
});

test('the tab stop goes when the list stops overflowing', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 520 });
  await open(
    page,
    [1, 2, 3, 4, 5, 6].map((n) => pr(n, { title: longTitle(n) })),
  );
  await page.getByRole('button', { name: 'Rebase all (6)' }).click();
  const list = page.locator('#rebase-all-list');
  await expect(list).toHaveAttribute('tabindex', '0');
  await page.setViewportSize({ width: 1280, height: 1400 });
  await expect(list).not.toHaveAttribute('tabindex', /.*/);
  await expect(list).not.toHaveAttribute('aria-label', /.*/);
});

test('the tab stop follows the root font size while open', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(
    page,
    [1, 2, 3].map((n) => pr(n, { title: longTitle(n) })),
  );
  await page.getByRole('button', { name: 'Rebase all (3)' }).click();
  const list = page.locator('#rebase-all-list');
  await expect(list).not.toHaveAttribute('tabindex', /.*/);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '64px';
  });
  await expect(list).toHaveAttribute('tabindex', '0');
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
  });
  await expect(list).not.toHaveAttribute('tabindex', /.*/);
});

// The count follows a row's own rebase while the forge has yet to answer
// (#5122), for both bots.
for (const { bot, endpoint, action, row } of [
  {
    bot: 'Dependabot',
    endpoint: 'bot-rebase',
    action: 'Dependabot: Rebase',
    row: 1,
  },
  {
    bot: 'Renovate',
    endpoint: 'bot-rebase',
    action: 'Renovate: Rebase',
    row: 4,
  },
]) {
  test(`a row's ${bot} rebase leaves the count before the forge answers`, async ({
    page,
  }) => {
    await open(page, [pr(1), pr(2), renovate(4)]);
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      `**/api/v1/pull-requests/${endpoint}`,
      async (route: Route) => {
        await gate;
        await route.fallback();
      },
    );
    const all = page.locator('#rebase-all-button');
    await expect(all).toHaveText('Rebase all (3)');

    await viaActionsDialog(
      page.locator('#pr-rows > .row', { hasText: `Bump dependency ${row}` }),
      async (footer) => {
        // The Renovate rebase sits in the ⋯ menu (#7282), Dependabot's in
        // the footer.
        if (bot === 'Renovate') await chooseFromMenu(page, action);
        else await footer.getByRole('button', { name: action }).click();
      },
    );
    await expect(all).toHaveText('Rebase all (2)');
    release();
  });
}

// While the run asks for a row, that row can't be asked again, and a row
// asked by hand mid-run is not sent a second time (#5134). The run asks for
// two at once per forge, so with one forge's rows, two are held in flight and
// one of the other two is asked by hand before the run reaches it.
test('a row is sent once, by the run or by hand', async ({ page }) => {
  await open(page, [renovate(1), renovate(4), renovate(5), renovate(6)]);
  const sent: number[] = [];
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  // Registered last, so these win over the open() routes.
  await page.route(
    '**/api/v1/pull-requests/bot-rebase',
    async (route: Route) => {
      const { number } = route.request().postDataJSON() as { number: number };
      sent.push(number);
      if (sent.length <= 2) await held;
      await route.fulfill({ status: 204 });
    },
  );
  const row = (n: number) => rowNumbered(page, n);
  const label = () => 'Renovate: Rebase';
  await page.getByRole('button', { name: 'Rebase all (4)' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Rebase', exact: true })
    .click();
  await expect.poll(() => sent.length).toBe(2);
  const flying = [...sent];
  // Its request draws nothing by itself.
  const first = flying[0] as number;
  const [byHand, last] = [1, 4, 5, 6].filter((n) => !flying.includes(n)) as [
    number,
    number,
  ];

  await expect(
    row(first).getByRole('button', { name: label(), disabled: false }),
  ).toHaveCount(0);
  await viaActionsDialog(row(first), async () => {
    await openMoreActions(page);
    await expect(
      page.getByRole('menuitem', { name: label(), disabled: false }),
    ).toHaveCount(0);
  });
  await viaActionsDialog(row(byHand), () => chooseFromMenu(page, label()));
  await expect.poll(() => sent.length).toBe(3);
  answer();

  await expect(page.locator('#rebase-all-status')).toHaveText(
    'Rebase requested for 3.',
  );
  expect(sent).toEqual([...flying, byHand, last]);
});
