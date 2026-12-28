import axe from 'axe-core';
import { type Component, createRawSnippet, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { dashboardBody } from '../../../tests/dashboard-body-helper';
import generated from '../../../tests/generated/forge-capabilities.json';
import Layout from '../routes/(app)/+layout.svelte';
import Branches from '../routes/(app)/+page.svelte';
import Bots from '../routes/(app)/bots/+page.svelte';
import Issues from '../routes/(app)/issues/+page.svelte';
import PullRequests from '../routes/(app)/pull-requests/+page.svelte';
import Releases from '../routes/(app)/releases/+page.svelte';
import { resetDashboardRead } from './dashboard-read.svelte.js';
import { firstRefresh } from './first-refresh.svelte.js';
import { resetForgeCapabilities } from './forges';
import { body as releasesBody } from './releases-fixture';

// The one live control (status, updated time, Live updates switch, refresh) as
// each list page hands it what it hears (#3699, #6135, #6137). Each real page is
// mounted inside the real layout, with the app's styles, over a stand-in API
// and a stand-in dashboard stream. The control on its own is
// LiveControl.stories.svelte. Moved whole from tests/live-control.spec.ts
// (#5931).

const table = generated as { forges: Record<string, object> };

const realFetch = window.fetch;

// tests/forge-health-helper.ts imports Playwright, so the entry is built here.
const github = (over: object = {}) => ({
  forge: 'github',
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges.github },
  ...over,
});

const ago = (seconds: number) =>
  new Date(Date.now() - seconds * 1000).toISOString();

const snapshot = (generatedAt: string, over: object = {}) =>
  dashboardBody({
    generatedAt,
    readIntervalSeconds: 60,
    forges: [github()],
    pullRequests: [],
    issues: [],
    openIssueCount: 0,
    repos: [],
    hiddenDrafts: 0,
    firstRefreshDone: true,
    ...over,
  });

// The Main branches page with one row per status given, in order.
const pageOf = (statuses: string[], generatedAt: string) => ({
  generatedAt,
  forges: [github()],
  branches: statuses.map((status, i) => ({
    forge: 'github',
    fullName: `acme/repo-${i}`,
    url: `https://github.com/acme/repo-${i}`,
    branch: 'main',
    status,
    commit: null,
    failingJobs: [],
    queuedOnly: false,
    finishedAt: null,
    durationSeconds: null,
    runUrl: '',
    checks: { passed: 0, skipped: 0, running: 0, waiting: 0, failed: 0 },
    latestRelease: null,
    staleSince: null,
  })),
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// What the stand-in server answers next. A test changes these.
const server = {
  board: (): unknown => ({}),
  // True while reads of the snapshot can't reach the server.
  lost: false as boolean,
  refresh: (): Response => json(snapshot(ago(0))),
  branches: async (): Promise<Response> => json(pageOf([], ago(12))),
};

// The dashboard stream. It stays silent unless a test says it connects, and
// sends a message only when a test pushes one.
const stream = {
  connects: false as boolean,
  down: false as boolean,
  open: [] as FakeSource[],
};

class FakeSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners = new Map<string, (() => void)[]>();
  constructor(public url: string) {
    stream.open.push(this);
    if (!stream.connects) return;
    queueMicrotask(() => {
      if (stream.down) return this.fail();
      this.readyState = 1;
      this.onopen?.();
      this.dispatch('open');
    });
  }
  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener() {}
  dispatch(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn();
  }
  fail() {
    this.readyState = 2;
    this.onerror?.();
    this.dispatch('error');
  }
  close() {
    this.readyState = 2;
    stream.open = stream.open.filter((s) => s !== this);
  }
}

// Takes the stream away, closing it and every reopening, or brings it back for
// the next reopening.
function setStreamDown(down: boolean) {
  stream.down = down;
  if (down) for (const source of [...stream.open]) source.fail();
}

async function pushStream(message: unknown) {
  await expect
    .poll(() => stream.open.some((s) => s.onmessage !== null))
    .toBe(true);
  const data = JSON.stringify(message);
  for (const source of stream.open) source.onmessage?.({ data });
}

let unstubbed: string[] = [];

// What the layout and the pages ask for beside their rows: nothing there.
const QUIET: Record<string, () => unknown> = {
  '/api/version': () => ({ version: 'dev' }),
  '/api/v1/settings/theme': () => ({}),
  '/api/v1/settings/summary': () => ({}),
  '/api/v1/presence': () => ({ heartbeatSeconds: 60, idleAfterSeconds: 180 }),
  '/api/v1/settings/timezone': () => ({}),
  '/api/v1/forge-notifications': () => ({ notifications: [] }),
  '/api/v1/releases': () => releasesBody([]),
  '/api/v1/packages': () => ({ packages: [], registryReleases: [] }),
  '/api/v1/secret-alerts': () => ({ alerts: [] }),
  '/api/v1/vulnerability-reports': () => ({ reports: [] }),
  '/api/v1/code-scanning-alerts': () => ({ alerts: [] }),
  '/api/v1/offline-runners': () => ({ runners: [] }),
  '/api/v1/connections/github/app/unaccepted': () => ({ accounts: [] }),
};

function answer(path: string): Response | Promise<Response> {
  if (path === '/api/v1/dashboard') {
    if (server.lost) return Promise.reject(new TypeError('Failed to fetch'));
    return json(server.board());
  }
  if (path === '/api/v1/dashboard/refresh') return server.refresh();
  if (path === '/api/v1/main-branches') return server.branches();
  if (path === '/api/v1/auth/session')
    return json({
      kind: 'local',
      displayName: 'Somebody',
      username: 'somebody',
    });
  if (path === '/api/v1/status')
    return json({ phase: 'ready', version: 'dev' });
  if (path === '/api/v1/settings/filter-state') return json({});
  if (path === '/api/v1/dashboard/stream/watch')
    return new Response(null, { status: 204 });
  const quiet = QUIET[path];
  if (quiet) return json(quiet());
  unstubbed.push(path);
  return json({ error: 'not stubbed' }, 404);
}

function forget() {
  resetDashboardRead();
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  firstRefresh.waited = false;
  firstRefresh.startedAt = undefined;
  sessionStorage.clear();
  localStorage.clear();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
}

const media = (value: 'light' | 'dark') =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });

