/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { ciPillModel, isRechecking } from './ci-pill-model';

const counts = { passed: 8, running: 1, waiting: 2, failed: 3 };

// One model for the pull request rows, the bots board, the issue pills and the
// Main branches page, so the three never word or class a pill differently.
describe('ciPillModel', () => {
  // While the server says the forge hasn't listed every check, the counts are
  // some of them, so the pill says it is counting. The counts stay, so they
  // never shrink when the rest arrive, and the name carries the words.
  test('an incomplete check list says Counting checks and keeps the counts', () => {
    const m = ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
      counts: { passed: 1, running: 1, waiting: 2, failed: 0 },
      incomplete: true,
    });

    expect(m.word).toBe('Counting checks…');
    // The class a phone's stylesheet keeps the words on.
    expect(m.classes).toContain(' counting');
    expect(m.segments.map((s) => s.n)).toEqual([1, 1, 2]);
    expect(m.name).toBe(
      'Counting checks… 1 1 2: 1 passed, 1 running, 2 waiting. The list of checks is not complete yet.',
    );
  });

  test('an incomplete check list with no counts yet still says it', () => {
    const m = ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
      incomplete: true,
    });

    expect(m.word).toBe('Counting checks…');
    expect(m.name).toBe(
      'Counting checks… The list of checks is not complete yet.',
    );
  });

  test('a complete check list keeps the state word', () => {
    const m = ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
      counts: { passed: 1, running: 1, waiting: 2, failed: 0 },
      incomplete: false,
    });

    expect(m.word).toBe('Running');
    expect(m.classes).not.toContain('counting');
  });

  test('a segmented pill leads with its word and carries the counts', () => {
    const m = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts,
    });

    expect(m.classes).toBe('ci-pill failure segmented');
    expect(m.segments.map((s) => s.kind)).toEqual([
      'passed',
      'running',
      'waiting',
      'failed',
    ]);
    expect(m.name).toBe(
      'Failed 8 1 2 3: 8 passed, 1 running, 2 waiting, 3 failed, still running',
    );
  });

  // A failed pill whose pipeline has not finished can still change, so it says
  // so: a marker beside the word, and the same in the spoken name.
  test('a failed pill with checks still going is marked live', () => {
    const running = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: { passed: 0, running: 1, waiting: 0, failed: 1 },
    });
    const queued = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: { passed: 0, running: 0, waiting: 2, failed: 1 },
    });

    expect(running.live).toBe(true);
    expect(queued.live).toBe(true);
    expect(running.name).toBe('Failed 1 1: 1 running, 1 failed, still running');
  });

  test('a failed pill with nothing left to run is not live', () => {
    const m = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: { passed: 4, running: 0, waiting: 0, failed: 1 },
    });

    expect(m.live).toBe(false);
    expect(m.name).toBe('Failed 4 1: 4 passed, 1 failed');
  });

  test('only a failed pill is marked live', () => {
    const m = ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
      counts: { passed: 1, running: 1, waiting: 0, failed: 0 },
    });

    expect(m.live).toBe(false);
  });

  test('a failed pill with no counts is not live', () => {
    const m = ciPillModel({ cls: 'failure', glyph: 'failure', word: 'Failed' });

    expect(m.live).toBe(false);
  });

  test('keeps waiting as the spoken word for queued checks', () => {
    const m = ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
      counts: { passed: 0, running: 1, waiting: 8, failed: 0 },
    });

    expect(m.name).toContain('8 waiting');
  });

  test('a plain pill has no segments and its own word as the name', () => {
    const m = ciPillModel({ cls: 'success', glyph: 'success', word: 'Passed' });

    expect(m.classes).toBe('ci-pill success');
    expect(m.segments).toEqual([]);
    expect(m.name).toBe('Passed');
  });

  test('a pass that was only skipped checks is marked all-skipped', () => {
    const m = ciPillModel({
      cls: 'success',
      glyph: 'success',
      word: 'Passed',
      counts: { passed: 3, skipped: 3, running: 0, waiting: 0, failed: 0 },
    });

    expect(m.word).toBe('Skipped');
    expect(m.classes).toBe('ci-pill success all-skipped segmented');
  });

  test('a pass with checks that ran is not all-skipped', () => {
    const m = ciPillModel({
      cls: 'success',
      glyph: 'success',
      word: 'Passed',
      counts: { passed: 8, skipped: 2, running: 0, waiting: 0, failed: 0 },
    });

    expect(m.classes).toBe('ci-pill success segmented');
  });

  test('a held pill adds the awaiting class and ignores counts', () => {
    const m = ciPillModel({
      cls: 'failure',
      glyph: 'awaiting_approval',
      word: 'Waiting for workflow approval',
      awaiting: true,
      counts,
    });

    expect(m.classes).toBe('ci-pill failure awaiting');
    expect(m.segments).toEqual([]);
  });

  test('an all-skipped pass says Skipped', () => {
    const m = ciPillModel({
      cls: 'success',
      glyph: 'success',
      word: 'Passed',
      counts: { passed: 2, skipped: 2, running: 0, waiting: 0, failed: 0 },
    });

    expect(m.word).toBe('Skipped');
    expect(m.name).toBe('Skipped 2: 2 skipped');
  });

  test('a cancelled pill carries the passed and cancelled counts (#3395)', () => {
    const m = ciPillModel({
      cls: 'cancelled',
      glyph: 'cancelled',
      word: 'Cancelled',
      counts: { passed: 4, running: 0, waiting: 0, failed: 0, cancelled: 9 },
    });

    // The same segmented parts a failed or passed pill draws (#4323).
    expect(m.segments).toEqual([
      { kind: 'passed', n: 4 },
      { kind: 'cancelled', n: 9 },
    ]);
    expect(m.classes).toBe('ci-pill cancelled segmented');
    expect(m.cancelled).toEqual({ passed: 4, cancelled: 9 });
    expect(m.name).toBe(
      'Cancelled 4 9: 4 passed, 9 cancelled out of 13 checks.',
    );
  });

  test('a cancelled pill with nothing passed leaves "0 passed" out', () => {
    const m = ciPillModel({
      cls: 'cancelled',
      glyph: 'cancelled',
      word: 'Cancelled',
      counts: { passed: 0, running: 0, waiting: 0, failed: 0, cancelled: 13 },
    });

    expect(m.name).toBe('Cancelled 13: 13 cancelled out of 13 checks.');
    expect(m.segments).toEqual([{ kind: 'cancelled', n: 13 }]);
  });

  test('a single cancelled check reads "1 check", not "1 checks"', () => {
    const m = ciPillModel({
      cls: 'cancelled',
      glyph: 'cancelled',
      word: 'Cancelled',
      counts: { passed: 0, running: 0, waiting: 0, failed: 0, cancelled: 1 },
    });

    expect(m.name).toBe('Cancelled 1: 1 cancelled out of 1 check.');
  });

  // The counts add up to the checks the dialog lists, whatever else the run
  // held beside the cancelled ones (#4064).
  test('a cancelled pill draws the jobs a failed run left not started', () => {
    const m = ciPillModel({
      cls: 'cancelled',
      glyph: 'cancelled',
      word: 'Cancelled',
      counts: {
        passed: 1,
        running: 0,
        waiting: 0,
        failed: 0,
        cancelled: 1,
        notStarted: 2,
      },
    });

    expect(m.segments).toEqual([
      { kind: 'passed', n: 1 },
      { kind: 'notStarted', n: 2 },
      { kind: 'cancelled', n: 1 },
    ]);
    expect(m.name).toBe(
      'Cancelled 1 2 1: 1 passed, 2 not started, 1 cancelled out of 4 checks.',
    );
  });

  test('a cancelled pill draws skipped checks apart, each counted once', () => {
    const m = ciPillModel({
      cls: 'cancelled',
      glyph: 'cancelled',
      word: 'Cancelled',
      counts: {
        passed: 8,
        skipped: 2,
        running: 0,
        waiting: 0,
        failed: 0,
        cancelled: 3,
      },
    });

    expect(m.segments).toEqual([
      { kind: 'passed', n: 6 },
      { kind: 'skipped', n: 2 },
      { kind: 'cancelled', n: 3 },
    ]);
    expect(m.name).toBe(
      'Cancelled 6 2 3: 6 passed, 2 skipped, 3 cancelled out of 11 checks.',
    );
  });

  test('a cancelled pill without counts stays the plain word', () => {
    const m = ciPillModel({
      cls: 'cancelled',
      glyph: 'cancelled',
      word: 'Cancelled',
    });

    expect(m.cancelled).toBeUndefined();
    expect(m.segments).toEqual([]);
    expect(m.classes).toBe('ci-pill cancelled');
    expect(m.name).toBe('Cancelled');
  });

  test('segmented false keeps the plain pill whatever the counts', () => {
    const m = ciPillModel({
      cls: 'cancelled',
      glyph: 'cancelled',
      word: 'Cancelled',
      counts,
      segmented: false,
    });

    expect(m.segments).toEqual([]);
  });
});

