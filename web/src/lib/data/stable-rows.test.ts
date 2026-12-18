/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { diffItems, itemKey } from './stable-rows';

type Row = {
  forge: string;
  repo: string;
  number: number;
  createdAt: string;
  updatedAt: string;
  title: string;
  ci?: string;
  labels?: string[];
  milestone?: string | null;
};

const row = (number: number, extra: Partial<Row> = {}): Row => ({
  forge: 'github',
  repo: 'a/b',
  number,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  title: `t${number}`,
  ...extra,
});

describe('diffItems changed', () => {
  test('names the one field that differs for a row', () => {
    const diff = diffItems(
      [row(1, { ci: 'pending' }), row(2)],
      [row(1, { ci: 'success' }), row(2)],
    );
    expect([...diff.changed]).toEqual([[itemKey(row(1)), ['ci']]]);
  });

  test('ignores a change to updatedAt alone', () => {
    const diff = diffItems(
      [row(1)],
      [row(1, { updatedAt: '2026-02-02T00:00:00Z' })],
    );
    expect(diff.changed.size).toBe(0);
  });

  test('lists every differing field of one row, but not updatedAt', () => {
    const diff = diffItems(
      [row(1, { labels: ['a'], milestone: null })],
      [
        row(1, {
          labels: ['a', 'b'],
          milestone: 'v2',
          updatedAt: '2026-02-02T00:00:00Z',
        }),
      ],
    );
    expect(diff.changed.get(itemKey(row(1)))?.sort()).toEqual([
      'labels',
      'milestone',
    ]);
  });

  test('names a field that appears or disappears', () => {
    const diff = diffItems([row(1)], [row(1, { ci: 'success' })]);
    expect(diff.changed.get(itemKey(row(1)))).toEqual(['ci']);
  });
});
