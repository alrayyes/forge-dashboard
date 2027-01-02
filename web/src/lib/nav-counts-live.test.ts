import { describe, expect, test } from 'bun:test';
import type { Check } from './data/pipeline-checks';
import type { NavCounts } from './nav-counts.svelte';
import { applyLiveCi, type CountedPullRequest } from './nav-counts-live';
import { foldPullRequest, type PullRequestFold } from './pr-fold';
import { pillParts } from './shell/nav-labels';
import { ciPillModel } from './ui/ci-pill-model';

const jobs = {
  passed: 0,
  skipped: 0,
  running: 0,
  waiting: 0,
  failed: 0,
  unknown: 0,
  cancelled: 0,
  held: 0,
  notStarted: 0,
};

const fold = (
  ci: PullRequestFold['ci'],
  over: { awaiting?: boolean; failed?: number; cancelled?: number } = {},
): PullRequestFold => ({
  ci,
  awaiting: over.awaiting ?? false,
  counts: {
    ...jobs,
    failed: over.failed ?? 0,
    cancelled: over.cancelled ?? 0,
  },
});

const pr = (
  number: number,
  over: Partial<CountedPullRequest> = {},
): CountedPullRequest => ({
  forge: 'github',
  repo: 'acme/app',
  number,
  kind: 'regular',
  ci: 'success',
  draft: false,
  ...over,
});

const page = (over: Record<string, number> = {}) => ({
  total: 0,
  failed: 0,
  running: 0,
  queued: 0,
  passed: 0,
  cancelled: 0,
  noChecks: 0,
  awaitingApproval: 0,
  behindBase: 0,
  inConflict: 0,
  ...over,
});

const nav = (over: Partial<NavCounts> = {}): NavCounts => ({
  branches: { total: 1, failed: 0 },
  pullRequests: page({ total: 2, passed: 2 }),
  issues: { total: 3, failed: 0 },
  releases: page(),
  bots: page(),
  ...over,
});

const live = (...entries: [number, PullRequestFold][]) =>
  new Map(entries.map(([n, f]) => [`github:acme/app#${n}`, f]));