beforeEach(async () => {
  forget();
  // Open filters are the shared setup's choice for other tests; a new visitor
  // has them shut.
  document.documentElement.removeAttribute('data-filters-open');
  server.board = () => snapshot(ago(12));
  server.lost = false;
  server.refresh = () => json(snapshot(ago(0)));
  server.branches = async () => json(pageOf(['passed', 'failed'], ago(12)));
  Object.assign(stream, { connects: false, down: false, open: [] });
  unstubbed = [];
  vi.stubGlobal('EventSource', FakeSource);
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    return Promise.resolve(
      answer(new URL(url, window.location.origin).pathname),
    );
  }) as typeof fetch;
  await page.viewport(1280, 720);
});

let mounted: (() => unknown) | undefined;

afterEach(async () => {
  await mounted?.();
  mounted = undefined;
  vi.useRealTimers();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  expect(unstubbed).toEqual([]);
  await media('light');
  forget();
  resetForgeCapabilities();
});

// The page inside the layout, as the app assembles it.
async function open(
  Page: Component<Record<string, never>, Record<string, unknown>, string>,
) {
  const screen = await render(Layout, {
    children: createRawSnippet(() => ({
      render: () => '<div></div>',
      setup: (target) => {
        const app = mount(Page, { target });
        return () => {
          void unmount(app);
        };
      },
    })),
  });
  mounted = () => screen.unmount();
  await document.fonts.ready;
}

const el = (selector: string) => document.querySelector<HTMLElement>(selector);
const all = (selector: string) => [
  ...document.querySelectorAll<HTMLElement>(selector),
];
const textOf = (selector: string) =>
  el(selector)?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const controlText = () => textOf('.live-control');
const word = () => textOf('.live-control .live-status');
const says = (text: string | RegExp) =>
  typeof text === 'string'
    ? expect.poll(controlText).toContain(text)
    : expect.poll(controlText).toMatch(text);
const theSwitch = () =>
  page.getByRole('switch', { name: 'Live updates', exact: true });
const refreshButton = () =>
  page.getByRole('button', { name: 'Refresh now', exact: true });
const rows = () => all('[data-testid="main-branch-row"]').length;
const alerts = () => page.getByRole('alert').elements().length;
// Long enough for a wrongly advanced time or row to show.
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));
const lastHeaderControl = (scope: string) =>
  all(`${scope} .board-head-controls > :not(.sr-only, .live-details)`).at(-1);

async function violations() {
  const result = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
  });
  return result.violations.map((v) => v.id);
}

const SIZES = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

