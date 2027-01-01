import { describe, expect, test } from 'bun:test';
import {
  closeQuestion,
  doneSentence,
  refusedSentence,
} from './milestone-actions';
import { type ListedMilestone, withKept } from './milestones-view';

const m = (number: number, over: Partial<ListedMilestone> = {}) =>
  ({
    forge: 'github',
    repo: 'demo-org/gadget-api',
    number,
    title: `m${number}`,
    state: 'open',
    openCount: 0,
    closedCount: 0,
    ...over,
  }) as ListedMilestone;
const numbers = (rows: ListedMilestone[]) => rows.map((r) => r.number);

describe('closeQuestion', () => {
  test('says how many issues are still open', () => {
    expect(closeQuestion(3)).toBe(
      "3 issues are still open. Closing doesn't close them.",
    );
    expect(closeQuestion(1)).toBe(
      "1 issue is still open. Closing doesn't close it.",
    );
    expect(closeQuestion(0)).toBe('No issues are still open.');
  });
});

describe('sentences about what was done', () => {
  const one = m(1, { title: 'v2.1 release' });

  test('name the milestone and its repository', () => {
    expect(doneSentence(one, 'close')).toBe(
      'Closed “v2.1 release” in demo-org/gadget-api.',
    );
    expect(doneSentence(one, 'reopen')).toBe(
      'Reopened “v2.1 release” in demo-org/gadget-api.',
    );
  });

  test('say why a forge refused', () => {
    expect(refusedSentence(one, 'reopen', 'No permission.')).toBe(
      "Couldn't reopen “v2.1 release” in demo-org/gadget-api: No permission.",
    );
  });
});

describe('withKept', () => {
  test('puts a row the read left out back where it was', () => {
    const kept = [{ row: m(2, { state: 'closed' }), at: 1 }];
    expect(numbers(withKept([m(1), m(3)], kept))).toEqual([1, 2, 3]);
  });

  test("keeps its place when the read moved it, with the read's figures", () => {
    const kept = [{ row: m(2, { state: 'closed' }), at: 1 }];
    const rows = withKept(
      [m(1), m(3), m(2, { state: 'closed', closedCount: 7 })],
      kept,
    );
    expect(numbers(rows)).toEqual([1, 2, 3]);
    expect(rows[1].closedCount).toBe(7);
  });

  test('keeps several rows in their places', () => {
    const kept = [
      { row: m(3), at: 2 },
      { row: m(1), at: 0 },
    ];
    expect(numbers(withKept([m(2), m(4)], kept))).toEqual([1, 2, 3, 4]);
  });

  test('puts a row past the end last', () => {
    expect(numbers(withKept([], [{ row: m(5), at: 3 }]))).toEqual([5]);
  });
});