describe('tips on the model (#4422)', () => {
  test('each tip is built from its segment, in order, and matches its n', () => {
    const m = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts: { passed: 7, running: 1, waiting: 0, failed: 3 },
    });

    expect(m.tips).toEqual([
      '7 checks passed',
      '1 check running',
      '3 checks failed',
    ]);
  });

  test('a waiting count gets its own tip, worded as the check says', () => {
    const m = ciPillModel({
      cls: 'running',
      glyph: 'running',
      word: 'Running',
      counts: { passed: 5, running: 2, waiting: 3, failed: 0 },
    });

    expect(m.tips).toEqual([
      '5 checks passed',
      '2 checks running',
      '3 checks waiting',
    ]);
  });

  test('a Cancelled pill has its passed and cancelled tips', () => {
    const m = ciPillModel({
      cls: 'cancelled',
      glyph: 'cancelled',
      word: 'Cancelled',
      counts: { passed: 4, running: 0, waiting: 0, failed: 0, cancelled: 9 },
    });

    expect(m.tips).toEqual(['4 checks passed', '9 checks cancelled']);
  });
});

describe('an unknown check in the pill', () => {
  const model = ciPillModel({
    cls: 'pending',
    glyph: 'running',
    word: 'Running',
    counts: { passed: 2, running: 0, waiting: 0, failed: 0, unknown: 1 },
    segmented: true,
  });

  test('is a segment and is said in words', () => {
    expect(model.segments).toEqual([
      { kind: 'passed', n: 2 },
      { kind: 'unknown', n: 1 },
    ]);
    expect(model.name).toBe('Running 2 1: 2 passed, 1 unknown');
  });
});

