import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import {
  allowedActionsFor,
  kindFor,
  type StandInPR,
  statusFor,
} from '../../../../tests/allowed-actions-stand-in';
import { PIPELINE } from '../../../../tests/ci-pill-name-helper';
import { dashboardBody } from '../../../../tests/dashboard-body-helper';
import generated from '../../../../tests/generated/forge-capabilities.json';
import { resetForgeCapabilities } from '../data/forges';
import { teachShippedForges } from '../data/forges-fixture';
import { dialogAxe } from '../dialogs/dialog-axe';
import Dashboard from './Dashboard.svelte';

// The pipeline dialog says how many failed checks "Rerun failed checks" will
// rerun. The real Dashboard is mounted over a stand-in answer from
// /api/v1/dashboard and a stand-in for the live job lists, with the app's
// styles, and the dialog is opened from the row's CI pill.
// Moved whole from tests/rerun-count.spec.ts (#5931): the page only reads the
// dashboard and posts the rerun, so the component proves the same things.

const table = generated as { forges: Record<string, object> };

type Check = Record<string, unknown>;
type Listener = (event: { data?: string }) => void;
type Subject = {
  kind: string;
  forge: string;
  fullName: string;
  number?: number;
};

const failed = (name: string, extra: Check = {}): Check => ({
  name,
  status: 'completed',
  conclusion: 'failure',
  url: '',
  ...extra,
});

const realFetch = window.fetch;
let unstubbed: string[] = [];
let answer: unknown = {};
let checks: Check[] = [];
let reruns: unknown[] = [];
let sources: FakeSource[] = [];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

// A stream that opens at once and carries the named "run" events the page
// asks for with its watch.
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

