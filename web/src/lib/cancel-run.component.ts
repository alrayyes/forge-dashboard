import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../.storybook/mock-feed';
import { checkFeed } from './check-feed';
import { dialogAxe } from './dialog-axe';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';
import type { Check } from './pipeline-checks';

// "Cancel run" in the pipeline checks dialog: each queued or running run gets a
// button behind a confirm step that names the whole run, the forge's own reason
// shows when it refuses, and a run that outlasts the cancel ends as "still
// running". Neither forge can stop one job of a run, so the run is the unit.
// The dialog is the real one over a stubbed job list and a stubbed cancel call.
// Moved from tests/cancel-run.spec.ts (#5931). The pull request board's own
// cancel_run rule and the Main branches page are in cancel-run-pages.component.ts.

const dialog = () =>
  document.getElementById('pipeline-dialog') as HTMLDialogElement;
const axeFor = dialogAxe(dialog);
const live = () =>
  dialog().querySelector('.pipeline-live-status')?.textContent ?? '';
const text = () => dialog().textContent ?? '';
const buttons = (name: RegExp) =>
  [...dialog().querySelectorAll('button')].filter((b) =>
    name.test(b.textContent?.trim() ?? ''),
  );
const click = (name: string | RegExp) =>
  page.getByRole('button', { name, exact: typeof name === 'string' }).click();

const check = (c: Partial<Check> & { name: string }): Check =>
  ({
    status: 'in_progress',
    url: `https://example.com/r/${c.name}`,
    ...c,
  }) as Check;

const RUNNING: Check[] = [
  check({
    name: 'build',
    status: 'completed',
    conclusion: 'success',
    jobId: 1,
    runId: 77,
    runName: 'ci',
  }),
  check({ name: 'lint', jobId: 2, runId: 77, runName: 'ci' }),
  check({ name: 'test', status: 'queued', jobId: 3, runId: 77, runName: 'ci' }),
  check({ name: 'external-ci' }),
];
// The same jobs read after GitHub's run lookup failed: still going, with no run
// id or name.
const LOOKUP_FAILED = RUNNING.map(
  ({ runId: _id, runName: _name, ...rest }) => rest as Check,
);
const TWO_RUNS: Check[] = [
  ...RUNNING.slice(0, 3),
  check({ name: 'publish', jobId: 5, runId: 78, runName: 'release' }),
];
const STOPPED: Check[] = [
  check({ name: 'build', status: 'completed', conclusion: 'success' }),
  check({
    name: 'lint',
    status: 'completed',
    conclusion: 'cancelled',
    jobId: 2,
  }),
  check({
    name: 'test',
    status: 'completed',
    conclusion: 'cancelled',
    jobId: 3,
  }),
];

const REFUSED = {
  status: 409,
  body: {
    error: 'x',
    code: 'conflict',
    message: 'Cannot cancel a workflow run that is completed.',
  },
};
const NO_PERMISSION = {
  status: 403,
  body: {
    error: 'x',
    code: 'permission',
    message: 'Resource not accessible by integration',
  },
};

type State = {
  checks: Check[];
  posted: unknown[];
  reads: number;
  // What a re-read answers with instead of the list, to make it fail.
  failRead?: boolean;
  cancel?: { status: number; body?: unknown };
  // Holds the cancel call until this settles.
  hold?: Promise<unknown>;
  allowed?: boolean;
};

let restore: () => void = () => {};
let screen: Awaited<ReturnType<typeof render<typeof PipelineDialog>>>;
// The lock a refused permission leaves is kept for the page's life, so every
// test has a repository of its own.
let repo = 0;
let target: PipelineTarget;

const subject = () => target.subject;

async function open(state: State): Promise<void> {
  repo++;
  restore = mockFeed(() => {
    state.reads++;
    return state.failRead
      ? { error: 'forge unreachable' }
      : { checks: state.checks };
  }, [
    {
      match: /\/api\/v1\/checks\/cancel-run/,
      status: state.cancel?.status ?? 204,
      body: state.cancel?.body,
      until: state.hold,
      onCall: (body) => state.posted.push(JSON.parse(body)),
    },
    { match: /\/api\/v1\/pull-requests\/checks/, status: 404 },
  ]);
  sessionStorage.setItem('forge-dashboard:show-skipped-checks', '1');
  screen = await render(PipelineDialog);
  target = {
    subtitle: `example/app-${repo}#42`,
    subject: {
      kind: 'pull_request',
      forge: 'github',
      fullName: `example/app-${repo}`,
      number: 42,
    },
    repo: { forge: 'github', fullName: `example/app-${repo}` },
    emptyText: 'none',
    errorText: "Couldn't load the checks",
    cancel: {
      forge: 'github',
      fullName: `example/app-${repo}`,
      allowed: () => state.allowed ?? true,
    },
  };
  await show(state);
}

