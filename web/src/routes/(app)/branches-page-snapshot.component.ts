import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-svelte';
import { PIPELINE } from '../../../../tests/ci-pill-name-helper';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { mainBranchesBody } from '../../../../tests/main-branches-body-helper';
import {
  resetDashboardRead,
  settleDashboardRead,
} from '../../lib/data/dashboard-read.svelte.js';
import { teachShippedForges } from '../../lib/data/forges-fixture';
import { flushPendingSave } from '../../lib/filters.js';
import Branches from './+page.svelte';

// The Branches page, mounted where the layout already holds a dashboard read:
// its rows draw from that read in the same frame, and its own read only
// refreshes them. Rows from a newer answer are never replaced by an older one.

const realFetch = window.fetch;

const row = (fullName: string, subject = 'fix: a change') => ({
  forge: 'foundry',
  fullName,
  url: `https://example.test/${fullName}`,
  branch: 'main',
  status: 'passed',
  commit: {
    sha: 'd98f3c2',
    subject,
    author: 'somebody',
    committedAt: new Date().toISOString(),
  },
  failingJobs: [],
  finishedAt: new Date().toISOString(),
  durationSeconds: 60,
  runUrl: `https://example.test/${fullName}/actions/runs/1`,
  staleSince: null,
});

const list = (names: string[], generatedAt = new Date().toISOString()) => ({
  generatedAt,
  forges: [],
  counts: {
    failed: 0,
    running: 0,
    none: 0,
    passed: names.length,
    total: names.length,
  },
  branches: names.map((n) => row(n)),
});

const rows = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid="main-branch-row"]',
    ),
  ].map((r) => r.textContent ?? '');

// The page's own read, held until the test lets it answer.
let answer: (body: object | null) => void = () => {};

beforeEach(async () => {
  await page.viewport(1280, 844);
  window.fetch = ((input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/api/v1/main-branches')) {
      return new Promise<Response>((resolve) => {
        answer = (body) =>
          resolve(
            body
              ? new Response(JSON.stringify(body), { status: 200 })
              : new Response('{}', { status: 500 }),
          );
      });
    }
    return Promise.resolve(new Response('{}', { status: 404 }));
  }) as typeof fetch;
});

afterEach(() => {
  window.fetch = realFetch;
  resetDashboardRead();
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
});

const hold = (names: string[], generatedAt?: string) =>
  settleDashboardRead({
    generatedAt: generatedAt ?? new Date().toISOString(),
    forges: [],
    repos: [],
    pullRequests: [],
    issues: [],
    firstRefreshDone: true,
    mainBranches: list(names, generatedAt),
  } as never);

test('draws the rows of the held read at once, with no loading state, before its own read answers', async () => {
  hold(['acme/one', 'acme/two']);
  await render(Branches);

  await expect.poll(() => rows().length).toBe(2);
  expect(document.body.textContent).not.toContain('Loading the main branches');
  expect(document.querySelector('.list-region[aria-busy="true"]')).toBeNull();
  const violations = await axe.run(document.body, {
    runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  });
  expect(violations.violations.map((v) => v.id)).toEqual([]);
});

test('its own read then refreshes the rows', async () => {
  hold(['acme/one']);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(1);

  answer(
    list(['acme/one', 'acme/two'], new Date(Date.now() + 5000).toISOString()),
  );

  await expect.poll(() => rows().length).toBe(2);
});

test('an older read does not replace rows that are newer', async () => {
  hold(['acme/one', 'acme/two'], new Date(Date.now() + 60_000).toISOString());
  await render(Branches);
  await expect.poll(() => rows().length).toBe(2);

  answer(list(['acme/old'], new Date(Date.now() - 60_000).toISOString()));
  await new Promise((r) => setTimeout(r, 100));

  expect(rows().length).toBe(2);
  expect(rows().join(' ')).not.toContain('acme/old');
});

test('a failed read of its own keeps the held rows and shows no alert', async () => {
  hold(['acme/one']);
  await render(Branches);
  await expect.poll(() => rows().length).toBe(1);

  answer(null);
  await new Promise((r) => setTimeout(r, 100));

  expect(rows().length).toBe(1);
  expect(
    [...document.querySelectorAll('[role="alert"]')].filter(
      (el) => !(el as HTMLElement).hidden,
    ),
  ).toEqual([]);
});

test('with no read held it shows the loading state as before, then the rows', async () => {
  await render(Branches);

  await expect
    .poll(() => document.body.textContent)
    .toContain('Loading the main branches');
  answer(list(['acme/one']));

  await expect.poll(() => rows().length).toBe(1);
});

// The rest of this file mounts the page over a stand-in server and a dashboard
// stream the test drives. Moved from tests/main-branch-snapshot-runs.spec.ts
// and tests/main-branches-stream.spec.ts (#5931).