// The server's side of the watch: one event for each run, and one for each
// check that belongs to no run, the last of them marked final.
function list(subject: Subject) {
  const groups = new Map<string, Check[]>();
  for (const c of checks) {
    const key = c.runId ? `run/${c.runId}/0` : `job/${c.url}|${c.name}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  const events = [...groups].map(([key, rows]) => ({
    ...subject,
    key,
    runId: rows[0].runId,
    checks: rows,
  }));
  events.forEach((event, i) => {
    const data = JSON.stringify({ ...event, final: i === events.length - 1 });
    for (const source of sources) source.dispatch('run', { data });
  });
}

function watched(init?: RequestInit) {
  const body = JSON.parse(String(init?.body)) as { subjects: Subject[] };
  for (const subject of body.subjects) setTimeout(() => list(subject), 0);
  return Promise.resolve(new Response(null, { status: 204 }));
}

const bodies: Record<string, () => unknown> = {
  '/api/v1/dashboard': () => answer,
  '/api/v1/dashboard/refresh': () => answer,
  '/api/v1/status': () => ({ phase: 'ready', version: 'dev' }),
  '/api/v1/settings/filter-state': () => ({}),
};

function clearState() {
  for (const cookie of document.cookie.split(';')) {
    const name = cookie.split('=')[0].trim();
    // biome-ignore lint/suspicious/noDocumentCookie: clearing test state
    if (name) document.cookie = `${name}=; max-age=0; path=/`;
  }
  localStorage.clear();
  sessionStorage.clear();
}

async function scheme(value: 'light' | 'dark') {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-color-scheme', value }],
  });
}

const modal = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(modal);

beforeEach(async () => {
  clearState();
  teachShippedForges();
  checks = [];
  reruns = [];
  sources = [];
  vi.stubGlobal('EventSource', FakeSource);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), window.location.origin).pathname;
    if (path === '/api/v1/dashboard/stream/watch') return watched(init);
    if (path === '/api/v1/pull-requests/rerun-checks') {
      reruns.push(JSON.parse(String(init?.body)));
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    if (path === '/api/v1/workflows')
      return Promise.resolve(json({ workflows: [], canRun: false }));
    const body = bodies[path];
    if (body !== undefined) return Promise.resolve(json(body()));
    unstubbed.push(`${init?.method ?? 'GET'} ${path}`);
    return Promise.resolve(json({ error: 'not stubbed' }, 404));
  }) as typeof fetch;
  await page.viewport(1280, 900);
});

afterEach(async () => {
  modal()?.close();
  axeFor.reset();
  window.fetch = realFetch;
  vi.unstubAllGlobals();
  clearState();
  resetForgeCapabilities();
  await scheme('light');
  expect(unstubbed, 'requests with no stubbed answer').toEqual([]);
  unstubbed = [];
});

// What the server adds to a pull request that does not state it, from the same
// table the e2e stand-in read. The test's own allowedActions win.
function served(item: Check): Check {
  const raw = item as unknown as StandInPR;
  return {
    allowedActions: allowedActionsFor(raw),
    status: statusFor(raw),
    kind: kindFor(raw),
    ...item,
  };
}

async function open(
  listed: Check[],
  {
    forge = 'github',
    row = {},
  }: { forge?: 'github' | 'forgejo'; row?: Check } = {},
) {
  checks = listed;
  answer = dashboardBody({
    generatedAt: new Date().toISOString(),
    forges: [
      {
        forge,
        reachable: true,
        repoCount: 1,
        capabilities: { ...table.forges[forge] },
      },
    ],
    pullRequests: [
      served({
        forge,
        repo: 'alrayyes/forge-dashboard',
        number: 42,
        title: 'Add structured logging',
        url: 'https://example.com/42',
        author: 'ryankes',
        draft: false,
        ci: 'failure',
        labels: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        mergeStatus: 'mergeable',
        behind: false,
        ...row,
      }),
    ],
    issues: [],
  });
  await render(Dashboard, { view: 'pulls' });
  await expect
    .poll(() => document.querySelectorAll('#pr-rows .row').length)
    .toBe(1);
  await page
    .elementLocator(document.querySelector('#pr-rows .row') as Element)
    .getByRole('button', PIPELINE)
    .click();
  const dialog = page.getByRole('dialog', { name: 'Pipeline checks' });
  await expect.element(dialog).toBeVisible();
  return dialog;
}

const countLine = () => modal().querySelector('.pipeline-rerun-count');
// Whitespace collapsed, as Playwright's toHaveText reads it.
const textOf = (el: Element | null) =>
  el?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const lineText = () => textOf(countLine());
type Dialog = Awaited<ReturnType<typeof open>>;
const rerunButtons = (dialog: Dialog) =>
  dialog.getByRole('button', { name: /Rerun failed checks/ }).elements();

test('the button and the line carry the count of failed checks with a run', async () => {
  const dialog = await open([
    failed('build', { runId: 1 }),
    failed('lint', { runId: 1 }),
    {
      name: 'unit',
      status: 'completed',
      conclusion: 'success',
      url: '',
      runId: 1,
    },
  ]);
  const button = dialog.getByRole('button', {
    name: /^Rerun failed checks \(2\)/,
  });
  await expect
    .poll(() => textOf(button.element()))
    .toBe('Rerun failed checks (2)');
  await expect.poll(lineText).toBe('2 failed checks will rerun on GitHub.');
  expect(lineText()).not.toMatch(/pass/i);
});

test('one failed check reads in the singular, and a timed-out one counts', async () => {
  const dialog = await open([
    failed('build', { runId: 1, conclusion: 'timed_out' }),
  ]);
  await expect.poll(lineText).toBe('1 failed check will rerun on GitHub.');
  await expect
    .element(dialog.getByRole('button', { name: 'Rerun failed checks (1)' }))
    .toBeVisible();
});

test('a failed check with no run is named as left out and not counted', async () => {
  const dialog = await open([
    failed('build', { runId: 1 }),
    failed('ci/circleci', { jobId: 5 }),
  ]);
  await expect
    .poll(lineText)
    .toBe("1 failed check will rerun on GitHub. 1 can't be rerun from here.");
  await expect
    .element(dialog.getByRole('button', { name: 'Rerun failed checks (1)' }))
    .toBeVisible();
});

test('with nothing to rerun there is no button, only the line', async () => {
  const dialog = await open([failed('ci/circleci'), failed('ci/other')]);
  await expect
    .poll(lineText)
    .toBe('None of the 2 failed checks can be rerun from here.');
  expect(rerunButtons(dialog)).toHaveLength(0);
});

test('a single failed check with no run reads in the singular', async () => {
  await open([failed('ci/circleci')]);
  await expect
    .poll(lineText)
    .toBe("The failed check can't be rerun from here.");
});

const LONG = [
  { theme: 'light', width: 320 },
  { theme: 'light', width: 820 },
  { theme: 'dark', width: 320 },
  { theme: 'dark', width: 820 },
] as const;

test.for(LONG)(
  'a long list of failures with no run scrolls by keyboard at $width px in $theme with no axe violation',
  async ({ theme, width }) => {
    await scheme(theme);
    await page.viewport(width, 600);
    const long = 'x'.repeat(40);
    await open(
      Array.from({ length: 30 }, (_, i) => failed(`ci/external-${i} ${long}`)),
    );
    await expect.poll(countLine).not.toBeNull();
    await expect
      .element(page.elementLocator(countLine() as Element))
      .toBeVisible();
    const body = modal().querySelector('.pipeline-dialog-body') as HTMLElement;
    await expect.poll(() => body.scrollHeight > body.clientHeight).toBe(true);
    await expect
      .element(page.elementLocator(body))
      .toHaveAttribute('tabindex', '0');
    await expect
      .element(page.elementLocator(body))
      .toHaveAccessibleName('Pipeline checks');
    body.focus();
    expect(document.activeElement).toBe(body);
    await userEvent.keyboard('{End}');
    await expect.poll(() => body.scrollTop).toBeGreaterThan(0);
    expect(await axeFor.clean(), 'axe').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  },
);

test('a Forgejo with no rerun route draws no count, only its reason', async () => {
  const reason = 'Rerunning checks needs Forgejo 17 or later.';
  const dialog = await open([failed('build', { runId: 1 })], {
    forge: 'forgejo',
    // The server sends the block on the action itself (#5241).
    row: {
      allowedActions: [
        {
          action: 'rerun_checks',
          blocked: { code: 'rerun_unsupported', message: reason },
        },
      ],
    },
  });
  await expect
    .element(dialog.getByRole('status').first())
    .toHaveTextContent(reason);
  // The list is in, so an absent line is not one still to come.
  await expect
    .poll(() => modal().querySelectorAll('.pipeline-check').length)
    .toBe(1);
  expect(countLine()).toBeNull();
  expect(rerunButtons(dialog)).toHaveLength(0);
});

test('a queued rerun says "Rerun queued" on the button and only what follows in the status (#4531)', async () => {
  const dialog = await open([failed('build', { runId: 1 })]);
  await dialog.getByRole('button', { name: 'Rerun failed checks (1)' }).click();
  await expect
    .element(dialog.getByRole('button', { name: 'Rerun queued' }))
    .toBeVisible();
  await expect
    .poll(() => textOf(dialog.getByRole('status').element()))
    .toBe('The new results show here after the next refresh.');
  expect(reruns).toHaveLength(1);
});

const FIT = (['light', 'dark'] as const).flatMap((theme) =>
  [320, 390, 820, 1280].map((width) => ({ theme, width })),
);

test.for(FIT)(
  'the line and button fit at $width px in $theme with no axe violation',
  async ({ theme, width }) => {
    await scheme(theme);
    await page.viewport(width, 900);
    const dialog = await open([
      failed('build', { runId: 1 }),
      failed('ci/circleci'),
    ]);
    const button = dialog.getByRole('button', {
      name: 'Rerun failed checks (1)',
    });
    await expect.element(button).toBeVisible();
    if (width <= 760) {
      await expect
        .poll(() => button.element().getBoundingClientRect().height)
        .toBeGreaterThanOrEqual(44);
    }
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(
      window.innerWidth,
    );
    expect(modal().scrollWidth).toBeLessThanOrEqual(modal().clientWidth);
    expect(await axeFor.clean(), 'axe').toEqual([]);
    expect(await axeFor.contrastClean(), 'contrast').toEqual([]);
  },
);
