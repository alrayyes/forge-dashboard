import { describe, expect, test } from 'bun:test';
import { planMotion, type Rect } from './row-motion';

const rect = (top: number): Rect => ({ top, left: 0, width: 600, height: 48 });
const rows = (...tops: [string, number][]) =>
  new Map(tops.map(([k, t]) => [k, rect(t)]));
const none = new Set<string>();
const screen = { height: 800 };

function plan(over: Partial<Parameters<typeof planMotion>[0]> = {}) {
  return planMotion({
    added: none,
    removed: none,
    before: rows(['a', 0], ['b', 50]),
    after: rows(['a', 0], ['b', 50]),
    reduced: false,
    viewport: screen,
    ...over,
  });
}

describe('which rows move', () => {
  test('an added row enters, and the rows below it glide down', () => {
    const p = plan({
      added: new Set(['n']),
      after: rows(['n', 0], ['a', 50], ['b', 100]),
    });
    expect(p.enter).toEqual(['n']);
    expect(p.move).toEqual([
      { key: 'a', dy: -50 },
      { key: 'b', dy: -50 },
    ]);
    expect(p.leave).toEqual([]);
  });

  test('a removed row leaves, and the rows below it glide up', () => {
    const p = plan({
      removed: new Set(['a']),
      before: rows(['a', 0], ['b', 50]),
      after: rows(['b', 0]),
    });
    expect(p.leave).toEqual(['a']);
    expect(p.move).toEqual([{ key: 'b', dy: 50 }]);
  });

  test('a reorder moves the rows that changed place', () => {
    const p = plan({ after: rows(['b', 0], ['a', 50]) });
    expect(p.move).toEqual([
      { key: 'b', dy: 50 },
      { key: 'a', dy: -50 },
    ]);
  });

  test('a row that stays put is left alone', () => {
    expect(plan()).toEqual({ enter: [], leave: [], move: [] });
  });

  test('an added row that is not on screen has nothing to enter', () => {
    const p = plan({ added: new Set(['n']), after: rows(['n', 5000]) });
    expect(p.enter).toEqual([]);
  });

  test('a row far off screen both before and after is not animated', () => {
    const p = plan({
      before: rows(['a', 4000]),
      after: rows(['a', 4050]),
    });
    expect(p.move).toEqual([]);
  });
});

describe('when nothing moves', () => {
  const six = (prefix: string) =>
    new Set(['1', '2', '3', '4', '5', '6'].map((n) => prefix + n));

  test('5 rows added still play', () => {
    const added = new Set(['1', '2', '3', '4', '5']);
    const after = rows(
      ...[...added].map((k, i) => [k, i * 50] as [string, number]),
    );
    expect(plan({ added, after }).enter).toHaveLength(5);
  });

  test('6 rows added play nothing', () => {
    const added = six('n');
    const after = rows(
      ...[...added].map((k, i) => [k, i * 50] as [string, number]),
    );
    expect(plan({ added, after })).toEqual({ enter: [], leave: [], move: [] });
  });

  test('added and removed count together against the cap', () => {
    const p = plan({
      added: new Set(['x', 'y', 'z']),
      removed: new Set(['p', 'q', 'r']),
      before: rows(['p', 0], ['q', 50], ['r', 100], ['b', 150]),
      after: rows(['x', 0], ['y', 50], ['z', 100], ['b', 150]),
    });
    expect(p).toEqual({ enter: [], leave: [], move: [] });
  });

  test('reduced motion plays nothing', () => {
    const p = plan({
      reduced: true,
      added: new Set(['n']),
      after: rows(['n', 0], ['a', 50], ['b', 100]),
    });
    expect(p).toEqual({ enter: [], leave: [], move: [] });
  });

  test('a list with no rows before it is a first draw', () => {
    const p = plan({
      added: new Set(['a', 'b']),
      before: new Map(),
    });
    expect(p).toEqual({ enter: [], leave: [], move: [] });
  });
});