const CARDS = [
  { name: 'Pull requests', Page: PullRequests, card: 'Open pull requests' },
  { name: 'Bots', Page: Bots, card: 'Open pull requests' },
  { name: 'Issues', Page: Issues, card: 'Open issues' },
  { name: 'Releases', Page: Releases, card: 'Releases' },
];

for (const c of CARDS) {
  describe(`${c.name} live control (#3699)`, () => {
    test('is the last control in the card header, with the live status and time', async () => {
      await open(c.Page);
      await expect.poll(() => all('.live-control')).toHaveLength(1);
      await says(/\d+s ago/);
      // At the right end of the card header, after the count, Sort and the
      // actions, as the #5896 design draws it.
      await expect
        .poll(() =>
          lastHeaderControl(
            `section[aria-label="${c.card}"]`,
          )?.classList.contains('live-control'),
        )
        .toBe(true);
    });

    test('switched off reads Paused, and the old pieces are gone', async () => {
      await open(c.Page);
      await says(/\d+s ago/);
      await expect.element(theSwitch()).toBeChecked();
      (theSwitch().element() as HTMLElement).focus();
      await userEvent.keyboard(' ');
      await expect.element(theSwitch()).not.toBeChecked();
      await says('Paused');
      await says(/\d+s ago/);
      expect(page.getByText('Refreshed', { exact: false }).elements()).toEqual(
        [],
      );
      expect(all('.updates-bar')).toHaveLength(0);
      expect(all('#updates-paused-hint')).toHaveLength(0);
      await userEvent.keyboard(' ');
      await expect.element(theSwitch()).toBeChecked();
      await says('Live');
    });

    test('is accessible at 360, 390 and 1280', async () => {
      await open(c.Page);
      await says(/\d+s ago/);
      for (const size of SIZES) {
        await page.viewport(size.width, size.height);
        expect(await violations(), `${size.width}px`).toEqual([]);
        expect(
          document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
          `${size.width}px overflow`,
        ).toBe(0);
        if (size.width < 761) {
          const targets = all('.live-control button');
          expect(targets).toHaveLength(2);
          for (const target of targets) {
            const box = target.getBoundingClientRect();
            expect(box.height, `${size.width}px target`).toBeGreaterThanOrEqual(
              44,
            );
            expect(box.width, `${size.width}px target`).toBeGreaterThanOrEqual(
              44,
            );
          }
        }
      }
    });

    // The time is when the rows on screen were read, so it holds still while
    // updates are held and moves to the newest snapshot on Resume (#3699).
    test('holds the updated time while paused and moves it on Resume', async () => {
      server.board = () => snapshot(ago(7200));
      await open(c.Page);
      await says('2h ago');
      await theSwitch().click();
      await pushStream(snapshot(ago(5)));
      await settle();
      expect(controlText()).toContain('2h ago');
      await theSwitch().click();
      await says(/\d+s ago/);
    });

    test('keeps counting from the old time when a refresh fails', async () => {
      server.board = () => snapshot(ago(7200));
      server.refresh = () => new Response('nope', { status: 500 });
      await open(c.Page);
      await says('2h ago');
      await refreshButton().click();
      await expect
        .element(page.getByText(/Could not refresh/).first())
        .toBeVisible();
      expect(controlText()).toContain('2h ago');
    });
  });
}

// #6137: the switch is scanned off as well as on, in both themes.
for (const scheme of ['light', 'dark'] as const) {
  test(`is accessible switched off in ${scheme} at 390, 820 and 1280`, async () => {
    await media(scheme);
    await open(PullRequests);
    await says(/\d+s ago/);
    await theSwitch().click();
    await says('Paused');
    for (const width of [390, 820, 1280]) {
      await page.viewport(width, 844);
      expect(await violations(), `${width}px`).toEqual([]);
    }
  });
}

