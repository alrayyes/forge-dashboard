import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetDashboardRead } from '../data/dashboard-read.svelte.js';
import { detailsCache } from '../data/details-cache';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { AXE_TAGS } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// A pull request that only waits on the forge (checking for conflicts, say)
// shows a one-line chip, with the Auto-merge switch as the row's action, off,
// or pressed once it is armed. A wait on CI draws no chip: the CI pill says it
// (#5886). The extra words are the chip's tooltip, on hover and on keyboard
// focus, and its accessible description. No locked Merge, no dashed
// placeholder, and no row taller than a normal one. The Merge button takes
// the slot back when the forge allows the merge, announced only to a person
// who is on that row. Reasons a person can act on keep their locked Merge and
// printed words. What the chip says, how it opens and that it passes axe in
// both schemes are in wait-chip.component.ts; this is the real Dashboard over
// a stand-in server, with the app's styles: that the row draws the chip for
// the server's offer, and where it sits. Moved whole from
// tests/merge-wait-chip.spec.ts (#5931).
// https://github.com/alrayyes/forge-dashboard/issues/4528
// https://github.com/alrayyes/forge-dashboard/issues/4663

const table = generated as { forges: Record<string, object> };
const realFetch = window.fetch;

// `forge-health-helper` imports Playwright, so the entry is built here.
const forgeHealth = (forge: 'github') => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

function pr(number: number, title: string, over: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.test/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'pending',
    checks: { passed: 1, running: 1, waiting: 0, failed: 0 },
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    ...over,
  };
}

const blocked = (
  code: string,
  message: string,
  next?: string,
  reason?: string,
) => ({
  status: { code, message, next, reason },
  allowedActions: [
    { action: 'merge', blocked: { code, message, next, reason } },
    { action: 'close' },
  ],
});

const READY_ACTIONS = {
  status: undefined,
  allowedActions: [{ action: 'merge', primary: true }, { action: 'close' }],
};

const CI_BLOCK = {
  code: 'checks_pending',
  message: 'Waiting for CI to finish',
};
// The same wait, where the server offers auto-merge (it does while CI runs).
const offered = (n: number, title: string, extra: unknown[] = []) =>
  pr(n, title, {
    status: CI_BLOCK,
    allowedActions: [
      { action: 'merge', blocked: CI_BLOCK },
      { action: 'auto_merge' },
      ...extra,
      { action: 'close' },
    ],
  });
const armedWait = (n: number, title: string) =>
  pr(n, title, {
    status: CI_BLOCK,
    autoMergeEnabled: true,
    autoMerge: {
      state: 'waiting',
      code: 'checks_pending',
      message: 'Auto-merge is waiting for checks to finish.',
    },
    allowedActions: [
      { action: 'merge', blocked: CI_BLOCK },
      { action: 'cancel_auto_merge' },
      { action: 'close' },
    ],
  });
const ready = (n: number, title: string) =>
  pr(n, title, { ci: 'success', mergeStatus: 'mergeable', ...READY_ACTIONS });
const CHECK_BLOCK = {
  code: 'checks_pending',
  message: 'Checking for conflicts',
};
const checking = pr(5, 'Checking', {
  ci: 'success',
  mergeStatus: 'checking',
  status: CHECK_BLOCK,
  allowedActions: [
    { action: 'merge', blocked: CHECK_BLOCK },
    { action: 'auto_merge' },
    { action: 'close' },
  ],
});
const protectedBranch = pr(6, 'Protected', {
  ci: 'success',
  ...blocked(
    'blocked_by_protection',
    'A required review is missing',
    'Ask a reviewer to approve',
  ),
});
const notMergeable = pr(7, 'Refused', {
  ci: 'success',
  ...blocked(
    'not_mergeable',
    'The forge will not merge this',
    'Check the forge',
  ),
});

