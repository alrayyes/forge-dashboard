import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { resetDashboardRead } from '#lib/data/dashboard-read.svelte.js';
import {
  firstRefresh,
  setFirstRefresh,
} from '#lib/data/first-refresh.svelte.js';
import { resetForgeCapabilities } from '#lib/data/forges.js';
import { teachShippedForges } from '#lib/data/forges-fixture.js';
import { flushPendingSave } from '#lib/filters.js';
import { checkLinkName } from '../../../../tests/check-link-name-helper';
import { PIPELINE } from '../../../../tests/ci-pill-name-helper';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import Branches from './+page.svelte';

// #1224: one page with the CI status of every tracked repo's default branch,
// read from GET /api/v1/main-branches (api/openapi.yaml: MainBranches).
//
// The real page is mounted with the app's styles over a stand-in server: fetch
// and the dashboard stream. Moved from tests/main-branches-page.spec.ts
// (#5931), which keeps the checks that need the app layout or sign-in.

const table = generated as { forges: Record<string, object> };

const forgeHealth = (
  forge: string,
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
  ...over,
});

const minutesAgo = (n: number) =>
  new Date(Date.now() - n * 60_000).toISOString();

function row(
  fullName: string,
  status:
    | 'failed'
    | 'running'
    | 'passed'
    | 'cancelled'
    | 'awaiting_approval'
    | 'unknown'
    | 'none',
  overrides: Record<string, unknown> = {},
) {
  const forge = (overrides.forge as string | undefined) ?? 'github';
  const noCommit = status === 'none';
  return {
    forge,
    fullName,
    url: `https://example.com/${fullName}`,
    branch: 'main',
    status,
    commit: noCommit
      ? null
      : {
          sha: 'd98f3c2',
          subject: `fix: change in ${fullName}`,
          author: 'sre-dev',
          committedAt: DEFAULT_COMMIT_AT,
        },
    failingJobs: status === 'failed' ? ['lint', 'e2e-playwright'] : [],
    finishedAt: status === 'running' || noCommit ? null : minutesAgo(12),
    durationSeconds: status === 'running' || noCommit ? null : 252,
    runUrl: `https://example.com/${fullName}/actions/runs/1`,
    staleSince: null,
    ...overrides,
  };
}

// The page orders rows newest commit first (#2886), so a row left on this
// default commit time is staggered by its place in the list: the rows then keep
// the order a test wrote them in. A row given its own time keeps it.
const DEFAULT_COMMIT_AT = minutesAgo(30);

function snapshot(rows: ReturnType<typeof row>[]) {
  const branches = rows.map((b, i) =>
    b.commit?.committedAt === DEFAULT_COMMIT_AT
      ? { ...b, commit: { ...b.commit, committedAt: minutesAgo(30 + i) } }
      : b,
  );
  const count = (s: string) => branches.filter((b) => b.status === s).length;
  return mainBranchesBody({
    generatedAt: new Date().toISOString(),
    // As the server does: the rows' badges are named from this answer, not from
    // whether the dashboard read happened to land first.
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    counts: {
      failed: count('failed'),
      passed: count('passed'),
      running: count('running'),
      cancelled: count('cancelled'),
      awaitingApproval: count('awaiting_approval'),
      unknown: count('unknown'),
      none: count('none'),
      total: branches.length,
    },
    branches,
  });
}

const MIXED = [
  row('acme/ingress-controller', 'failed'),
  row('infra/homelab', 'failed', { forge: 'forgejo' }),
  row('alrayyes/forge-dashboard', 'running'),
  row('acme/auth-service', 'passed'),
  row('acme/billing', 'passed'),
  row('infra/wiki', 'none', { forge: 'forgejo', branch: 'master' }),
];

const JOBS = [
  {
    name: 'lint',
    status: 'completed',
    conclusion: 'failure',
    url: 'https://example.com/acme/ingress-controller/actions/runs/1/jobs/1',
    startedAt: '2026-01-01T00:00:00Z',
    completedAt: '2026-01-01T00:01:05Z',
    failedStep: 'Run biome',
    excerpt: 'error: unused import',
  },
  {
    name: 'unit',
    status: 'completed',
    conclusion: 'success',
    url: 'https://example.com/acme/ingress-controller/actions/runs/1/jobs/2',
    startedAt: '2026-01-01T00:00:00Z',
    completedAt: '2026-01-01T00:00:42Z',
  },
  {
    name: 'e2e-playwright',
    status: 'completed',
    conclusion: 'skipped',
    url: '',
  },
];

type Subject = {
  kind: string;
  forge: string;
  fullName: string;
  number?: number;
};
type CheckRow = { name: string; url: string; [key: string]: unknown };
// A list, or why there is none.
type Reply = unknown[] | { error: string };
type Serve = (subject: Subject, call: number) => Reply | Promise<Reply>;

// The dashboard stream. It opens at once when the test serves job lists, and
// otherwise stays connecting, so the page draws what the list read says.
let sources: FakeSource[] = [];
class FakeSource {
  static CLOSED = 2;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, ((event: { data: string }) => void)[]>();
  constructor() {
    sources.push(this);
    if (server.checks === null) return;
    queueMicrotask(() => {
      if (this.readyState === 2) return;
      this.readyState = 1;
      this.onopen?.();
      this.dispatch('open', '');
    });
  }
  addEventListener(type: string, fn: (event: { data: string }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener() {}
  dispatch(type: string, data: string) {
    for (const fn of this.listeners.get(type) ?? []) fn({ data });
  }
  close() {
    this.readyState = 2;
    sources = sources.filter((s) => s !== this);
  }
}

// Closes the stream as the browser does when the server answers it with an
// error: the source is CLOSED and will not retry on its own.
function closeStream() {
  for (const source of [...sources]) {
    source.readyState = 2;
    source.onerror?.();
    source.dispatch('error', '');
  }
}

// The server, as far as this page asks it.
type Server = {
  list: () => unknown;
  listFails: () => boolean;
  // The list read that never reaches a server.
  listAborts: () => boolean;
  dashboard: () => unknown;
  checks: Reply | Serve | null;
  refresh: () => Response;
  filterState: unknown;
  // Each read of the list and each forced read, in order.
  calls: string[];
  // The subjects asked for, in order.
  asked: Subject[];
  forget: () => void;
  idle: () => Promise<void>;
};
let server: Server;

const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });

const dashboard = () =>
  dashboardBody({
    generatedAt: new Date().toISOString(),
    readIntervalSeconds: 60,
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    pullRequests: [],
    issues: [],
    repos: [],
    hiddenDrafts: 0,
    firstRefreshDone: true,
  });

const keyOf = (s: Subject) =>
  `${s.kind}|${s.forge}|${s.fullName}|${s.number ?? 0}`;

// One event for each run attempt, as the server sends a list.
function sendList(subject: Subject, reply: Reply) {
  const events: Record<string, unknown>[] = [];
  if (!Array.isArray(reply)) {
    events.push({ ...subject, error: reply.error });
  } else {
    const groups = new Map<string, CheckRow[]>();
    for (const c of reply as CheckRow[]) {
      const key = `job/${c.url}|${c.name}`;
      groups.set(key, [...(groups.get(key) ?? []), c]);
    }
    for (const [key, checks] of groups)
      events.push({ ...subject, key, checks });
    if (events.length === 0) events.push({ ...subject });
    events[events.length - 1].final = true;
  }
  for (const source of sources)
    for (const event of events) source.dispatch('run', JSON.stringify(event));
}

