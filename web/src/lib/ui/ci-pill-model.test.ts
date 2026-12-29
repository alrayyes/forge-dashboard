/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { ciFill, ciPillModel, isRechecking } from './ci-pill-model';

// One model for the pull request rows, the bots board, the issue pills and the
// Main branches page, so no board words or fills a pill differently.

const running = (counts: object, extra: object = {}) =>
  ciPillModel({
    cls: 'pending',
    glyph: 'running',
    word: 'Running',
    counts: { passed: 0, running: 0, waiting: 0, failed: 0, ...counts },
    ...extra,
  });

describe('ciFill', () => {
  // (ran + failed) / (ran + running + waiting + failed): a skipped check never
  // runs, and held, cancelled and unknown checks are not in it either.
  test('is the checks that finished over the checks that count', () => {
    expect(ciFill({ passed: 12, running: 2, waiting: 28, failed: 0 })).toEqual({
      done: 12,
      total: 42,
      fraction: 12 / 42,
    });
    expect(ciFill({ passed: 3, running: 1, waiting: 0, failed: 4 })?.done).toBe(
      7,
    );
  });

  test('leaves skipped checks out of both numbers (#7065)', () => {
    expect(
      ciFill({ passed: 4, skipped: 4, running: 2, waiting: 11, failed: 0 }),
    ).toEqual({ done: 0, total: 13, fraction: 0 });
    expect(
      ciFill({ passed: 4, skipped: 2, running: 2, waiting: 0, failed: 0 }),
    ).toEqual({ done: 2, total: 4, fraction: 0.5 });
  });

  test('is nothing at all with no checks, never NaN', () => {
    expect(ciFill({ passed: 0, running: 0, waiting: 0, failed: 0 })).toBe(
      undefined,
    );
    expect(ciFill(undefined)).toBe(undefined);
  });

  test('ignores a count that is not a whole number', () => {
    expect(
      ciFill({ passed: Number.NaN, running: 1, waiting: 0, failed: 0 }),
    ).toBe(undefined);
  });
});