describe('applyLiveCi', () => {
  // The failed icon turns while something it counts is still going (#8599).
  test('a row that fails with jobs still going is counted as failed and still running', () => {
    const failing = fold('failure', { failed: 1 });
    failing.counts.running = 1;

    const after = applyLiveCi(nav(), [pr(1), pr(2)], live([1, failing]));

    expect(after?.pullRequests).toEqual(
      page({ total: 2, passed: 1, failed: 1, failedRunning: 1 }),
    );
  });

  // The queued icon turns once something it counts has finished a job (#9047).
  test('a row whose first job passes while the rest queue is counted queued and part way', () => {
    const queued = fold('pending');
    queued.counts.passed = 1;
    queued.counts.waiting = 1;
    queued.reportsQueued = true;

    const after = applyLiveCi(
      nav({ pullRequests: page({ total: 1, queued: 1 }) }),
      [
        pr(1, {
          ci: 'pending',
          queuedOnly: true,
          checks: { ...jobs, waiting: 2 },
        }),
      ],
      live([1, queued]),
    );

    expect(after?.pullRequests).toEqual(
      page({ total: 1, queued: 1, queuedStarted: 1 }),
    );
  });

  test('a part-way queued row that starts running stops being counted part way', () => {
    const going = fold('pending');
    going.counts.passed = 1;
    going.counts.running = 1;

    const after = applyLiveCi(
      nav({
        pullRequests: page({ total: 1, queued: 1, queuedStarted: 1 }),
      }),
      [
        pr(1, {
          ci: 'pending',
          queuedOnly: true,
          checks: { ...jobs, passed: 1, waiting: 1 },
        }),
      ],
      live([1, going]),
    );

    expect(after?.pullRequests).toEqual(page({ total: 1, running: 1 }));
  });

  test('a failure whose last job ends stops being still running', () => {
    const after = applyLiveCi(
      nav({
        pullRequests: page({ total: 1, failed: 1, failedRunning: 1 }),
      }),
      [
        pr(1, {
          ci: 'failure',
          failingCi: true,
          checks: { ...jobs, failed: 1, waiting: 1 },
        }),
      ],
      live([1, fold('failure', { failed: 2 })]),
    );

    expect(after?.pullRequests).toEqual(page({ total: 1, failed: 1 }));
  });

  test('a row whose jobs all wait for a runner moves to the queued number', () => {
    const queued = fold('pending');
    queued.reportsQueued = true;
    queued.counts.waiting = 1;

    const after = applyLiveCi(
      nav({ pullRequests: page({ total: 1, running: 1 }) }),
      [pr(1, { ci: 'pending' })],
      live([1, queued]),
    );

    expect(after?.pullRequests).toEqual(page({ total: 1, queued: 1 }));
  });

  test('a queued pull request that starts moves to the running number', () => {
    const started = fold('pending');
    started.counts.running = 1;

    const after = applyLiveCi(
      nav({ pullRequests: page({ total: 1, queued: 1 }) }),
      [pr(1, { ci: 'pending', queuedOnly: true })],
      live([1, started]),
    );

    expect(after?.pullRequests).toEqual(page({ total: 1, running: 1 }));
  });

  test('moves a pull request from the snapshot number to the live one', () => {
    const before = nav();
    const after = applyLiveCi(
      before,
      [pr(1), pr(2)],
      live([1, fold('pending')]),
    );

    expect(after?.pullRequests).toEqual(
      page({ total: 2, passed: 1, running: 1 }),
    );
    // The server's numbers are left alone, so nothing can add up twice.
    expect(before.pullRequests).toEqual(page({ total: 2, passed: 2 }));
  });

  test('counts a snapshot that has caught up once', () => {
    const caughtUp = nav({
      pullRequests: page({ total: 2, passed: 1, running: 1 }),
    });

    expect(
      applyLiveCi(
        caughtUp,
        [pr(1, { ci: 'pending' }), pr(2)],
        live([1, fold('pending')]),
      ),
    ).toBe(caughtUp);
  });

  test('moves the number of the page that lists the kind', () => {
    const before = nav({
      releases: page({ total: 1, passed: 1 }),
      bots: page({ total: 1, noChecks: 1 }),
    });
    const after = applyLiveCi(
      before,
      [pr(1, { kind: 'release' }), pr(2, { kind: 'dependency', ci: 'none' })],
      live([1, fold('failure', { failed: 1 })], [2, fold('cancelled')]),
    );

    expect(after?.releases).toEqual(page({ total: 1, failed: 1 }));
    expect(after?.bots).toEqual(page({ total: 1, cancelled: 1 }));
    expect(after?.pullRequests).toBe(before.pullRequests);
  });

  test('a run only held for approval is a part of its own (#4656)', () => {
    const after = applyLiveCi(
      nav(),
      [pr(1), pr(2)],
      live([1, fold('failure', { awaiting: true })]),
    );

    expect(after?.pullRequests).toEqual(
      page({ total: 2, passed: 1, awaitingApproval: 1 }),
    );
  });

  test('a real failure beside a held run counts as failed', () => {
    const after = applyLiveCi(
      nav({ pullRequests: page({ total: 1, awaitingApproval: 1 }) }),
      [pr(1, { ci: 'failure', failingCi: false })],
      live([1, fold('failure', { awaiting: true, failed: 1 })]),
    );

    expect(after?.pullRequests).toEqual(page({ total: 1, failed: 1 }));
  });

  test('a cancelled run beside a held one counts as failed', () => {
    const after = applyLiveCi(
      nav({ pullRequests: page({ total: 1, awaitingApproval: 1 }) }),
      [pr(1, { ci: 'failure', failingCi: false })],
      live([1, fold('failure', { awaiting: true, cancelled: 1 })]),
    );

    expect(after?.pullRequests).toEqual(page({ total: 1, failed: 1 }));
  });

  test('behindBase follows a pull request in and out of failing, on any page (#4656)', () => {
    const behind = pr(1, { outOfDate: true, navBehind: true });
    const failing = applyLiveCi(
      nav({ pullRequests: page({ total: 1, passed: 1, behindBase: 1 }) }),
      [behind],
      live([1, fold('failure', { failed: 1 })]),
    );
    expect(failing?.pullRequests).toEqual(page({ total: 1, failed: 1 }));

    const running = applyLiveCi(
      nav({ pullRequests: page({ total: 1, failed: 1 }) }),
      [{ ...behind, ci: 'failure', failingCi: true, navBehind: false }],
      live([1, fold('pending')]),
    );
    expect(running?.pullRequests).toEqual(
      page({ total: 1, running: 1, behindBase: 1 }),
    );
  });

  test('a pull request that is not behind never raises behindBase (#4656)', () => {
    const after = applyLiveCi(
      nav(),
      [pr(1, { outOfDate: false, navBehind: false })],
      live([1, fold('pending')]),
    );
    expect(after?.pullRequests.behindBase).toBe(0);
  });

  test('a held run is not failing, so a behind pull request stays counted (#4656)', () => {
    const behind = pr(1, { ci: 'failure', failingCi: true, outOfDate: true });
    const after = applyLiveCi(
      nav({ pullRequests: page({ total: 1, failed: 1 }) }),
      [behind],
      live([1, fold('failure', { awaiting: true })]),
    );
    expect(after?.pullRequests).toEqual(
      page({ total: 1, awaitingApproval: 1, behindBase: 1 }),
    );
  });

  test('a conflicting pull request is not counted as behind by a live reading (#9407)', () => {
    const conflicting = pr(1, {
      ci: 'failure',
      failingCi: true,
      outOfDate: true,
      navBehind: false,
      navConflict: true,
    });
    const after = applyLiveCi(
      nav({
        pullRequests: page({ total: 1, failed: 1, inConflict: 1 }),
      }),
      [conflicting],
      live([1, fold('pending')]),
    );
    expect(after?.pullRequests).toEqual(
      page({ total: 1, running: 1, inConflict: 1 }),
    );
  });

  test('a draft, a hidden one and one the snapshot lacks move nothing', () => {
    const before = nav();

    expect(
      applyLiveCi(
        before,
        [pr(1, { draft: true }), pr(2, { hidden: true })],
        live([1, fold('pending')], [2, fold('pending')], [3, fold('pending')]),
      ),
    ).toBe(before);
  });

  test('unknown counts stay unknown', () => {
    expect(applyLiveCi(null, [pr(1)], live([1, fold('pending')]))).toBeNull();
  });
});