function newServer(): Server {
  let watched = new Set<string>();
  let stream = '';
  const calls = new Map<string, number>();
  const inflight = new Set<Promise<void>>();
  const s: Server = {
    list: () => snapshot(MIXED),
    listFails: () => false,
    listAborts: () => false,
    dashboard,
    checks: null,
    refresh: () => json({}),
    filterState: {},
    calls: [],
    asked: [],
    forget: () => {
      watched = new Set();
    },
    idle: async () => {
      while (inflight.size > 0) await Promise.all([...inflight]);
    },
  };
  const watch = (body: {
    streamId: string;
    subjects: Subject[];
    refresh?: boolean;
  }) => {
    // The server forgets a watch with its stream.
    if (body.streamId !== stream) {
      stream = body.streamId;
      watched = new Set();
    }
    const before = watched;
    watched = new Set(body.subjects.map(keyOf));
    const due = body.subjects.filter(
      (subject) => body.refresh || !before.has(keyOf(subject)),
    );
    const answer = async (subject: Subject) => {
      const key = keyOf(subject);
      const call = (calls.get(key) ?? 0) + 1;
      calls.set(key, call);
      s.asked.push(subject);
      // The answer to the post lands before the lists do.
      await new Promise((r) => setTimeout(r));
      // One slow list holds back only its own subject.
      sendList(
        subject,
        typeof s.checks === 'function'
          ? await s.checks(subject, call)
          : (s.checks ?? []),
      );
    };
    const work = Promise.all(due.map(answer)).then(() => {});
    inflight.add(work);
    void work.finally(() => inflight.delete(work));
  };
  const noContent = () => new Response(null, { status: 204 });
  // The needs-you lists and the rest of what the page can do without miss.
  const routes: Record<string, (method: string, body: string) => Response> = {
    '/api/v1/main-branches': () => {
      s.calls.push('list');
      if (s.listAborts()) throw new TypeError('Failed to fetch');
      return s.listFails() ? json({ error: 'boom' }, 500) : json(s.list());
    },
    '/api/v1/dashboard': () => json(s.dashboard()),
    '/api/v1/dashboard/refresh': () => {
      s.calls.push('refresh');
      return s.refresh();
    },
    '/api/v1/dashboard/stream/watch': (_, body) => {
      watch(JSON.parse(body));
      return noContent();
    },
    '/api/v1/settings/filter-state': (method, body) => {
      if (method === 'GET') return json(s.filterState);
      s.filterState = JSON.parse(body);
      return noContent();
    },
    '/api/v1/checks/log': () => json({ text: 'whole log\n', truncated: false }),
  };
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      String(input instanceof Request ? input.url : input),
      window.location.origin,
    );
    const route = routes[url.pathname];
    return route
      ? route(init?.method ?? 'GET', String(init?.body))
      : json({ error: 'not stubbed' }, 404);
  }) as typeof fetch;
  return s;
}

const realFetch = window.fetch;

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.removeAttribute('data-theme');
}

beforeEach(async () => {
  clearState();
  resetDashboardRead();
  firstRefresh.done = undefined;
  firstRefresh.settled = false;
  setFirstRefresh(true);
  teachShippedForges();
  sources = [];
  vi.stubGlobal('EventSource', FakeSource);
  server = newServer();
  await page.viewport(1280, 720);
});

afterEach(async () => {
  cleanup();
  // Leaving posts an empty watch a microtask later.
  await new Promise((r) => setTimeout(r));
  // A save still waiting goes to this test's stand-in, not the next one's.
  flushPendingSave();
  await emulate([]);
  document.getElementById('big-root')?.remove();
  document.documentElement.removeAttribute('data-filters-open');
  window.fetch = realFetch;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(history.state, '', window.location.pathname);
  resetDashboardRead();
  resetForgeCapabilities();
  clearState();
});

const emulate = (features: { name: string; value: string }[]) =>
  cdp().send('Emulation.setEmulatedMedia', { features });

const SLOW = { timeout: 10_000 };
const textOf = (locator: ReturnType<typeof page.getByRole>) =>
  locator.query()?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
const all = <T extends HTMLElement = HTMLElement>(
  selector: string,
  within: ParentNode = document,
) => [...within.querySelectorAll<T>(selector)];
const one = (selector: string, within: ParentNode = document) =>
  within.querySelector<HTMLElement>(selector);
const rows = () => all('[data-testid="main-branch-row"]');
const texts = (selector: string) =>
  rows().map((r) => one(selector, r)?.textContent?.trim() ?? '');
const rowCount = (n: number) => expect.poll(() => rows().length, SLOW).toBe(n);
const rowWith = (text: string) =>
  rows().find((r) => r.textContent?.includes(text)) as HTMLElement;
const byTestId = (id: string) => all(`[data-testid="${id}"]`);
const radio = (name: RegExp) => page.getByRole('radio', { name });
const statusRadio = (name: RegExp) =>
  page
    .getByRole('radiogroup', { name: 'Status', exact: true })
    .getByRole('radio', { name });
const dialog = () => page.getByRole('dialog', { name: /pipeline/i });
const dialogItems = () => dialog().getByRole('listitem');
const dialogShut = () => expect.poll(() => dialog().query(), SLOW).toBeNull();
const pillOf = (row: HTMLElement) =>
  one('.ci-slot .ci-pill', row) as HTMLElement;
const search = () => page.getByRole('searchbox', { name: /search/i });

async function open(count?: number) {
  const screen = await render(Branches);
  if (count !== undefined) await rowCount(count);
  return screen;
}

// What a reload keeps: the cookies, the storage and the server's copy.
async function reload() {
  cleanup();
  resetDashboardRead();
  await render(Branches);
}

async function openPipeline(row = 0) {
  await expect.poll(() => rows()[row], SLOW).toBeTruthy();
  await userEvent.click(
    page.elementLocator(rows()[row]).getByRole('button', PIPELINE),
  );
  await expect.element(dialog()).toBeVisible();
}

async function expectNoViolations(extra: string[] = []) {
  const results = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', ...extra],
  });
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

const overflow = () =>
  document.documentElement.scrollWidth - document.documentElement.clientWidth;

const setTheme = (theme: string) =>
  document.documentElement.setAttribute('data-theme', theme);

const twoFrames = () =>
  new Promise<void>((done) =>
    requestAnimationFrame(() => requestAnimationFrame(() => done())),
  );

// A run that isn't done folds its passed jobs into a group.
async function openPassed() {
  await expect
    .poll(() => dialog().element().querySelector('.pipeline-check'), SLOW)
    .not.toBeNull();
  for (const toggle of all(
    '.pipeline-group-toggle[aria-expanded="false"]',
    dialog().element(),
  ))
    await userEvent.click(toggle);
}

