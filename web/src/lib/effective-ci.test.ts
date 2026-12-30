import { describe, expect, test } from 'bun:test';
import { effectiveCi, liveRunHoldsMerge, standingFold } from './effective-ci';
import { type PullRequestFold, snapshotOf } from './pr-fold';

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
  over: Partial<PullRequestFold> = {},
): PullRequestFold => ({ ci, awaiting: false, counts: { ...jobs }, ...over });

describe('effectiveCi without a fold', () => {
  test('reads the snapshot', () => {
    const item = {
      ci: 'pending',
      checks: { passed: 1, running: 1, waiting: 0, failed: 0 },
      queuedOnly: true,
    };

    expect(effectiveCi(item, null)).toEqual({
      status: 'pending',
      counts: item.checks,
      awaiting: false,
      queuedOnly: true,
      failing: false,
      reportsQueued: true,
      live: false,
    });
  });

  test('says failing from failingCi, else from the raw failure', () => {
    expect(effectiveCi({ ci: 'failure' }, null).failing).toBe(true);
    expect(effectiveCi({ ci: 'failure', failingCi: false }, null).failing).toBe(
      false,
    );
    expect(effectiveCi({ ci: 'success', failingCi: true }, null).failing).toBe(
      true,
    );
  });

  test('is not awaiting when something failed beside the held run', () => {
    const item = {
      ci: 'failure',
      failingCi: true,
      runAwaitingApproval: 'waiting',
    };

    expect(effectiveCi(item, null).awaiting).toBe(false);
  });

  test('is awaiting when the server says the run waits', () => {
    expect(
      effectiveCi({ ci: 'failure', runAwaitingApproval: 'waiting' }, null)
        .awaiting,
    ).toBe(true);
    expect(
      effectiveCi({ ci: 'failure', runAwaitingApproval: 'unknown' }, null)
        .awaiting,
    ).toBe(false);
  });
});

describe('effectiveCi with a fold', () => {
  test('the fold says passed over a snapshot that says running', () => {
    const got = effectiveCi({ ci: 'pending' }, fold('success'));

    expect(got.status).toBe('success');
    expect(got.live).toBe(true);
    expect(got.failing).toBe(false);
    expect(got.queuedOnly).toBe(false);
  });

  test('a held run beside a failed job still fails, not awaiting', () => {
    const f = fold('failure', {
      awaiting: true,
      counts: { ...jobs, failed: 1, held: 1 },
    });

    expect(effectiveCi({ ci: 'pending' }, f)).toMatchObject({
      status: 'failure',
      awaiting: false,
      failing: true,
    });
  });

  test('a held run alone is awaiting approval, not failing', () => {
    const f = fold('failure', { awaiting: true });

    expect(effectiveCi({ ci: 'pending' }, f)).toMatchObject({
      awaiting: true,
      failing: false,
    });
  });

  test('queuedOnly says what the pill says, whatever waits beside', () => {
    const beside = fold('pending', {
      reportsQueued: true,
      counts: { ...jobs, waiting: 2, held: 1, unreported: 1 },
    });
    const awaiting = fold('failure', {
      awaiting: true,
      reportsQueued: true,
      counts: { ...jobs, waiting: 1, held: 1 },
    });

    expect(effectiveCi({ ci: 'pending' }, beside).queuedOnly).toBe(true);
    expect(effectiveCi({ ci: 'pending' }, awaiting).queuedOnly).toBe(false);
  });

  test('counts and the queued word come from the fold', () => {
    const f = fold('pending', { reportsQueued: true });

    const got = effectiveCi({ ci: 'success', queuedOnly: false }, f);

    expect(got.counts).toBe(f.counts);
    expect(got.reportsQueued).toBe(true);
  });
});

describe('standingFold', () => {
  const item = { ci: 'success', checks: { passed: 1 } };

  test('the dialog beats the watched row, which beats nothing', () => {
    const open = fold('failure');
    const watched = fold('pending');

    expect(standingFold(item, open, watched)).toBe(open);
    expect(standingFold(item, null, watched)).toBe(watched);
    expect(standingFold(item, null, undefined)).toBeNull();
  });

  test('a fold kept over another snapshot gives way to the newer one', () => {
    const kept = fold('pending', { snapshot: 'pending|null' });
    const current = fold('pending', { snapshot: snapshotOf(item) });

    expect(standingFold(item, null, kept)).toBeNull();
    expect(standingFold(item, null, current)).toBe(current);
  });

  test('the dialog stands whatever snapshot it was opened over', () => {
    const open = fold('pending', { snapshot: 'old|null' });

    expect(standingFold(item, open, undefined)).toBe(open);
  });
});

describe('liveRunHoldsMerge (#8114)', () => {
  const running = fold('pending', { counts: { ...jobs, running: 1 } });
  const waiting = fold('pending', { counts: { ...jobs, waiting: 1 } });

  test('holds for a run the snapshot does not know of yet', () => {
    expect(liveRunHoldsMerge({ ci: 'success' }, running)).toBe(true);
    expect(liveRunHoldsMerge({ ci: 'none' }, waiting)).toBe(true);
  });

  test('leaves it to the server while its snapshot says running too', () => {
    expect(liveRunHoldsMerge({ ci: 'pending' }, running)).toBe(false);
  });

  // GitHub merges an unstable pull request while optional checks run (#8087).
  test('leaves an unstable pull request its Merge', () => {
    expect(
      liveRunHoldsMerge({ ci: 'success', mergeStatus: 'unstable' }, running),
    ).toBe(false);
  });

  test('takes only jobs that can still finish as a run', () => {
    const ungraded = fold('pending', { counts: { ...jobs, unknown: 1 } });

    expect(liveRunHoldsMerge({ ci: 'success' }, ungraded)).toBe(false);
    expect(liveRunHoldsMerge({ ci: 'success' }, fold('success'))).toBe(false);
    expect(liveRunHoldsMerge({ ci: 'success' }, null)).toBe(false);
  });
});
