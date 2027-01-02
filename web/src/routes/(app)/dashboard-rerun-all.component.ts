import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import { detailsCache } from '#lib/data/details-cache.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { dialogAxe } from '#lib/dialogs/dialog-axe.js';
import { actionError } from '../../../../tests/action-error-helper';
import {
  allowedActionsFor,
  kindFor,
  type StandInPR,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import { PIPELINE } from '../../../../tests/ci-pill-name-helper';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import Bots from './bots/+page.svelte';
import PullRequests from './pull-requests/+page.svelte';

// https://github.com/alrayyes/forge-dashboard/issues/3236
//
// "Rerun failed checks" on the Pull requests and Bots pages. Who may rerun and
// the wording are pinned in rerun-all.test.ts; these cases pin the wiring: the
// header button, the two groups of the dialog, the requests made (none for a
// row that can't run), and the summary. The real pages are mounted over a
// stand-in answer from /api/v1/dashboard, with the app's styles.
// Moved from tests/rerun-all.spec.ts (#5931). That spec keeps the one journey,
// open, confirm and read the refusal on the Pull requests page.

function pr(number: number, overrides: Record<string, unknown> = {}) {
  return {
    forge: 'github',
    repo: 'acme/app',
    number,
    title: `Change number ${number}`,
    url: `https://example.com/pull/${number}`,
    author: 'ryankes',
    draft: false,
    ci: 'failure',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    mergeStatus: 'blocked',
    behind: false,
    allowedActions: [{ action: 'rerun_checks' }],
    ...overrides,
  };
}

// What GET .../rerunnable answers per pull request number.
type Probes = Record<number, { rerunnable: boolean; reason?: string }>;

interface Opts {
  forges?: Record<string, unknown>[];
  refuse?: Record<number, string>;
  hidden?: number;
  // Probe answers that fail with a 500 before the real ones.
  probeFailures?: number;
  // A probe waits for its promise before it answers (by pull request number).
  hold?: Record<number, Promise<void>>;
  // Pull requests whose held probe answers 500.
  failHeld?: number[];
}

const table = generated as { forges: Record<string, object> };

// tests/forge-health-helper.ts imports Playwright, so the entry is built here.
const forgeHealth = (
  forge: 'github' | 'forgejo',
  { restBudget, ...over }: Record<string, unknown> = {},
) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...(restBudget
    ? { rateLimits: [{ name: 'rest', ...(restBudget as object) }] }
    : {}),
  ...over,
});

type Path = 'pulls' | 'bots';
type Listener = (event: { data?: string }) => void;
type Subject = Record<string, unknown>;

const realFetch = window.fetch;
let unstubbed: string[] = [];
let posts: number[] = [];
let probed: number[] = [];
let listed: ReturnType<typeof pr>[] = [];
let probes: Probes = {};
let opts: Opts = {};
// What a rerun request waits for before it answers.
let beforeRerun: (number: number) => Promise<void> = async () => {};
let checks: Record<string, unknown>[] | null = null;
let sources: FakeSource[] = [];
let unmount: (() => unknown) | undefined;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// The live stream never connects unless a test serves check lists over it.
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
    if (!checks) return;
    sources.push(this);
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

// The server's side of the watch: every subject gets the same list of checks.
function watched(init?: RequestInit) {
  const body = JSON.parse(String(init?.body)) as { subjects: Subject[] };
  for (const subject of body.subjects)
    setTimeout(() => {
      const data = JSON.stringify({
        ...subject,
        key: 'run/1/0',
        runId: 1,
        checks,
        final: true,
      });
      for (const source of sources) source.dispatch('run', { data });
    }, 0);
  return Promise.resolve(new Response(null, { status: 204 }));
}

// What the server adds to a pull request that does not state it, from the same
// table the e2e stand-in read. The test's own allowedActions win.
function served(item: Record<string, unknown>) {
  const raw = item as unknown as StandInPR;
  return {
    allowedActions: allowedActionsFor(raw),
    status: statusFor(raw),
    kind: kindFor(raw),
    ...item,
  };
}

const dashboard = () =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: opts.forges ?? [forgeHealth('github')],
    pullRequests: listed.map(served),
    issues: [],
    repos: [],
    hiddenDrafts: 0,
    hiddenPullRequests: opts.hidden ?? 0,
  });

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': dashboard,
  '/api/v1/dashboard/refresh': dashboard,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
  '/api/v1/pull-requests/details': () => ({}),
};

