import { describe, expect, test } from 'bun:test';
import type { Check } from './data/pipeline-checks.js';
import { prKey } from './data/pull-key.js';
import { rowClaim } from './data/row-claim.js';
import type { PullRequestItem } from './data/wire.js';
import { createPullChecks } from './features/pipeline/index.js';
import { createRowChips } from './features/rows/index.js';
import {
  branchDialogModel,
  branchPill,
  branchPillModel,
  branchRowModel,
} from './main-branches.js';
import { foldPullRequest, parseRunAwaitingApproval } from './pr-fold.js';
import type { CiPillModel } from './ui/ci-pill-model.js';

// The pipeline dialog's header draws the pill its row draws, read from the jobs
// the dialog lists. The same jobs go through the row and through the header and
// the two must say the same: word, state, counts and fill.

const check = (name: string, over: Partial<Check> = {}): Check => ({
  name,
  status: 'completed',
  conclusion: 'success',
  url: `https://alpha.example/${name}`,
  ...over,
});
const going = { status: 'in_progress', conclusion: '' };

const RUNS: Record<string, { checks: Check[]; word: string }> = {
  passed: { checks: [check('a'), check('b')], word: 'Passed' },
  failed: {
    checks: [check('a'), check('b', { conclusion: 'failure' })],
    word: 'Failed',
  },
  running: { checks: [check('a'), check('b', going)], word: 'Running' },
  cancelled: {
    checks: [check('a', { conclusion: 'cancelled' })],
    word: 'Cancelled',
  },
  held: {
    checks: [check('a'), check('b', { status: 'waiting', conclusion: '' })],
    word: 'Approval',
  },
};

const pull = (over: Record<string, unknown> = {}) =>
  ({
    forge: 'alpha',
    repo: 'example/app',
    number: 7,
    url: 'https://alpha.example/example/app/pull/7',
    ci: 'success',
    labels: [],
    runAwaitingApproval: 'not_waiting',
    ...over,
  }) as unknown as PullRequestItem;

// The pull request board's side: the row's pill while the dialog holds the
// jobs, and the header's pill the dialog asks the board for.
function pullPills(item: PullRequestItem, checks: Check[]) {
  const fold = foldPullRequest(
    parseRunAwaitingApproval(item.runAwaitingApproval),
    checks,
    [],
  );
  const page = {
    pipelineLive: () => (fold ? { key: prKey(item), fold } : null),
    rowFolds: () => new Map(),
    idScope: () => '',
    stateClaim: () => rowClaim({ kind: 'state', lock: null }),
    updateRequested: () => false,
  } as unknown as Parameters<typeof createRowChips>[0];
  const chips = createRowChips(page);
  let header: (checks: Check[], runs: never[]) => CiPillModel | null = () =>
    null;
  const globalDocument = globalThis.document;
  globalThis.document = { getElementById: () => null } as never;
  try {
    createPullChecks({
      dialog: () =>
        ({
          open: (opts: { pill: typeof header }) => {
            header = opts.pill;
          },
        }) as never,
      pulls: () => [item],
      paused: () => false,
      draw: () => {},
      folds: { setLive: () => false, keep: () => {} } as never,
      pillFor: (item, fold) => chips.ciModel(item, fold).model,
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

  return { row: chips.ciPillProps(item).model, header: header(checks, []) };
}

describe('the pipeline dialog header and its pull request row', () => {
  for (const [name, { checks, word }] of Object.entries(RUNS)) {
    test(`say the same for a ${name} run`, () => {
      const held = name === 'held';
      const { row, header } = pullPills(
        pull({ runAwaitingApproval: held ? 'waiting' : 'not_waiting' }),
        checks,
      );

      expect(header).toEqual(row);
      expect(header?.word).toBe(word);
    });
  }

  test('say the same for a run nobody can grade', () => {
    const { row, header } = pullPills(pull(), [
      check('a', { status: 'mystery', conclusion: '' }),
    ]);

    expect(header).toEqual(row);
  });

  test('draw a held run as waiting for approval, never as Running', () => {
    const { header } = pullPills(
      pull({ runAwaitingApproval: 'waiting' }),
      RUNS.held.checks,
    );

    expect(header?.word).not.toBe('Running');
    expect(header?.detail).toBe('Waiting for workflow approval');
  });

  test('draw no count the row does not', () => {
    const { row, header } = pullPills(pull(), RUNS.cancelled.checks);

    expect(header?.count).toBe(row.count);
    expect(header?.tally).toEqual(row.tally);
  });
});

describe('the pipeline dialog header and its Main branches row', () => {
  // A row as the page holds it, its status read from the same jobs the dialog
  // lists, so the row and the header start from one run.
  const rowOf = (checks: Check[], over: Record<string, unknown> = {}) => {
    const read = branchPill(
      {
        status: 'none',
        checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
        failingJobs: [],
        runs: [],
      } as never,
      checks,
    );

    return {
      status: read.status,
      checks: read.counts,
      reportsQueued: read.reportsQueued,
      failingJobs: [],
      runs: [],
      ...over,
    } as never as Parameters<typeof branchDialogModel>[0];
  };

  for (const [name, { checks, word }] of Object.entries(RUNS)) {
    test(`say the same for a ${name} run`, () => {
      const row = rowOf(checks);

      expect(branchDialogModel(row, checks)).toEqual(branchRowModel(row));
      expect(branchDialogModel(row, checks)?.word).toBe(word);
    });
  }

  test('keep a row being re-read marked as such in the header', () => {
    const checks = RUNS.passed.checks;
    const row = rowOf(checks, { rechecking: true });

    expect(branchRowModel(row)).not.toEqual(branchRowModel(rowOf(checks)));
    expect(branchDialogModel(row, checks)).toEqual(branchRowModel(row));
  });

  describe('right after a merge, before any job list', () => {
    // Every check waits and the server says queuedOnly: the row says Queued, and
    // the dialog opened now must say it too, until a list arrives (#7688).
    const waiting = { passed: 0, running: 0, waiting: 2, failed: 0 };
    const fresh = (over: Record<string, unknown> = {}) =>
      ({
        status: 'running',
        checks: waiting,
        failingJobs: [],
        runs: [],
        queuedOnly: true,
        ...over,
      }) as never as Parameters<typeof branchDialogModel>[0];

    test('say Queued in the row and the header', () => {
      const row = fresh();

      expect(branchRowModel(row)?.word).toBe('Queued');
      expect(branchDialogModel(row, null)).toEqual(branchRowModel(row));
      expect(branchDialogModel(row, [])).toEqual(branchRowModel(row));
    });

    test('say Running when the server says the run started', () => {
      const row = fresh({ queuedOnly: false });

      expect(branchDialogModel(row, null)?.word).toBe('Running');
    });

    test('let the job list win once it arrives', () => {
      const row = fresh();
      const checks = [check('a', going), check('b', going)];

      expect(branchDialogModel(row, checks)?.word).toBe('Running');
    });
  });

  test('say Unknown for a run nobody can grade', () => {
    const checks = [check('a', { status: 'mystery', conclusion: '' })];

    expect(branchDialogModel(rowOf(checks), checks)?.word).toBe('Unknown');
  });

  test('draw nothing for a branch with no pipeline', () => {
    expect(
      branchPillModel({ status: 'none', counts: rowOf([]).checks }, false),
    ).toBeNull();
  });
});
