import { expect, test } from 'bun:test';
import { createMotion, type Shown } from './chart-motion';
import { bucketAges, countByCi, rankByRepo } from './insights';
import {
  ageMotionInput,
  ciMotionInput,
  rankKey,
  rankMotionInput,
} from './insights-motion';

const pull = (repo: string, extra: object = {}) =>
  ({
    forge: 'foundry',
    repo,
    ci: 'success',
    createdAt: new Date().toISOString(),
    ...extra,
  }) as never;

const empty = { bars: {}, texts: {} };

test('CI status has a share of the bar and a count for each state', () => {
  const items = [pull('a'), pull('a'), pull('a'), pull('a', { ci: 'failure' })];
  const input = ciMotionInput(countByCi(items), items.length);
  expect(input.bars.success).toBe(75);
  expect(input.texts.success).toBe('3');
  expect(input.bars.failure).toBe(25);
  expect(input.texts.failure).toBe('1');
});

test('an age chart sizes its bars against the fullest range', () => {
  const old = new Date(Date.now() - 100 * 86_400_000).toISOString();
  const items = [pull('a'), pull('a'), pull('a', { createdAt: old })];
  const input = ageMotionInput(bucketAges(items));
  expect(input.bars.lt1).toBe(100);
  expect(input.texts.lt1).toBe('2');
  expect(Object.values(input.bars)).toContain(50);
});

test('Busiest repos is keyed by forge and name', () => {
  const ranking = rankByRepo([pull('a'), pull('a'), pull('b')]);
  const input = rankMotionInput(ranking);
  expect(input.bars[rankKey({ forge: 'foundry', repo: 'a' })]).toBe(100);
  expect(input.bars[rankKey({ forge: 'foundry', repo: 'b' })]).toBe(50);
  expect(input.texts[rankKey({ forge: 'foundry', repo: 'b' })]).toBe('1');
});

test('with nothing open no chart has anything to draw', () => {
  expect(ciMotionInput(countByCi([]), 0)).toEqual(empty);
  expect(ageMotionInput(bucketAges([]))).toEqual(empty);
  expect(rankMotionInput(rankByRepo([]))).toEqual(empty);
});

test('the empty state is not the first draw: the real numbers count up', () => {
  let shown: Shown = empty;
  let now = 0;
  let next: (() => void) | undefined;
  const motion = createMotion(
    (value) => {
      shown = value;
    },
    {
      now: () => now,
      frame: (run) => {
        next = run;
        return () => {};
      },
    },
    () => false,
  );
  motion.draw('all', ciMotionInput(countByCi([]), 0));
  motion.draw('all', ciMotionInput(countByCi([pull('a')]), 1));
  expect(shown.texts.success).toBe('0');
  now = 450;
  next?.();
  expect(shown.texts.success).toBe('1');
});