async function probe(number: number) {
  probed.push(number);
  const answer = () => json(probes[number] ?? { rerunnable: true });
  const failed = () => new Response('boom', { status: 500 });
  const held = opts.hold?.[number];
  if (held && probed.filter((n) => n === number).length === 1) {
    await held;
    return opts.failHeld?.includes(number) ? failed() : answer();
  }
  return probed.length <= (opts.probeFailures ?? 0) ? failed() : answer();
}

async function rerun(init?: RequestInit) {
  const { number } = JSON.parse(String(init?.body)) as { number: number };
  await beforeRerun(number);
  posts.push(number);
  const message = opts.refuse?.[number];
  return message
    ? json(actionError({ code: 'unknown', message }), 409)
    : new Response(null, { status: 204 });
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

const media = (value: 'light' | 'dark') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });

const el = (selector: string) => document.querySelector<HTMLElement>(selector);
const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const drawn = (selector: string) => {
  const found = el(selector);
  if (!found?.checkVisibility({ visibilityProperty: true })) return false;
  const { width, height } = found.getBoundingClientRect();
  return width > 0 && height > 0;
};
const box = (selector: string) => {
  if (!drawn(selector)) throw new Error(`${selector} is not drawn`);
  return (el(selector) as HTMLElement).getBoundingClientRect();
};
// Whitespace collapsed, as Playwright's toHaveText reads it.
const textOf = (selector: string) =>
  el(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;

const rerunAll = () => el('#rerun-all-button') as HTMLElement;
const openDialogs = () => all('dialog[open]');
const rerunDialog = () =>
  el('#rerun-all-plan')?.closest('dialog') as HTMLDialogElement;
const axeFor = dialogAxe(rerunDialog);

const pageButton = (name: string) =>
  page.getByRole('button', { name, exact: true });
const press = (name: string) => pageButton(name).click();
const shown = (name: string) => expect.element(pageButton(name)).toBeVisible();
const pressEscape = () => userEvent.keyboard('{Escape}');
const gone = (selector: string) =>
  expect.poll(() => drawn(selector)).toBe(false);
const there = (selector: string) =>
  expect.poll(() => drawn(selector)).toBe(true);
const noDialog = () => expect.poll(openDialogs).toHaveLength(0);
const says = (selector: string, text: string) =>
  expect.poll(() => textOf(selector)).toBe(text);
const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function open(
  view: Path,
  rows: ReturnType<typeof pr>[],
  answers: Probes,
  options: Opts = {},
) {
  listed = rows;
  probes = answers;
  opts = options;
  const screen = await render(view === 'bots' ? Bots : PullRequests);
  unmount = () => screen.unmount();
  await expect
    .poll(() => all('#pr-rows .row').length, { timeout: 10_000 })
    .toBeGreaterThan(0);
  await document.fonts.ready;
}

beforeEach(async () => {
  clearState();
  resetDashboardRead();
  detailsCache.clear();
  posts = [];
  probed = [];
  beforeRerun = async () => {};
  checks = null;
  sources = [];
  vi.stubGlobal('EventSource', FakeSource);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), window.location.origin);
    const path = url.pathname;
    if (path === '/api/v1/pull-requests/rerunnable')
      return probe(Number(url.searchParams.get('number')));
    if (path === '/api/v1/pull-requests/rerun-checks') return rerun(init);
    if (path === '/api/v1/dashboard/stream/watch') return watched(init);
    if (path === '/api/v1/workflows')
      return Promise.resolve(json({ workflows: [], canRun: false }));
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 720);
});