const UNKNOWN_BLOCK = {
  code: 'status_unknown',
  message: 'Merge status not known yet',
};
// The forge hasn't reported whether it merges (#4666). The server offers
// auto-merge in this state.
const unknownStatus = (n: number, title: string) =>
  pr(n, title, {
    ci: 'success',
    mergeStatus: 'unknown',
    status: UNKNOWN_BLOCK,
    allowedActions: [
      { action: 'merge', blocked: UNKNOWN_BLOCK },
      { action: 'auto_merge' },
      { action: 'close' },
    ],
  });
const draftBlock = pr(8, 'Draft', {
  ci: 'success',
  draft: true,
  ...blocked('not_mergeable', 'Draft pull request', undefined, 'draft'),
});

function snapshot(pullRequests: unknown[]) {
  return dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github')],
    pullRequests,
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
  });
}

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

type Stream = { onmessage: ((e: MessageEvent) => void) | null };
let streams: Stream[] = [];
// What a dashboard read answers: stamped when the page opens, so a poll
// answered later can't look newer than a push (#5062).
let read: unknown;
let unstubbed: string[] = [];

function answer(url: URL): Response {
  const path = url.pathname;
  if (path === '/api/v1/dashboard' || path === '/api/v1/dashboard/refresh')
    return json(read);
  if (path === '/api/v1/status')
    return json({ phase: 'ready', version: 'dev' });
  if (path === '/api/v1/settings/filter-state') return json({});
  // Focusing a row's title reads its details ahead.
  if (path === '/api/v1/pull-requests/details')
    return json({ error: 'nothing kept' }, 404);
  unstubbed.push(path);
  return json({ error: 'not stubbed' }, 404);
}

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

const colorScheme = (value: 'light' | 'dark' | '') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: value ? [{ name: 'prefers-color-scheme', value }] : [],
  });

beforeEach(() => {
  clearState();
  resetDashboardRead();
  detailsCache.clear();
  teachShippedForges();
  streams = [];
  // A stand-in live stream a test can push a snapshot down.
  vi.stubGlobal(
    'EventSource',
    class {
      onmessage = null;
      constructor() {
        streams.push(this);
      }
      addEventListener() {}
      removeEventListener() {}
      close() {}
    },
  );
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    return Promise.resolve(answer(new URL(url, window.location.origin)));
  }) as typeof fetch;
});

afterEach(async () => {
  vi.useRealTimers();
  document.querySelector('main')?.remove();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await colorScheme('');
  clearState();
  resetForgeCapabilities();
  const missed = unstubbed;
  unstubbed = [];
  expect(missed, 'requests with no stubbed answer').toEqual([]);
});

const rows = () => [
  ...document.querySelectorAll<HTMLElement>('#pr-rows > .row'),
];

// The rows are drawn by a component that cleanup unmounts after each test, so
// the <main> the pages sit in is all there is to remove by hand.
async function open(
  width: number,
  pullRequests: unknown[],
  view: 'pulls' | 'bots' = 'pulls',
) {
  await page.viewport(width, 900);
  read = snapshot(pullRequests);
  // The layout's <main>, whose width the columns share.
  const target = document.body.appendChild(document.createElement('main'));
  await render(Dashboard, { target, props: { view } });
  await expect.poll(() => rows().length).toBe(pullRequests.length);
  await document.fonts.ready;
}

/** The page's clock, held until a test moves it. Call before `open`. */
function holdClock() {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'Date',
    ],
  });
}
const forward = (ms: number) => vi.advanceTimersByTimeAsync(ms);

async function push(pullRequests: unknown[]) {
  // A held clock stands still, and a push stamped like the last is stale.
  if (vi.isFakeTimers()) await forward(10);
  const data = JSON.stringify(snapshot(pullRequests));
  await expect.poll(() => streams.length).toBeGreaterThan(0);
  for (const stream of streams)
    stream.onmessage?.(new MessageEvent('message', { data }));
}