describe('Main branches page (#1224, #1279)', () => {
  test('orders rows the server sent unsorted, newest commit first (#2886)', async () => {
    const passed = (name: string, minutes: number) =>
      row(name, 'passed', {
        commit: {
          sha: 'd98f3c2',
          subject: 'fix',
          author: 'sre-dev',
          committedAt: minutesAgo(minutes),
        },
      });
    const body = snapshot([
      row('acme/b-none', 'none'),
      passed('acme/old', 90),
      passed('acme/new', 5),
    ]);
    server.list = () => body;
    await open(3);

    expect(texts('.mb-repo')).toEqual(['acme/new', 'acme/old', 'acme/b-none']);
  });

  test('lists one row per repo with a summary and pill counts', async () => {
    await open(6);
    const heading = page.getByRole('heading', {
      name: 'Main branches',
      level: 1,
    });
    await expect.poll(() => textOf(heading), SLOW).toBe('Main branches');
    expect(texts('.mb-repo')).toEqual([
      'acme/ingress-controller',
      'infra/homelab',
      'alrayyes/forge-dashboard',
      'acme/auth-service',
      'acme/billing',
      'infra/wiki',
    ]);
    // The nav and the pills carry the counts; no summary line repeats them.
    expect(one('#mb-summary')).toBeNull();
    await expect.element(radio(/^All$/).first()).toBeVisible();
    await expect.element(radio(/^Failing 2$/)).toBeVisible();
    await expect.element(radio(/^Passing 2$/)).toBeVisible();
    await expect.element(radio(/^Running 1$/)).toBeVisible();
    await expect.element(radio(/^No pipeline 1$/)).toBeVisible();

    // Status is a word as well as an icon, and the row carries its commit.
    const first = () => rows()[0].textContent;
    await expect.poll(first).toContain('lint');
    expect(one('.mb-status', rows()[0])?.textContent).toContain('Failed');
    for (const text of [
      'main',
      'd98f3c2',
      'fix: change in acme/ingress-controller',
      'sre-dev',
      'e2e-playwright',
    ])
      expect(first()).toContain(text);
    // The author has their own column, so the subject no longer names them.
    expect(first()).not.toContain('by sre-dev');
    expect(rows()[0].textContent?.replace(/\s+/g, ' ')).toContain(
      '12 min ago (ran 4m 12s)',
    );
    expect(one('.mb-status', rows()[2])?.textContent).toContain('Running');
    expect(one('.mb-status', rows()[3])?.textContent).toContain('Passed');
  });

  test('a pill lists only its status, and the filter is remembered across a reload', async () => {
    await open(6);
    await userEvent.click(radio(/^Failing 2$/));
    await expect
      .element(radio(/^Failing 2$/))
      .toHaveAttribute('aria-checked', 'true');
    await rowCount(2);
    for (const status of texts('.mb-status')) expect(status).toMatch(/Failed/);

    await reload();
    await expect
      .element(radio(/^Failing 2$/))
      .toHaveAttribute('aria-checked', 'true');
    await rowCount(2);

    await userEvent.click(radio(/^Passing 2$/));
    await expect
      .poll(() => rows()[0]?.textContent)
      .toContain('acme/auth-service');
    await rowCount(2);
    await userEvent.click(radio(/^Running 1$/));
    await rowCount(1);
    await userEvent.click(radio(/^No pipeline 1$/));
    await expect.poll(() => rows()[0]?.textContent).toContain('infra/wiki');
    await rowCount(1);
  });

  test('the forge toggle and the search narrow the list further, and are remembered', async () => {
    await open(6);
    await userEvent.click(radio(/^Forgejo 2$/));
    await rowCount(2);
    await userEvent.click(radio(/^Failing \d/));
    await rowCount(1);
    expect(rows()[0].textContent).toContain('infra/homelab');
    // Each group counts what the other one keeps (#5540): status All is
    // Forgejo's two rows, forge All the two failing ones.
    for (const name of ['Status', 'Forge']) {
      await userEvent.click(
        page
          .getByRole('radiogroup', { name, exact: true })
          .getByRole('radio', { name: /^All$/ }),
      );
    }
    await userEvent.fill(search(), 'billing');
    await rowCount(1);
    // The search reaches the server 500 ms after the last key.
    await expect
      .poll(() => JSON.stringify(server.filterState), SLOW)
      .toContain('billing');
    await reload();
    await expect.element(search()).toHaveValue('billing');
    await rowCount(1);
    // Search also matches the commit author and a failing job.
    await userEvent.fill(search(), 'e2e-play');
    await rowCount(2);
  });

  test('the status pill opens the pipeline panel with the run jobs, nothing navigates away, and the open panel has no axe violations in light and dark, desktop and 390px', async () => {
    server.checks = JOBS;
    // Skipped checks are on from the start, as a reader who asked for them.
    sessionStorage.setItem('forge-dashboard:show-skipped-checks', '1');
    const address = window.location.href;
    await page.viewport(1280, 900);
    await open(6);
    const pill = () => pillOf(rows()[0]);
    // The row is watched live, so the pill carries the job counts beside it.
    await expect.poll(() => pill().textContent).toContain('Failed');
    expect(page.getByRole('button', { name: /re-run/i }).elements()).toEqual(
      [],
    );

    await openPipeline();
    expect(window.location.href).toBe(address);
    // Listed once, when the page loaded; opening the panel asks for nothing.
    expect(
      server.asked.filter((s) => s.fullName === 'acme/ingress-controller'),
    ).toEqual([
      {
        kind: 'main_branch',
        forge: 'github',
        fullName: 'acme/ingress-controller',
      },
    ]);
    await expect
      .poll(() => textOf(dialog()), SLOW)
      .toMatch(/acme\/ingress-controller/);
    await openPassed();
    await expect.poll(() => dialogItems().elements().length, SLOW).toBe(3);
    const check = (name: string) =>
      dialogItems()
        .elements()
        .find((e) => e.textContent?.includes(name)) as HTMLElement;
    for (const text of ['Failed', '1m 5s', 'Failed step: Run biome'])
      expect(check('lint').textContent?.replace(/\s+/g, ' ')).toContain(text);
    expect(check('unit').textContent).toContain('Passed');
    expect(check('e2e-playwright').textContent).toContain('Skipped');
    expect(dialogItems().elements()[0]).toBe(check('lint'));
    expect(dialogItems().elements()[1]).toBe(check('unit'));
    expect(dialogItems().elements()[2]).toBe(check('e2e-playwright'));
    // A skipped job, and one with no page, have no link.
    const checkLink = (name: string) =>
      dialog()
        .getByRole('link', {
          name: checkLinkName('Open check page', name),
          exact: true,
        })
        .elements().length;
    expect(checkLink('lint')).toBe(1);
    expect(checkLink('e2e-playwright')).toBe(0);

    // The panel is already open in light at 1280px; scan it, then the phone
    // width, then reload in dark and scan both again.
    for (const theme of ['light', 'dark']) {
      setTheme(theme);
      if (theme === 'dark') {
        dialog().element().closest('dialog')?.close();
        await reload();
        await openPipeline();
        await openPassed();
        await expect.poll(() => dialogItems().elements().length, SLOW).toBe(3);
      }
      for (const [width, height] of [
        [1280, 900],
        [390, 844],
      ]) {
        await page.viewport(width, height);
        await expectNoViolations();
        await expect
          .poll(
            () => {
              const box = dialog().element().getBoundingClientRect();
              return box.x + box.width;
            },
            { message: `${theme} dialog fits ${width}px` },
          )
          .toBeLessThanOrEqual(width);
      }
    }
  });

  // The row's live pill is only as good as the stream behind it. While the
  // stream is down the row reads the refresh again; it folds live once the
  // stream lists it. (row-watcher.test.ts pins the fallback.)
  test('a row reads the refresh while the stream is down and folds live again after', async () => {
    const body = snapshot([row('acme/ingress-controller', 'running')]);
    server.list = () => body;
    server.checks = [
      { name: 'unit', status: 'completed', conclusion: 'success', url: '' },
    ];
    await open(1);
    const first = () => rows()[0]?.textContent;
    await expect.poll(first, SLOW).toContain('Passed');
    await server.idle();

    closeStream();
    server.forget();
    await expect.poll(first).toContain('Running');

    // The stream is opened again after a two second wait.
    await expect.poll(first, SLOW).toContain('Passed');
    await expectNoViolations();
  });

  test('the panel links to the run on the forge in a new tab, and the failing jobs list is gone', async () => {
    server.checks = JOBS;
    await open(6);
    expect(
      page
        .elementLocator(rows()[0])
        .getByRole('button', { name: /failing jobs/i })
        .elements(),
    ).toEqual([]);
    await openPipeline();

    const run = dialog().getByRole('link', { name: /open run on github/i });
    await expect
      .element(run)
      .toHaveAttribute(
        'href',
        'https://example.com/acme/ingress-controller/actions/runs/1',
      );
    await expect.element(run).toHaveAttribute('target', '_blank');
    expect(run.element().getAttribute('rel')).toMatch(/noopener/);
    await expect.element(run).toHaveAccessibleName(/opens in a new tab/);
  });

  test('a failed job on a branch has the same Copy output button as a pull request', async () => {
    const written = vi
      .spyOn(navigator.clipboard, 'writeText')
      .mockResolvedValue();
    server.checks = [{ ...JOBS[0], jobId: 11 }, JOBS[1]];
    await open(6);
    await openPipeline();

    await userEvent.click(
      dialog().getByRole('button', { name: 'Copy output: lint' }),
    );

    await expect
      .poll(() => one('.pipeline-check-copy-status')?.textContent?.trim())
      .toBe('Copied');
    expect(written).toHaveBeenCalledExactlyOnceWith('whole log\n');
    expect(
      dialog().getByRole('button', { name: 'Copy output: unit' }).elements(),
    ).toEqual([]);
  });

  test('a row with a status but no run URL still opens the panel, without a run link', async () => {
    const body = snapshot([row('acme/failed-blank', 'failed', { runUrl: '' })]);
    server.list = () => body;
    // Jobs with no page of their own name no run either.
    server.checks = JOBS.map((job) => ({ ...job, url: '' }));
    sessionStorage.setItem('forge-dashboard:show-skipped-checks', '1');
    await open(1);
    expect(one('a[href=""]')).toBeNull();
    await openPipeline();
    await openPassed();
    await expect.poll(() => dialogItems().elements().length, SLOW).toBe(3);
    expect(
      dialog()
        .getByRole('link', { name: /open run on/i })
        .elements(),
    ).toEqual([]);
  });

  test('a row with no run URL links to the run its jobs name', async () => {
    server.checks = JOBS;
    const body = snapshot([row('acme/failed-blank', 'failed', { runUrl: '' })]);
    server.list = () => body;
    await open(1);
    await openPipeline();
    await expect
      .element(dialog().getByRole('link', { name: /open run on/i }))
      .toHaveAttribute(
        'href',
        'https://example.com/acme/ingress-controller/actions/runs/1',
      );
  });

  test('a failed read of the jobs says so, offers Retry and recovers', async () => {
    sessionStorage.setItem('forge-dashboard:show-skipped-checks', '1');
    server.checks = (_, call) =>
      call === 1 ? { error: 'token cannot read checks' } : JOBS;
    await open(6);
    await openPipeline();
    const alert = dialog().getByRole('alert');
    await expect
      .poll(() => textOf(alert), SLOW)
      .toMatch(/token cannot read checks/);

    await userEvent.click(alert.getByRole('button', { name: 'Retry' }));
    await openPassed();
    await expect.poll(() => dialogItems().elements().length, SLOW).toBe(3);
    // The row was listed when the page loaded, and Retry asks for it again.
    expect(
      server.asked.filter((s) => s.fullName === 'acme/ingress-controller'),
    ).toHaveLength(2);
  });

  test('two jobs with the same name and no page both list', async () => {
    server.checks = [
      { name: 'build', status: 'completed', conclusion: 'success', url: '' },
      { name: 'build', status: 'completed', conclusion: 'failure', url: '' },
    ];
    await open(6);
    await openPipeline();
    await openPassed();
    await expect.poll(() => dialogItems().elements().length, SLOW).toBe(2);
  });

  test('a rate-limited read shows the server sentence and Retry', async () => {
    server.checks = {
      error: 'github rate limit exceeded, resets in 12 minutes',
    };
    await open(6);
    await openPipeline();
    const alert = dialog().getByRole('alert');
    await expect
      .poll(() => textOf(alert), SLOW)
      .toMatch(/rate limit exceeded, resets in 12/);
    await expect
      .element(alert.getByRole('button', { name: 'Retry' }))
      .toBeVisible();
  });

  test('an answer that arrives after the panel moved on is not drawn', async () => {
    // The first row's answer is held back until the second row's has drawn.
    let releaseSlow: () => void = () => {};
    const slowHeld = new Promise<void>((resolve) => {
      releaseSlow = resolve;
    });
    server.checks = async (subject) => {
      const slow = subject.fullName.includes('ingress');
      if (slow) await slowHeld;
      return [
        {
          name: slow ? 'from-the-first-row' : 'from-the-second-row',
          status: 'completed',
          conclusion: 'success',
          url: '',
        },
      ];
    };
    await open(6);
    await openPipeline(0);
    await userEvent.click(dialog().getByRole('button', { name: /close/i }));
    await dialogShut();

    await openPipeline(2);
    await openPassed();
    await expect
      .poll(() => textOf(dialog()), SLOW)
      .toMatch(/from-the-second-row/);

    releaseSlow();
    await server.idle();
    // Two frames after the late answer, when a draw would have happened.
    await twoFrames();
    await expect
      .poll(() => textOf(dialog()), SLOW)
      .toMatch(/from-the-second-row/);
    expect(dialog().element().textContent).not.toContain('from-the-first-row');
  });

  test('a branch with no jobs says so in the panel', async () => {
    server.checks = [];
    await open(6);
    await openPipeline();
    await expect
      .poll(() => textOf(dialog()), SLOW)
      .toMatch(/No jobs were found/);
  });

  test('the pill opens from the keyboard, Escape closes the panel and focus returns to the pill', async () => {
    server.checks = JOBS;
    await open(6);
    const pill = pillOf(rows()[0]);
    pill.focus();
    await userEvent.keyboard('{Enter}');
    await expect.element(dialog()).toBeVisible();

    await userEvent.keyboard('{Escape}');
    await dialogShut();
    await expect.poll(() => document.activeElement).toBe(pill);
  });

  // A browser that does not focus a button on click (Safari) leaves nothing
  // for the dialog to restore, so the panel hands focus back itself. A click
  // dispatched from script focuses nothing, which is the same situation.
  test('focus returns to the pill even when the click never focused it', async () => {
    server.checks = JOBS;
    await open(6);
    const pill = pillOf(rows()[0]);
    pill.click();
    await expect.element(dialog()).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await dialogShut();
    await expect.poll(() => document.activeElement).toBe(pill);
  });

  test('the close button returns focus to the pill too', async () => {
    server.checks = JOBS;
    await open(6);
    const pill = pillOf(rows()[2]);
    await userEvent.click(pill);
    await userEvent.click(dialog().getByRole('button', { name: /close/i }));
    await dialogShut();
    await expect.poll(() => document.activeElement).toBe(pill);
  });

  test('a repo with no pipeline says no run was found and has no commit to show', async () => {
    const body = snapshot([row('infra/wiki', 'none', { forge: 'forgejo' })]);
    server.list = () => body;
    await open(1);
    const only = rows()[0];
    expect(one('.mb-status', only)?.textContent).toContain('No pipeline');
    expect(
      page.elementLocator(only).getByRole('button', PIPELINE).elements(),
    ).toEqual([]);
    expect(all('.mb-status a, .mb-status button', only)).toEqual([]);
    expect(only.textContent).toContain('No run was found');
  });

  test('rows saved by the last run say the app is starting, not that the forge is down', async () => {
    const body = {
      ...snapshot([row('acme/a', 'passed', { staleSince: minutesAgo(11) })]),
      forges: [forgeHealth('github', { reachable: false, starting: true })],
    };
    server.list = () => body;
    await open(1);
    await expect
      .poll(() => byTestId('starting-banner')[0]?.textContent)
      .toMatch(/starting up/i);
    expect(byTestId('stale-banner')).toEqual([]);
    expect(document.body.textContent).not.toMatch(/can't be read/i);
  });

  test('stale rows sit under one banner and offer nothing to write', async () => {
    const stale = { staleSince: minutesAgo(11) };
    const body = snapshot([
      row('acme/a', 'failed', stale),
      row('acme/b', 'passed', stale),
      row('infra/c', 'passed', { forge: 'forgejo' }),
    ]);
    server.list = () => body;
    await open(3);
    expect(byTestId('stale-banner')).toHaveLength(1);
    expect(byTestId('stale-banner')[0].textContent).toMatch(
      /last known status/i,
    );
    expect(all('.mb-stale').map((e) => e.textContent?.trim())).toEqual([
      'stale',
      'stale',
    ]);
    expect(page.getByRole('button', { name: /re-run/i }).elements()).toEqual(
      [],
    );
  });

  test('a forge that is down is retried from the status details (#7196)', async () => {
    const stale = { staleSince: minutesAgo(11) };
    let down = true;
    server.list = () =>
      down
        ? {
            ...snapshot([
              row('acme/a', 'passed', stale),
              row('infra/c', 'passed', { forge: 'forgejo' }),
            ]),
            forges: [
              forgeHealth('github', { reachable: false, ...stale }),
              forgeHealth('forgejo'),
            ],
          }
        : snapshot([row('acme/a', 'passed')]);
    server.refresh = () => {
      down = false;
      return json(dashboard());
    };
    await open(2);
    expect(byTestId('stale-banner')).toHaveLength(1);
    expect(all('.mb-stale').map((e) => e.textContent?.trim())).toEqual([
      'stale',
    ]);

    await userEvent.click(one('.live-status-button') as HTMLElement);
    const status = page.getByRole('dialog', { name: 'Forge status' });
    await expect.element(status).toBeVisible();
    await userEvent.click(status.getByRole('button', { name: /^Retry/ }));
    await expect.poll(() => byTestId('stale-banner')).toEqual([]);
    expect(all('.mb-stale')).toEqual([]);
  });

  test('says so when every default branch is passing', async () => {
    const body = snapshot([row('acme/a', 'passed'), row('infra/b', 'passed')]);
    server.list = () => body;
    await open(2);
    await expect
      .poll(() => byTestId('all-green')[0]?.textContent)
      .toMatch(/every default branch is passing/i);
  });

  test('says what matched nothing, and Clear filters still undoes it', async () => {
    await open(6);
    await userEvent.fill(search(), 'zzz-nothing');
    await rowCount(0);
    await expect
      .poll(() => byTestId('no-match')[0]?.textContent)
      .toMatch(/no branches match these filters/i);
    await userEvent.click(page.getByRole('button', { name: /clear filters/i }));
    await rowCount(6);
    await expect.element(search()).toHaveValue('');
  });

  test('says there are no tracked repositories when the read is empty', async () => {
    const body = snapshot([]);
    server.list = () => body;
    await open();
    await expect.poll(() => byTestId('no-repos').length, SLOW).toBe(1);
    await expect.element(page.getByTestId('no-repos')).toBeVisible();
  });

  test('a failed read shows an error with a retry that recovers', async () => {
    let fail = true;
    server.listFails = () => fail;
    await open();
    await expect
      .poll(() => textOf(page.getByRole('alert')), SLOW)
      .toMatch(/The backend answered with an error \(500\)\./);
    fail = false;
    await userEvent.click(page.getByRole('button', { name: /retry/i }));
    await rowCount(6);
  });

  test('has no axe violations in light and dark, desktop and 390px, and no horizontal scroll', async () => {
    const body = snapshot([
      ...MIXED,
      row('acme/stale', 'failed', { staleSince: minutesAgo(11) }),
    ]);
    server.list = () => body;
    await open(7);

    for (const theme of ['light', 'dark']) {
      setTheme(theme);
      await reload();
      await rowCount(7);
      for (const [width, height] of [
        [1280, 900],
        [390, 844],
      ]) {
        await page.viewport(width, height);
        await expectNoViolations();
        await expect
          .poll(overflow, {
            message: `${theme} page does not overflow at ${width}px`,
          })
          .toBeLessThanOrEqual(0);
      }
    }
  });

  test('on a phone each row is a card with a primary action at least 44px tall', async () => {
    await page.viewport(390, 844);
    await open(6);
    const control = () => pillOf(rows()[0]);
    await expect
      .poll(() => control().getBoundingClientRect().height, {
        message: 'phone control is at least 44px tall',
      })
      .toBeGreaterThanOrEqual(44);
    // A filter pill is drawn 32px high with a 44px hit area (#4279).
    // On a phone the pills sit in the Filters sheet (#6820).
    await userEvent.click(page.getByRole('button', { name: /^Filters/ }));
    const filter = radio(/^Failing \d/);
    await expect
      .poll(() => filter.element().getBoundingClientRect().height)
      .toBe(32);
    // The sheet slides in, so the hit test waits for it to land.
    await expect
      .poll(() => {
        const pill = filter.element();
        const r = pill.getBoundingClientRect();
        const x = r.left + r.width / 2;
        return [r.top - 5, r.bottom + 5].every(
          (y) => document.elementFromPoint(x, y) === pill,
        );
      })
      .toBe(true);
  });

  // #1563 slice 4: the row's CI status is a state (running) or an outcome
  // (failed, passed) in one fixed slot with the pull request row's glyphs and
  // colours. "No pipeline" is neither, so it is a quiet outlined note.
  // https://github.com/alrayyes/forge-dashboard/issues/1563
  const slotOf = (n: number) => one('.ci-slot', rows()[n]) as HTMLElement;
  const box = (el: Element | null | undefined) =>
    (el as Element).getBoundingClientRect();
  const word = (pill: Element) =>
    one('.ci-label:not(.ci-label-over) .ci-word', pill)?.textContent?.trim();
  const glyph = (pill: Element, name: string) =>
    one(`.ci-label:not(.ci-label-over) svg[data-glyph="${name}"]`, pill);

  test('failed, running and passed share one slot box, with the pull request row glyphs', async () => {
    await page.viewport(1280, 900);
    await open(6);
    const cases = [
      { n: 0, text: 'Failed', cls: 'failure', mark: 'cross' },
      { n: 2, text: 'Running', cls: 'pending', mark: 'arc' },
      { n: 3, text: 'Passed', cls: 'success', mark: 'check' },
    ];
    for (const c of cases) {
      const pill = () => one('.ci-pill', slotOf(c.n)) as HTMLElement;
      await expect.poll(() => word(pill()), SLOW).toBe(c.text);
      await expect
        .element(page.elementLocator(pill()))
        .toHaveAccessibleName(new RegExp(`^${c.text}\\b`));
      expect(pill().classList).toContain(c.cls);
      expect(glyph(pill(), c.mark)).not.toBeNull();
      expect(one('.dot', pill())).toBeNull();
    }
    const slots = () => cases.map((c) => box(slotOf(c.n)));
    const pills = () => cases.map((c) => box(one('.ci-pill', slotOf(c.n))));
    const sizes = (boxes: DOMRect[]) =>
      new Set(boxes.map((b) => `${b.width}x${b.height}`)).size;
    // Same size in every state; the slot is the last column of its card,
    // centred on the row like the others.
    await expect
      .poll(() => sizes(slots()), {
        message: 'every state shares one slot size',
      })
      .toBe(1);
    await expect
      .poll(() => sizes(pills()), {
        message: 'every state shares one pill size',
      })
      .toBe(1);
    await expect
      .poll(
        () => {
          const [slot] = slots();
          const card = box(rows()[0]);
          return slot.x + slot.width - (card.x + card.width - 24);
        },
        { message: 'the slot sits at the right edge of its card' },
      )
      .toBeGreaterThan(0);
    await expect
      .poll(
        () => {
          const [slot] = slots();
          const card = box(rows()[0]);
          return Math.abs(
            slot.y + slot.height / 2 - (card.y + card.height / 2),
          );
        },
        { message: 'the slot is centred on its card' },
      )
      .toBeLessThan(2);
  });

  const controlOf = (name: string) =>
    page.elementLocator(rowWith(name)).getByRole('button', PIPELINE);

  // The filtered list, scanned in both themes after a reload.
  async function expectCleanInBothThemes(count: number) {
    for (const theme of ['light', 'dark']) {
      setTheme(theme);
      await reload();
      await rowCount(count);
      await expectNoViolations();
    }
  }

  test('a cancelled branch says Cancelled in words, links its run, and is not counted as failing (#1950)', async () => {
    const body = snapshot([
      row('acme/superseded', 'cancelled'),
      row('acme/broken', 'failed'),
    ]);
    server.list = () => body;
    await open(2);

    const control = () => controlOf('acme/superseded').element();
    await expect.poll(() => word(control()), SLOW).toBe('Cancelled');
    expect(glyph(control(), 'stop')).not.toBeNull();

    await expect.poll(() => textOf(radio(/^Failing \d/)), SLOW).toMatch(/\b1$/);
    await expect
      .poll(() => textOf(radio(/^Cancelled \d/)), SLOW)
      .toMatch(/\b1$/);
    await userEvent.click(radio(/^Cancelled \d/));
    await rowCount(1);

    await expectCleanInBothThemes(1);
  });

  test('a branch whose runs are held for approval says so in words, with the pause glyph, and is filterable (#2024)', async () => {
    const body = snapshot([
      row('acme/held', 'awaiting_approval'),
      row('acme/ok', 'passed'),
      row('acme/broken', 'failed'),
    ]);
    server.list = () => body;
    await open(3);

    const control = () => controlOf('acme/held').element();
    // The short word fits the track; the whole phrase is in the name.
    await expect.poll(() => word(control()), SLOW).toBe('Approval');
    await expect
      .element(controlOf('acme/held'))
      .toHaveAccessibleName('Approval Waiting for approval');
    expect(control().classList).toContain('awaiting');
    expect(glyph(control(), 'pause')).not.toBeNull();

    await expect
      .poll(() => textOf(radio(/^Waiting for approval \d/)), SLOW)
      .toMatch(/\b1$/);
    await expect.poll(() => textOf(radio(/^Failing \d/)), SLOW).toMatch(/\b1$/);
    await userEvent.click(radio(/^Waiting for approval \d/));
    await rowCount(1);
    expect(rows()[0].textContent).toContain('acme/held');

    await expectCleanInBothThemes(1);
  });

  test('a branch with an unknown job reads Unknown, with its own filter pill (#4063)', async () => {
    const body = snapshot([
      row('acme/odd', 'unknown'),
      row('acme/ok', 'passed'),
      row('acme/going', 'running'),
    ]);
    server.list = () => body;
    await open(3);

    const control = () => controlOf('acme/odd').element();
    await expect.poll(() => word(control()), SLOW).toBe('Unknown');
    expect(glyph(control(), 'question')).not.toBeNull();

    // The advisories group has an Unknown pill of its own.
    await expect
      .poll(() => textOf(statusRadio(/^Unknown \d/)), SLOW)
      .toMatch(/\b1$/);
    await expect.poll(() => textOf(radio(/^Running \d/)), SLOW).toMatch(/\b1$/);
    await userEvent.click(statusRadio(/^Unknown \d/));
    await rowCount(1);
    expect(rows()[0].textContent).toContain('acme/odd');

    await expectCleanInBothThemes(1);
  });

  test('the slot at 360px has no overflow and passes axe in light and dark mode', async () => {
    await page.viewport(360, 800);
    await open(6);
    for (const theme of ['light', 'dark']) {
      setTheme(theme);
      await reload();
      await rowCount(6);

      await expect
        .poll(() => document.documentElement.scrollWidth - window.innerWidth, {
          message: `${theme} page does not overflow at 360px`,
        })
        .toBeLessThanOrEqual(0);

      const card = () => box(rows()[0]);
      const slot = () => box(slotOf(0));
      await expect
        .poll(() => slot().x + slot().width - (card().x + card().width + 1), {
          message: `${theme} slot stays inside its card`,
        })
        .toBeLessThanOrEqual(0);
      await expect
        .poll(() => slot().y - (card().y + 24), {
          message: `${theme} slot sits at the top of its card`,
        })
        .toBeLessThan(0);

      await expectNoViolations(['wcag22aa']);
    }
  });
});

// Refresh asks the server to read the forge, not just to hand over what it
// already holds (#7125).
test('Refresh reads the forge, then the list, and locks through the cooldown', async () => {
  let status = 200;
  const body = snapshot([row('acme/billing', 'passed')]);
  server.list = () => body;
  server.refresh = () =>
    status === 200
      ? json(dashboard(), 200, { 'Retry-After': '30' })
      : json({ error: 'boom' }, status);
  await open(1);
  const button = page.getByRole('button', { name: 'Refresh now' });
  await expect.poll(() => server.calls).toEqual(['list']);

  status = 500;
  await userEvent.click(button);
  await expect
    .poll(() => textOf(page.getByTestId('refresh-error')), SLOW)
    .toBe('Could not refresh: backend answered 500');
  await expect.element(button).not.toHaveAttribute('aria-disabled', 'true');
  expect(rows()).toHaveLength(1);
  expect(server.calls).toEqual(['list', 'refresh']);

  status = 200;
  await userEvent.click(button);
  await expect.poll(() => server.calls.slice(-2)).toEqual(['refresh', 'list']);
  await expect.element(button).toHaveAttribute('aria-disabled', 'true');
  await expect
    .poll(() => byTestId('refresh-error')[0]?.offsetParent ?? null)
    .toBeNull();
  // A press inside the cooldown asks nothing.
  const asked = server.calls.length;
  (button.element() as HTMLElement).click();
  await new Promise((r) => setTimeout(r, 200));
  expect(server.calls).toHaveLength(asked);
});

test('a search marks what made a row match', async () => {
  const body = snapshot([
    row('acme/ingress-controller', 'failed', {
      failingJobs: ['lint', 'unit', 'build', 'deploy docs'],
    }),
    row('acme/billing', 'passed'),
  ]);
  server.list = () => body;
  await open(2);

  await userEvent.fill(page.getByRole('searchbox'), 'docs');

  await rowCount(1);
  await expect
    .element(page.getByRole('button', { name: 'deploy docs failed' }))
    .toBeVisible();
  expect(all('mark', rows()[0]).map((m) => m.textContent)).toEqual(['docs']);
  await expect.element(page.getByRole('searchbox')).toHaveFocus();
  await expectNoViolations();
});

// Moved from tests/branches-load-failure.spec.ts (#3272, #5931): the branches
// page showed a failed load as a neutral note, unlike the other pages' banner.
describe('Branches when the main-branches read fails (#3272)', () => {
  const banner = () => one('.error-banner');
  const words = () => banner()?.textContent ?? '';
  const retry = () =>
    userEvent.click(
      page.elementLocator(banner() as HTMLElement).getByRole('button', {
        name: 'Retry',
      }),
    );

  test('an HTTP 500 shows the shared banner, and Retry recovers', async () => {
    let fail = true;
    server.listFails = () => fail;
    await open();

    await expect
      .poll(words, SLOW)
      .toContain('The backend answered with an error (500).');
    expect(banner()?.getAttribute('role')).toBe('alert');
    expect(all('.mb-note')).toHaveLength(0);

    fail = false;
    await retry();
    await expect.poll(banner, SLOW).toBeNull();
    await rowCount(6);
  });

  test('a network failure shows the could-not-reach wording, and Retry recovers', async () => {
    let fail = true;
    server.listAborts = () => fail;
    await open();

    await expect.poll(words, SLOW).toContain('Could not reach the backend: ');
    expect(words()).not.toContain('answered with an error');

    fail = false;
    await retry();
    await expect.poll(banner, SLOW).toBeNull();
    await rowCount(6);
  });

  test('the banner has no axe violations in light and dark', async () => {
    server.listFails = () => true;
    for (const scheme of ['light', 'dark']) {
      await emulate([{ name: 'prefers-color-scheme', value: scheme }]);
      expect(matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(
        true,
      );
      await open();
      await expect.poll(banner, SLOW).not.toBeNull();
      const { violations } = await axe.run(document.body, {
        runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'],
      });
      expect(violations).toEqual([]);
      cleanup();
      resetDashboardRead();
    }
  });
});

// The filters as a reader who left them open has them, as
// tests/server-fixture.ts starts every spec: above phone width they are shut on
// a first visit (#5896).
function leaveFiltersOpen() {
  localStorage.setItem('forge-board-filters-open', 'yes');
  document.documentElement.setAttribute('data-filters-open', '');
}

const bigRoot = () => {
  const style = document.createElement('style');
  style.id = 'big-root';
  style.textContent = 'html { font-size: 400% }';
  document.head.append(style);
};

const tracking = (tracked: boolean) => () => ({
  ...dashboard(),
  repos: tracked
    ? [{ forge: 'github', fullName: 'acme/a', hasWebhook: true }]
    : [],
});

const axeIds = async (within: Element) =>
  (await axe.run(within)).violations.map((v) => v.id);

// Moved from tests/main-branches-empty-400.spec.ts (#4638, #5931): the empty
// states stay inside the viewport at 400% text. Only the empty block is
// measured: the page header's width at this size is its own matter (#4631).
describe('Branches empty states at 400% text (#4638)', () => {
  type State = 'no-repos' | 'no-match';

  async function openEmpty(state: State, width = 1280, scheme = 'light') {
    await emulate([{ name: 'prefers-color-scheme', value: scheme }]);
    await page.viewport(width, 800);
    leaveFiltersOpen();
    const tracked = state === 'no-match';
    server.dashboard = tracking(tracked);
    const body = snapshot(tracked ? [row('acme/a', 'passed')] : []);
    server.list = () => body;
    await open(tracked ? 1 : undefined);
    if (tracked) await userEvent.fill(search(), 'zqxjk');
    await expect.element(page.getByTestId(state)).toBeVisible();
    return page.getByTestId(state).element() as HTMLElement;
  }

  const wide = (box: HTMLElement) =>
    [box, ...box.querySelectorAll('*')]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.right > window.innerWidth + 1 || r.left < -1;
      })
      .map((e) => `${e.tagName}.${e.className}`);

  for (const state of ['no-repos', 'no-match'] as const) {
    test(`${state} at 320px and 400% text stays inside the viewport`, async () => {
      const box = await openEmpty(state, 320);
      bigRoot();
      expect(wide(box)).toEqual([]);
      expect(box.scrollWidth - box.clientWidth).toBeLessThanOrEqual(0);
    });

    for (const scheme of ['light', 'dark']) {
      for (const width of [1280, 390, 320]) {
        test(`${state} has no axe violations at ${width}px in ${scheme}`, async () => {
          const box = await openEmpty(state, width, scheme);
          expect(await axeIds(box)).toEqual([]);
        });
      }
    }

    test(`${state} has no axe violations in forced colours`, async () => {
      await emulate([{ name: 'forced-colors', value: 'active' }]);
      expect(matchMedia('(forced-colors: active)').matches).toBe(true);
      leaveFiltersOpen();
      server.dashboard = tracking(state === 'no-match');
      const body = snapshot(
        state === 'no-match' ? [row('acme/a', 'passed')] : [],
      );
      server.list = () => body;
      await open(state === 'no-match' ? 1 : undefined);
      if (state === 'no-match') await userEvent.fill(search(), 'zqxjk');
      await expect.element(page.getByTestId(state)).toBeVisible();
      const box = page.getByTestId(state).element() as HTMLElement;
      expect(await axeIds(box)).toEqual([]);
      expect(getComputedStyle(box).borderTopStyle).not.toBe('none');
    });
  }
});