afterEach(async () => {
  for (const dialog of openDialogs()) (dialog as HTMLDialogElement).close();
  axeFor.reset();
  await unmount?.();
  unmount = undefined;
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await media('light');
  clearState();
  resetForgeCapabilities();
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

const mixed = [
  pr(1),
  pr(2),
  pr(3, { ci: 'success', allowedActions: [] }),
  pr(4),
];
const mixedProbes: Probes = {
  2: {
    rerunnable: false,
    reason: 'no failed GitHub Actions job to rerun on this pull request',
  },
};
const botRows = () => mixed.map((r) => ({ ...r, author: 'dependabot[bot]' }));

// #8419: a stacked pull request has checks of its own, so Rerun failed checks
// counts it and reruns it beside the one it is stacked on.
test('a failing pull request stacked on another is counted and rerun with it', async () => {
  const stack = (number: number, over: Record<string, unknown> = {}) =>
    pr(number, {
      stack: {
        position: Math.min(number, 2),
        size: 2,
        id: 'github:acme/app#1',
        members: [1, 2, 3],
        state: 'failure',
      },
      ...over,
    });
  await open(
    'pulls',
    [
      stack(1, { stackChildren: [2] }),
      stack(2, {
        stackedOn: { number: 1, url: 'https://example.com/pull/1' },
        allowedActions: [
          {
            action: 'merge',
            blocked: {
              code: 'stacked',
              message: 'Stacked on #1. Merge that one first.',
            },
          },
          { action: 'rerun_checks', primary: true },
        ],
      }),
      stack(3, { ci: 'success', allowedActions: [] }),
    ],
    {},
  );
  await press('Rerun failed checks (2)');
  await expect
    .element(page.getByRole('dialog', { name: 'Rerun 2 pull requests?' }))
    .toBeVisible();
  await expect.poll(() => all('#rerun-all-list > li')).toHaveLength(2);
  await press('Rerun 2 pull requests');
  await says('#rerun-all-status', 'Rerun queued for 2.');
  expect(posts).toEqual([1, 2]);
});

test('Pull requests: the button counts the failing rows and asks the forge nothing until it is pressed', async () => {
  await open('pulls', [...mixed], mixedProbes);
  await shown('Rerun failed checks (3)');
  await settle(300);
  expect(probed).toEqual([]);
});

test('Bots: the button counts the failing rows and asks the forge nothing until it is pressed', async () => {
  await open('bots', botRows(), mixedProbes);
  await shown('Rerun failed checks (3)');
  await settle(300);
  expect(probed).toEqual([]);
});

test('Bots: the dialog sorts the rows, and confirming asks only the first group', async () => {
  await open('bots', botRows(), mixedProbes, {
    refuse: { 4: 'The run is too old to rerun.' },
  });
  await press('Rerun failed checks (3)');
  const dialog = page.getByRole('dialog', { name: 'Rerun 2 pull requests?' });
  await expect.element(dialog).toBeVisible();
  for (const name of ['Will rerun (2)', "Can't rerun (1)"])
    await expect
      .element(dialog.getByRole('heading', { name, exact: true }))
      .toBeVisible();
  await expect.poll(() => all('#rerun-all-list > li')).toHaveLength(2);
  const first = all('#rerun-all-list > li')[0];
  expect(first.textContent).toContain('acme/app #1');
  expect(first.textContent).toContain('Change number 1');
  const left = all('#rerun-all-left-out-list > li');
  expect(left).toHaveLength(1);
  expect(left[0].textContent).toContain('#2');
  expect(left[0].textContent).toContain(
    "Failing on an external CI, or no job ran. It can't be rerun from here.",
  );

  await press('Rerun 2 pull requests');
  await says('#rerun-all-status', 'Rerun queued for 1 of 2. 1 refused.');
  expect(posts).toEqual([1, 4]);
  // The run's line is on the page by now (#6190). The refusal is told in a
  // dialog, so no row moves any further.
  const rowTop = box('#pr-rows .row').y;
  // Nothing opens by itself; the notice offers the refusals (#6192).
  await noDialog();
  await press('View details');
  const refusal = page.getByRole('dialog', {
    name: 'Rerun queued for 1 of 2. 1 refused.',
  });
  await expect.element(refusal).toBeVisible();
  await expect
    .poll(() => textOf('#rerun-all-result'))
    .toContain('acme/app #4: The run is too old to rerun.');
  await refusal.getByRole('button', { name: 'Close', exact: true }).click();
  await noDialog();
  expect(box('#pr-rows .row').y).toBe(rowTop);
});

test('when no failing row can run the dialog says so and sends nothing', async () => {
  const none = { rerunnable: false, reason: 'no failed GitHub Actions job x' };
  await open('pulls', [pr(1), pr(2), pr(3)], { 1: none, 2: none, 3: none });
  await press('Rerun failed checks (3)');
  const dialog = page.getByRole('dialog', { name: 'Nothing to rerun' });
  await expect.element(dialog).toBeVisible();
  await expect
    .element(dialog.getByRole('heading', { name: "Can't rerun (3)" }))
    .toBeVisible();
  expect(
    dialog.getByRole('button', { name: /^Rerun \d/ }).elements(),
  ).toHaveLength(0);
  expect(drawn('#rerun-all-button')).toBe(true);
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  // Now the answers are in, nothing is left to press: the button is gone, and
  // focus moved to a quick filter instead of dropping to the body.
  await gone('#rerun-all-button');
  // The pill groups stay drawn (#6171), so focus goes to the first one's
  // checked pill (#8585); one forge is configured, so that is CI.
  await expect
    .poll(() => document.activeElement)
    .toBe(
      el(
        '.filter-bar .quick-pills[data-group="ci"] .quick-pill[aria-checked="true"]',
      ),
    );
  expect(drawn('.rerun-all')).toBe(false);
  expect(posts).toEqual([]);
});

// The ticket's own case: every failing row already has a rerun queued. The
// button is gone, with no dialog to open and nothing asked of the forge.
test('once every failing row has a rerun queued the button is gone', async () => {
  await open('pulls', [pr(1), pr(2)], {});
  await press('Rerun failed checks (2)');
  await press('Rerun 2 pull requests');
  await expect.poll(() => posts).toEqual([1, 2]);
  if (openDialogs().length > 0) await pressEscape();
  await noDialog();
  await gone('#rerun-all-button');
  expect(
    page.getByRole('dialog', { name: 'Nothing to rerun' }).elements(),
  ).toHaveLength(0);
  expect(probed).toEqual([1, 2]);
});

// A row's updatedAt moving drops the remembered "no", so after the next
// refresh the button is back with the row counted.
test('the button comes back when an answered row changes and can run', async () => {
  const answers: Probes = {
    1: { rerunnable: false, reason: 'no failed job to rerun' },
  };
  await open('pulls', [pr(1)], answers);
  await press('Rerun failed checks (1)');
  await page.elementLocator(el('#rerun-all-cancel') as Element).click();
  await gone('#rerun-all-button');
  answers[1] = { rerunnable: true };
  listed = [pr(1, { updatedAt: new Date(Date.now() + 60_000).toISOString() })];
  await page.elementLocator(el('#force-refresh-button') as Element).click();
  await shown('Rerun failed checks (1)');
});

// A forge that can't be asked: its rows are filed under Can't rerun with the
// reason, and neither the probe nor the rerun is sent.
const spent = () => ({
  limit: 5000,
  remaining: 0,
  resetsAt: new Date(Date.now() + 20 * 60_000).toISOString(),
});
test.for([
  ['unreachable', () => forgeHealth('github', { reachable: false })],
  ['rate limited', () => forgeHealth('github', { restBudget: spent() })],
] as const)(
  'with a %s forge the button is gone and nothing is sent',
  async ([, forge]) => {
    await open('pulls', [pr(1), pr(2)], {}, { forges: [forge()] });
    // Every failing row is left out before any probe, so there is nothing to
    // press and the reason stays on the rows.
    await gone('#rerun-all-button');
    await settle(300);
    expect(drawn('#rerun-all-button')).toBe(false);
    expect(probed).toEqual([]);
    expect(posts).toEqual([]);
  },
);

test("a Forgejo with no rerun route goes under Can't rerun with its reason, unasked", async () => {
  const reason = 'Rerunning checks needs Forgejo 17 or later.';
  await open(
    'pulls',
    [
      pr(1),
      pr(2, {
        forge: 'forgejo',
        repo: 'home/app',
        // The server sends the block on the action itself (#5241).
        allowedActions: [
          {
            action: 'rerun_checks',
            blocked: actionError({
              code: 'rerun_unsupported',
              message: reason,
            }),
          },
        ],
      }),
    ],
    {},
    { forges: [forgeHealth('github'), forgeHealth('forgejo')] },
  );
  await press('Rerun failed checks (1)');
  await expect
    .poll(() => textOf('#rerun-all-left-out-list > li'))
    .toContain(reason);
  expect(probed).toEqual([1]);
});

test('a filter that hides a failing row takes it out of the count', async () => {
  await open(
    'pulls',
    [pr(1), pr(2, { forge: 'forgejo', repo: 'home/app' })],
    {},
    { forges: [forgeHealth('github'), forgeHealth('forgejo')] },
  );
  await shown('Rerun failed checks (2)');
  await page
    .elementLocator(
      el('.quick-pills[data-group="forge"] [data-pill="forgejo"]') as Element,
    )
    .click();
  await shown('Rerun failed checks (1)');
});

const SIZES = [
  { scheme: 'light', width: 320 },
  { scheme: 'light', width: 390 },
  { scheme: 'dark', width: 390 },
  { scheme: 'light', width: 820 },
  { scheme: 'light', width: 1280 },
  { scheme: 'dark', width: 1280 },
] as const;

const pageViolations = async () =>
  (
    await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    })
  ).violations.map((v) => v.id);