async function show(state: State) {
  screen.component.open({ ...target });
  await expect
    .poll(() => {
      // The passed group starts closed.
      dialog()
        .querySelector<HTMLElement>(
          '.pipeline-group-toggle[aria-expanded="false"]',
        )
        ?.click();
      return dialog().querySelectorAll('.pipeline-check').length;
    })
    .toBe(state.checks.length);
}

// What the page does when the job list changes: the dialog hears the new list.
async function refresh(state: State, checks: Check[]) {
  state.checks = checks;
  await checkFeed.refresh(subject());
}

// One settle interval at a time, so each re-read is answered and the next timer
// armed before the clock moves again. The last step is the cap, which reads
// nothing.
async function settleAll() {
  for (let i = 0; i < 9; i++) {
    await vi.advanceTimersByTimeAsync(2500);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(100);
  }
}

async function cancelling(name = 'ci') {
  await click(`Cancel run: ${name}`);
  await click('Yes, cancel run');
  await expect
    .element(page.getByRole('status').filter({ hasText: `Cancelling ${name}` }))
    .toBeVisible();
}

afterEach(() => {
  vi.useRealTimers();
  axeFor.reset();
  dialog()?.close();
  restore();
  sessionStorage.clear();
});

test('three runs each get a button of their own name, at phone width, with no scroll', async () => {
  const run = (n: number, id: number, name: string) =>
    check({
      name: `job-${id}`,
      jobId: id,
      runId: n,
      runName: name,
      runNumber: n + 600,
    });
  await page.viewport(375, 700);
  await open({
    checks: [run(1, 11, 'ci'), run(2, 12, 'ci'), run(3, 13, 'release')],
    posted: [],
    reads: 0,
  });

  expect(buttons(/^Cancel run/).map((b) => b.textContent?.trim())).toEqual([
    'Cancel run: ci #601',
    'Cancel run: ci #602',
    'Cancel run: release',
  ]);
  expect(dialog().scrollWidth).toBeLessThanOrEqual(dialog().clientWidth);
  expect(await axeFor.clean(), 'axe').toEqual([]);

  await click('Cancel run: ci #602');
  await expect
    .element(page.getByRole('group', { name: /ci #602/ }))
    .toBeVisible();
});

// Rerun failed is the dialog's finishing action, so nothing on the way through
// a cancel is solid accent: the two buttons are outlined and the confirm keeps
// the warning tone (#6851).
test('no control of a cancel is solid accent', async () => {
  await open({ checks: RUNNING, posted: [], reads: 0 });
  const probe = document.body.appendChild(document.createElement('span'));
  probe.style.backgroundColor = 'var(--accent)';
  const accent = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const solid = (name: RegExp) =>
    buttons(name).map((b) => getComputedStyle(b).backgroundColor === accent);

  expect(solid(/^Cancel run/)).toEqual([false]);
  await click('Cancel run: ci');
  expect(solid(/^Keep running/)).toEqual([false]);
  expect(solid(/^Yes, cancel run/)).toEqual([false]);
});

test('a confirm keeps its run name when a sibling run finishes under it', async () => {
  const run = (n: number) =>
    check({
      name: `job-${n}`,
      jobId: 10 + n,
      runId: n,
      runName: 'ci',
      runNumber: n + 600,
    });
  const state: State = { checks: [run(1), run(2)], posted: [], reads: 0 };
  await open(state);
  await click('Cancel run: ci #602');
  await expect
    .element(page.getByRole('group', { name: /ci #602/ }))
    .toBeVisible();

  await refresh(state, [run(2)]);

  await expect
    .element(page.getByRole('group', { name: /ci #602/ }))
    .toBeVisible();
  expect(text()).toContain('ci #602');
  await expect
    .element(page.getByRole('button', { name: 'Yes, cancel run' }))
    .toBeVisible();
});

test('offers nothing when the board does not allow cancel_run for the row', async () => {
  await open({ checks: RUNNING, posted: [], reads: 0, allowed: false });

  expect(buttons(/Cancel run/)).toEqual([]);
});

test('asks first, naming the whole run and the jobs that stop with it, and Keep running sends nothing', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);

  await click('Cancel run: ci');

  const confirm = page.getByRole('group', { name: 'Confirm cancelling ci' });
  await expect.element(confirm).toBeVisible();
  expect(confirm.element().textContent).toContain('Cancel the whole run ci');
  expect(confirm.element().textContent).toContain('lint, test');
  expect(confirm.element().textContent).not.toContain('external-ci');
  expect(state.posted).toEqual([]);
  expect(await axeFor.clean(), 'axe').toEqual([]);

  await click('Keep running');

  await expect
    .poll(() => document.activeElement?.textContent?.trim())
    .toBe('Cancel run: ci');
  expect(state.posted).toEqual([]);
});

test('confirming cancels the run, shows it cancelling, then cancelled after the next read', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

  await click('Cancel run: ci');
  await click('Yes, cancel run');

  await expect
    .element(page.getByRole('status').filter({ hasText: 'Cancelling ci' }))
    .toBeVisible();
  expect(state.posted).toEqual([
    {
      forge: 'github',
      fullName: `example/app-${repo}`,
      runId: 77,
      number: 42,
    },
  ]);
  state.checks = STOPPED;
  await vi.advanceTimersByTimeAsync(2500);
  await vi.advanceTimersByTimeAsync(100);

  await expect
    .element(page.getByRole('status').filter({ hasText: 'ci was cancelled' }))
    .toBeVisible();
  expect(buttons(/Cancel run/)).toEqual([]);
});

test("shows the forge's own reason when it refuses, and leaves no broken button", async () => {
  await open({ checks: RUNNING, posted: [], reads: 0, cancel: REFUSED });

  await click('Cancel run: ci');
  await click('Yes, cancel run');

  await expect
    .poll(() => page.getByRole('alert').element().textContent)
    .toMatch(/Cannot cancel a workflow run that is completed\./);
  expect(buttons(/Cancel run/)).toEqual([]);
  expect(await axeFor.clean(), 'axe').toEqual([]);
});

test('a token that may not cancel locks the action for the next time too', async () => {
  const state: State = {
    checks: RUNNING,
    posted: [],
    reads: 0,
    cancel: NO_PERMISSION,
  };
  await open(state);
  await click('Cancel run: ci');
  await click('Yes, cancel run');
  await expect
    .poll(() => page.getByRole('alert').element().textContent)
    .toMatch(/Resource not accessible by integration/);

  await click('Close pipeline checks');
  await show(state);

  expect(buttons(/Cancel run/)).toEqual([]);
  expect(text()).toContain('Resource not accessible by integration');
});

test('a refusal that lands after the dialog closed does not turn up in the next one', async () => {
  let release: () => void = () => {};
  const state: State = {
    checks: RUNNING,
    posted: [],
    reads: 0,
    cancel: REFUSED,
    hold: new Promise<void>((resolve) => {
      release = resolve;
    }),
  };
  await open(state);
  await click('Cancel run: ci');
  await click('Yes, cancel run');
  await expect.poll(() => state.posted.length).toBe(1);

  await click('Close pipeline checks');
  await show(state);
  release();
  await new Promise((resolve) => setTimeout(resolve, 500));

  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  await expect
    .element(page.getByRole('button', { name: 'Cancel run: ci', exact: true }))
    .toBeVisible();
});

test('a run that finishes while its confirm is open stops asking', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  await click('Cancel run: ci');
  await expect
    .element(page.getByRole('button', { name: 'Yes, cancel run' }))
    .toBeVisible();

  await refresh(state, STOPPED);

  await expect.poll(() => buttons(/Yes, cancel run/).length).toBe(0);
  expect(buttons(/Cancel run/)).toEqual([]);
  expect(state.posted).toEqual([]);
});

test('a run with no readable jobs is cancellable and is not said to have a job named for itself', async () => {
  const standIn = [check({ name: 'ci', runId: 9, runName: 'ci' })];
  await open({ checks: standIn, posted: [], reads: 0 });

  await click('Cancel run: ci');

  const confirm = page.getByRole('group', { name: 'Confirm cancelling ci' });
  await expect.element(confirm).toBeVisible();
  expect(confirm.element().textContent).toContain(
    'everything still going in it',
  );
  expect(confirm.element().textContent).not.toContain('unfinished job');
});

test('a cancel the forge accepted but the run outlasts ends as still running, with the button back, and the reads stop', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await cancelling();

  // Eight re-reads, 2.5 seconds apart, and the run is still going.
  await settleAll();

  await expect
    .element(page.getByRole('status').filter({ hasText: 'still running' }))
    .toBeVisible();
  await expect
    .element(page.getByRole('status').filter({ hasText: 'Cancelling ci' }))
    .not.toBeInTheDocument();
  await expect
    .element(page.getByRole('button', { name: 'Cancel run: ci', exact: true }))
    .toBeVisible();

  // And the reads stop for good: none happen after the cap.
  const after = state.reads;
  await vi.advanceTimersByTimeAsync(2500 * 4);
  expect(state.reads).toBe(after);
});

test('closing the dialog while a run is cancelling stops the re-reads', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await cancelling();
  await click('Close pipeline checks');
  const after = state.reads;

  await vi.advanceTimersByTimeAsync(2500 * 4);

  expect(state.reads).toBe(after);
});

test('a permission refusal is forgotten after a while, so a fixed token works', async () => {
  const state: State = {
    checks: RUNNING,
    posted: [],
    reads: 0,
    cancel: NO_PERMISSION,
  };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await click('Cancel run: ci');
  await click('Yes, cancel run');
  await expect.element(page.getByRole('alert')).toBeVisible();
  await click('Close pipeline checks');

  await vi.advanceTimersByTimeAsync(6 * 60_000);
  await show(state);

  await expect
    .element(page.getByRole('button', { name: 'Cancel run: ci', exact: true }))
    .toBeVisible();
});

test('a re-read that lost the run ids does not make a confirm say the run finished', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  await click('Cancel run: ci');

  await refresh(state, LOOKUP_FAILED);

  await expect
    .element(page.getByRole('button', { name: 'Yes, cancel run' }))
    .toBeVisible();
  expect(live()).not.toContain('has finished');
});

test('a re-read that lost the run ids does not say a cancelling run was cancelled', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await cancelling();
  state.checks = LOOKUP_FAILED;

  await vi.advanceTimersByTimeAsync(2500 * 3);
  await vi.advanceTimersByTimeAsync(100);

  expect(text()).not.toContain('ci was cancelled');
});

test('re-reads that all fail end as could not check, not as still running', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await cancelling();
  state.failRead = true;

  await settleAll();

  expect(text()).toContain("Couldn't check whether ci has stopped");
  expect(text()).not.toContain('still running');
});

