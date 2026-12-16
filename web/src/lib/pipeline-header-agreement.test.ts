import { describe, expect, test } from 'bun:test';
import { prKey } from './data/pull-key.js';
import type { PullRequestItem } from './data/wire.js';
import { createPullChecks } from './features/pipeline/index.js';
import { createRowChips } from './features/rows/index.js';
import { branchPill, branchPillModel } from './main-branches.js';
import type { Check } from './pipeline-checks.js';
import { foldPullRequest, parseRunAwaitingApproval } from './pr-fold.js';
import { rowClaim } from './row-claim.js';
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
      folds: { setLive: () => false } as never,
      pillFor: chips.pillFor,
      rerunState: {},
      rerunQueued: () => false,
      sendRerun: () => {},
      proactiveLock: () => null,
      hiddenByRateLimit: () => false,
      lockedButton: () => ({}) as never,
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
  const row: Parameters<typeof branchPill>[0] = {
    status: 'passed',
    checks: { passed: 0, running: 0, waiting: 0, failed: 0 },
    failingJobs: [],
    runs: [],
  } as never;

  for (const [name, { checks, word }] of Object.entries(RUNS)) {
    test(`say the same for a ${name} run`, () => {
      const read = branchPill(row, checks);
      const model = branchPillModel(read, false);

      expect(model?.word).toBe(word);
      expect(model).toEqual(branchPillModel(branchPill(row, checks), false));
    });
  }

  test('say Unknown for a run nobody can grade', () => {
    const read = branchPill(row, [
      check('a', { status: 'mystery', conclusion: '' }),
    ]);

    expect(branchPillModel(read, false)?.word).toBe('Unknown');
  });

  test('draw nothing for a branch with no pipeline', () => {
    expect(
      branchPillModel({ status: 'none', counts: row.checks }, false),
    ).toBeNull();
  });
});