const pageFits = () =>
  document.documentElement.scrollWidth <= document.documentElement.clientWidth;

test.for(SIZES)(
  'the control and dialog fit at $width px in $scheme',
  async ({ scheme, width }) => {
    await media(scheme);
    await page.viewport(width, 800);
    await open('pulls', [...mixed], mixedProbes);
    await shown('Rerun failed checks (3)');
    expect(matchMedia('(prefers-color-scheme: dark)').matches).toBe(
      scheme === 'dark',
    );
    expect(await pageViolations()).toEqual([]);
    expect(pageFits()).toBe(true);
    if (width < 640)
      expect(box('#rerun-all-button').height).toBeGreaterThanOrEqual(44);
    await press('Rerun failed checks (3)');
    await there('#rerun-all-plan');
    await expect
      .poll(() => document.activeElement)
      .toBe(el('#rerun-all-cancel'));
    expect(await axeFor.clean(), 'axe').toEqual([]);
    expect(pageFits()).toBe(true);
    const dialog = rerunDialog();
    expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth);
    if (width < 640)
      for (const id of ['#rerun-all-cancel', '#rerun-all-confirm'])
        expect(box(id).height).toBeGreaterThanOrEqual(44);
    await pressEscape();
    await noDialog();
    await expect.poll(() => document.activeElement).toBe(rerunAll());
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  },
);

