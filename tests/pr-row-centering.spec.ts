import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// The pull request row is one vertically centred line: the CI pill, the
// comment pill, the merge-state pill and the action all share the row's
// centre, which is the centre of the title block (the title's first line when
// the title has nothing under it). Before, the status cell was one wrapping
// flex box with a reserved slot below it, so the pill sat at the top of a tall
// cell while the repo, title and times were centred (#4502). On a phone the
// card is title, meta, one line of pills, a divider and one full-width 44px
// action.
// https://github.com/alrayyes/forge-dashboard/issues/4502

const TOLERANCE = 2;

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'example-org/api-gateway',
    number,
    title: `Pull request ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'demo-user',
    draft: false,
    ci: 'success',
    checks: { passed: 13, running: 0, waiting: 0, failed: 0 },
    labels: [],
    createdAt: new Date(Date.now() - 86_400_000).toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'mergeable',
    behind: false,
    ...overrides,
  };
}

const LONG =
  'fix(parser): handle nested lists with mixed indentation and a very long title that has to wrap or be cut somewhere along the row';

const PRS = [
  pr(1, { title: 'Clean row' }),
  pr(2, {
    title: 'Row with a comment pill',
    reviewComments: 4,
    unresolvedThreads: 1,
  }),
  pr(3, { title: LONG }),
  pr(4, {
    title: 'Row with labels',
    labels: [
      { name: 'bug', color: 'd73a4a' },
      { name: 'needs-review', color: 'fbca04' },
    ],
  }),
  pr(5, {
    title: 'Row waiting on CI',
    ci: 'pending',
    checks: { passed: 4, running: 2, waiting: 3, failed: 0 },
    allowedActions: [
      {
        action: 'merge',
        blocked: {
          code: 'blocked_by_protection',
          message: 'A required review is missing',
          next: 'Ask a reviewer to approve',
        },
      },
      { action: 'close' },
    ],
  }),
  pr(6, {
    title: 'Row in conflict',
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
  }),
  pr(7, {
    title: 'Row that only offers Update branch',
    behind: true,
    allowedActions: [{ action: 'update_branch' }, { action: 'close' }],
  }),
  pr(8, {
    title: 'Row failed, with comments',
    ci: 'failure',
    checks: { passed: 8, running: 0, waiting: 0, failed: 3 },
    reviewComments: 5,
    unresolvedThreads: 2,
  }),
];

// Not in PRS: its fix button sits in the status area, not on the action
// column the other rows share.
const BEHIND = pr(9, {
  title: 'Row behind with a comment pill',
  behind: true,
  mergeStatus: 'blocked',
  reviewComments: 2,
  unresolvedThreads: 1,
  allowedActions: [{ action: 'update_branch' }, { action: 'close' }],
  status: {
    code: 'behind',
    message: 'Behind the base branch',
    action: 'update_branch',
  },
});

// A ready-to-merge row that is also behind: the server lists Merge as primary
// and Update branch beside it (#4518).
// Both titles are short, so neither wraps in the 200px a row keeps for its
// title once its repository column has grown (#5126).
const BOTH = pr(10, {
  title: 'Both buttons',
  behind: true,
  allowedActions: [
    { action: 'merge', primary: true },
    { action: 'update_branch' },
    { action: 'close' },
  ],
});
const ONE = pr(11, {
  title: 'One button',
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
});
async function open(page: Page, width: number, prs = PRS) {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests: prs,
          issues: [],
          repos: [],
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(prs.length);
}

interface Measure {
  title: string;
  rowCentre: number;
  firstLineCentre: number;
  titleBlockCentre: number;
  centres: Record<string, number>;
}

// Every box is measured once the row has settled; the page re-renders on its
// first refresh, so a box that is not there yet fails the poll, not the test.
async function measure(page: Page): Promise<Measure[]> {
  return page.locator('#pr-rows > .row').evaluateAll((rows) =>
    rows.map((r) => {
      const mid = (b: DOMRect) => b.top + b.height / 2;
      const one = (s: string) => {
        const e = r.querySelector(s);
        return e ? e.getBoundingClientRect() : null;
      };
      const rowBox = r.getBoundingClientRect();
      const titleText = r.querySelector('.title-text') as HTMLElement;
      const range = document.createRange();
      range.selectNodeContents(titleText);
      const firstLine = range.getClientRects()[0] as DOMRect;
      const cell = one('.title-cell') as DOMRect;
      const centres: Record<string, number> = {};
      for (const s of [
        '.ci-pill',
        '.review-pill',
        '.merge-pill',
        '.row-action',
        '.activity',
        '.go',
        '.repo',
      ]) {
        const b = one(s);
        if (b && b.height > 0) centres[s] = mid(b);
      }
      return {
        title: titleText.textContent ?? '',
        rowCentre: mid(rowBox),
        firstLineCentre: mid(firstLine),
        titleBlockCentre: mid(cell),
        centres,
      };
    }),
  );
}

test.describe('at 1280px', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, 1280);
  });

  test('every pill and action shares the row centre', async ({ page }) => {
    await expect
      .poll(async () =>
        (await measure(page)).flatMap((m) => [
          ...Object.entries(m.centres)
            .filter(([, c]) => Math.abs(c - m.rowCentre) > TOLERANCE)
            .map(
              ([n, c]) => `${m.title}: ${n} centre ${c} vs row ${m.rowCentre}`,
            ),
          ...(m.centres['.ci-pill'] === undefined
            ? [`${m.title}: no CI pill`]
            : []),
        ]),
      )
      .toEqual([]);
  });

  test('on a row with nothing under the title, the pill is at the first line of the title', async ({
    page,
  }) => {
    await expect
      .poll(async () =>
        (await measure(page))
          .filter((r) => /Clean|comment pill|failed/.test(r.title))
          .filter(
            (m) =>
              !(
                Math.abs(m.centres['.ci-pill'] - m.firstLineCentre) <= TOLERANCE
              ),
          )
          .map((m) => m.title),
      )
      .toEqual([]);
  });

  test('the comment pill sits on the CI pill line, and the CI pills line up down the list', async ({
    page,
  }) => {
    await expect
      .poll(async () => {
        const info = await page.locator('#pr-rows > .row').evaluateAll((rows) =>
          rows.map((r) => {
            const ci = r.querySelector('.ci-pill')?.getBoundingClientRect();
            const rv = r.querySelector('.review-pill')?.getBoundingClientRect();
            return {
              // Rows that fill the same columns share them; a row with both
              // columns, or a wait chip or note, keeps the list's (#5126).
              group: (() => {
                const flags = !!r.querySelector('.status-cell > .status-flags');
                const action = !!r.querySelector(
                  '.status-cell > .row-action-bar > *',
                );
                const lines = !!r.querySelector(
                  '.status-cell-armed, .title-cell > .status-area, .status-cell > .wait-slot > *, .status-cell > .status-area, .status-cell > .auto-merge-status, .status-cell > .approve-link, .status-cell > .row-lock-cue',
                );
                return lines || (flags && action)
                  ? 'shared'
                  : `${flags} ${action}`;
              })(),
              ciLeft: ci?.left ?? 0,
              reviewTop: rv?.top ?? null,
              ciTop: ci?.top ?? 0,
              reviewLeft: rv?.left ?? null,
              ciRight: ci?.right ?? 0,
            };
          }),
        );
        return info.flatMap((i, n) => [
          ...(Math.abs(
            i.ciLeft - (info.find((o) => o.group === i.group)?.ciLeft ?? 0),
          ) > 1
            ? [`row ${n}: CI pill is not in the column`]
            : []),
          ...(i.reviewTop !== null &&
          (Math.abs(i.reviewTop - i.ciTop) > 6 ||
            (i.reviewLeft as number) <= i.ciRight)
            ? [`row ${n}: comment pill is not on the CI pill line, after it`]
            : []),
        ]);
      })
      .toEqual([]);
  });

  test('the action buttons share one column and the page does not scroll sideways', async ({
    page,
  }) => {
    // A second row that fills both columns, so that group has two to compare.
    await open(page, 1280, [
      ...PRS,
      pr(12, {
        title: 'Comments and button',
        reviewComments: 2,
        unresolvedThreads: 1,
        allowedActions: [{ action: 'merge', primary: true }],
      }),
    ]);
    // Rows with the same filled columns share the action column (#5126).
    // Update branch is the Behind chip's own button now (#7280), so it is not
    // one of the column's.
    const lefts = await page
      .locator('#pr-rows > .row .row-action:not(.behind-update)')
      .evaluateAll((els) =>
        els.map((e) => {
          const r = e.closest('.row') as Element;
          const flags = !!r.querySelector('.status-cell > .status-flags');
          const lines = !!r.querySelector(
            '.status-cell-armed, .title-cell > .status-area, .status-cell > .wait-slot > *, .status-cell > .status-area, .status-cell > .auto-merge-status, .status-cell > .approve-link, .status-cell > .row-lock-cue',
          );
          return {
            group: lines || flags ? 'shared' : 'action only',
            // The primary stands in the right-hand slot (#5886), so the column's
            // shared edge is the right one.
            left: Math.round(e.getBoundingClientRect().right),
          };
        }),
      );
    expect(lefts.length).toBeGreaterThan(2);
    for (const group of ['shared', 'action only']) {
      const have = lefts.filter((l) => l.group === group);
      expect(have.length, group).toBeGreaterThan(1);
      expect(new Set(have.map((l) => l.left)).size, group).toBe(1);
    }
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(over).toBeLessThanOrEqual(0);
  });
});

// Merge and Update branch used to stack as one block inside the action slot,
// which made that row taller than its neighbours (#4518). Merge is the one
// button in the action slot now, Update sits in the Behind chip (#7280), and
// the row is as tall as a row with a single button.
// https://github.com/alrayyes/forge-dashboard/issues/4518
// The list is 62px narrower than the window, so a 1253px window is the 1191px
// list where the one-line row starts.
for (const width of [1280, 1253]) {
  test.describe(`a row with Merge and Update branch at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await open(page, width, [ONE, BOTH]);
    });

    test('the two buttons share one line and the row is as tall as one with a single button', async ({
      page,
    }) => {
      await expect
        .poll(() =>
          page.locator('#pr-rows > .row').evaluateAll((rows) => {
            const [one, both] = rows;
            const btns = [
              ...both.querySelectorAll('.row-action:not(.behind-update)'),
            ].map((b) => b.getBoundingClientRect());
            const update = both
              .querySelector('.behind-widget .behind-update')
              ?.getBoundingClientRect();
            return {
              buttons: btns.length,
              // Update stands in the status cell, left of Merge's slot.
              updateBeforeMerge:
                btns.length === 1 && !!update && update.right <= btns[0].left,
              // clientHeight leaves out the last row's missing bottom border.
              heightDiff: Math.abs(both.clientHeight - one.clientHeight),
            };
          }),
        )
        .toEqual({ buttons: 1, updateBeforeMerge: true, heightDiff: 0 });
    });

    test('the buttons stay inside the row and the page does not scroll sideways', async ({
      page,
    }) => {
      await expect
        .poll(() =>
          page.locator('#pr-rows > .row').evaluateAll((rows) => {
            const row = rows[1].getBoundingClientRect();
            const cell = rows[1]
              .querySelector('.status-cell')
              ?.getBoundingClientRect() as DOMRect;
            return [...rows[1].querySelectorAll('.row-action')]
              .map((b) => b.getBoundingClientRect())
              .filter(
                (b) =>
                  b.right > row.right + 0.5 ||
                  b.left < cell.left - 0.5 ||
                  b.right > cell.right + 0.5,
              ).length;
          }),
        )
        .toBe(0);
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(over).toBeLessThanOrEqual(0);
    });
  });
}

