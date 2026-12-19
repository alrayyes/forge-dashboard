import { expect, test, vi } from 'vitest';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createRerunRun, type RerunRunPage } from './rerun-run.js';

const item = {
  forge: 'f',
  repo: 'o/n',
  number: 7,
  ci: 'failure',
  updatedAt: 't1',
  allowedActions: [{ action: 'rerun_checks' }],
} as unknown as PullRequestItem;
const key = 'f:o/n#7';

function setUp(post: () => Promise<void> = () => Promise.resolve()) {
  let pulls = [item];
  const page: RerunRunPage = {
    holdMs: 1000,
    pulls: () => pulls,
    post: vi.fn(post),
    proactiveLock: () => null,
    blockedLock: () => null,
    lockedButton: () => document.createElement('span'),
    markSent: vi.fn(),
    redraw: vi.fn(),
    dismissed: vi.fn(),
    announce: vi.fn(),
  };
  return {
    page,
    run: createRerunRun(page),
    list: (next: PullRequestItem[]) => {
      pulls = next;
    },
  };
}

const refuse = () => Promise.reject(new Error('no permission'));

test('a rerun is requesting until the forge queues it', async () => {
  const { page, run } = setUp();
  const sent = run.send(item, true);
  expect(run.state[key]?.phase).toBe('requesting');
  expect(await sent).toBeNull();
  expect(run.state[key]?.phase).toBe('queued');
  expect(run.queued(item)).toBe(true);
  expect(page.markSent).toHaveBeenCalledWith(key);
  expect(page.redraw).toHaveBeenCalledTimes(2);
  expect(page.announce).toHaveBeenCalledWith(
    'Rerun queued. The new results show after the next refresh.',
  );
});

test('a bulk rerun resolves with the refusal and says nothing', async () => {
  const { page, run } = setUp(refuse);
  expect(await run.send(item, false)).toBe('no permission');
  expect(page.announce).not.toHaveBeenCalled();
});

test('each failure draws its own line, and Dismiss removes it', async () => {
  const { page, run } = setUp(refuse);
  await run.send(item, true);
  run.hideFailures[key] = "Couldn't hide it";
  run.autoUpdateFailures[key] = "Couldn't change the automatic update";

  const lines = run.failureLines(item);
  expect(lines.map((line) => line.firstChild?.textContent)).toEqual([
    "Failed: couldn't rerun the checks: no permission",
    "Couldn't change the automatic update",
    "Couldn't hide it",
  ]);
  for (const line of lines)
    line.querySelector<HTMLElement>('.row-feedback-dismiss')?.click();
  expect(run.failureLines(item)).toEqual([]);
  expect(page.dismissed).toHaveBeenCalledTimes(3);
});

test('closing the dialog drops the failures and keeps a queued rerun', async () => {
  const { run } = setUp();
  await run.send(item, true);
  run.hideFailures[key] = "Couldn't hide it";
  run.close(key);
  expect(run.state[key]?.phase).toBe('queued');
  expect(run.failureLines(item)).toEqual([]);
});

test('closing the dialog drops a rerun that failed', async () => {
  const { run } = setUp(refuse);
  await run.send(item, true);
  run.close(key);
  expect(run.state[key]).toBeUndefined();
});

test('a snapshot forgets a released hold and a pull request that left', async () => {
  const { run, list } = setUp();
  await run.send(item, true);
  run.evict();
  expect(run.state[key]?.phase).toBe('queued');
  list([{ ...item, ci: 'success' } as PullRequestItem]);
  run.evict();
  expect(run.state[key]).toBeUndefined();
  await run.send(item, true);
  list([]);
  run.evict();
  expect(run.state[key]).toBeUndefined();
});

test('closing the dialog and a snapshot keep what is still under way', async () => {
  const { run } = setUp(() => new Promise<void>(() => {}));
  void run.send(item, true);
  run.close(key);
  run.evict();
  expect(run.state[key]?.phase).toBe('requesting');
});

test('a failed rerun keeps its code and outlives a snapshot', async () => {
  const { run } = setUp(() =>
    Promise.reject(Object.assign(new Error('slow down'), { code: 'limited' })),
  );
  await run.send(item, true);
  run.evict();
  expect(run.state[key]).toMatchObject({ phase: 'failed', code: 'limited' });
});

test('a queued rerun records the listed update time, not the clicked one', async () => {
  const { run, list } = setUp();
  list([{ ...item, updatedAt: 't2' } as PullRequestItem]);
  await run.send(item, true);
  expect(run.state[key]).toMatchObject({ updatedAt: 't2' });
});

test("a refused rerun's failure line has no solid button", async () => {
  const { run } = setUp(refuse);
  await run.send(item, true);
  const probe = document.body.appendChild(document.createElement('span'));
  probe.style.color = 'var(--accent)';
  const accent = getComputedStyle(probe).color;
  probe.remove();
  const buttons = run
    .failureLines(item)
    .flatMap((line) => [...line.querySelectorAll<HTMLElement>('.row-action')]);
  expect(buttons.map((b) => b.textContent)).toEqual(['Copy error', 'Dismiss']);
  for (const b of buttons) {
    expect(b.classList.contains('row-action-outlined')).toBe(true);
    expect(getComputedStyle(b).backgroundColor).not.toBe(accent);
  }
});