describe('a branch whose only odd job is unknown (#4063)', () => {
  test('the pill words it Unknown and counts the job, never as running', () => {
    const m = ciPillModel({
      cls: 'unknown',
      glyph: 'unknown',
      word: 'Unknown',
      counts: { passed: 3, running: 0, waiting: 0, failed: 0, unknown: 1 },
      segmented: true,
    });

    expect(m.classes).toBe('ci-pill unknown segmented');
    expect(m.live).toBe(false);
    expect(m.name).toBe('Unknown 3 1: 3 passed, 1 unknown');
  });

  // The server's `rechecking` says the counts were read before a finished
  // check moved them. Absent is not false: nothing is claimed about the
  // checks either way, so the pill is drawn as it always was.
  test('rechecking keeps the word and counts and adds a cue and a spoken line', () => {
    const plain = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts,
    });
    const m = ciPillModel({
      cls: 'failure',
      glyph: 'failure',
      word: 'Failed',
      counts,
      rechecking: true,
    });

    expect(m.word).toBe(plain.word);
    expect(m.segments).toEqual(plain.segments);
    expect(m.classes).toBe(`${plain.classes} rechecking`);
    expect(m.rechecking).toBe(true);
    expect(m.name).toBe(
      `Rechecking ${plain.name}. The checks are being read again.`,
    );
  });

  test('no rechecking leaves the model as it was', () => {
    const base = { cls: 'success', glyph: 'success', word: 'Passed' };

    for (const rechecking of [undefined, false]) {
      const m = ciPillModel({ ...base, rechecking });
      expect(m).toEqual(ciPillModel(base));
      expect(m.rechecking).toBe(false);
    }
  });

  test('a counting pill that is also rechecking says both', () => {
    const m = ciPillModel({
      cls: 'pending',
      glyph: 'running',
      word: 'Running',
      incomplete: true,
      rechecking: true,
    });

    expect(m.word).toBe('Counting checks…');
    expect(m.name).toContain('The list of checks is not complete yet.');
    expect(m.name.endsWith('The checks are being read again.')).toBe(true);
  });
});

// The one place the flag is read: true is rechecking, anything else, a missing
// field included, says nothing.
describe('isRechecking', () => {
  test('only true is rechecking', () => {
    expect(isRechecking({ rechecking: true })).toBe(true);
    for (const rechecking of [false, undefined, null, 'true', 1, {}, []]) {
      expect(isRechecking({ rechecking })).toBe(false);
    }
    expect(isRechecking({})).toBe(false);
  });
});