const row = (title: string) => {
  const found = rows().find((r) =>
    r.querySelector('.title-cell > .title')?.textContent?.includes(title),
  );
  if (!found) throw new Error(`no row titled ${title}`);
  return found;
};
const hasRow = (title: string) =>
  rows().some((r) =>
    r.querySelector('.title-cell > .title')?.textContent?.includes(title),
  );
const all = (title: string, selector: string) =>
  row(title).querySelectorAll(selector).length;
const one = (title: string, selector: string) => {
  const found = row(title).querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`no ${selector} on row ${title}`);
  return found;
};
const text = (title: string, selector: string) => () =>
  row(title).querySelector(selector)?.textContent?.trim();
const locate = (element: Element) => page.elementLocator(element);
const inRow = (title: string) => locate(row(title));
const mergeButton = (title: string) =>
  inRow(title).getByRole('button', { name: 'Merge', exact: true });
const autoMerge = (title: string, checked: boolean) =>
  inRow(title).getByRole('switch', {
    name: 'Auto-merge',
    exact: true,
    checked,
  });
const barSwitch = (title: string, checked: boolean) =>
  locate(one(title, '.row-action-bar')).getByRole('switch', {
    name: 'Auto-merge',
    exact: true,
    checked,
  });
const heightOf = (title: string) => row(title).getBoundingClientRect().height;
const titleWidth = (title: string) => one(title, '.title-cell').clientWidth;
const announced = () =>
  document.querySelector('#list-updates-status')?.textContent;

// A row stays through a redraw; its wait chip is built anew each time.
function chipsBuilt(records: MutationRecord[], title: string) {
  const isChip = (node: Node) =>
    node instanceof Element &&
    !!(node.matches('.wait-chip') || node.querySelector('.wait-chip'));
  return records
    .filter(({ target }) =>
      (target as Element).closest('.row')?.textContent?.includes(title),
    )
    .flatMap(({ addedNodes }) => [...addedNodes].filter(isChip)).length;
}

