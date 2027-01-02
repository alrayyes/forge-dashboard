import { afterEach, describe, expect, jest, spyOn, test } from 'bun:test';
import { checkFeed } from './check-feed.js';
import type { Check } from './data/pipeline-checks.js';
import { prKey } from './data/pull-key.js';
import { rowClaim } from './data/row-claim.js';
import type { PullRequestItem } from './data/wire.js';
import { createPullChecks, createRowFolds } from './features/pipeline/index.js';
import { createRowChips } from './features/rows/index.js';
import type { CiPillModel } from './ui/ci-pill-model.js';

// A pull request whose first run failed and whose rerun now waits. The row's
// snapshot still holds the failed run's counts; the dialog lists the rerun's
// jobs. Both must read the rerun, also after the dialog is closed (#7713).

const job = (name: string, over: Partial<Check> = {}): Check => ({
  name,
  status: 'queued',
  conclusion: '',
  url: `https://alpha.example/${name}`,
  ...over,
});
const RERUN: Check[] = [
  ...Array.from({ length: 9 }, (_, i) => job(`job-${i}`)),
  job('skip-a', { status: 'completed', conclusion: 'skipped' }),
  job('skip-b', { status: 'completed', conclusion: 'skipped' }),
];

const snapshot = (over: Record<string, unknown> = {}) =>
  ({
    forge: 'alpha',
    repo: 'example/app',
    number: 7,
    url: 'https://alpha.example/example/app/pull/7',
    ci: 'failure',
    checks: { passed: 0, running: 0, waiting: 0, failed: 9, skipped: 2 },
    labels: [],
    runAwaitingApproval: 'not_waiting',
    ...over,
  }) as unknown as PullRequestItem;

function board(item: PullRequestItem) {
  const folds = createRowFolds({
    find: () => item,
    held: () => false,
    draw: () => {},
  });
  const chips = createRowChips({
    pipelineLive: () => folds.live(),
    rowFolds: () => folds.folds,
    idScope: () => '',
    stateClaim: () => rowClaim({ kind: 'state', lock: null }),
    updateRequested: () => false,
  } as unknown as Parameters<typeof createRowChips>[0]);
  type Opts = {
    pill: (c: Check[], r: never[]) => CiPillModel | null;
    controls: (f: boolean, c: Check[], r: never[]) => unknown;
    onClose: () => void;
  };
  let opts!: Opts;
  const globalDocument = globalThis.document;
  globalThis.document = { getElementById: () => null } as never;
  try {
    createPullChecks({
      dialog: () => ({ open: (o: Opts) => (opts = o) }) as never,
      pulls: () => [item],
      paused: () => false,
      draw: () => {},
      folds,
      pillFor: (it, fold) => chips.ciModel(it, fold).model,
      rerunState: {},
      rerunQueued: () => false,
      sendRerun: () => {},
      proactiveLock: () => null,
      hiddenByRateLimit: () => false,
      lockedButton: () => ({}) as never,
      notice: () => undefined,
    }).open(item);
  } finally {
    globalThis.document = globalDocument;
  }
  const close = () => {
    globalThis.document = { getElementById: () => null } as never;
    try {
      opts.onClose();
    } finally {
      globalThis.document = globalDocument;
    }
  };
  return {
    row: () => chips.ciPillProps(item).model,
    header: () => opts.pill(RERUN, []),
    list: () => opts.controls(false, RERUN, []),
    close,
    folds,
  };
}

describe('the row and the dialog for a failed run followed by a queued rerun', () => {
  test('say Queued with the same total while the dialog is open', () => {
    const b = board(snapshot());
    b.list();

    expect(b.row().word).toBe('Queued');
    expect(b.header()).toEqual(b.row());
  });

  test('the row keeps saying Queued after the dialog closes', () => {
    const b = board(snapshot());
    b.list();
    b.close();

    expect(b.row().word).toBe('Queued');
  });

  test('the row reads the snapshot again once the snapshot changes', () => {
    const item = snapshot();
    const b = board(item);
    b.list();
    b.close();
    item.ci = 'success';
    item.checks = {
      passed: 9,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 2,
    } as never;

    expect(b.row().word).toBe('Passed');
  });
});

describe('a fold kept after the dialog closed', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  test('lapses after a minute, back to the snapshot', () => {
    jest.useFakeTimers();
    const b = board(snapshot());
    b.list();
    b.close();
    jest.advanceTimersByTime(59_000);

    expect(b.row().word).toBe('Queued');

    jest.advanceTimersByTime(1_000);

    expect(b.row().word).toBe('Failed');
  });

  test('gives way to the list a watch of the row delivers', () => {
    const item = snapshot();
    const b = board(item);
    let follow: Parameters<typeof checkFeed.watch>[1] = () => {};
    spyOn(checkFeed, 'watch').mockImplementation((_subject, follower) => {
      follow = follower;
      return () => {};
    });
    b.list();
    b.close();
    b.folds.watchFor(
      'pulls',
      true,
      {
        querySelectorAll: () => [{ dataset: { prKey: prKey(item) } }],
      } as never,
      [item],
    );
    follow({
      checks: [job('a', { status: 'in_progress' })],
      runs: [],
    } as never);

    expect(b.row().word).toBe('Running');
  });
});