// On a desktop the header is as tall with the button as without it, so a row
// turning red moves nothing below it (#3236). At 760px and narrower the bulk
// actions stack under the controls by design (#3755), so a button appearing
// adds its line there; bulk-actions-header.spec.ts pins that layout.
// The Bots view has no Hidden toggle: those pull requests can't be hidden.
const HEADERS = (
  [
    ['Pull requests', 'pulls', [0, 2, 12]],
    ['Bots', 'bots', [0]],
  ] as const
).flatMap(([name, view, counts]) =>
  counts.flatMap((hidden) =>
    [820, 1280].map((width) => ({
      name,
      view,
      hidden,
      width,
      toggle: hidden ? ` with the Hidden toggle (${hidden} hidden)` : '',
    })),
  ),
);

test.for(HEADERS)(
  '$name: the header keeps its height when the button appears at $width px$toggle',
  async ({ name, view, hidden, width }) => {
    await page.viewport(width, 800);
    const author = name === 'Bots' ? 'dependabot[bot]' : 'ryankes';
    const rows = (ci: string) => [pr(1, { ci, author }), pr(2, { ci, author })];
    await open(view, rows('success'), {}, { hidden });
    expect(drawn('#rerun-all-button')).toBe(false);
    if (hidden) await there('#hidden-prs-toggle');
    const without = box('.board-head').height;
    const rowTop = box('#pr-rows .row').y;

    await unmount?.();
    unmount = undefined;
    clearState();
    resetDashboardRead();
    await open(view, rows('failure'), {}, { hidden });
    await there('#rerun-all-button');
    expect(box('.board-head').height).toBe(without);
    expect(box('#pr-rows .row').y).toBe(rowTop);
  },
);