const table = generated as { forges: Record<string, object> };
const forgeHealth = (forge: string) => ({
  forge,
  reachable: true,
  repoCount: 1,
  capabilities: { ...table.forges[forge] },
});

type Handler = ((event: { data: string }) => void) | null;
type Subject = { kind: string; forge: string; fullName: string };

// Whether the stream opens, as a connected one does, or stays connecting.
let streamOpens = true;
let sources: FakeSource[] = [];

class FakeSource {
  static CLOSED = 2;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: Handler = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, ((event: { data: string }) => void)[]>();
  constructor() {
    sources.push(this);
    if (!streamOpens) return;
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

const pushStream = (message: unknown) => {
  const data = JSON.stringify(message);
  for (const source of sources) source.onmessage?.({ data });
};

// As the browser does when the server answers the stream with an error: the
// source is CLOSED and will not retry on its own.
const closeStream = () => {
  for (const source of [...sources]) {
    source.readyState = 2;
    source.onerror?.();
    source.dispatch('error', '');
  }
};

type Job = { name: string; url: string; [key: string]: unknown };

// A subject's job list, one event for each job, as the server sends it.
const pushChecks = (subject: Subject, jobs: Job[]) => {
  const events: Record<string, unknown>[] = jobs.map((job) => ({
    ...subject,
    key: `job/${job.url}|${job.name}`,
    checks: [job],
  }));
  if (events.length === 0) events.push({ ...subject });
  events[events.length - 1].final = true;
  for (const source of sources)
    for (const event of events) source.dispatch('run', JSON.stringify(event));
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

let listBody: () => unknown;
let listGate: Promise<void> | null = null;
let reads = 0;
let jobsFor: (subject: Subject) => Job[] = () => [];

const standIn = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = new URL(
    String(input instanceof Request ? input.url : input),
    window.location.origin,
  );
  switch (url.pathname) {
    case '/api/v1/main-branches': {
      reads++;
      // What the server held when asked, as a route handler reads it.
      await listGate;
      return json(listBody());
    }
    case '/api/v1/dashboard':
      return json(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          readIntervalSeconds: 60,
          forges: [forgeHealth('github'), forgeHealth('forgejo')],
          pullRequests: [],
          issues: [],
          repos: [],
          hiddenDrafts: 0,
          firstRefreshDone: true,
        }),
      );
    case '/api/v1/dashboard/stream/watch': {
      const body = JSON.parse(String(init?.body)) as { subjects: Subject[] };
      // The answer to the post lands before the lists do.
      setTimeout(() => {
        for (const subject of body.subjects)
          pushChecks(subject, jobsFor(subject));
      });
      return new Response(null, { status: 204 });
    }
    case '/api/v1/settings/filter-state':
      return (init?.method ?? 'GET') === 'GET'
        ? json({})
        : new Response(null, { status: 204 });
    default:
      return json({ error: 'not stubbed' }, 404);
  }
}) as typeof fetch;

function setUp(opens: boolean) {
  streamOpens = opens;
  sources = [];
  reads = 0;
  listGate = null;
  jobsFor = () => [];
  teachShippedForges();
  vi.stubGlobal('EventSource', FakeSource);
  window.fetch = standIn;
}

async function tearDown() {
  cleanup();
  // Leaving posts an empty watch a microtask later.
  await new Promise((r) => setTimeout(r));
  // A save still waiting goes to this test's stand-in, not the next one's.
  flushPendingSave();
  vi.unstubAllGlobals();
  history.replaceState(history.state, '', window.location.pathname);
  sessionStorage.clear();
}

const SLOW = { timeout: 10_000 };
const rowEls = () => [
  ...document.querySelectorAll<HTMLElement>('[data-testid="main-branch-row"]'),
];
const rowCount = (n: number) =>
  expect.poll(() => rowEls().length, SLOW).toBe(n);
const rowOf = (repo: string) =>
  rowEls().find((r) => r.textContent?.includes(repo)) as HTMLElement;
const text = () => document.body.textContent ?? '';

const axeIds = async () =>
  (
    await axe.run(document.body, {
      runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    })
  ).violations.map((v) => v.id);

const branch = (over: Record<string, unknown>) => ({
  forge: 'github',
  branch: 'main',
  commit: {
    sha: 'd98f3c2',
    subject: 'fix: a change',
    author: 'sre-dev',
    committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
  },
  finishedAt: null,
  durationSeconds: null,
  staleSince: null,
  ...over,
});

const listOf = (
  branches: ReturnType<typeof branch>[],
  counts: Record<string, number>,
) =>
  mainBranchesBody({
    generatedAt: new Date().toISOString(),
    forges: [forgeHealth('github'), forgeHealth('forgejo')],
    counts: {
      failed: 0,
      passed: 0,
      running: 0,
      cancelled: 0,
      awaitingApproval: 0,
      unknown: 0,
      none: 0,
      total: branches.length,
      ...counts,
    },
    branches,
  });