test('two stalled runs are said in one sentence', async () => {
  const state: State = { checks: TWO_RUNS, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  for (const name of ['ci', 'release']) {
    await click(`Cancel run: ${name}`);
    await click('Yes, cancel run');
  }

  await settleAll();

  expect(live()).toContain('ci and release are still running');
});

test('one stalled run reads as "ci is still running"', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await cancelling();

  await settleAll();

  expect(live()).toContain('ci is still running');
});

test('stalled runs with no name are counted, not repeated', async () => {
  const unnamed = TWO_RUNS.map(({ runName: _name, ...rest }) => rest as Check);
  const state: State = { checks: unnamed, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  for (let i = 0; i < 2; i++) {
    await buttons(/^Cancel run/)[0]?.click();
    await click('Yes, cancel run');
  }

  await settleAll();

  expect(live()).toContain('2 runs are still running');
  expect(live()).not.toContain('this run and this run');
});

test('one read that stops a run and finishes a confirm is said together', async () => {
  const state: State = { checks: TWO_RUNS, posted: [], reads: 0 };
  await open(state);
  await click('Cancel run: release');
  await click('Yes, cancel run');
  await click('Cancel run: ci');
  await expect
    .element(page.getByRole('button', { name: 'Yes, cancel run' }))
    .toBeVisible();

  await refresh(state, [
    ...STOPPED,
    check({
      name: 'publish',
      status: 'completed',
      conclusion: 'cancelled',
      jobId: 5,
    }),
  ]);

  await expect.poll(() => live()).toContain('release was cancelled');
  expect(live()).toContain('ci has finished');
});

test('a permission lock lifts in an open dialog once its time is up', async () => {
  const state: State = {
    checks: TWO_RUNS,
    posted: [],
    reads: 0,
    cancel: NO_PERMISSION,
  };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await click('Cancel run: ci');
  await click('Yes, cancel run');
  await expect
    .poll(() => text())
    .toContain("Cancel run: release isn't available");

  await vi.advanceTimersByTimeAsync(5 * 60_000 + 2000);

  await expect
    .element(
      page.getByRole('button', { name: 'Cancel run: release', exact: true }),
    )
    .toBeVisible();
});