// Rebase all stays with nothing to do (#8611), so from 761px to 999px the Bots
// header lays out on two lines, as Pull requests does: the bulk actions share
// the second with Live.
test('Bots: at 820px the header wraps to two lines with nothing overlapping', async () => {
  await page.viewport(820, 800);
  const author = 'dependabot[bot]';
  await open('bots', [pr(1, { author }), pr(2, { author })], {});
  await there('#rerun-all-button');
  const count = box('.board-head .result-count');
  const rebase = box('#rebase-all-button');
  const rerunBox = box('#rerun-all-button');
  const live = box('.live-control');
  const head = box('.board-head');
  expect(rerunBox.x).toBeGreaterThanOrEqual(rebase.x + rebase.width);
  expect(live.x).toBeGreaterThanOrEqual(rerunBox.x + rerunBox.width - 1);
  for (const b of [rebase, rerunBox, live]) {
    // Under the count, near it, and nothing below them.
    expect(b.y).toBeGreaterThanOrEqual(count.y + count.height);
    expect(b.y - (count.y + count.height)).toBeLessThanOrEqual(24);
    expect(head.y + head.height - (b.y + b.height)).toBeLessThanOrEqual(20);
  }
});

// A probe that failed is not remembered: the next press asks again, and the
// button count is right once the dialog is closed.
test('a failed probe is asked again on the next press', async () => {
  await open(
    'pulls',
    [pr(1)],
    { 1: { rerunnable: false, reason: 'no failed job to rerun' } },
    { probeFailures: 1 },
  );
  await press('Rerun failed checks (1)');
  await there('#rerun-all-plan');
  await pressEscape();
  await noDialog();
  await says('#rerun-all-button', 'Rerun failed checks (1)');
  expect(probed).toEqual([1]);
  await press('Rerun failed checks (1)');
  await expect
    .element(page.getByRole('dialog', { name: 'Nothing to rerun' }))
    .toBeVisible();
  expect(probed).toEqual([1, 1]);
});

function gate() {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { held, release: () => release() };
}

// Closing the dialog while a probe is out: the button count is right at once,
// and a probe that then fails is not remembered.
test('closing the dialog mid-probe keeps the count right and retries a failed probe', async () => {
  const { held, release } = gate();
  await open(
    'pulls',
    [pr(1), pr(2)],
    { 1: { rerunnable: false, reason: 'no failed job to rerun' } },
    { hold: { 2: held }, failHeld: [2] },
  );
  await says('#rerun-all-button', 'Rerun failed checks (2)');
  await press('Rerun failed checks (2)');
  await there('#rerun-all-checking');
  await expect.poll(() => probed).toEqual([1, 2]);
  await pressEscape();
  await noDialog();
  // Row 1 is answered and cannot run; row 2 is still out.
  await says('#rerun-all-button', 'Rerun failed checks (1)');
  release();
  await settle(200);
  await press('Rerun failed checks (1)');
  await there('#rerun-all-plan');
  await expect.poll(() => probed).toEqual([1, 2, 2]);
});

// An answer that lands after the dialog closed still updates the count.
test('an answer that lands after the dialog closed updates the count', async () => {
  const { held, release } = gate();
  await open(
    'pulls',
    [pr(1)],
    { 1: { rerunnable: false, reason: 'no failed job to rerun' } },
    { hold: { 1: held } },
  );
  await press('Rerun failed checks (1)');
  await there('#rerun-all-checking');
  await pressEscape();
  await noDialog();
  release();
  await gone('#rerun-all-button');
});

const row = (number: number) =>
  all('#pr-rows .row').find((r) =>
    r.textContent?.includes(`Change number ${number}`),
  ) as HTMLElement;

// Opens the row's details, runs `act` against the footer and closes it again.
async function viaDetails(
  number: number,
  act: (footer: ReturnType<typeof page.elementLocator>) => Promise<unknown>,
) {
  await page
    .elementLocator(row(number))
    .getByRole('button', { name: new RegExp(`^#${number} `) })
    .click();
  const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect.element(dialog).toBeVisible();
  await act(
    page.elementLocator(
      dialog.element().querySelector('.details-footer') as Element,
    ),
  );
  await dialog.getByRole('button', { name: 'Close details' }).click();
  await noDialog();
}