describe('ciPillModel', () => {
  test('a running pill fills as checks finish and counts them', () => {
    const m = running({ passed: 12, running: 2, waiting: 30 });

    expect(m.word).toBe('Running');
    expect(m.fill).toBeCloseTo(12 / 44);
    expect(m.count).toBe('12/44');
    expect(m.detail).toBe('12 of 44 checks done');
    expect(m.name).toBe('Running. 12 of 44 checks done');
    expect(m.classes).toBe('ci-pill pending filled');
  });

  test('a running pill with no counts is the plain pill', () => {
    const m = ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
    });

    expect(m.fill).toBeUndefined();
    expect(m.count).toBe('');
    expect(m.classes).toBe('ci-pill pending');
    expect(m.name).toBe('Running');
  });

  test('zero checks gives no fill, no count and no NaN', () => {
    const m = running({});

    expect(m.fill).toBeUndefined();
    expect(m.count).toBe('');
    expect(m.detail).toBe('');
  });

  test('a pass fills whole and shows no count', () => {
    const m = ciPillModel({
      cls: 'success',
      glyph: 'success',
      word: 'Passed',
      counts: { passed: 44, running: 0, waiting: 0, failed: 0, skipped: 4 },
    });

    expect(m.fill).toBe(1);
    expect(m.count).toBe('');
    expect(m.detail).toBe('40 checks passed, 4 skipped');
    expect(m.classes).toBe('ci-pill success filled');
  });

  test('a finished failure does not count skipped checks as run', () => {
    const m = running(
      { passed: 40, skipped: 4, failed: 4 },
      { cls: 'failure', word: 'Failed' },
    );

    expect(m.detail).toBe('4 of 40 checks failed, 4 skipped');
  });

  test('a cancelled run does not count skipped checks as passed', () => {
    const m = running(
      { passed: 4, skipped: 3, cancelled: 9 },
      { cls: 'cancelled', word: 'Cancelled' },
    );

    expect(m.detail).toBe('1 passed, 3 skipped, 9 cancelled');
  });

  test('a single check is said in the singular', () => {
    const m = ciPillModel({
      cls: 'success',
      glyph: 'success',
      word: 'Passed',
      counts: { passed: 1, running: 0, waiting: 0, failed: 0 },
    });

    expect(m.detail).toBe('1 check passed');
  });

  test('a finished failure fills whole, says Failed and counts what failed', () => {
    const m = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: { passed: 40, running: 0, waiting: 0, failed: 4 },
    });

    expect(m.word).toBe('Failed');
    expect(m.glyph).toBe('failure');
    expect(m.fill).toBe(1);
    expect(m.count).toBe('');
    expect(m.detail).toBe('4 of 44 checks failed');
  });

  test('a failure with checks still going says Failing, draws the failing glyph and counts', () => {
    const m = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: { passed: 10, running: 3, waiting: 28, failed: 3 },
    });

    expect(m.word).toBe('Failing');
    expect(m.glyph).toBe('failing');
    expect(m.fill).toBeCloseTo(13 / 44);
    expect(m.count).toBe('13/44');
    expect(m.detail).toBe('13 of 44 checks done, 3 failed');
    expect(m.classes).toBe('ci-pill failure filled');
  });

  test('a check nobody can read is said, and a run with nothing going draws no count', () => {
    const m = running({ passed: 3, unknown: 1 });

    expect(m.count).toBe('');
    expect(m.detail).toBe('3 of 3 checks done, 1 unknown');
  });

  test('a forge that does not report queued says Running, never Queued', () => {
    expect(running({ waiting: 5 }).word).toBe('Running');
  });

  test('a forge that reports queued says Queued while nothing has started', () => {
    const m = running({ waiting: 5 }, { reportsQueued: true });

    expect(m.word).toBe('Queued');
    expect(m.glyph).toBe('queued');
    expect(m.classes).toBe('ci-pill pending queued filled');
    expect(m.fill).toBe(0);
    expect(m.count).toBe('0/5');
  });

  test('a run part way through with the rest queued is Queued, with a turning glyph (#9047)', () => {
    const m = running({ passed: 1, waiting: 4 }, { reportsQueued: true });

    expect(m.word).toBe('Queued');
    expect(m.glyph).toBe('queued_started');
    expect(m.classes).toBe('ci-pill pending queued filled');
    expect(m.count).toBe('1/5');
    expect(m.name).toBe('Queued. 1 of 5 checks done');
  });

  test('a run with a failed check stays Running between jobs', () => {
    const m = running({ failed: 1, waiting: 4 }, { reportsQueued: true });

    expect(m.word).toBe('Running');
    expect(m.classes).toBe('ci-pill pending filled');
    expect(m.count).toBe('1/5');
  });

  test('skipped checks alone have not started a run', () => {
    expect(
      running({ passed: 2, skipped: 2, waiting: 3 }, { reportsQueued: true })
        .word,
    ).toBe('Queued');
  });

  test('a queued forge says Running as soon as one check runs', () => {
    expect(
      running({ running: 1, waiting: 4 }, { reportsQueued: true }).word,
    ).toBe('Running');
  });

  test('an incomplete list draws no fill and no count, and says why', () => {
    const m = running(
      { passed: 1, running: 1, waiting: 2 },
      { incomplete: true },
    );

    expect(m.word).toBe('Running');
    expect(m.fill).toBeUndefined();
    expect(m.count).toBe('');
    expect(m.name).toBe('Running. The list of checks is not complete yet.');
  });

  test('an incomplete list still names its unknown, cancelled and held checks', () => {
    const m = running(
      { passed: 1, running: 1, waiting: 0, unknown: 2, cancelled: 1, held: 1 },
      { incomplete: true },
    );

    expect(m.name).toBe(
      'Running. The list of checks is not complete yet. 2 unknown, 1 cancelled, 1 held.',
    );
  });

  test('an incomplete failure with checks still going says Failing and draws the failing glyph', () => {
    const m = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: { passed: 1, running: 1, waiting: 1, failed: 1 },
      incomplete: true,
    });

    expect(m.word).toBe('Failing');
    expect(m.glyph).toBe('failing');
    expect(m.fill).toBeUndefined();
    expect(m.count).toBe('');
    expect(m.name).toBe('Failing. The list of checks is not complete yet.');
    const done = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: { passed: 1, running: 0, waiting: 0, failed: 1 },
      incomplete: true,
    });
    expect(done.word).toBe('Failed');
    expect(done.glyph).toBe('failure');
  });

  test('a fully skipped pass is Skipped and draws no fill', () => {
    const m = ciPillModel({
      cls: 'success',
      glyph: 'success',
      word: 'Passed',
      counts: { passed: 3, running: 0, waiting: 0, failed: 0, skipped: 3 },
    });

    expect(m.word).toBe('Skipped');
    expect(m.fill).toBeUndefined();
    expect(m.classes).toBe('ci-pill success all-skipped');
    expect(m.detail).toBe('3 checks skipped');
  });

  test('cancelled keeps its word, draws no fill and says how far it got', () => {
    const m = ciPillModel({
      cls: 'cancelled',
      glyph: 'cancelled',
      word: 'Cancelled',
      counts: { passed: 4, running: 0, waiting: 0, failed: 0, cancelled: 9 },
    });

    expect(m.word).toBe('Cancelled');
    expect(m.fill).toBeUndefined();
    expect(m.count).toBe('');
    expect(m.detail).toBe('4 passed, 9 cancelled');
  });

  test('an unknown pipeline keeps its word, draws no fill and names its unknown checks', () => {
    const m = ciPillModel({
      cls: 'unknown',
      glyph: 'unknown',
      word: 'unknown',
      counts: { passed: 1, running: 0, waiting: 0, failed: 0, unknown: 2 },
    });

    expect(m.word).toBe('unknown');
    expect(m.fill).toBeUndefined();
    expect(m.count).toBe('');
    expect(m.detail).toBe('2 unknown');
  });

  test('awaiting approval shows the short word and keeps the full phrase in its name', () => {
    const m = ciPillModel({
      cls: 'pending',
      glyph: 'awaiting_approval',
      word: 'Waiting for workflow approval',
      awaiting: true,
      counts: { passed: 1, running: 0, waiting: 2, failed: 0 },
    });

    expect(m.word).toBe('Approval');
    expect(m.fill).toBeUndefined();
    expect(m.count).toBe('');
    expect(m.classes).toBe('ci-pill pending awaiting');
    expect(m.name).toBe('Approval. Waiting for workflow approval');
  });

  test('an unknown pill keeps its word and says how many checks are unknown', () => {
    const m = ciPillModel({
      cls: 'unknown',
      glyph: 'unknown',
      word: 'Unknown',
      counts: { passed: 1, running: 0, waiting: 1, failed: 0, unknown: 2 },
    });

    expect(m.word).toBe('Unknown');
    expect(m.fill).toBeUndefined();
    expect(m.count).toBe('');
    expect(m.detail).toBe('2 unknown');
    const more = ciPillModel({
      cls: 'unknown',
      glyph: 'unknown',
      word: 'Unknown',
      counts: {
        passed: 1,
        running: 0,
        waiting: 0,
        failed: 0,
        unknown: 2,
        cancelled: 1,
        held: 1,
      },
    });
    expect(more.detail).toBe('2 unknown, 1 cancelled, 1 held');
  });

  test('a running pill keeps its cancelled and held counts in its hidden text', () => {
    const m = running({ passed: 2, running: 1, cancelled: 1, held: 1 });
    expect(m.detail).toBe('2 of 3 checks done, 1 cancelled, 1 held');
    expect(m.name).toBe('Running. 2 of 3 checks done, 1 cancelled, 1 held');
  });

  test('a failing pill keeps its cancelled and held counts too', () => {
    const m = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: {
        passed: 1,
        running: 1,
        waiting: 0,
        failed: 1,
        cancelled: 2,
        held: 1,
      },
    });
    expect(m.detail).toBe('2 of 3 checks done, 1 failed, 2 cancelled, 1 held');
  });

  test('a finished pass or failure says its cancelled and held counts as well', () => {
    expect(
      running({ passed: 3, cancelled: 1, held: 1 }, { cls: 'success' }).detail,
    ).toBe('3 checks passed, 1 cancelled, 1 held');
    expect(
      running({ passed: 1, failed: 1, held: 1 }, { cls: 'failure' }).detail,
    ).toBe('1 of 2 checks failed, 1 held');
  });

  test('a pill with no checks keeps its word and draws nothing more', () => {
    const m = ciPillModel({ cls: 'none', glyph: '', word: 'No checks' });

    expect(m.word).toBe('No checks');
    expect(m.fill).toBeUndefined();
    expect(m.name).toBe('No checks');
  });

  test('a badge that must not be segmented stays plain', () => {
    const m = ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
      segmented: false,
      counts: { passed: 1, running: 1, waiting: 0, failed: 0 },
    });

    expect(m.fill).toBeUndefined();
    expect(m.count).toBe('');
  });

  test('rechecking is a flag and a line in the name, never a word of the pill', () => {
    const m = running({ passed: 1, running: 1 }, { rechecking: true });

    expect(m.rechecking).toBe(true);
    expect(m.word).toBe('Running');
    expect(m.classes).toContain(' rechecking');
    expect(m.name).toBe(
      'Running. 1 of 2 checks done. The checks are being read again.',
    );
  });
});

