import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  allowedActionsFixture,
  outputFor,
  type StandInPR,
} from '../../../tests/allowed-actions-stand-in';
import { dashboardBody } from '../../../tests/dashboard-body-helper';
import generated from '../../../tests/generated/forge-capabilities.json';
import PullRequests from '../routes/(app)/pull-requests/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import { AXE_TAGS } from './dialog-axe';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';

// The pull request row is one vertically centred line: the CI pill, the
// comment pill, the merge-state pill and the action all share the row's
// centre, which is the centre of the title block (the title's first line when
// the title has nothing under it). Before, the status cell was one wrapping
// flex box with a reserved slot below it, so the pill sat at the top of a tall
// cell while the repo, title and times were centred (#4502). On a phone the
// card is title, meta, one line of pills, a divider and one full-width 44px
// action.
//
// The real Pull requests page is mounted over a stand-in /api/v1/dashboard,
// with the app's styles, in a viewport of the width each test names. Moved
// from tests/pr-row-centering.spec.ts (#5931).
// https://github.com/alrayyes/forge-dashboard/issues/4502

const table = generated as { forges: Record<string, object> };

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = () => ({
  forge: 'github',
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges.github },
});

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
const realFetch = window.fetch;
let unstubbed: string[] = [];
// What the next read of the dashboard answers with.
// What the server adds to every pull request of a snapshot, looked up in its own
// generated table, for whatever the mock leaves out. The e2e fixtures did the
// same to every mocked snapshot.
function answered(row: ReturnType<typeof pr>) {
  const raw = row as unknown as StandInPR;
  const answer = () => outputFor(allowedActionsFixture, raw);
  return {
    allowedActions: structuredClone(answer().allowedActions),
    status: structuredClone(answer().status),
    kind: answer().kind,
    ...row,
    outOfDate: outputFor(allowedActionsFixture, {
      forge: 'github',
      behind: raw.behind,
    }).outOfDate,
  };
}

let served: ReturnType<typeof pr>[] = PRS;
// What an earlier open() in the same test drew.
let drawn: { unmount: () => unknown } | undefined;

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