// From 761px to 1190px of list width the status cell is still the wrapping
// flex box, with the note on a line of its own. The pill line then sat above
// the row's centre by half the note's height, while the title was centred
// (#4517). The repo, title and arrow now start at the top of the row, so the
// CI pill and the title's first line share a centre at every width, with or
// without a note. The other pills and the action stay in the stack below.
// https://github.com/alrayyes/forge-dashboard/issues/4517
for (const width of [761, 1000, 1190]) {
  test.describe(`at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await open(page, width);
    });

    test('the CI pill is on the title centre line, with or without a note', async ({
      page,
    }) => {
      await expect
        .poll(async () =>
          (await measure(page))
            .filter(
              (m) => !/Row with labels|Row that only offers/.test(m.title),
            )
            .filter((m) =>
              /Clean|comment pill|waiting on CI|conflict|failed/.test(m.title),
            )
            .flatMap((m) => [
              ...(m.centres['.ci-pill'] === undefined
                ? [`${m.title}: no CI pill`]
                : []),
              ...(Math.abs(m.centres['.ci-pill'] - m.firstLineCentre) >
              TOLERANCE
                ? [
                    `${m.title}: CI pill ${m.centres['.ci-pill']} vs title ${m.firstLineCentre}`,
                  ]
                : []),
            ]),
        )
        .toEqual([]);
    });

    test('the repo and the arrow sit on the CI pill line, whatever is under it', async ({
      page,
    }) => {
      await expect
        .poll(async () =>
          (await measure(page)).flatMap((m) =>
            // Up to 1024px the repository is above the title (#6210).
            (width <= 1024 ? ['.go'] : ['.repo', '.go'])
              .filter(
                (n) =>
                  Math.abs(m.centres[n] - m.centres['.ci-pill']) > TOLERANCE,
              )
              .map(
                (n) =>
                  `${m.title}: ${n} centre ${m.centres[n]} vs CI pill ${m.centres['.ci-pill']}`,
              ),
          ),
        )
        .toEqual([]);
    });

    test('the page does not scroll sideways', async ({ page }) => {
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(over).toBeLessThanOrEqual(0);
    });
  });
}

test.describe('at 1000px and 200% root font', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const style = document.createElement('style');
      style.textContent = 'html { font-size: 200% !important; }';
      document.addEventListener('DOMContentLoaded', () =>
        document.head.appendChild(style),
      );
    });
    await open(page, 1000);
  });

  test('the CI pill is on the title centre line', async ({ page }) => {
    await expect
      .poll(async () =>
        (await measure(page))
          .filter((m) => /Clean|comment pill|waiting on CI/.test(m.title))
          .filter(
            (m) =>
              Math.abs(m.centres['.ci-pill'] - m.firstLineCentre) > TOLERANCE,
          )
          .map(
            (m) =>
              `${m.title}: CI pill ${m.centres['.ci-pill']} vs title ${m.firstLineCentre}`,
          ),
      )
      .toEqual([]);
  });

  test('nothing overflows or clips', async ({ page }) => {
    await expect
      .poll(() =>
        page.locator('#pr-rows > .row').evaluateAll((rows) =>
          rows.flatMap((r) => {
            const rb = r.getBoundingClientRect();
            return [
              ...r.querySelectorAll(
                '.ci-pill, .review-pill, .row-action, .title-text',
              ),
            ]
              .filter((e) => {
                const b = e.getBoundingClientRect();
                return (
                  b.width > 0 &&
                  (b.right > rb.right + 1 || b.left < rb.left - 1)
                );
              })
              .map(
                (e) =>
                  `${r.querySelector('.title-text')?.textContent}: ${e.className}`,
              );
          }),
        ),
      )
      .toEqual([]);
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(over).toBeLessThanOrEqual(0);
  });
});

test.describe('at 390px', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, 390);
  });

  test('the pills share one line, the action is one 44px button in the right-hand slot under a divider', async ({
    page,
  }) => {
    const info = await page.locator('#pr-rows > .row').evaluateAll((rows) =>
      rows.map((r) => {
        const box = (s: string) => r.querySelector(s)?.getBoundingClientRect();
        const ci = box('.ci-pill');
        const rv = box('.review-pill');
        const bar = r.querySelector('.row-action-bar');
        // The action column's button: Update branch beside the Behind chip is
        // not in it (#7280).
        const action = box('.row-action-bar .row-action');
        const rowBox = r.getBoundingClientRect();
        return {
          title: r.querySelector('.title-text')?.textContent ?? '',
          ciMid: ci ? ci.top + ci.height / 2 : null,
          rvMid: rv ? rv.top + rv.height / 2 : null,
          ciBottom: ci?.bottom ?? 0,
          actionTop: action?.top ?? null,
          actionHeight: action?.height ?? null,
          actionWidth: action?.width ?? null,
          barBorder: bar ? getComputedStyle(bar).borderTopWidth : null,
          rowWidth: rowBox.width,
          actions: r.querySelectorAll('.row-action-bar .row-action').length,
        };
      }),
    );
    for (const i of info) {
      expect(i.ciMid, `${i.title} has a CI pill`).not.toBeNull();
      if (i.rvMid !== null)
        expect(
          Math.abs(i.rvMid - (i.ciMid as number)),
          i.title,
        ).toBeLessThanOrEqual(TOLERANCE);
      if (i.actionTop !== null) {
        expect(i.actionHeight, i.title).toBeGreaterThanOrEqual(44);
        expect(i.actionWidth, i.title).toBeLessThan(i.rowWidth - 60);
        expect(i.barBorder, i.title).toBe('1px');
        expect(i.actionTop, i.title).toBeGreaterThan(i.ciBottom);
        expect(i.actions, `${i.title}: one action`).toBe(1);
      }
    }
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(over).toBeLessThanOrEqual(0);
  });

  test('a failed-CI row draws Rerun failed as its button', async ({ page }) => {
    const failed = page.locator('#pr-rows > .row', {
      hasText: 'failed, with comments',
    });
    await expect(failed.locator('.row-action')).toHaveText(['Rerun failed']);
  });

  test('a row whose only action is Update branch shows just that', async ({
    page,
  }) => {
    const row = page.locator('#pr-rows > .row', {
      hasText: 'only offers Update',
    });
    await expect(row.locator('.row-action')).toHaveCount(1);
    // It is the Behind chip's own button (#7280), so there is no action bar.
    await expect(
      row.locator('.behind-widget').getByRole('button', {
        name: 'Update branch',
        exact: true,
      }),
    ).toHaveText(/Update/);
    await expect(row.locator('.row-action-bar')).toHaveCount(0);
  });
});

// A large root font size turns the one-line row off (the container query is
// in rem), and the note then has to go back into the status cell. Left under
// the title it is squeezed into a column a few words wide and the page grows
// to several times its height.
test.describe('the one-line row and the root font size', () => {
  const noteCell = (page: Page) =>
    page
      .locator('#pr-rows > .row', { hasText: 'Row waiting on CI' })
      .locator('.status-area')
      .first()
      .evaluate((n) => ({
        inTitle: n.closest('.title-cell') !== null,
        inStatus: n.closest('.status-cell') !== null,
      }));

  test('at 1280px the note is under the title', async ({ page }) => {
    await open(page, 1280);
    await expect
      .poll(() => noteCell(page))
      .toEqual({ inTitle: true, inStatus: false });
  });

  test('at 1280px and 200% root font the note stays in the status cell', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const style = document.createElement('style');
      style.textContent = 'html { font-size: 200% !important; }';
      document.addEventListener('DOMContentLoaded', () =>
        document.head.appendChild(style),
      );
    });
    await open(page, 1280);
    await expect
      .poll(() => noteCell(page))
      .toEqual({ inTitle: false, inStatus: true });
  });

  test('the note follows the list when it is resized across the breakpoint', async ({
    page,
  }) => {
    await open(page, 1280);
    await expect.poll(async () => (await noteCell(page)).inTitle).toBe(true);
    await page.setViewportSize({ width: 1000, height: 900 });
    await expect.poll(async () => (await noteCell(page)).inStatus).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect.poll(async () => (await noteCell(page)).inTitle).toBe(true);
  });
});

// Update branch is beside the Behind chip at every width (#7280), after the
// pills in the status cell, so Tab reaches it last and the DOM order matches
// the visual one. The note, where it moves under the title, holds words only.
// Pinned so a change is a decision.
test.describe('keyboard order of a row with a fix button', () => {
  const order = (page: Page) =>
    page
      .locator('#pr-rows > .row', { hasText: 'behind with a comment' })
      .evaluate((r) =>
        [...r.querySelectorAll('a, button')].map((e) =>
          e.matches('.title')
            ? 'title'
            : e.matches('.ci-pill')
              ? 'ci'
              : e.matches('.review-pill')
                ? 'comments'
                : (e.getAttribute('aria-label') ?? e.textContent ?? '').trim(),
        ),
      );

  test('at 1280px Update branch comes after the CI pill, with the Behind chip', async ({
    page,
  }) => {
    await open(page, 1280, [BEHIND]);
    await expect
      .poll(() => order(page))
      .toEqual(['title', 'ci', 'Update branch', 'comments']);
  });

  test('at 390px the CI pill comes first, then Update branch with the Behind chip', async ({
    page,
  }) => {
    await open(page, 390, [BEHIND]);
    await expect
      .poll(() => order(page))
      .toEqual(['title', 'ci', 'Update branch', 'comments']);
  });
});

for (const width of [1280, 1000, 390]) {
  test(`the rows have no axe violations at ${width}px`, async ({ page }) => {
    await open(page, width, [...PRS, BEHIND, BOTH]);
    const results = await new AxeBuilder({ page })
      .include('#pr-rows')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

// Every pill that can sit in the flags slot (the merge-state pills in
// lib/ui/merge-state.ts, the unconfirmed one included, and the
// comment pill at its widest) has to fit its slot, or the action beside it
// covers the end of it. The slot is narrower than the status track's old
// middle slot to leave room for two buttons, so the longest label is the one
// at risk (#4518).
// https://github.com/alrayyes/forge-dashboard/issues/4518
const FLAG_ROWS = [
  pr(20, {
    title: 'Conflicting',
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
  }),
  pr(21, { title: 'Blocked', mergeStatus: 'blocked' }),
  pr(22, { title: 'Checking', mergeStatus: 'checking' }),
  pr(23, {
    title: 'Not confirmed',
    mergeStatus: 'conflicting',
    conflictConfirmed: false,
  }),
  pr(24, {
    title: 'Not confirmed and behind',
    mergeStatus: 'conflicting',
    conflictConfirmed: false,
    behind: true,
    allowedActions: [
      { action: 'merge', primary: true },
      { action: 'update_branch' },
      { action: 'close' },
    ],
  }),
  pr(25, {
    title: 'Widest comment pill',
    reviewComments: 128,
    conversationComments: 12,
    unresolvedThreads: 44,
  }),
  pr(26, {
    title: 'Conflicting with a comment pill',
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
    reviewComments: 128,
    unresolvedThreads: 44,
  }),
];
for (const width of [1280, 1253]) {
  test(`every pill in the flags slot stays clear of the action at ${width}px`, async ({
    page,
  }) => {
    await open(page, width, FLAG_ROWS);
    await expect
      .poll(() =>
        page.locator('#pr-rows > .row').evaluateAll((rows) =>
          rows.flatMap((row) => {
            const slot = row.querySelector('.status-flags');
            const title = row.querySelector('.title')?.textContent ?? '';
            if (!slot) return [];
            const box = slot.getBoundingClientRect();
            // Update beside the Behind chip is part of the chip (#7280): it
            // has to fit the slot, and is no action to stay clear of.
            const actions = [
              ...row.querySelectorAll('.row-action:not(.behind-update)'),
            ].map((b) => b.getBoundingClientRect());
            return [
              ...slot.querySelectorAll(
                '.merge-pill, .review-pill, .behind-widget',
              ),
            ]
              .map((pill) => ({ pill, r: pill.getBoundingClientRect() }))
              .filter(
                ({ pill, r }) =>
                  r.right > box.right + 0.5 ||
                  (!pill.closest('.behind-widget') &&
                    !pill.matches('.behind-widget') &&
                    actions.some((a) => r.right > a.left && r.left < a.right)),
              )
              .map(
                ({ pill, r }) =>
                  `${title}: ${pill.textContent?.trim()} ends at ${Math.round(r.right)}, slot at ${Math.round(box.right)}`,
              );
          }),
        ),
      )
      .toEqual([]);
  });
}
