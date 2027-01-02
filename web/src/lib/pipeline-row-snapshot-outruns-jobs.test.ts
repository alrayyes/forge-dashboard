import { afterEach, describe, expect, jest, spyOn, test } from 'bun:test';
import { checkFeed } from './check-feed.js';
import type { Check } from './data/pipeline-checks.js';
import { prKey } from './data/pull-key.js';
import { rowClaim } from './data/row-claim.js';
import type { PullRequestItem } from './data/wire.js';
import {
  createMergeOffer,
  type MergeOfferPage,
} from './features/actions/index.js';
import { createRowFolds } from './features/pipeline/index.js';
import { createRowChips } from './features/rows/index.js';
import type { NavCounts } from './nav-counts.svelte.js';
import { applyLiveCi } from './nav-counts-live.js';

// The snapshot reaches the page before the job list is read again, so a
// watched row can hold jobs that are older than the verdict Merge is drawn
// from (#8087).

const job = (status: string, conclusion = ''): Check => ({
  name: 'build',
  status,
  conclusion,
  url: 'https://alpha.example/build',
});
const RUNNING = [job('in_progress')];
const DONE = [job('completed', 'success')];
const QUEUED = [job('queued')];
const FAILED = [job('completed', 'failure')];

const pending = {
  ci: 'pending',
  checks: { passed: 0, running: 1, waiting: 0, failed: 0 },
};
const passed = {
  ci: 'success',
  checks: { passed: 1, running: 0, waiting: 0, failed: 0 },
};

const failed = {
  ci: 'failure',
  checks: { passed: 0, running: 0, waiting: 0, failed: 1 },
};

const pr = (over: Record<string, unknown>) =>
  ({
    forge: 'alpha',
    repo: 'example/app',
    number: 7,
    labels: [],
    runAwaitingApproval: 'not_waiting',
    allowedActions: [{ action: 'merge' }],
    ...over,
  }) as unknown as PullRequestItem;

function watchedRow(first: PullRequestItem) {
  let item = first;
  let follow: Parameters<typeof checkFeed.watch>[1] = () => {};
  spyOn(checkFeed, 'watch').mockImplementation((_subject, follower) => {
    follow = follower;
    return () => {};
  });
  const folds = createRowFolds({
    find: () => item,
    held: () => false,
    draw: () => {},
  });
  folds.watchFor(
    'pulls',
    true,
    {
      querySelectorAll: () => [{ dataset: { prKey: prKey(item) } }],
    } as never,
    [item],
  );
  const chips = createRowChips({
    pipelineLive: () => null,
    rowFolds: () => folds.folds,
    idScope: () => '',
    stateClaim: () => rowClaim({ kind: 'state', lock: null }),
    updateRequested: () => false,
  } as unknown as Parameters<typeof createRowChips>[0]);

  let scope = '';
  const merge = createMergeOffer({
    states: {},
    scope: () => scope,
    liveRunHoldsMerge: (row: PullRequestItem) => chips.ciModel(row).holdsMerge,
    armedLabel: () => undefined,
    proactiveLock: () => null,
    ciStatus: (row: PullRequestItem) => chips.ciModel(row).status,
  } as unknown as MergeOfferPage);

  return {
    merge: () => merge.offer(item)?.kind,
    footer: () => {
      scope = 'dialog-';
      const offer = merge.offer(item);
      scope = '';
      return offer;
    },
    jobs: (checks: Check[]) => follow({ checks, runs: [] } as never),
    snapshot: (next: PullRequestItem) => {
      item = next;
    },
    pill: () => chips.ciModel(item).model.word,
    folds: folds.folds,
  };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('a watched row whose snapshot passes before its jobs are read again', () => {
  test('reads Passed, so Merge is not beside an unfinished pill', () => {
    const row = watchedRow(pr(pending));
    row.jobs(RUNNING);
    expect(row.pill()).toBe('Running');

    row.snapshot(pr(passed));

    expect(row.pill()).toBe('Passed');
    expect(row.merge()).toBe('open');
  });

  test('still reads Passed once the jobs arrive', () => {
    const row = watchedRow(pr(pending));
    row.jobs(RUNNING);
    row.snapshot(pr(passed));
    row.jobs(DONE);

    expect(row.pill()).toBe('Passed');
    expect(row.merge()).toBe('open');
  });

  test('takes a list read since over the snapshot, a queued rerun', () => {
    const row = watchedRow(pr(passed));
    row.jobs(QUEUED);

    expect(row.pill()).toBe('Queued');
  });

  test('takes the same unfinished list again once it is read after the snapshot', () => {
    const row = watchedRow(pr(pending));
    row.jobs(RUNNING);
    row.snapshot(pr(passed));
    row.jobs(RUNNING);

    expect(row.pill()).toBe('Running');
  });

  test('is counted in the menu the way it reads', () => {
    const row = watchedRow(pr(pending));
    row.jobs(RUNNING);
    const counts = {
      pullRequests: { total: 1, failed: 0, running: 0, passed: 1 },
    } as unknown as NavCounts;

    expect(
      applyLiveCi(counts, [pr({ ...passed, draft: false })] as never, row.folds)
        ?.pullRequests,
    ).toMatchObject({ running: 0, passed: 1 });
  });
});

test('an unfinished list stands while the snapshot says the checks still run', () => {
  const row = watchedRow(pr(pending));
  row.jobs(RUNNING);
  row.snapshot(pr({ ...pending, mergeStatus: 'unstable' }));

  expect(row.pill()).toBe('Running');
});

test('an unfinished list stands when the snapshot turns to failure', () => {
  const row = watchedRow(pr(pending));
  row.jobs(RUNNING);
  row.snapshot(pr(failed));

  expect(row.pill()).toBe('Running');
});

test('a failed list stands when the snapshot turns to success', () => {
  const row = watchedRow(pr(pending));
  row.jobs(FAILED);
  row.snapshot(pr(passed));

  expect(row.pill()).toBe('Failed');
});

// The other way round: a run the live jobs know of and the snapshot doesn't
// yet, a rerun for one. The pill says it runs, so Merge does not sit beside it
// (#8114).
describe('a watched row whose jobs run again before the snapshot says so', () => {
  test('draws no Merge until the run is over', () => {
    const row = watchedRow(pr(passed));
    row.jobs(RUNNING);

    expect(row.pill()).toBe('Running');
    expect(row.merge()).toBeUndefined();

    row.jobs(DONE);
    expect(row.merge()).toBe('open');
  });

  test('says in the dialog what Merge waits for', () => {
    const row = watchedRow(pr(passed));
    row.jobs(RUNNING);

    expect(row.footer()).toEqual({ kind: 'wait', words: 'Waiting for CI' });
  });

  test('keeps Merge on an unstable pull request', () => {
    const row = watchedRow(pr({ ...passed, mergeStatus: 'unstable' }));
    row.jobs(RUNNING);

    expect(row.merge()).toBe('open');
  });
});