// Moved from tests/main-branches-clear-filters.spec.ts (#4612, #5931): the
// filter bar is laid out like the pull request page's, and "Clear filters" is
// always there, disabled while nothing is filtered.
describe('Branches Clear filters (#4612)', () => {
  const bar = () => one('.mb-bar') as HTMLElement;
  const clear = () => page.getByRole('button', { name: 'Clear filters' });
  const group = (name: string) =>
    page.getByRole('radiogroup', { name, exact: true });
  const barFailing = () =>
    page.elementLocator(bar()).getByRole('radio', { name: /^Failing/ });

  async function openBar(width = 1280, scheme = 'light') {
    await emulate([{ name: 'prefers-color-scheme', value: scheme }]);
    await page.viewport(width, 800);
    leaveFiltersOpen();
    server.dashboard = tracking(true);
    const body = snapshot([
      row('acme/a', 'passed'),
      row('acme/b', 'failed'),
      row('acme/c', 'passed', { forge: 'forgejo' }),
    ]);
    server.list = () => body;
    await open();
    // Attached, not visible: on a phone the pills are behind the Filters button.
    await expect.poll(() => one('.mb-bar .filter-pill'), SLOW).not.toBeNull();
  }

  // On a phone the pills sit behind the Filters button (#6820): pick Failing in
  // the sheet and close it. Wider, the pill is in the bar.
  async function pickFailing() {
    const inSheet = matchMedia(
      '(width <= 760px), (max-height: 440px) and (orientation: landscape)',
    ).matches;
    if (!inSheet) {
      await userEvent.click(barFailing());
      return;
    }
    await userEvent.click(page.getByRole('button', { name: /^Filters/ }));
    const sheet = page.getByRole('dialog', { name: 'Filters' });
    await expect.element(sheet).toBeVisible();
    await userEvent.click(sheet.getByRole('radio', { name: /^Failing/ }));
    await userEvent.click(
      page.getByRole('button', { name: /^Show \d+ result/ }),
    );
  }

  test('the button is there and disabled while nothing is filtered', async () => {
    await openBar();
    await expect.element(clear()).toBeVisible();
    // A native disabled button is announced as unavailable by a screen reader.
    await expect.element(clear()).toBeDisabled();
  });

  test('a status pill, a forge pill or a search enables it', async () => {
    await openBar();
    await userEvent.click(barFailing());
    await expect.element(clear()).toBeEnabled();
    await userEvent.click(clear());
    await expect.element(clear()).toBeDisabled();

    await userEvent.click(
      group('Forge').getByRole('radio', { name: /^Forgejo/ }),
    );
    await expect.element(clear()).toBeEnabled();
    await userEvent.click(clear());

    await userEvent.fill(page.getByRole('searchbox'), 'acme');
    await expect.element(clear()).toBeEnabled();
  });

  test('pressing it returns every group to its default and keeps focus in the bar', async () => {
    await openBar();
    // The forge first, while both forges have rows under every status.
    await userEvent.click(
      group('Forge').getByRole('radio', { name: /^GitHub/ }),
    );
    await userEvent.click(barFailing());
    await userEvent.fill(page.getByRole('searchbox'), 'acme');
    (clear().element() as HTMLElement).focus();
    await userEvent.keyboard('{Enter}');

    for (const name of ['Status', 'Forge']) {
      await expect
        .poll(() =>
          all('[aria-checked="true"]', group(name).element()).map((e) =>
            e.textContent?.trim(),
          ),
        )
        .toEqual([expect.stringMatching(/^All\s*$/)]);
    }
    await expect.element(page.getByRole('searchbox')).toHaveValue('');
    await rowCount(3);
    await expect.element(clear()).toBeDisabled();
    // The button turned off under the keyboard: focus moved to a live control in
    // the bar instead of falling to the page.
    const el = document.activeElement;
    expect({
      inBar: !!el?.closest('.mb-bar'),
      tag: el?.tagName,
      disabled: (el as HTMLButtonElement | null)?.disabled,
    }).toEqual({ inBar: true, tag: 'BUTTON', disabled: false });
  });

  test('the empty state names the search and leaves Clear filters to the bar', async () => {
    await openBar();
    await userEvent.fill(page.getByRole('searchbox'), 'zqxjk');
    await expect
      .poll(() => textOf(page.getByTestId('no-match')), SLOW)
      .toContain('Search "zqxjk"');
    expect(clear().elements()).toHaveLength(1);
    await userEvent.click(clear());
    await rowCount(3);
  });

  test('the bar is laid out like the pull request page: the search row, then a row per group', async () => {
    await openBar();
    const top = (selector: string) =>
      one(selector, bar())?.getBoundingClientRect().top ?? -1;
    const style = getComputedStyle(bar());
    expect(style.padding).toBe('12px 18px');
    expect(style.boxShadow).not.toBe('none');
    const status = top('[aria-labelledby="mb-status-label"]');
    // Search leads and Clear filters ends its row (#5896).
    expect(top('.mb-search')).toBeLessThan(status);
    expect(top('[aria-labelledby="mb-forge-label"]')).toBeGreaterThan(
      status + 30,
    );
    expect(top('.clear-filters')).toBeLessThan(status);
  });

  for (const width of [390, 320]) {
    test(`at ${width}px the bar fits with no horizontal scroll and the button is a 44px target`, async () => {
      await openBar(width);
      await pickFailing();
      const root = document.documentElement;
      const b = (
        one('.clear-filters', bar()) as HTMLElement
      ).getBoundingClientRect();
      const s = (
        one('.mb-search', bar()) as HTMLElement
      ).getBoundingClientRect();
      expect(root.scrollWidth > root.clientWidth).toBe(false);
      expect(bar().scrollWidth > bar().clientWidth).toBe(false);
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(
        b.left < s.right &&
          b.right > s.left &&
          b.top < s.bottom &&
          b.bottom > s.top,
      ).toBe(false);
      expect(b.left >= 0 && b.right <= window.innerWidth).toBe(true);
    });
  }

  test('at 400% text the controls row wraps instead of overflowing', async () => {
    await openBar(320);
    bigRoot();
    // The bar, not the page: the page header's own width at this size is its
    // own matter.
    const over = [...document.querySelectorAll('.mb-bar, .mb-bar *')]
      .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1)
      .map((e) => `${e.tagName}.${e.className}`);
    expect(over).toEqual([]);
    await expect.element(clear()).toBeVisible();
  });

  for (const scheme of ['light', 'dark']) {
    for (const width of [1280, 390, 320]) {
      test(`the bar with the button has no axe violations at ${width}px in ${scheme}`, async () => {
        await openBar(width, scheme);
        for (const enabled of [false, true]) {
          if (enabled) await pickFailing();
          expect(await axeIds(bar())).toEqual([]);
        }
      });
    }
  }

  test('in forced colours the button keeps its edge and the disabled one is told apart', async () => {
    await emulate([{ name: 'forced-colors', value: 'active' }]);
    expect(matchMedia('(forced-colors: active)').matches).toBe(true);
    leaveFiltersOpen();
    server.dashboard = tracking(true);
    const body = snapshot([row('acme/a', 'passed'), row('acme/b', 'failed')]);
    server.list = () => body;
    await open(2);
    const button = clear().element() as HTMLElement;
    const style = getComputedStyle(button);
    expect([style.borderTopStyle, style.borderTopWidth]).toEqual([
      'solid',
      '1px',
    ]);
    const off = getComputedStyle(button).color;
    await userEvent.click(barFailing());
    await expect.poll(() => getComputedStyle(button).color).not.toBe(off);
  });
});