// The menu count and the Running and Queued filters have to say what the row's
// pill says, whatever waits beside the queued job (#8789). The folds here come
// from real job lists, as the page reads them.
describe('a queued job beside one that waits for something else', () => {
  const url = 'https://forge.example/job';
  const queued: Check = { name: 'build', status: 'queued', url };

  for (const [what, other, word] of [
    [
      'nobody reported',
      { name: 'lint', status: 'queued', notReported: true, url: '' },
      'queued',
    ],
    ['held for approval', { name: 'e2e', status: 'waiting', url }, 'queued'],
    [
      'of a state nobody can grade',
      { name: 'x', status: 'mystery', url },
      'running',
    ],
  ] as const) {
    test(`beside a check ${what} is counted as ${word}, as its pill reads`, () => {
      const read = foldPullRequest('unknown', [queued, other]);
      if (!read) throw new Error('no fold');

      const after = applyLiveCi(
        nav({ pullRequests: page({ total: 1, running: 1 }) }),
        [pr(1, { ci: 'pending' })],
        live([1, read]),
      );

      expect(after?.pullRequests).toEqual(page({ total: 1, [word]: 1 }));
      expect(
        ciPillModel({
          cls: read.ci,
          glyph: 'running',
          word: 'Running',
          counts: read.counts,
          reportsQueued: read.reportsQueued,
        }).word.toLowerCase(),
      ).toBe(word);
    });
  }

  test('a fold kept over an older snapshot is not counted, as the row ignores it', () => {
    const kept = fold('pending');
    kept.snapshot = 'pending|null';

    const before = nav();
    const after = applyLiveCi(before, [pr(1), pr(2)], live([1, kept]));

    expect(after).toBe(before);
  });

  test('a fold kept over the current snapshot is counted', () => {
    const kept = fold('pending');
    kept.snapshot = 'success|null';

    const after = applyLiveCi(nav(), [pr(1), pr(2)], live([1, kept]));

    expect(after?.pullRequests).toEqual(
      page({ total: 2, passed: 1, running: 1 }),
    );
  });
});
