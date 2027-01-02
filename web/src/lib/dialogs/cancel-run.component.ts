import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { mockFeed } from '../../../.storybook/mock-feed';
import { checkFeed } from '../check-feed';
import type { Check } from '../data/pipeline-checks';
import { dialogAxe } from './dialog-axe';
import PipelineDialog, { type PipelineTarget } from './PipelineDialog.svelte';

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

const toggle = () =>
  dialog().querySelector<HTMLButtonElement>('[data-cancel-toggle]');
const rowButton = (name: string) =>
  page.getByRole('button', { name: `Cancel… run: ${name}`, exact: true });

// Opens the picker if it is shut.
async function openPicker() {
  await expect
    .poll(() =>
      dialog().querySelector('[data-cancel-toggle], [data-cancel-run]'),
    )
    .not.toBeNull();
  if (toggle()?.getAttribute('aria-expanded') === 'false') toggle()?.click();
}

// Asks to cancel the named run. With one run the toggle opens straight on the
// confirm step.
async function choose(name = 'ci') {
  await openPicker();
  // The list is fetched on the first press, so wait for the row or the question.
  const confirm = page.getByRole('group', {
    name: `Confirm cancelling ${name}`,
    exact: true,
  });
  await expect
    .poll(() => rowButton(name).query() ?? confirm.query())
    .not.toBeNull();
  if (rowButton(name).query()) await rowButton(name).click();
}

async function cancelling(name = 'ci') {
  await choose(name);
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

const job = (n: number, id: number, name: string) =>
  check({
    name: `job-${id}`,
    jobId: id,
    runId: n,
    runName: name,
    runNumber: n + 600,
  });
const THREE_RUNS = [job(1, 11, 'ci'), job(2, 12, 'ci'), job(3, 13, 'release')];
const panel = () =>
  dialog().querySelector<HTMLElement>('[data-testid="cancel-picker"]');

test('several runs are one button that opens a list to pick from, at phone width', async () => {
  await page.viewport(390, 800);
  await open({ checks: THREE_RUNS, posted: [], reads: 0 });

  expect(buttons(/^Cancel/).map((b) => b.textContent?.trim())).toEqual([
    'Cancel runs (3)…',
  ]);
  expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
  expect(panel()).toBeNull();

  await click('Cancel runs (3)…');
  await expect.poll(panel).not.toBeNull();

  expect(toggle()?.getAttribute('aria-expanded')).toBe('true');
  expect(toggle()?.getAttribute('aria-controls')).toBe(panel()?.id);
  expect(panel()?.textContent).toContain('Cancel a run');
  expect(panel()?.textContent).toContain('ci #601');
  expect(panel()?.textContent).toContain('1 unfinished job: job-11');
  for (const name of ['ci #601', 'ci #602', 'release'])
    await expect.element(rowButton(name)).toBeVisible();
  for (const button of dialog().querySelectorAll<HTMLElement>(
    '[data-cancel-toggle], [data-testid="cancel-picker"] button',
  ))
    expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  expect(dialog().scrollWidth).toBeLessThanOrEqual(dialog().clientWidth);
  expect(await axeFor.clean(), 'axe').toEqual([]);
});

test('one run is asked about at a time, and Keep running goes back to its row', async () => {
  const state: State = { checks: TWO_RUNS, posted: [], reads: 0 };
  await open(state);
  await choose('ci');
  await choose('release');

  expect(buttons(/^Yes, cancel run/)).toHaveLength(1);
  await expect
    .element(page.getByRole('group', { name: 'Confirm cancelling release' }))
    .toBeVisible();
  await expect.element(rowButton('ci')).toBeVisible();

  await click('Keep running');

  await expect
    .poll(() => document.activeElement?.textContent)
    .toContain('run: release');
  expect(state.posted).toEqual([]);
});

test('one run reads "Cancel run…" and opens straight on the confirm', async () => {
  await open({ checks: RUNNING, posted: [], reads: 0 });

  await click('Cancel run…');

  await expect
    .element(page.getByRole('group', { name: 'Confirm cancelling ci' }))
    .toBeVisible();
  expect(panel()?.textContent).toContain('Cancel a run');
  expect(await axeFor.clean(), 'axe').toEqual([]);

  await click('Keep running');

  expect(panel()).toBeNull();
  await expect.poll(() => document.activeElement).toBe(toggle());
});

test('Close shuts the picker, drops the question and returns to the button', async () => {
  await open({ checks: TWO_RUNS, posted: [], reads: 0 });
  await choose('ci');

  await click('Close');

  expect(panel()).toBeNull();
  await expect.poll(() => document.activeElement).toBe(toggle());
  await click('Cancel runs (2)…');
  expect(buttons(/^Yes, cancel run/)).toEqual([]);
});

test('Escape closes the picker first and the dialog second', async () => {
  await open({ checks: TWO_RUNS, posted: [], reads: 0 });
  await click('Cancel runs (2)…');

  await userEvent.keyboard('{Escape}');

  await expect.poll(() => panel()).toBeNull();
  expect(dialog().open).toBe(true);
  expect(document.activeElement).toBe(toggle());

  await userEvent.keyboard('{Escape}');

  await expect.poll(() => dialog().open).toBe(false);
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
  await choose();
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
  await choose('ci #602');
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

  await choose();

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
    .toBe('Cancel run…');
  expect(state.posted).toEqual([]);
});

test('confirming cancels the run, shows it cancelling, then cancelled after the next read', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

  await choose();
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

  await choose();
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
  await choose();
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
  await choose();
  await click('Yes, cancel run');
  await expect.poll(() => state.posted.length).toBe(1);

  await click('Close pipeline checks');
  await show(state);
  release();
  await new Promise((resolve) => setTimeout(resolve, 500));

  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
  await expect
    .element(page.getByRole('button', { name: 'Cancel run…', exact: true }))
    .toBeVisible();
});