beforeEach(() => {
  clearState();
  // The filters start shut, as they do for a new reader.
  document.documentElement.removeAttribute('data-filters-open');
  resetDashboardRead();
  teachShippedForges();
  // The live stream never connects: the page draws what the read answered.
  vi.stubGlobal(
    'EventSource',
    class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const path = new URL(url, window.location.origin).pathname;
    if (path === '/api/v1/dashboard')
      return Promise.resolve(
        json(
          dashboardBody({
            generatedAt: new Date().toISOString(),
            forges: [forgeHealth()],
            pullRequests: served.map(answered),
            issues: [],
            repos: [],
            hiddenDrafts: 0,
          }),
        ),
      );
    if (path === '/api/v1/status')
      return Promise.resolve(json({ phase: 'ready', version: 'dev' }));
    if (path === '/api/v1/settings/filter-state')
      return Promise.resolve(json({}));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(async () => {
  await drawn?.unmount();
  drawn = undefined;
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  document.getElementById('root-font')?.remove();
  clearState();
  resetDashboardRead();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const SETTLE = { timeout: 5_000 };

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('#pr-rows > .row'),
];

const sideways = () => document.documentElement.scrollWidth - window.innerWidth;

function doubleRootFont() {
  const style = document.createElement('style');
  style.id = 'root-font';
  style.textContent = 'html { font-size: 200% !important; }';
  document.head.append(style);
}

async function open(width: number, prs = PRS) {
  await drawn?.unmount();
  resetDashboardRead();
  served = prs;
  await page.viewport(width, 900);
  drawn = await render(PullRequests);
  await expect.poll(() => rows().length, SETTLE).toBe(prs.length);
  await document.fonts.ready;
}

const clean = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();

// The one row whose text holds `text`, whatever its case.
function rowWith(text: string) {
  const found = rows().filter((r) =>
    clean(r.textContent).toLowerCase().includes(text.toLowerCase()),
  );
  expect(found, `rows with "${text}"`).toHaveLength(1);
  return found[0];
}

const texts = (row: HTMLElement, selector: string) =>
  [...row.querySelectorAll(selector)].map((e) => clean(e.textContent));

interface Measure {
  title: string;
  rowCentre: number;
  firstLineCentre: number;
  titleBlockCentre: number;
  centres: Record<string, number>;
}

// Every box is measured once the row has settled; the page re-renders on its
// first refresh, so a box that is not there yet fails the poll, not the test.
function measure(): Measure[] {
  return rows().map((r) => {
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
  });
}

describe('at 1280px', () => {
  beforeEach(async () => {
    await open(1280);
  });

  test('every pill and action shares the row centre', async () => {
    await expect
      .poll(async () =>
        measure().flatMap((m) => [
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

  test('on a row with nothing under the title, the pill is at the first line of the title', async () => {
    await expect
      .poll(async () =>
        measure()
          // A comment pill is something under the title (#8473).
          .filter(
            (r) => /Clean|failed/.test(r.title) && !/comment/.test(r.title),
          )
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

  test('the CI pills line up down the list', async () => {
    await expect
      .poll(async () => {
        const info = rows().map((r) => {
          const ci = r.querySelector('.ci-pill')?.getBoundingClientRect();
          return {
            // Rows that fill the same columns share them; a row with both
            // columns, or a wait chip or note, keeps the list's (#5126).
            group: (() => {
              const flags = !!r.querySelector('.status-cell > .status-flags');
              const action = !!r.querySelector(
                '.status-cell > .row-action-bar > *',
              );
              const lines = !!r.querySelector(
                '.status-cell-armed, .title-cell > .status-area, .status-cell > .wait-slot > *, .status-cell > .status-area, .status-cell > .row-lock-cue',
              );
              return lines || (flags && action)
                ? 'shared'
                : `${flags} ${action}`;
            })(),
            ciLeft: ci?.left ?? 0,
          };
        });
        return info.flatMap((i, n) => [
          ...(Math.abs(
            i.ciLeft - (info.find((o) => o.group === i.group)?.ciLeft ?? 0),
          ) > 1
            ? [`row ${n}: CI pill is not in the column`]
            : []),
        ]);
      })
      .toEqual([]);
  });

  test('the action buttons share one column and the page does not scroll sideways', async () => {
    // A second row that fills both columns, so that group has two to compare.
    await open(1280, [
      ...PRS,
      pr(12, {
        title: 'Comments and button',
        reviewComments: 2,
        unresolvedThreads: 1,
        allowedActions: [{ action: 'merge', primary: true }],
      }),
    ]);
    // Rows with the same filled columns share the action column (#5126).
    // Update branch stands beside the primary (#8472), so it is not one of the
    // column's.
    const lefts = [
      ...document.querySelectorAll(
        '#pr-rows > .row .row-action:not(.row-action-update)',
      ),
    ].map((e) => {
      const r = e.closest('.row') as Element;
      const flags = !!r.querySelector('.status-cell > .status-flags');
      const lines = !!r.querySelector(
        '.status-cell-armed, .title-cell > .status-area, .status-cell > .wait-slot > *, .status-cell > .status-area, .status-cell > .row-lock-cue',
      );
      return {
        group: lines || flags ? 'shared' : 'action only',
        // The primary stands in the right-hand slot (#5886), so the column's
        // shared edge is the right one.
        left: Math.round(e.getBoundingClientRect().right),
      };
    });
    expect(lefts.length).toBeGreaterThan(2);
    for (const group of ['shared', 'action only']) {
      const have = lefts.filter((l) => l.group === group);
      expect(have.length, group).toBeGreaterThan(1);
      expect(new Set(have.map((l) => l.left)).size, group).toBe(1);
    }
    expect(sideways()).toBeLessThanOrEqual(0);
  });
});

// Merge and Update branch used to stack as one block inside the action slot,
// which made that row taller than its neighbours (#4518). Merge is the one
// button of the pair that is solid, Update stands beside it (#8472), and
// the row is as tall as a row with a single button.
// https://github.com/alrayyes/forge-dashboard/issues/4518
// The list is 62px narrower than the window, so a 1253px window is the 1191px
// list where the one-line row starts.
for (const width of [1280, 1253]) {
  describe(`a row with Merge and Update branch at ${width}px`, () => {
    beforeEach(async () => {
      await open(width, [ONE, BOTH]);
    });

    test('the two buttons share one line and the row is as tall as one with a single button', async () => {
      await expect
        .poll(() => {
          const [one, both] = rows();
          const boxes = [
            ...both.querySelectorAll('.row-action-bar .row-action'),
          ].map((b) => b.getBoundingClientRect());
          const [update, merge] = boxes;
          return {
            buttons: boxes.length,
            // Update stands left of Merge, on the same line.
            updateBeforeMerge:
              !!merge &&
              update.right <= merge.left &&
              Math.abs(update.top - merge.top) < 1,
            // clientHeight leaves out the last row's missing bottom border.
            heightDiff: Math.abs(both.clientHeight - one.clientHeight),
          };
        }, SETTLE)
        .toEqual({ buttons: 2, updateBeforeMerge: true, heightDiff: 0 });
    });

    test('the buttons stay inside the row and the page does not scroll sideways', async () => {
      await expect
        .poll(() => {
          const second = rows()[1];
          const row = second.getBoundingClientRect();
          const cell = second
            .querySelector('.status-cell')
            ?.getBoundingClientRect() as DOMRect;
          return [...second.querySelectorAll('.row-action')]
            .map((b) => b.getBoundingClientRect())
            .filter(
              (b) =>
                b.right > row.right + 0.5 ||
                b.left < cell.left - 0.5 ||
                b.right > cell.right + 0.5,
            ).length;
        }, SETTLE)
        .toBe(0);
      expect(sideways()).toBeLessThanOrEqual(0);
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
  describe(`at ${width}px`, () => {
    beforeEach(async () => {
      await open(width);
    });

    test('the CI pill is on the title centre line, with or without a note', async () => {
      await expect
        .poll(async () =>
          measure()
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

    test('the repo and the arrow sit on the CI pill line, whatever is under it', async () => {
      await expect
        .poll(async () =>
          measure().flatMap((m) =>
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

    test('the page does not scroll sideways', async () => {
      expect(sideways()).toBeLessThanOrEqual(0);
    });
  });
}

describe('at 1000px and 200% root font', () => {
  beforeEach(async () => {
    doubleRootFont();
    await open(1000);
  });

  test('the CI pill is on the title centre line', async () => {
    await expect
      .poll(async () =>
        measure()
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

  test('nothing overflows or clips', async () => {
    await expect
      .poll(
        () =>
          rows().flatMap((r) => {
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
        SETTLE,
      )
      .toEqual([]);
    expect(sideways()).toBeLessThanOrEqual(0);
  });
});

describe('at 390px', () => {
  beforeEach(async () => {
    await open(390);
  });

  test('the action is one 44px button in the right-hand slot under a divider', async () => {
    const info = rows().map((r) => {
      const box = (s: string) => r.querySelector(s)?.getBoundingClientRect();
      const ci = box('.ci-pill');
      const bar = r.querySelector('.row-action-bar');
      const action = box('.row-action-bar .row-action');
      const rowBox = r.getBoundingClientRect();
      return {
        title: r.querySelector('.title-text')?.textContent ?? '',
        ciMid: ci ? ci.top + ci.height / 2 : null,
        ciBottom: ci?.bottom ?? 0,
        actionTop: action?.top ?? null,
        actionHeight: action?.height ?? null,
        actionWidth: action?.width ?? null,
        barBorder: bar ? getComputedStyle(bar).borderTopWidth : null,
        rowWidth: rowBox.width,
        actions: r.querySelectorAll('.row-action-bar .row-action').length,
      };
    });
    for (const i of info) {
      expect(i.ciMid, `${i.title} has a CI pill`).not.toBeNull();
      if (i.actionTop !== null) {
        expect(i.actionHeight, i.title).toBeGreaterThanOrEqual(44);
        expect(i.actionWidth, i.title).toBeLessThan(i.rowWidth - 60);
        expect(i.barBorder, i.title).toBe('1px');
        expect(i.actionTop, i.title).toBeGreaterThan(i.ciBottom);
        expect(i.actions, `${i.title}: one action`).toBe(1);
      }
    }
    expect(sideways()).toBeLessThanOrEqual(0);
  });

  test('a failed-CI row draws Rerun failed as its button', async () => {
    await expect
      .poll(
        () => texts(rowWith('failed, with comments'), '.row-action'),
        SETTLE,
      )
      .toEqual(['Rerun failed']);
  });

  test('a row whose only action is Update branch shows just that', async () => {
    const row = rowWith('only offers Update');
    expect(row.querySelectorAll('.row-action')).toHaveLength(1);
    const bar = row.querySelector('.row-action-bar') as HTMLElement;
    const button = page
      .elementLocator(bar)
      .getByRole('button', { name: 'Update branch', exact: true });
    await expect.element(button).toBeVisible();
    expect(clean(button.element().textContent)).toBe('Update branch');
  });
});

// A large root font size turns the one-line row off (the container query is
// in rem), and the note then has to go back into the status cell. Left under
// the title it is squeezed into a column a few words wide and the page grows
// to several times its height.
describe('the one-line row and the root font size', () => {
  const noteCell = () => {
    const n = rowWith('Row waiting on CI').querySelector('.status-area');
    return {
      inTitle: !!n?.closest('.title-cell'),
      inStatus: !!n?.closest('.status-cell'),
    };
  };

  test('at 1280px the note is under the title', async () => {
    await open(1280);
    await expect
      .poll(() => noteCell())
      .toEqual({ inTitle: true, inStatus: false });
  });

  test('at 1280px and 200% root font the note stays in the status cell', async () => {
    doubleRootFont();
    await open(1280);
    await expect
      .poll(() => noteCell())
      .toEqual({ inTitle: false, inStatus: true });
  });

  test('the note follows the list when it is resized across the breakpoint', async () => {
    await open(1280);
    await expect.poll(() => noteCell().inTitle).toBe(true);
    await page.viewport(1000, 900);
    await expect.poll(() => noteCell().inStatus).toBe(true);
    await page.viewport(1280, 900);
    await expect.poll(() => noteCell().inTitle).toBe(true);
  });
});

// Update branch is a bar button at every width (#8472), and the comment count
// is in the title cell (#8473), before it, so Tab reaches them in the DOM order
// that matches the visual one. The note, where it moves under the title, holds
// words only.
// Pinned so a change is a decision.
describe('keyboard order of a row with a fix button', () => {
  const order = () =>
    [...rowWith('behind with a comment').querySelectorAll('a, button')].map(
      (e) =>
        e.matches('.title')
          ? 'title'
          : e.matches('.ci-pill')
            ? 'ci'
            : e.matches('.review-pill')
              ? 'comments'
              : (e.getAttribute('aria-label') ?? e.textContent ?? '').trim(),
    );

  test('at 1280px Update branch comes after the CI pill, with the row buttons', async () => {
    await open(1280, [BEHIND]);
    await expect
      .poll(() => order())
      .toEqual(['title', 'comments', 'ci', 'Update branch']);
  });

  test('at 390px the CI pill comes first, then Update branch with the row buttons', async () => {
    await open(390, [BEHIND]);
    await expect
      .poll(() => order())
      .toEqual(['title', 'comments', 'ci', 'Update branch']);
  });
});

for (const width of [1280, 1000, 390]) {
  test(`the rows have no axe violations at ${width}px`, async () => {
    await open(width, [...PRS, BEHIND, BOTH]);
    const results = await axe.run('#pr-rows', { runOnly: AXE_TAGS });
    expect(results.violations).toEqual([]);
  });
}

// Every pill that can sit in the flags slot (the merge-state pills in
// lib/ui/merge-state.ts, the unconfirmed one included) has to fit its slot, or the action beside it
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
  pr(26, {
    title: 'Conflicting with a comment pill',
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
    reviewComments: 128,
    unresolvedThreads: 44,
  }),
];
for (const width of [1280, 1253]) {
  test(`every pill in the flags slot stays clear of the action at ${width}px`, async () => {
    await open(width, FLAG_ROWS);
    await expect
      .poll(
        () =>
          rows().flatMap((row) => {
            const slot = row.querySelector('.status-flags');
            const title = row.querySelector('.title')?.textContent ?? '';
            if (!slot) return [];
            const box = slot.getBoundingClientRect();
            const actions = [...row.querySelectorAll('.row-action')].map((b) =>
              b.getBoundingClientRect(),
            );
            return [...slot.querySelectorAll('.merge-pill')]
              .map((pill) => ({ pill, r: pill.getBoundingClientRect() }))
              .filter(
                ({ r }) =>
                  r.right > box.right + 0.5 ||
                  actions.some((a) => r.right > a.left && r.left < a.right),
              )
              .map(
                ({ pill, r }) =>
                  `${title}: ${pill.textContent?.trim()} ends at ${Math.round(r.right)}, slot at ${Math.round(box.right)}`,
              );
          }),
        SETTLE,
      )
      .toEqual([]);
  });
}