async function axeClean() {
  const { violations } = await axe.run(document.body, { runOnly: AXE_TAGS });
  expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

describe('a row that waits, 1280px', () => {
  const start = (prs: unknown[]) => open(1280, prs);

  test('a row that only waits on CI has no chip, with the Auto-merge switch in the action column and no locked Merge', async () => {
    await start([offered(1, 'Waiting'), ready(2, 'Ready')]);

    // The CI pill says Running, so there is no "Waiting for CI" (#5886).
    expect(all('Waiting', '.wait-chip')).toBe(0);
    await expect
      .element(inRow('Waiting').getByText('Waiting for CI'))
      .not.toBeInTheDocument();
    await expect
      .element(barSwitch('Waiting', false))
      .toHaveTextContent('Auto-merge');
    await expect.element(mergeButton('Waiting')).not.toBeInTheDocument();
    expect(all('Waiting', '.merge-wait')).toBe(0);
    expect(all('Waiting', '[aria-disabled="true"]')).toBe(0);
    expect(all('Waiting', '.status-area')).toBe(0);
    expect(all('Waiting', '.info')).toBe(0);
  });

  test('a status the forge has not reported is one status chip, with the Auto-merge switch in the action column and no locked Merge', async () => {
    await start([unknownStatus(1, 'Unknown'), ready(2, 'Ready')]);

    expect(all('Unknown', '.wait-chip')).toBe(1);
    expect(text('Unknown', '.wait-chip-label')()).toBe('Status unknown');
    expect(all('Unknown', '.wait-chip button')).toBe(0);
    await expect.element(autoMerge('Unknown', false)).toBeVisible();
    await expect.element(mergeButton('Unknown')).not.toBeInTheDocument();
    expect(all('Unknown', '[aria-disabled="true"]')).toBe(0);
    expect(all('Unknown', '.status-area')).toBe(0);
    await expect
      .element(inRow('Unknown').getByText('Merge status not known yet'))
      .not.toBeInTheDocument();
  });

  test('a draft keeps its locked Merge, described by the Draft chip', async () => {
    await start([draftBlock]);

    expect(all('Draft', '.wait-chip')).toBe(0);
    expect(
      [...row('Draft').querySelectorAll('[aria-disabled="true"]')].filter((e) =>
        e.textContent?.includes('Merge'),
      ),
    ).toHaveLength(1);
    // The chip says it, so no note repeats it (#4655).
    expect(row('Draft').querySelector('.status-area')).toBeNull();
    await expect
      .element(inRow('Draft').getByRole('button', { name: 'Merge' }))
      .toHaveAccessibleDescription('Draft pull request');
  });

  test('an armed row has no chip, only the Auto-merge switch on', async () => {
    await start([armedWait(1, 'Armed')]);

    // The pressed toggle says it, and its tooltip has the reason (#5886).
    expect(all('Armed', '.wait-chip')).toBe(0);
    await expect
      .element(barSwitch('Armed', true))
      .toHaveTextContent('Auto-merge');
    await expect.element(autoMerge('Armed', false)).not.toBeInTheDocument();
  });

  test('Forgejo checking for conflicts is the same chip', async () => {
    await start([checking]);

    expect(text('Checking', '.wait-chip .wait-chip-label')()).toBe(
      'Checking for conflicts',
    );
    await expect.element(mergeButton('Checking')).not.toBeInTheDocument();
  });

  test('a CI wait on a row that cannot arm has no chip and no button', async () => {
    await start([
      pr(1, 'No arming', {
        status: CI_BLOCK,
        allowedActions: [
          { action: 'merge', blocked: CI_BLOCK },
          { action: 'close' },
        ],
      }),
    ]);

    expect(all('No arming', '.wait-chip')).toBe(0);
    await expect
      .element(inRow('No arming').getByRole('switch', { name: 'Auto-merge' }))
      .not.toBeInTheDocument();
  });

  test('a queued action keeps its chip while CI is still running', async () => {
    await start([
      {
        ...offered(1, 'Queued', [{ action: 'update_branch' }]),
        behind: true,
        queued: {
          id: 'q1',
          action: 'update_branch',
          forge: 'github',
          fullName: 'alrayyes/app',
          number: 1,
          status: 'queued',
          runAt: new Date(Date.now() + 20 * 60_000).toISOString(),
          createdAt: new Date().toISOString(),
        },
      },
    ]);

    expect(all('Queued', '.wait-chip')).toBe(1);
    expect(one('Queued', '.wait-chip').dataset.source).toBe('queued');
    await expect
      .element(
        locate(one('Queued', '.wait-chip')).getByRole('button', {
          name: /^Cancel queued update/,
        }),
      )
      .toBeVisible();
  });

  test('there is no dead stop on a locked control when tabbing', async () => {
    await start([offered(1, 'Waiting')]);

    const stops = [
      ...row('Waiting').querySelectorAll('button, a, [tabindex]'),
    ].map((e) => e.getAttribute('aria-disabled') ?? '');
    expect(stops.length).toBeGreaterThan(0);
    expect(stops).not.toContain('true');
  });

  test('reasons a person can act on keep the locked Merge and its printed reason', async () => {
    await start([protectedBranch, notMergeable]);

    for (const [title, reason] of [
      ['Protected', /required review is missing/i],
      ['Refused', /will not merge this/i],
    ] as const) {
      await expect
        .element(mergeButton(title))
        .toHaveAttribute('aria-disabled', 'true');
      await expect
        .element(mergeButton(title))
        .toHaveAccessibleDescription(reason);
      expect(all(title, '.wait-chip')).toBe(0);
    }
  });
});

for (const width of [1280, 1024, 390]) {
  describe(`row height, ${width}px`, () => {
    // The phone card stacks the chip by design, so only wide rows apply.
    if (width >= 1024) {
      test('no waiting or armed row is taller than a normal row', async () => {
        await open(width, [
          offered(1, 'Pending'),
          armedWait(2, 'Armed'),
          ready(3, 'Ready'),
        ]);

        const normal = heightOf('Ready');
        expect(normal).toBeGreaterThan(0);
        expect(heightOf('Pending')).toBeLessThanOrEqual(normal + 1);
        // The armed row says it once, in the wait chip: no attribute chip
        // under the title. Its CI pill carries two counts, so the chip and
        // Cancel take a second line from 1280px (#4971, #5006).
        expect(heightOf('Armed')).toBeLessThanOrEqual(
          normal + (width >= 1280 ? 36 : 1),
        );
        expect(all('Armed', '.attr-chip.auto-merge')).toBe(0);
      });
    }

    test('Update branch stays a button on a row that waits on CI, with no chip', async () => {
      await open(width, [
        {
          ...offered(1, 'Behind', [{ action: 'update_branch' }]),
          behind: true,
        },
        ready(2, 'Ready'),
      ]);

      // The CI pill says the wait; no chip beside the button (#5886).
      expect(all('Behind', '.wait-chip')).toBe(0);
      await expect
        .element(
          inRow('Behind').getByRole('button', { name: /^Update branch/ }),
        )
        .toBeVisible();
      // The list shares its columns (#5006), so the chip cannot widen this
      // row's status area: beside a button it takes a line of its own.
      if (width >= 1280) {
        expect(heightOf('Behind')).toBeLessThanOrEqual(heightOf('Ready') + 36);
        // The title keeps its floor whatever the row holds.
        expect(titleWidth('Behind')).toBeGreaterThanOrEqual(200);
      }
    });

    if (width >= 1024) {
      test('a row with a comment pill and Update branch is no more than a control line taller than the same row with Merge', async () => {
        const comments = { reviewComments: 3, unresolvedThreads: 1 };
        await open(width, [
          {
            ...offered(1, 'Commented', [{ action: 'update_branch' }]),
            behind: true,
            ...comments,
          },
          {
            ...ready(2, 'Normal'),
            behind: true,
            ...comments,
            allowedActions: [
              { action: 'merge', primary: true },
              { action: 'update_branch' },
              { action: 'close' },
            ],
          },
        ]);

        await expect
          .element(locate(one('Commented', '.review-pill')))
          .toBeVisible();
        expect(all('Commented', '.wait-chip')).toBe(0);
        await expect
          .element(
            inRow('Commented').getByRole('button', { name: /^Update branch/ }),
          )
          .toBeVisible();
        // The Commented row stacks its Auto-merge switch over Update branch,
        // the two controls a row has room for (#8472): one line more than
        // the Merge row, and no more.
        expect(heightOf('Commented')).toBeLessThanOrEqual(
          heightOf('Normal') + 37,
        );
        if (width >= 1280) {
          expect(
            one('Commented', '.title-cell').getBoundingClientRect().width,
          ).toBeGreaterThanOrEqual(200);
        }
      });
    }
  });
}

// The chip's own colours and tooltip are checked in both schemes in
// wait-chip.component.ts. This is the list: the chips in a real row, on the
// real background, at the two ends of the width range.
for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`a list of waiting, armed and unknown rows passes axe, ${scheme}, ${width}px`, async () => {
      await colorScheme(scheme);
      await open(width, [
        offered(1, 'Waiting'),
        unknownStatus(2, 'Unknown'),
        armedWait(3, 'Armed'),
        ready(4, 'Ready'),
      ]);
      // Only the unknown status keeps a chip: the CI waits are the pills' (#5886).
      expect(document.querySelectorAll('.wait-chip')).toHaveLength(1);
      await axeClean();
    });
  }
}

