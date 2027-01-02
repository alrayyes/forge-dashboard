import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  allowedActionsFixture,
  allowedActionsFor,
  kindFor,
  outputFor,
  type StandInPR,
  statusFor,
} from '../../../tests/allowed-actions-stand-in';
import generated from '../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from './data/forges';
import { teachShippedForges } from './data/forges-fixture';
import Dashboard from './page/Dashboard.svelte';

// The check counts hang under the CI pill, in the room the wait chip also
// wants (#8929). Every chip that can sit in that slot leaves them readable, at
// the widths where the counts are under the pill and at the phone's, where they
// sit beside it.

const table = generated as { forges: Record<string, object> };

type Item = Record<string, unknown>;

function pr(number: number, title: string, over: Item = {}): Item {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number,
    title,
    url: `https://example.test/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    checks: { passed: 4, running: 0, waiting: 0, failed: 0 },
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - number * 1000).toISOString(),
    mergeStatus: 'blocked',
    ...over,
  };
}

const armed = (code: string) => ({
  autoMergeEnabled: true,
  autoMerge: { state: 'waiting', code, message: 'Auto-merge is waiting.' },
});

const ROWS = [
  pr(1, 'Queued', {
    mergeQueuePlace: { state: 'queued', position: 1 },
    mergeStatus: 'mergeable',
    allowedActions: [],
    status: undefined,
  }),
  pr(2, 'Queued without position', {
    mergeQueuePlace: { state: 'queued' },
    mergeStatus: 'mergeable',
    allowedActions: [],
    status: undefined,
  }),
  pr(3, 'Checking', { mergeStatus: 'checking' }),
  pr(4, 'Unknown', { mergeStatus: 'unknown' }),
  pr(5, 'Stacked', armed('stacked')),
  pr(6, 'Behind', { ...armed('behind'), behind: true }),
  pr(7, 'Limited', armed('rate_limited')),
  pr(8, 'Draft', { ...armed('checks_pending'), draft: true }),
  pr(9, 'Merging', { ...armed(''), autoMergeHeldBy: 'forge' }),
];

// A forge that isn't answering: its rows are carried over, and each draws one
// "Waiting for the forge / Earlier data" chip, on a line of its own where the
// row has no merge-state pill.
const STALE = {
  code: 'forge_unreachable',
  message:
    "The forge isn't answering yet, so this may be an earlier answer, and no action can run until it does.",
};
const CARRIED = [
  pr(10, 'Carried over, greyed Merge', {
    mergeStatus: 'mergeable',
    status: STALE,
    allowedActions: [{ action: 'merge', blocked: STALE }],
  }),
  pr(11, 'Carried over, no control', {
    status: STALE,
    allowedActions: [],
    mergeStatus: 'mergeable',
  }),
];

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};

// What the pop-up reads about a pull request once it opens.
const none = { count: 0, logins: [] };
const details = {
  description: {
    text: '',
    truncated: false,
    edited: false,
    reactions: { thumbsUp: none, thumbsDown: none },
  },
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

type Listener = (event: { data?: string }) => void;

// A stream that opens at once.
class FakeSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: Listener | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, Listener[]>();
  constructor(public url: string) {
    // As a stream that connected: the page forgets the lists it held and posts
    // its watch again.
    queueMicrotask(() => {
      this.onopen?.();
      this.dispatch('open', {});
    });
  }
  addEventListener(type: string, fn: Listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener() {}
  dispatch(type: string, event: { data?: string }) {
    for (const fn of this.listeners.get(type) ?? []) fn(event);
  }
  close() {
    this.readyState = 2;
  }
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

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/pull-requests/details': () => details,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
};

beforeEach(() => {
  clearState();
  teachShippedForges();
  vi.stubGlobal('EventSource', FakeSource);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard/stream/watch')
      return Promise.resolve(new Response(null, { status: 204 }));
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

// What the server adds to each pull request (allowedActions, status, kind and
// outOfDate), from the same table the e2e stand-in reads: the raw fields stay
// the test's, the rest is the server's answer for them.
function served(item: Item): Item {
  const raw = item as unknown as StandInPR;
  return {
    allowedActions: allowedActionsFor(raw),
    status: statusFor(raw),
    kind: kindFor(raw),
    outOfDate: outputFor(allowedActionsFixture, {
      forge: 'github',
      behind: raw.behind,
      empty: raw.empty,
    }).outOfDate,
    ...item,
  };
}

async function open(pullRequests: Item[], health: Item = { reachable: true }) {
  answer = {
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge: 'github',
        ...health,
        repoCount: 1,
        capabilities: { ...table.forges.github },
      },
    ],
    pullRequests: pullRequests.map(served),
    issues: [],
    openIssueCount: 0,
    readIntervalSeconds: 30,
  };
  await render(Dashboard, { view: 'pulls' });
  // An earlier test's click leaves the mouse where this page's list now is,
  // and a board the pointer rests on holds back the live pill. Park it on the
  // heading.
  await userEvent.hover(page.getByRole('heading', { level: 1 }));
  await expect
    .poll(() => document.querySelectorAll('#pr-rows > .row').length)
    .toBe(pullRequests.length);
}

type Box = DOMRect;
const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

// The chips drawn on the board, and those of them over their row's counts.
function chipsOverCounts() {
  const covered: string[] = [];
  const drawn: string[] = [];
  for (const row of document.querySelectorAll('#pr-rows > .row')) {
    const chip = row.querySelector('.wait-chip:not([hidden])');
    const counts = row.querySelector('.ci-tally-marks');
    expect(counts, 'every row draws its counts').not.toBeNull();
    if (!chip) continue;
    const words = chip.textContent?.trim() ?? '';
    drawn.push(words);
    if (
      overlaps(
        (counts as Element).getBoundingClientRect(),
        chip.getBoundingClientRect(),
      )
    )
      covered.push(words);
  }
  return { covered, drawn };
}

// The same rows with a reason box under the title (#8934): a stop, a conflict
// the forge never confirmed, and a block.
const BOXED = [
  pr(12, 'Carried over, stopped', {
    autoMergeEnabled: true,
    autoMerge: {
      state: 'stopped',
      code: 'forge_has_not_merged',
      message: "Auto-merge hasn't happened.",
      notice: {
        level: 'warning',
        title: "The forge hasn't merged it",
        line: 'Checks passed. Open it on the forge to see why',
      },
    },
    mergeStatus: 'mergeable',
    status: STALE,
    allowedActions: [],
  }),
  pr(13, 'Carried over, conflict not confirmed', {
    mergeStatus: 'conflicting',
    conflictConfirmed: false,
    conflictNotice: {
      level: 'warning',
      title: 'Conflict not confirmed',
      line: 'Update the branch to find out',
    },
    status: STALE,
    allowedActions: [],
  }),
];

// #8954: not covering the counts isn't enough. A chip that touches them reads
// as one thing with them, so it keeps the approved picture's few pixels away.
const GAP = 4;

function chipsCrowdingCounts() {
  const crowded: string[] = [];
  for (const row of document.querySelectorAll('#pr-rows > .row')) {
    const chip = row.querySelector('.wait-chip:not([hidden])');
    if (!chip) continue;
    const a = (
      row.querySelector('.ci-tally-marks') as Element
    ).getBoundingClientRect();
    const b = chip.getBoundingClientRect();
    const gap = Math.max(
      b.left - a.right,
      a.left - b.right,
      b.top - a.bottom,
      a.top - b.bottom,
    );
    // Sub-pixel layout can leave a hair under the whole number.
    if (gap < GAP - 0.5)
      crowded.push(`${row.querySelector('.title-text')?.textContent}: ${gap}`);
    // The room comes from a taller row, not by pushing the chip onto the next
    // one's edge: it keeps the 2px or more it had under it.
    const below = row.getBoundingClientRect().bottom - b.bottom;
    if (below < 1.5)
      crowded.push(
        `${row.querySelector('.title-text')?.textContent}: ${below} below`,
      );
  }
  return crowded;
}

const unreachable = () => ({
  reachable: false,
  errorKind: 'unreachable',
  error: 'timeout',
  staleSince: new Date(Date.now() - 10 * 60_000).toISOString(),
});

for (const width of [390, 768, 1000, 1280, 1440]) {
  test(`a wait chip keeps a gap from the check counts at ${width}px`, async () => {
    await page.viewport(width, 900);
    await open(ROWS);
    expect(chipsCrowdingCounts()).toEqual([]);
  });

  for (const [name, rows] of [
    ['without', CARRIED],
    ['with', BOXED],
  ] as const) {
    test(`the earlier-data chip keeps a gap ${name} a reason box at ${width}px`, async () => {
      await page.viewport(width, 900);
      await open(rows, unreachable());
      expect(chipsOverCounts().drawn).toHaveLength(rows.length);
      expect(document.querySelectorAll('#pr-rows .status-area')).toHaveLength(
        name === 'with' ? rows.length : 0,
      );
      expect(chipsCrowdingCounts()).toEqual([]);
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
    });
  }

  test(`no wait chip covers the check counts at ${width}px`, async () => {
    await page.viewport(width, 900);
    await open(ROWS);
    const { covered, drawn } = chipsOverCounts();
    expect(covered).toEqual([]);
    expect(drawn).toHaveLength(5);
  });

  test(`the earlier-data chip leaves the check counts readable at ${width}px`, async () => {
    await page.viewport(width, 900);
    await open(CARRIED, {
      reachable: false,
      errorKind: 'unreachable',
      error: 'timeout',
      staleSince: new Date(Date.now() - 10 * 60_000).toISOString(),
    });
    const { covered, drawn } = chipsOverCounts();
    expect(covered).toEqual([]);
    expect(drawn).toHaveLength(2);
    for (const words of drawn) expect(words).toContain('Earlier data');
    expect(document.querySelector('.status-flags')).toBeNull();
  });
}

// #8959: whatever follows the check counts in the status column (a reason box,
// a merge-state pill, a button) starts at least GAP below them.
const behindCounts = (over: Item) =>
  ({
    autoMergeEnabled: true,
    autoMerge: {
      state: 'stopped',
      code: 'forge_has_not_merged',
      message: "Auto-merge hasn't happened.",
      notice: {
        level: 'warning',
        title: "The forge hasn't merged it",
        line: 'Checks passed. Open it on the forge to see why',
      },
    },
    mergeStatus: 'mergeable',
    ...over,
  }) as Item;

const UNDER = [
  ...BOXED,
  pr(20, 'Stopped, merge offered', behindCounts({})),
  pr(21, 'Stopped, behind', behindCounts({ behind: true })),
  pr(22, 'Stopped, no control', behindCounts({ allowedActions: [] })),
  pr(23, 'Conflicting', {
    mergeStatus: 'conflicting',
    conflictConfirmed: false,
    conflictNotice: {
      level: 'warning',
      title: 'Conflict not confirmed',
      line: 'Update the branch to find out',
    },
  }),
  // A confirmed conflict has no box: its pill and Resolve are what follows.
  pr(26, 'Conflict, resolve', {
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
  }),
  pr(27, 'Conflict, resolve, armed', {
    mergeStatus: 'conflicting',
    conflictConfirmed: true,
    autoMergeEnabled: true,
    autoMerge: { state: 'waiting', code: 'conflict', message: 'Waiting.' },
  }),
  pr(24, 'Blocked', { mergeStatus: 'blocked' }),
  pr(25, 'Draft with a chip', { draft: true, mergeStatus: 'blocked' }),
  ...ROWS,
];

const IN_CELL =
  '.status-cell :is(.status-area, .merge-pill, .merge-state, .row-action, .wait-chip:not([hidden]), .row-lock-cue, .row-action-note)';

// The box of what an element draws. A switch has no fill or border: it draws
// its label and track, centred in a taller tap target.
function drawnBox(el: Element) {
  if (!el.classList.contains('row-action-toggle'))
    return el.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(el);
  return range.getBoundingClientRect();
}

// What follows the counts in one row's status cell and starts too close.
function crowding(row: Element) {
  const title = row.querySelector('.title-text')?.textContent;
  const bounds = (selector: string) =>
    (row.querySelector(selector) as Element).getBoundingClientRect();
  const counts = bounds('.ci-tally-marks');
  const pill = bounds('.ci-pill');
  const rowBottom = row.getBoundingClientRect().bottom;
  const found: string[] = [];
  for (const el of row.querySelectorAll(IN_CELL)) {
    const box = drawnBox(el);
    // Nothing drawn, or on the CI pill's own line, beside it.
    if (!box.height || box.top < pill.top + pill.height / 2) continue;
    const gap = box.top - counts.bottom;
    if (gap < GAP - 0.5) found.push(`${title} ${el.className}: ${gap}`);
    // And the room isn't found by running onto the next row.
    const below = rowBottom - box.bottom;
    if (below < 1.5) found.push(`${title} ${el.className}: ${below} below`);
  }
  return found;
}

// Only the stacked rows draw the counts over the next line.
for (const width of [768, 1024]) {
  test(`the status column starts clear of the check counts at ${width}px`, async () => {
    await page.viewport(width, 900);
    await open(UNDER);
    const rows = [...document.querySelectorAll('#pr-rows > .row')];
    expect(document.querySelector('#pr-rows .status-area')).not.toBeNull();
    expect(rows.flatMap(crowding)).toEqual([]);
  });
}

// #8963: the switch's tap target is taller than what it draws. Beside Update
// branch it sits under the counts, and a tap on them must not reach it.
for (const width of [761, 768, 860]) {
  test(`the auto-merge switch takes no tap on the check counts at ${width}px`, async () => {
    await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await page.viewport(width, 900);
    await open(UNDER);
    const under: string[] = [];
    for (const row of document.querySelectorAll('#pr-rows > .row')) {
      const toggle = row.querySelector('.row-action-toggle');
      if (!toggle) continue;
      const counts = (
        row.querySelector('.ci-tally-marks') as Element
      ).getBoundingClientRect();
      const target = toggle.getBoundingClientRect();
      const title = row.querySelector('.title-text')?.textContent;
      if (overlaps(counts, target))
        under.push(`${title}: ${counts.bottom - target.top}px over`);
      // 44px on touch where it fits: here there is room for 43.
      if (target.height < 43) under.push(`${title}: ${target.height}px tall`);
    }
    expect(under).toEqual([]);
  });
}