test('a run that finishes while its confirm is open stops asking', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  await choose();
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

  await choose();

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
    .element(page.getByRole('button', { name: 'Cancel run…', exact: true }))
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
  await choose();
  await click('Yes, cancel run');
  await expect.element(page.getByRole('alert')).toBeVisible();
  await click('Close pipeline checks');

  await vi.advanceTimersByTimeAsync(6 * 60_000);
  await show(state);

  await expect
    .element(page.getByRole('button', { name: 'Cancel run…', exact: true }))
    .toBeVisible();
});

test('a re-read that lost the run ids does not make a confirm say the run finished', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  await choose();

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
    await choose(name);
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
    await openPicker();
    // The runs have no name to pick by: wait for the first row or the question.
    await expect
      .poll(() => buttons(/^(Cancel…|Yes, cancel run)/).length)
      .toBeGreaterThan(0);
    if (!buttons(/^Yes, cancel run/).length) buttons(/^Cancel…/)[0]?.click();
    await click('Yes, cancel run');
  }

  await settleAll();

  expect(live()).toContain('2 runs are still running');
  expect(live()).not.toContain('this run and this run');
});

test('one read that stops a run and finishes a confirm is said together', async () => {
  const state: State = { checks: TWO_RUNS, posted: [], reads: 0 };
  await open(state);
  await choose('release');
  await click('Yes, cancel run');
  await choose();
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
  await choose();
  await click('Yes, cancel run');
  await expect
    .poll(() => text())
    .toContain("Cancel run: release isn't available");

  await vi.advanceTimersByTimeAsync(5 * 60_000 + 2000);

  await expect
    .element(page.getByRole('button', { name: 'Cancel run…', exact: true }))
    .toBeVisible();
});

test('a list whose runs all finished stays shut when another run starts', async () => {
  const state: State = { checks: TWO_RUNS, posted: [], reads: 0 };
  await open(state);
  await openPicker();
  await expect
    .poll(() => dialog().querySelector('[data-testid="cancel-picker"]'))
    .not.toBeNull();

  await refresh(state, STOPPED);
  await expect.poll(() => toggle()).toBeNull();
  await refresh(state, TWO_RUNS);

  await expect
    .poll(() => toggle()?.getAttribute('aria-expanded'))
    .toBe('false');
  expect(dialog().querySelector('[data-testid="cancel-picker"]')).toBeNull();
});

test('a refusal that lands after the list was shut shows in the dialog', async () => {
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
  await choose();
  await click('Yes, cancel run');
  await expect.poll(() => state.posted.length).toBe(1);

  await userEvent.keyboard('{Escape}');

  await expect.poll(panel).toBeNull();
  await expect.element(page.getByText('Cancelling ci…')).toBeVisible();
  release();

  await expect
    .element(
      page.getByText(
        "Couldn't cancel ci: Cannot cancel a workflow run that is completed.",
      ),
    )
    .toBeVisible();
  await expect
    .element(page.getByText('Cancelling ci…'))
    .not.toBeInTheDocument();
  expect(await axeFor.clean(), 'axe').toEqual([]);
});

test('a cancel given up on while the list is shut shows in the dialog', async () => {
  const state: State = { checks: RUNNING, posted: [], reads: 0 };
  await open(state);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  await cancelling();
  await userEvent.keyboard('{Escape}');

  await settleAll();

  expect(panel()).toBeNull();
  const shown = [...dialog().querySelectorAll('p:not(.sr-only)')].map((p) =>
    p.textContent?.trim(),
  );
  expect(shown).toContain(
    "ci is still running. The forge hasn't stopped it yet.",
  );
  vi.useRealTimers();
  expect(await axeFor.clean(), 'axe').toEqual([]);
});