describe('the unlock is announced only to the row the person is on', () => {
  const focusTitle = (title: string) => one(title, 'button.title').focus();

  test('focus in the row hears Merge is available once it unlocks', async () => {
    await open(1280, [offered(1, 'Mine'), offered(2, 'Other')]);
    focusTitle('Mine');

    await push([ready(1, 'Mine'), offered(2, 'Other')]);

    await expect.element(mergeButton('Mine')).toBeVisible();
    await expect.poll(announced).toBe('Merge is available.');
  });

  test('a row that unlocks in the background announces nothing', async () => {
    await open(1280, [offered(1, 'Mine'), offered(2, 'Other')]);
    focusTitle('Mine');

    await push([offered(1, 'Mine'), ready(2, 'Other')]);

    await expect.element(mergeButton('Other')).toBeVisible();
    expect(announced()).toBe('');
  });

  test('nobody focused on the board hears nothing', async () => {
    await open(1280, [offered(1, 'Mine')]);
    await push([ready(1, 'Mine')]);
    await expect.element(mergeButton('Mine')).toBeVisible();
    expect(announced()).toBe('');
  });
});
// A dependency bot's row gets its rebase button where a person's gets Update
// branch, and the same chip, on a line under it: the columns are shared by
// every row (#5006), so a chip cannot widen one row's status area. Below
// 1191px of list width the row keeps one height.
for (const width of [1280, 1024]) {
  test(`a bot row with a rebase button and the chip grows by one line at most, ${width}px`, async () => {
    const bot = (n: number, title: string, over: Record<string, unknown>) =>
      pr(n, title, {
        author: 'dependabot[bot]',
        kind: 'dependency',
        behind: true,
        ...over,
      });
    await open(
      width,
      [
        bot(1, 'Waiting bump', {
          status: CI_BLOCK,
          allowedActions: [
            { action: 'merge', blocked: CI_BLOCK },
            { action: 'auto_merge' },
            { action: 'bot_rebase', primary: true },
            { action: 'bot_recreate' },
            { action: 'close' },
          ],
        }),
        bot(2, 'Plain bump', {
          ci: 'success',
          mergeStatus: 'mergeable',
          allowedActions: [
            { action: 'merge', primary: true },
            { action: 'bot_rebase' },
            { action: 'bot_recreate' },
            { action: 'close' },
          ],
        }),
      ],
      'bots',
    );
    expect(all('Waiting bump', '.wait-chip')).toBe(0);
    await expect.element(barSwitch('Waiting bump', false)).toBeVisible();
    await expect
      .element(
        locate(one('Waiting bump', '.row-action-bar'))
          .getByRole('button')
          .first(),
      )
      .toBeVisible();
    expect(one('Waiting bump', '.row-action-bar').textContent).toMatch(
      /Rebase/,
    );
    expect(heightOf('Waiting bump')).toBeLessThanOrEqual(
      heightOf('Plain bump') + (width >= 1280 ? 36 : 1),
    );
    if (width >= 1280)
      expect(titleWidth('Waiting bump')).toBeGreaterThanOrEqual(200);
  });
}