describe('Main branches rows fold the snapshot runs', () => {
  const job = (name: string, status: string, conclusion?: string) => ({
    name,
    url: `https://example.com/${name}`,
    status,
    ...(conclusion ? { conclusion } : {}),
  });

  const forgejo = (
    fullName: string,
    checks: Record<string, number>,
    failingJobs: string[],
    over: Record<string, unknown> = {},
  ) =>
    branch({
      forge: 'forgejo',
      fullName,
      url: `https://example.com/${fullName}`,
      status: 'failed',
      commit: {
        sha: 'd98f3c2',
        subject: `fix: change in ${fullName}`,
        author: 'sre-dev',
        committedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
      },
      failingJobs,
      runUrl: `https://example.com/${fullName}/actions/runs/1`,
      checks,
      ...over,
    });

  // Both rows say failed in the refresh. The first has runs that say a rerun
  // is going and one job passed; the second has no runs to say otherwise.
  const checks = {
    passed: 2,
    running: 0,
    waiting: 0,
    failed: 1,
    skipped: 0,
    unknown: 0,
  };
  const BRANCHES = [
    forgejo('acme/rerun', checks, ['secrets'], {
      runs: [
        {
          runId: 7,
          runAttempt: 2,
          status: 'in_progress',
          checks: [
            job('lint', 'completed', 'success'),
            job('secrets', 'in_progress'),
          ],
        },
      ],
    }),
    forgejo('acme/plain', checks, ['lint']),
  ];

  // A failed check beside one still going, with a finish time an earlier read
  // carried: the row must not show it (#6143).
  const UNFINISHED = (['running', 'waiting'] as const).map((kind) =>
    forgejo(
      `acme/${kind}`,
      {
        passed: 1,
        running: 0,
        waiting: 0,
        failed: 1,
        skipped: 0,
        unknown: 0,
        [kind]: 1,
      },
      ['lint'],
      {
        finishedAt: new Date(Date.now() - 60_000).toISOString(),
        durationSeconds: 152,
      },
    ),
  );

  beforeEach(() => setUp(false));
  afterEach(async () => {
    await cdp().send('Emulation.setEmulatedMedia', { features: [] });
    await tearDown();
  });

  async function open(branches = BRANCHES) {
    listBody = () => listOf(branches, { failed: branches.length });
    await render(Branches);
    await rowCount(branches.length);
  }

  const pill = (repo: string) =>
    rowOf(repo).querySelector('.ci-pill')?.textContent ?? '';

  test('a row follows its runs, and one with none keeps the refresh', async () => {
    await open();

    await expect.poll(() => pill('acme/rerun')).toContain('Running');
    expect(rowOf('acme/rerun').textContent).not.toContain('Failing:');
    await expect.poll(() => pill('acme/plain')).toContain('Failed');
    expect(rowOf('acme/plain').textContent).toContain('lint');
  });

  test('a failed row with checks still going is not called finished', async () => {
    await open(UNFINISHED);

    for (const scheme of ['light', 'dark']) {
      await cdp().send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-color-scheme', value: scheme }],
      });
      expect(matchMedia(`(prefers-color-scheme: ${scheme})`).matches).toBe(
        true,
      );
      for (const width of [390, 820, 1280]) {
        await page.viewport(width, 900);
        for (const repo of ['acme/running', 'acme/waiting']) {
          const line = () =>
            rowOf(repo).querySelector('.mb-when')?.textContent ?? '';
          await expect.poll(line).toContain('committed');
          await expect.poll(line).toContain('Committed');
          expect(rowOf(repo).textContent).not.toMatch(/finished/i);
        }
        const overflow =
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth;
        expect(overflow, `${scheme} ${width}px`).toBeLessThanOrEqual(0);
        expect(await axeIds(), `${scheme} ${width}px`).toEqual([]);
      }
    }
  });

  test('the page has no axe violations', async () => {
    await page.viewport(1280, 844);
    await open();
    expect(await axeIds()).toEqual([]);
  });
});

