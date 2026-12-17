import { describe, expect, test } from 'bun:test';
import { milestoneProgress } from './milestone-counts';

describe('milestoneProgress', () => {
  test('part closed fills to its share and counts beside the pill', () => {
    expect(milestoneProgress({ openCount: 5, closedCount: 3 })).toEqual({
      total: 8,
      done: 3,
      started: true,
      filled: true,
      fill: '37.5%',
      count: '3/8',
      closed: '3 of 8 issues closed',
    });
  });

  test('none closed is started but not filled, and counts 0/N', () => {
    const p = milestoneProgress({ openCount: 4, closedCount: 0 });
    expect(p.filled).toBe(false);
    expect(p.fill).toBeUndefined();
    expect(p.count).toBe('0/4');
  });

  test('all closed fills fully and shows no count', () => {
    const p = milestoneProgress({ openCount: 0, closedCount: 1 });
    expect(p.fill).toBe('100%');
    expect(p.count).toBe('');
    expect(p.closed).toBe('1 of 1 issue closed');
  });

  test('no issues, or no counts, has nothing to say', () => {
    for (const c of [{ openCount: 0, closedCount: 0 }, {}]) {
      const p = milestoneProgress(c);
      expect(p.started).toBe(false);
      expect(p.closed).toBe('');
      expect(p.count).toBe('');
    }
  });
});