// Which state wins when a pipeline is in two at once, and the states that have
// no counts to say.
describe('ciPillModel precedence', () => {
  const counts = {
    passed: 2,
    skipped: 2,
    running: 0,
    waiting: 0,
    failed: 0,
    cancelled: 1,
  };
  const pill = (extra: object) =>
    ciPillModel({ cls: 'success', glyph: 'success', word: 'Passed', ...extra });

  test('awaiting approval wins over cancelled and an incomplete list', () => {
    const m = pill({
      cls: 'cancelled',
      awaiting: true,
      incomplete: true,
      counts,
    });

    expect(m.name).toBe('Approval. Passed');
  });

  test('cancelled and unknown are not reworded by an incomplete list', () => {
    for (const cls of ['cancelled', 'unknown']) {
      const m = pill({ cls, incomplete: true, counts });

      expect(m.detail).not.toContain('not complete');
    }
  });

  test('an incomplete pass of skipped checks is not called Skipped', () => {
    const m = pill({ incomplete: true, counts });

    expect(m.word).toBe('Passed');
    expect(m.detail).toBe(
      'The list of checks is not complete yet. 1 cancelled.',
    );
  });

  test('cancelled with nothing to count is the word alone', () => {
    for (const extra of [
      {},
      { counts: { ...counts, cancelled: 0 } },
      { counts, segmented: false },
    ]) {
      const m = pill({ cls: 'cancelled', word: 'Cancelled', ...extra });

      expect(m.name).toBe('Cancelled');
    }
  });

  test('unknown and incomplete pills with no counts say only what they know', () => {
    expect(pill({ cls: 'unknown', word: 'Unknown' }).name).toBe('Unknown');
    expect(
      pill({ cls: 'failure', word: 'Failed', incomplete: true }).name,
    ).toBe('Failed. The list of checks is not complete yet.');
  });

  test('a status with no fill of its own stays plain though it has counts', () => {
    const m = pill({ cls: 'none', word: 'No checks', counts });

    expect(m.fill).toBeUndefined();
    expect(m.name).toBe('No checks');
  });
});