// The Main branches page takes its rows from the dashboard stream. The one
// read of /api/v1/main-branches draws the page first and stands in when the
// stream closes.
describe('main branches on the dashboard stream', () => {
  const row = (
    subject: string,
    status: 'failed' | 'passed',
    over: Record<string, unknown> = {},
  ) => {
    const failed = status === 'failed';
    return branch({
      fullName: 'acme/auth-service',
      url: 'https://example.com/acme/auth-service',
      status,
      commit: {
        sha: 'd98f3c2',
        subject,
        author: 'sre-dev',
        committedAt: new Date(Date.now() - 1800_000).toISOString(),
      },
      failingJobs: failed ? ['test'] : [],
      runUrl: 'https://example.com/acme/auth-service/actions/runs/1',
      checks: {
        passed: 0,
        running: 0,
        waiting: 0,
        failed: failed ? 1 : 0,
        skipped: 0,
        unknown: 0,
      },
      ...over,
    });
  };
  const one = (subject: string, status: 'failed' | 'passed') =>
    listOf([row(subject, status)], {
      failed: status === 'failed' ? 1 : 0,
      passed: status === 'passed' ? 1 : 0,
    });

  beforeEach(async () => {
    setUp(true);
    await page.viewport(1280, 844);
  });
  afterEach(tearDown);

  async function open(first: ReturnType<typeof listOf>) {
    let body = first;
    listBody = () => body;
    await render(Branches);
    return {
      answerWith: (next: ReturnType<typeof listOf>) => {
        body = next;
      },
      // Holds every read until the returned function is called.
      hold: () => {
        let release = () => {};
        listGate = new Promise<void>((resolve) => {
          release = resolve;
        });
        return release;
      },
    };
  }

  test('a stream message redraws a changed row with no read of its own', async () => {
    await open(one('fix: before', 'failed'));
    await expect.element(page.getByText('fix: before'), SLOW).toBeVisible();

    pushStream({ mainBranches: one('fix: after', 'passed') });

    await expect.element(page.getByText('fix: after'), SLOW).toBeVisible();
    await expect
      .poll(
        () =>
          page
            .getByTestId('main-branch-row')
            .getByRole('button', PIPELINE)
            .query()?.textContent,
      )
      .toContain('Passed');
    expect(reads).toBe(1);
  });

  // #5540: the chips count the rows as the live job lists leave them, not as
  // the last page of rows said.
  test('the chip counts follow a job list that changes a row', async () => {
    const run = (conclusion: string) => [
      {
        name: 'test',
        status: 'completed',
        conclusion,
        url: 'https://example.com/r/1',
      },
    ];
    jobsFor = ({ fullName }) =>
      run(fullName === 'acme/passing' ? 'success' : 'failure');
    await open(
      listOf(
        [
          row('fix: before', 'failed'),
          row('fix: before', 'failed', {
            forge: 'forgejo',
            fullName: 'infra/homelab',
          }),
          // A passing row, so Failing is a choice and not what every row has
          // (#8585).
          row('fix: passing', 'passed', { fullName: 'acme/passing' }),
        ],
        { failed: 2, passed: 1 },
      ),
    );
    const chip = (group: string, name: RegExp) =>
      page
        .getByRole('radiogroup', { name: group, exact: true })
        .getByRole('radio', { name });
    await userEvent.click(chip('Status', /^Failing 2$/));
    await rowCount(2);
    await expect.element(chip('Forge', /^All$/)).toBeVisible();
    await expect.element(chip('Forge', /^Forgejo/)).toBeVisible();

    pushChecks(
      { kind: 'main_branch', forge: 'forgejo', fullName: 'infra/homelab' },
      run('success'),
    );

    await rowCount(1);
    await expect.element(chip('Status', /^Failing 1$/)).toBeVisible();
    await expect.element(chip('Status', /^Passing 2$/)).toBeVisible();
    // The one failing row is on GitHub, so it is shown in place of All.
    await expect
      .element(chip('Forge', /^GitHub/))
      .toHaveAttribute('aria-checked', 'true');
    await expect
      .element(chip('Forge', /^Forgejo/))
      .toHaveAttribute('data-no-match', 'true');
  });

  test('with the stream closed the page reads the rows once more', async () => {
    const { answerWith } = await open(one('fix: before', 'failed'));
    await expect.element(page.getByText('fix: before'), SLOW).toBeVisible();

    answerWith(one('fix: from the read', 'failed'));
    closeStream();

    await expect
      .element(page.getByText('fix: from the read'), SLOW)
      .toBeVisible();
    expect(reads).toBe(2);
  });

  test('a late fallback read does not overwrite a newer stream row', async () => {
    const { answerWith, hold } = await open(one('fix: before', 'failed'));
    await expect.element(page.getByText('fix: before'), SLOW).toBeVisible();

    answerWith(one('fix: stale read', 'failed'));
    const release = hold();
    closeStream();
    await expect.poll(() => reads, SLOW).toBeGreaterThan(1);

    // The stream has opened again by the time it sends the newer row.
    await expect
      .poll(() => sources.some((s) => s.readyState === 1), SLOW)
      .toBe(true);
    pushStream({ mainBranches: one('fix: from the stream', 'passed') });
    await expect
      .element(page.getByText('fix: from the stream'), SLOW)
      .toBeVisible();
    release();
    await new Promise((r) => setTimeout(r, 100));

    await expect.element(page.getByText('fix: from the stream')).toBeVisible();
    expect(text()).not.toContain('fix: stale read');
  });
});
