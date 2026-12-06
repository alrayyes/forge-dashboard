/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { checkSegments } from './check-counts';

describe('checkSegments', () => {
  test('draws passed, running, waiting, failed in that order', () => {
    expect(
      checkSegments({ passed: 5, running: 2, waiting: 3, failed: 1 }),
    ).toEqual([
      { kind: 'passed', n: 5 },
      { kind: 'running', n: 2 },
      { kind: 'waiting', n: 3 },
      { kind: 'failed', n: 1 },
    ]);
  });

  test('never draws a zero', () => {
    expect(
      checkSegments({ passed: 0, running: 1, waiting: 8, failed: 0 }),
    ).toEqual([
      { kind: 'running', n: 1 },
      { kind: 'waiting', n: 8 },
    ]);
  });

  test('draws nothing without counts or with all zeros', () => {
    expect(checkSegments(undefined)).toEqual([]);
    expect(
      checkSegments({ passed: 0, running: 0, waiting: 0, failed: 0 }),
    ).toEqual([]);
  });
});

describe('checkSegments with skipped', () => {
  test('does not count a skipped check twice', () => {
    expect(
      checkSegments({
        passed: 30,
        skipped: 12,
        running: 1,
        waiting: 0,
        failed: 0,
      }),
    ).toEqual([
      { kind: 'passed', n: 18 },
      { kind: 'skipped', n: 12 },
      { kind: 'running', n: 1 },
    ]);
  });

  test('draws skipped beside the passed ones that were not skipped', () => {
    expect(
      checkSegments({
        passed: 8,
        skipped: 2,
        running: 1,
        waiting: 0,
        failed: 0,
      }),
    ).toEqual([
      { kind: 'passed', n: 6 },
      { kind: 'skipped', n: 2 },
      { kind: 'running', n: 1 },
    ]);
  });

  test('drops the passed segment when every pass was skipped', () => {
    expect(
      checkSegments({
        passed: 3,
        skipped: 3,
        running: 0,
        waiting: 0,
        failed: 1,
      }),
    ).toEqual([
      { kind: 'skipped', n: 3 },
      { kind: 'failed', n: 1 },
    ]);
  });

  test('draws no skipped segment for none, or an older answer without it', () => {
    const base = { passed: 5, running: 0, waiting: 0, failed: 0 };

    expect(checkSegments({ ...base, skipped: 0 })).toEqual([
      { kind: 'passed', n: 5 },
    ]);
    expect(checkSegments(base)).toEqual([{ kind: 'passed', n: 5 }]);
  });
});

describe('skipped held to passed', () => {
  test('reads a fractional skipped as none', () => {
    expect(
      checkSegments({
        passed: 5,
        skipped: 1.5,
        running: 0,
        waiting: 0,
        failed: 0,
      }),
    ).toEqual([{ kind: 'passed', n: 5 }]);
  });

  test('reads a negative skipped as none', () => {
    expect(
      checkSegments({
        passed: 5,
        skipped: -2,
        running: 0,
        waiting: 0,
        failed: 0,
      }),
    ).toEqual([{ kind: 'passed', n: 5 }]);
  });

  test('never draws more skipped than passed', () => {
    expect(
      checkSegments({
        passed: 2,
        skipped: 5,
        running: 0,
        waiting: 0,
        failed: 1,
      }),
    ).toEqual([
      { kind: 'skipped', n: 2 },
      { kind: 'failed', n: 1 },
    ]);
  });

  test('draws no skipped when nothing passed', () => {
    expect(
      checkSegments({
        passed: 0,
        skipped: 4,
        running: 1,
        waiting: 0,
        failed: 0,
      }),
    ).toEqual([{ kind: 'running', n: 1 }]);
  });
});

describe('checkSegments with unknown, cancelled and held', () => {
  test('draws each after failed, so every check is in a segment', () => {
    expect(
      checkSegments({
        passed: 4,
        running: 1,
        waiting: 1,
        failed: 1,
        unknown: 2,
        cancelled: 3,
        held: 1,
      }),
    ).toEqual([
      { kind: 'passed', n: 4 },
      { kind: 'running', n: 1 },
      { kind: 'waiting', n: 1 },
      { kind: 'failed', n: 1 },
      { kind: 'unknown', n: 2 },
      { kind: 'cancelled', n: 3 },
      { kind: 'held', n: 1 },
    ]);
  });

  test('draws the jobs that never started after waiting, in words', () => {
    const segments = checkSegments({
      passed: 1,
      running: 0,
      waiting: 1,
      failed: 1,
      notStarted: 2,
    });

    expect(segments).toEqual([
      { kind: 'passed', n: 1 },
      { kind: 'waiting', n: 1 },
      { kind: 'notStarted', n: 2 },
      { kind: 'failed', n: 1 },
    ]);
  });

  test('reads an older answer without them as none', () => {
    expect(
      checkSegments({ passed: 1, running: 0, waiting: 0, failed: 0 }),
    ).toEqual([{ kind: 'passed', n: 1 }]);
  });
});