// The count follows a row's own rerun while the forge has yet to answer, and
// takes the row back when the rerun is refused (#5122).
test("a row's own rerun leaves the count until it is refused", async () => {
  const { held, release } = gate();
  beforeRerun = () => held;
  await open('pulls', [pr(1), pr(2)], {}, { refuse: { 1: 'Try again.' } });
  await says('#rerun-all-button', 'Rerun failed checks (2)');

  await viaDetails(1, (footer) =>
    footer.getByRole('button', { name: 'Rerun failed checks' }).click(),
  );
  await says('#rerun-all-button', 'Rerun failed checks (1)');
  release();
  await says('#rerun-all-button', 'Rerun failed checks (2)');
});

// Holds each rerun request open until the test lets it go, by number.
function holdReruns() {
  const sent: number[] = [];
  const gates = new Map<number, ReturnType<typeof gate>>();
  const of = (n: number) => {
    const found = gates.get(n) ?? gate();
    gates.set(n, found);
    return found;
  };
  beforeRerun = (number) => {
    sent.push(number);
    return of(number).held;
  };
  return { sent, release: (n: number) => of(n).release() };
}

async function startRerunAll(count: number) {
  await press(`Rerun failed checks (${count})`);
  await press(`Rerun ${count} pull requests`);
}

// While the run asks for a row, that row's dialog can't ask again, and a row
// asked by hand mid-run is not sent a second time (#5134). The run asks for
// two at once, so rows 1 and 2 are held in flight and row 3 is the one asked
// by hand before the run reaches it.
test('a row is sent once, by the run or by hand', async () => {
  const { sent, release } = holdReruns();
  await open('pulls', [pr(1), pr(2), pr(3), pr(4)], {});
  await startRerunAll(4);
  await expect.poll(() => sent).toEqual([1, 2]);

  await viaDetails(1, (footer) =>
    expect
      .element(footer.getByRole('button', { name: 'Queuing the rerun…' }))
      .toHaveAttribute('aria-disabled', 'true'),
  );
  await viaDetails(3, (footer) =>
    footer.getByRole('button', { name: 'Rerun failed checks' }).click(),
  );
  await expect.poll(() => sent).toEqual([1, 2, 3]);
  release(3);
  release(2);
  release(1);
  release(4);

  await says('#rerun-all-status', 'Rerun queued for 3.');
  expect(sent).toEqual([1, 2, 3, 4]);
});

// The pipeline dialog does not redraw with the board, so the run has to tell
// its rerun control (#5134).
test('an open pipeline dialog follows the run asking for its row', async () => {
  checks = [
    {
      name: 'build',
      status: 'completed',
      conclusion: 'failure',
      url: '',
      runId: 1,
    },
  ];
  const { sent, release } = holdReruns();
  await open('pulls', [pr(1), pr(2), pr(3)], {});
  await startRerunAll(3);
  await expect.poll(() => sent).toEqual([1, 2]);
  await page.elementLocator(row(3)).getByRole('button', PIPELINE).click();
  await expect
    .element(page.getByRole('dialog', { name: 'Pipeline checks' }))
    .toBeVisible();
  const button = '#pipeline-dialog .pipeline-rerun button';
  await says(button, 'Rerun failed checks (1)');

  release(1);
  await expect.poll(() => sent).toEqual([1, 2, 3]);
  await expect
    .poll(() => el(button)?.getAttribute('aria-disabled'))
    .toBe('true');
  await says('#pipeline-dialog .pipeline-rerun-status', 'Queuing the rerun…');
  release(3);
  release(2);
  await says(button, 'Rerun queued');
});

describe.each([
  { touch: false, screen: 'desktop', says: 'says Esc closes it' },
  { touch: true, screen: 'touch screen', says: 'names no key' },
])('the dialog on a $screen (#6214)', ({ touch, says: title }) => {
  test(title, async () => {
    await cdp().send('Emulation.setTouchEmulationEnabled', { enabled: touch });
    expect(matchMedia('(pointer: coarse)').matches).toBe(touch);
    await open('pulls', [...mixed], mixedProbes);
    await press('Rerun failed checks (3)');
    await there('#rerun-all-plan');
    const hint = [...rerunDialog().querySelectorAll('*')].find(
      (node) => node.textContent?.trim() === 'Esc closes this.',
    ) as HTMLElement;
    expect(hint).toBeDefined();
    expect(hint.checkVisibility({ visibilityProperty: true })).toBe(!touch);
  });
});