describe('a status that stays unknown', () => {
  const start = async (prs: unknown[]) => {
    holdClock();
    await open(1280, prs);
  };
  const label = (title: string) => text(title, '.wait-chip-label');

  test('says Still waiting after two minutes and points at the forge', async () => {
    await start([unknownStatus(1, 'Unknown')]);
    expect(label('Unknown')()).toBe('Status unknown');

    // Nothing about the row changes and nothing is pushed: the page has to
    // redraw it by itself (#5062).
    await forward(130_000);

    await expect.poll(label('Unknown')).toBe('Still waiting');
    vi.useRealTimers();
    await expect
      .element(locate(one('Unknown', '.wait-chip')))
      .toHaveAccessibleDescription(/Open the pull request on the forge/);
    expect(all('Unknown', '.wait-chip button')).toBe(0);
    await expect.element(autoMerge('Unknown', false)).toBeVisible();
    await axeClean();
  });

  test('redraws the list once when two waits run long together', async () => {
    await start([
      unknownStatus(1, 'First wait'),
      unknownStatus(2, 'Second wait'),
    ]);
    let redraws = 0;
    const observer = new MutationObserver((records) => {
      redraws += chipsBuilt(records, 'First wait');
    });
    observer.observe(document.querySelector('#pr-rows') as Element, {
      childList: true,
      subtree: true,
    });

    await forward(130_000);

    await expect.poll(label('Second wait')).toBe('Still waiting');
    observer.disconnect();
    expect(redraws).toBe(1);
  });

  test('a wait that starts later turns to Still waiting in its own time', async () => {
    await start([unknownStatus(1, 'Early'), ready(2, 'Late')]);
    await forward(60_000);
    await push([unknownStatus(1, 'Early'), unknownStatus(2, 'Late')]);
    await expect.poll(label('Late')).toBe('Status unknown');

    await forward(70_000);
    await expect.poll(label('Early')).toBe('Still waiting');
    expect(label('Late')()).toBe('Status unknown');

    await forward(60_000);
    await expect.poll(label('Late')).toBe('Still waiting');
  });

  test('keeps focus on a row link when the wait redraws the row', async () => {
    await start([
      {
        ...unknownStatus(1, 'Unknown'),
        authorUrl: 'https://github.com/claude',
      },
    ]);
    const link = one('Unknown', 'a.author-link');
    link.focus();
    expect(document.activeElement).toBe(link);

    await forward(130_000);

    await expect.poll(label('Unknown')).toBe('Still waiting');
    expect(document.activeElement).toBe(one('Unknown', 'a.author-link'));
  });

  test('a pull request that leaves the snapshot and comes back starts the clock again', async () => {
    await start([unknownStatus(1, 'Unknown'), ready(2, 'Ready')]);
    await forward(130_000);
    await push([unknownStatus(1, 'Unknown'), ready(2, 'Ready')]);
    await expect.poll(label('Unknown')).toBe('Still waiting');

    await push([ready(2, 'Ready')]);
    await expect.poll(() => hasRow('Unknown')).toBe(false);
    await push([unknownStatus(1, 'Unknown'), ready(2, 'Ready')]);
    await expect.poll(() => hasRow('Unknown')).toBe(true);
    await expect.poll(label('Unknown')).toBe('Status unknown');
  });

  test('a flip to ready and back to unknown starts the clock again', async () => {
    await start([unknownStatus(1, 'Unknown')]);
    await forward(130_000);
    await push([unknownStatus(1, 'Unknown')]);
    await expect.poll(label('Unknown')).toBe('Still waiting');

    await push([ready(1, 'Unknown')]);
    await expect.element(mergeButton('Unknown')).toBeVisible();
    await push([unknownStatus(1, 'Unknown')]);
    await expect.poll(label('Unknown')).toBe('Status unknown');
  });

  test('gives Merge back when the forge reports, with no row jump', async () => {
    await open(1280, [unknownStatus(1, 'Unknown')]);
    const before = heightOf('Unknown');
    expect(before).toBeGreaterThan(0);
    await push([ready(1, 'Unknown')]);

    await expect.element(mergeButton('Unknown')).toBeVisible();
    expect(all('Unknown', '.wait-chip')).toBe(0);
    expect(Math.abs(heightOf('Unknown') - before)).toBeLessThan(2);
  });
});

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`a status that stays unknown: the Still waiting chip fits the row, keeps Auto-merge and passes axe, ${scheme}, ${width}px`, async () => {
      await colorScheme(scheme);
      holdClock();
      await open(width, [unknownStatus(1, 'Unknown'), ready(2, 'Ready')]);
      const before = heightOf('Unknown');
      await forward(130_000);
      await push([unknownStatus(1, 'Unknown'), ready(2, 'Ready')]);

      await expect
        .poll(text('Unknown', '.wait-chip-label'))
        .toBe('Still waiting');
      vi.useRealTimers();
      await expect.element(autoMerge('Unknown', false)).toBeVisible();
      expect(Math.abs(heightOf('Unknown') - before)).toBeLessThan(2);
      const box = one('Unknown', '.wait-chip').getBoundingClientRect();
      expect(box.width).toBeGreaterThan(0);
      expect(box.right).toBeLessThanOrEqual(width);
      await axeClean();
    });
  }
}