// Main branches holds a page that arrives while paused, draws it on Resume,
// and draws a refresh the user asked for at once (#3699).
describe('Branches live control (#3699)', () => {
  async function openBranches() {
    server.branches = async () => json(pageOf(['passed', 'failed'], ago(3600)));
    await open(Branches);
    await expect.poll(rows).toBe(2);
  }

  test('is accessible at 360, 390 and 1280', async () => {
    await open(Branches);
    await expect.element(el('.live-control')).toBeVisible();
    await expect.poll(rows).toBe(2);
    for (const size of SIZES) {
      await page.viewport(size.width, size.height);
      expect(await violations(), `${size.width}px`).toEqual([]);
    }
  });

  test('the control is last in the header', async () => {
    await openBranches();
    expect(textOf('.mb-header > :first-child')).toBe('Main branches');
    expect(lastHeaderControl('')?.classList.contains('live-control')).toBe(
      true,
    );
  });

  test('a page that arrives while paused waits for Resume', async () => {
    await openBranches();
    await says('1h ago');
    await theSwitch().click();
    await expect
      .poll(() => textOf('#list-updates-status'))
      .toBe('Live updates paused');
    await pushStream({
      ...snapshot(ago(5)),
      mainBranches: pageOf(['passed', 'failed', 'running'], ago(5)),
    });
    await settle();
    expect(rows()).toBe(2);
    expect(controlText()).toContain('1h ago');
    await theSwitch().click();
    await expect.poll(rows).toBe(3);
    await says(/\d+s ago/);
  });

  test('a refresh the user asks for draws at once, even paused', async () => {
    await openBranches();
    await theSwitch().click();
    server.branches = async () =>
      json(pageOf(['passed', 'failed', 'running'], ago(5)));
    await refreshButton().click();
    await expect.poll(rows).toBe(3);
  });

  test('a press while refreshing is ignored and focus stays', async () => {
    await openBranches();
    let calls = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    server.branches = async () => {
      calls++;
      await gate;
      return json(pageOf(['passed', 'failed'], ago(2)));
    };
    const refresh = refreshButton().element() as HTMLElement;
    refresh.focus();
    await userEvent.keyboard('{Enter}');
    await expect.poll(() => refresh.getAttribute('aria-disabled')).toBe('true');
    expect(refresh.classList.contains('is-refreshing')).toBe(true);
    await userEvent.keyboard('{Enter}');
    expect(document.activeElement).toBe(refresh);
    release();
    await expect
      .poll(() => refresh.getAttribute('aria-disabled'))
      .not.toBe('true');
    expect(calls).toBe(1);
  });

  test('a failed refresh is announced and keeps the rows and the time', async () => {
    await openBranches();
    server.branches = async () => new Response('nope', { status: 500 });
    await refreshButton().click();
    await expect
      .element(page.getByRole('alert').filter({ hasText: 'Could not refresh' }))
      .toBeVisible();
    expect(rows()).toBe(2);
    await says('1h ago');
  });
});

test('a refresh that fails with no rows on screen raises one alert, not two', async () => {
  server.branches = async () => new Response('nope', { status: 500 });
  await open(Branches);
  await expect.poll(alerts).toBe(1);
  await refreshButton().click();
  await settle();
  expect(alerts()).toBe(1);
});

// #6135: each page hands what it hears to its control. Only the assembled page
// has the feed, the stream and the control together.
describe('Not updating (#6135)', () => {
  beforeEach(() => {
    stream.connects = true;
    vi.useFakeTimers({
      toFake: [
        'Date',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
      ],
    });
  });

  const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  // In steps: a retry or a read lands between timers, so one long jump can
  // end before its answer does.
  async function backToLive() {
    for (let i = 0; i < 30 && word() !== 'Live'; i++) await run(10_000);
    expect(word()).toBe('Live');
  }

  test('Pull requests says it when reads fail, and recovers', async () => {
    await open(PullRequests);
    await says(/\d+s ago/);
    expect(word()).toBe('Live');

    server.lost = true;
    await run(150_000);
    expect(word()).toBe('Not updating');

    server.lost = false;
    await backToLive();
  });

  for (const [name, Page] of [
    ['Pull requests', PullRequests],
    ['Main branches', Branches],
  ] as const) {
    test(`${name} says it while the stream is down, and recovers`, async () => {
      await open(Page);
      await says(/\d+s ago/);
      expect(word()).toBe('Live');

      setStreamDown(true);
      // Past every retry the page used to give up after.
      await run(180_000);
      expect(word()).toBe('Not updating');

      setStreamDown(false);
      await backToLive();
    });
  }

  // The longer words must not turn the group into a tall block.
  for (const [longer, forges, lost] of [
    ['Not updating', [github()], true],
    ['Slow to answer', [github({ cause: 'slow' })], false],
  ] as const) {
    test(`"${longer}" keeps the buttons beside it on a phone`, async () => {
      await page.viewport(390, 844);
      server.board = () => snapshot(ago(12), { forges: [...forges] });
      await open(PullRequests);
      await says(/\d+s ago/);
      if (lost) {
        setStreamDown(true);
        await run(90_000);
      }
      await expect.poll(word).toBe(longer);
      expect(
        el('.live-control')?.getBoundingClientRect().height,
      ).toBeLessThanOrEqual(48);
    });
  }
});
