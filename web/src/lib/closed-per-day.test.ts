/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { axisTop, closedPerDay, dayLabel, perDayHint } from './closed-per-day';
import type { Schema } from './data/api.js';
import { timeToClose } from './time-to-close';

// What the Closed per day card works out from the closed issues the API gives
// (#7421): a count for each whole calendar day, and the typical day.

type Closed = Schema<'ClosedIssue'>;

const NOW = Date.parse('2026-12-15T12:00:00Z');

function closedAt(iso: string, overrides: Partial<Closed> = {}): Closed {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 1,
    title: 'An issue',
    url: 'https://example.test/1',
    author: 'someone',
    authorAvatarUrl: '',
    labels: [],
    createdAt: '2026-01-01T00:00:00Z',
    closedAt: iso,
    closeReason: 'completed',
    ...overrides,
  };
}

const take = (items: Closed[], days = 7, zone = 'UTC', now = NOW) =>
  closedPerDay(items, days, now, zone);

describe('days', () => {
  test('are one slot per whole day, oldest first, today last', () => {
    const { days } = take([]);
    expect(days.map((d) => d.key)).toEqual([
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
    ]);
  });

  test('a day with no closes keeps its slot with a count of 0', () => {
    const { days } = take([closedAt('2026-12-15T01:00:00Z')]);
    expect(days.map((d) => d.count)).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });

  test('counts several closes on one day', () => {
    const { days, total, maxCount } = take([
      closedAt('2026-12-10T01:00:00Z'),
      closedAt('2026-12-10T23:59:59Z'),
      closedAt('2026-12-11T00:00:00Z'),
    ]);
    expect(days[1].count).toBe(2);
    expect(days[2].count).toBe(1);
    expect(total).toBe(3);
    expect(maxCount).toBe(2);
  });

  test('leaves out not planned and counts an unknown reason', () => {
    const { total, reasonUnknown } = take([
      closedAt('2026-12-15T01:00:00Z', { closeReason: 'not_planned' }),
      closedAt('2026-12-15T01:00:00Z', { closeReason: 'unknown' }),
    ]);
    expect(total).toBe(1);
    expect(reasonUnknown).toBe(true);
  });

  test('leaves out what closed before the window', () => {
    expect(take([closedAt('2026-12-08T23:59:59Z')]).total).toBe(0);
  });
});

describe('time zone', () => {
  test('a close belongs to the day it fell on for the viewer', () => {
    // 23:30 UTC on the 14th is already the 15th in Amsterdam (UTC+1).
    const item = closedAt('2026-12-14T23:30:00Z');
    expect(take([item], 7, 'UTC').days[5].count).toBe(1);
    expect(take([item], 7, 'Europe/Amsterdam').days[6].count).toBe(1);
  });

  test("today is the viewer's today, set by the clock", () => {
    // 23:30 UTC on the 15th is the 16th in Amsterdam.
    const now = Date.parse('2026-12-15T23:30:00Z');
    const { days } = take([], 3, 'Europe/Amsterdam', now);
    expect(days.map((d) => d.key)).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
    ]);
  });

  test('a day with a clock change is still one slot', () => {
    // Europe/Amsterdam moved its clocks on 2026-03-29.
    const now = Date.parse('2026-03-30T10:00:00Z');
    const { days } = take([], 3, 'Europe/Amsterdam', now);
    expect(days.map((d) => d.key)).toEqual([
      '2026-03-28',
      '2026-03-29',
      '2026-03-30',
    ]);
  });
});

describe('typical day', () => {
  const withCounts = (counts: number[]) =>
    counts.flatMap((count, i) =>
      Array.from({ length: count }, () =>
        closedAt(
          `2026-12-${String(15 - counts.length + 1 + i).padStart(2, '0')}T10:00:00Z`,
        ),
      ),
    );

  test('is the median of the days, zero days included (odd)', () => {
    // 0 0 1 3 5 9 20 -> 3
    expect(take(withCounts([0, 0, 1, 3, 5, 9, 20])).typical).toBe(3);
  });

  test('is the mean of the middle two for an even count of days', () => {
    // 0 1 2 4 -> 1.5
    expect(take(withCounts([4, 0, 2, 1]), 4).typical).toBe(1.5);
  });

  test('is 0 when most days are quiet', () => {
    expect(take(withCounts([0, 0, 0, 5, 0, 0, 7])).typical).toBe(0);
  });

  test('one day is its own count', () => {
    expect(take(withCounts([4]), 1).typical).toBe(4);
  });
});

describe('with Time to close', () => {
  test('the days add up to its Closed figure', () => {
    const items = [
      closedAt('2026-12-15T11:00:00Z'),
      closedAt('2026-12-12T11:00:00Z'),
      closedAt('2026-12-12T12:00:00Z', { closeReason: 'not_planned' }),
      closedAt('2026-12-01T11:00:00Z'),
      // Stamped after now: clock skew, still counted on today by both.
      closedAt('2026-12-15T14:00:00Z'),
    ];
    for (const days of [7, 30, 90]) {
      const perDay = take(items, days);
      expect(perDay.total).toBe(timeToClose(items, days, NOW, 'UTC').total);
      expect(perDay.days.reduce((n, d) => n + d.count, 0)).toBe(perDay.total);
    }
  });
});

describe('words', () => {
  test('dayLabel reads like "Thu 10 Dec"', () => {
    expect(dayLabel('2026-12-10')).toBe('Thu 10 Dec');
  });

  test('perDayHint follows the pill and says a forge without a reason is counted', () => {
    expect(perDayHint(7, false)).toBe(
      'Issues closed on each of the last 7 days. Leaves out issues closed as not planned.',
    );
    expect(perDayHint(30, true)).toContain(
      "Where a forge can't say why an issue closed",
    );
  });
});

describe('axisTop', () => {
  test('starts from zero and rounds the top up to a tidy number', () => {
    expect(axisTop(0)).toBe(2);
    expect(axisTop(1)).toBe(2);
    expect(axisTop(7)).toBe(10);
    expect(axisTop(10)).toBe(10);
    expect(axisTop(17)).toBe(20);
    expect(axisTop(21)).toBe(30);
    expect(axisTop(41)).toBe(50);
    expect(axisTop(101)).toBe(150);
  });
});