describe('isRechecking', () => {
  test('is true only for true', () => {
    expect(isRechecking({ rechecking: true })).toBe(true);
    expect(isRechecking({ rechecking: 'yes' })).toBe(false);
    expect(isRechecking({})).toBe(false);
  });
});

// The counts drawn by the pill (#6158): one glyph and number per state that has
// checks, and one label that says them in words.
describe('ciPillModel tally', () => {
  const tally = (counts: object, extra: object = {}) =>
    ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: { passed: 0, running: 0, waiting: 0, failed: 0, ...counts },
      ...extra,
    }).tally;

  test('lists failed, running, waiting, passed and skipped, in that order', () => {
    const t = tally({
      passed: 20,
      skipped: 5,
      running: 2,
      waiting: 3,
      failed: 1,
    });

    expect(t?.rows.map((r) => `${r.kind}|${r.glyph}|${r.n}`)).toEqual([
      'failed|failure|1',
      'running|running|2',
      'waiting|queued|3',
      'passed|success|15',
      'skipped|skipped|5',
    ]);
    expect(t?.label).toBe(
      'Checks: 1 failed, 2 running, 3 waiting, 15 passed, 5 skipped',
    );
  });

  test('leaves a zero count out', () => {
    expect(tally({ passed: 44 })?.label).toBe('Checks: 44 passed');
  });

  test('counts a check nothing reported as waiting', () => {
    expect(tally({ waiting: 3, unreported: 2 })?.label).toBe(
      'Checks: 3 waiting',
    );
  });

  test('has none without counts to show', () => {
    expect(tally({})).toBeUndefined();
    expect(tally({ cancelled: 2 })).toBeUndefined();
    expect(tally({ passed: 1 }, { segmented: false })).toBeUndefined();
    expect(tally({ passed: 1 }, { counts: undefined })).toBeUndefined();
  });
});
