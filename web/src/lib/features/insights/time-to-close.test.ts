/// <reference types="bun" />
import { describe, expect, spyOn, test } from 'bun:test';
import type { Schema } from '#lib/data/api.js';
import {
  CLOSE_PERIODS,
  closeHint,
  closeRowLabel,
  DEFAULT_CLOSE_PERIOD,
  formatSpan,
  mergeHint,
  timeToClose,
  timeToMerge,
  windowStart,
  zoneClock,
} from './time-to-close';

// What the Time to close card works out from the closed issues the API gives:
// the window, the three figures and the five ranges (#7420).

type Closed = Schema<'ClosedIssue'>;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-15T12:00:00Z');

// An issue that took `hours` to close, closed `agoHours` before NOW.
function closed(hours: number, overrides: Partial<Closed> = {}): Closed {
  const closedAt = NOW - 1 * HOUR;
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 1,
    title: 'An issue',
    url: 'https://example.test/1',
    author: 'someone',
    authorAvatarUrl: '',
    labels: [],
    createdAt: new Date(closedAt - hours * HOUR).toISOString(),
    closedAt: new Date(closedAt).toISOString(),
    closeReason: 'completed',
    ...overrides,
  };
}

const take = (items: Closed[], days = 30, zone = 'UTC') =>
  timeToClose(items, days, NOW, zone);

describe('periods', () => {
  test('are 7, 30 and 90 days, with 30 the default', () => {
    expect([...CLOSE_PERIODS]).toEqual([7, 30, 90]);
    expect(DEFAULT_CLOSE_PERIOD).toBe(30);
  });
});

describe('windowStart', () => {
  test('is midnight of the first day, today included', () => {
    expect(new Date(windowStart(NOW, 7, 'UTC')).toISOString()).toBe(
      '2026-12-09T00:00:00.000Z',
    );
  });

  test('one day is today since midnight', () => {
    expect(new Date(windowStart(NOW, 1, 'UTC')).toISOString()).toBe(
      '2026-12-15T00:00:00.000Z',
    );
  });

  test('cuts at midnight in the viewer zone, not UTC', () => {
    // 12:00 UTC is 01:00 on the 16th in Auckland (UTC+13 in December).
    expect(
      new Date(windowStart(NOW, 1, 'Pacific/Auckland')).toISOString(),
    ).toBe('2026-12-15T11:00:00.000Z');
  });

  test('keeps whole days over a clock change', () => {
    // Europe/Amsterdam moved back on 2026-10-25: that day has 25 hours.
    const now = Date.parse('2026-10-26T10:00:00Z');
    expect(
      new Date(windowStart(now, 2, 'Europe/Amsterdam')).toISOString(),
    ).toBe('2026-10-24T22:00:00.000Z');
  });
});

describe('timeToClose window', () => {
  test('counts only issues closed since the start of the window', () => {
    const inside = closed(5, {
      closedAt: new Date(Date.parse('2026-12-09T00:00:00Z')).toISOString(),
      createdAt: new Date(Date.parse('2026-12-08T19:00:00Z')).toISOString(),
    });
    const outside = closed(5, {
      closedAt: new Date(Date.parse('2026-12-08T23:59:59Z')).toISOString(),
      createdAt: new Date(Date.parse('2026-12-08T19:00:00Z')).toISOString(),
    });
    expect(take([inside, outside], 7).total).toBe(1);
  });

  test('leaves out issues closed as not planned, and keeps unknown', () => {
    const result = take([
      closed(2, { closeReason: 'completed' }),
      closed(2, { closeReason: 'not_planned' }),
      closed(2, { closeReason: 'unknown' }),
    ]);
    expect(result.total).toBe(2);
  });

  test('says when a counted issue has no close reason', () => {
    expect(take([closed(2, { closeReason: 'unknown' })]).reasonUnknown).toBe(
      true,
    );
    expect(take([closed(2)]).reasonUnknown).toBe(false);
  });
});

describe('timeToClose figures', () => {
  test('nothing closed gives no median and no percentile', () => {
    const result = take([]);
    expect(result.total).toBe(0);
    expect(result.median).toBeNull();
    expect(result.p85).toBeNull();
  });

  test('one issue is its own median and 85th percentile', () => {
    const result = take([closed(10)]);
    expect(result.median).toBe(10 * HOUR);
    expect(result.p85).toBe(10 * HOUR);
  });

  test('an odd count takes the middle time', () => {
    const result = take([closed(30), closed(1), closed(5)]);
    expect(result.median).toBe(5 * HOUR);
  });

  test('an even count takes the mean of the two middle times', () => {
    const result = take([closed(2), closed(8), closed(4), closed(100)]);
    expect(result.median).toBe(6 * HOUR);
  });

  test('the 85th percentile is the nearest rank, so one slow issue is not hidden', () => {
    // Twenty issues of 1..20 hours: rank ceil(0.85 * 20) = 17.
    const items = Array.from({ length: 20 }, (_, i) => closed(i + 1));
    expect(take(items).p85).toBe(17 * HOUR);
  });

  test('counts an issue that closed before it was created as no time at all', () => {
    const result = take([closed(-3), closed(4)]);
    expect(result.total).toBe(2);
    expect(result.rows[0].count).toBe(2);
  });
});

describe('timeToClose ranges', () => {
  test('use the Issue age ranges and put each issue in one', () => {
    const items = [
      closed(23.9),
      closed(24),
      closed(71),
      closed(72),
      closed(24 * 7 - 1),
      closed(24 * 7),
      closed(24 * 30 - 1),
      closed(24 * 30),
      closed(24 * 80),
    ];
    const result = take(items, 90);
    expect(result.rows.map((r) => [r.label, r.count])).toEqual([
      ['<1 day', 1],
      ['1-3 days', 2],
      ['3-7 days', 2],
      ['7-30 days', 2],
      ['30+ days', 2],
    ]);
  });

  test('shares are whole percents that add up to 100', () => {
    // Thirds: 33.3 each would sum to 99 if rounded one by one.
    const result = take([closed(1), closed(48), closed(100)]);
    const shares = result.rows.map((r) => r.share);
    expect(shares.reduce((a, b) => a + b, 0)).toBe(100);
    expect(Math.max(...shares)).toBe(34);
  });

  test('shares are 0 with nothing closed', () => {
    expect(take([]).rows.every((r) => r.share === 0 && r.count === 0)).toBe(
      true,
    );
  });

  test('a bar is as long as its count against the biggest count', () => {
    const result = take([
      closed(1),
      closed(1),
      closed(1),
      closed(1),
      closed(48),
    ]);
    expect(result.maxCount).toBe(4);
    expect(result.rows.map((r) => r.count)).toEqual([4, 1, 0, 0, 0]);
  });
});

describe('formatSpan', () => {
  test('hours under two days, days after, singular for one', () => {
    expect(formatSpan(30 * 60 * 1000)).toBe('Under 1 hour');
    expect(formatSpan(1 * HOUR)).toBe('1 hour');
    expect(formatSpan(14 * HOUR)).toBe('14 hours');
    expect(formatSpan(47 * HOUR)).toBe('47 hours');
    expect(formatSpan(4 * DAY)).toBe('4 days');
    expect(formatSpan(2 * DAY)).toBe('2 days');
    expect(formatSpan(2.5 * DAY)).toBe('3 days');
  });

  test('says there is nothing to measure for none', () => {
    expect(formatSpan(null)).toBe('None');
  });
});

describe('closeHint', () => {
  test('names the period and says not planned is left out', () => {
    expect(closeHint(30, false)).toBe(
      'How long issues closed in the last 30 days had been open. Leaves out issues closed as not planned.',
    );
    expect(closeHint(7, false)).toContain('the last 7 days');
  });

  test('says a close with no reason is counted, when there is one', () => {
    expect(closeHint(90, true)).toBe(
      "How long issues closed in the last 90 days had been open. Leaves out issues closed as not planned. Where a forge can't say why an issue closed, those closes are counted, so a not-planned close there still shows.",
    );
  });
});

describe('zoneClock formatters', () => {
  test('builds one formatter per zone, however often it is used (#7900)', () => {
    const made = spyOn(Intl, 'DateTimeFormat');
    try {
      for (let i = 0; i < 50; i++) {
        zoneClock(NOW + i * HOUR, 'Asia/Tokyo');
        zoneClock(NOW + i * HOUR, 'America/Lima');
      }
      expect(made.mock.calls.length).toBeLessThanOrEqual(2);
    } finally {
      made.mockRestore();
    }
  });
});

describe('the label a Time to close row shows on hover (#7422)', () => {
  const rows = [
    { key: 'lt1', label: '<1 day', count: 148, share: 62 },
    { key: '1to3', label: '1-3 days', count: 46, share: 19 },
    { key: '3to7', label: '3-7 days', count: 27, share: 11 },
    { key: '7to30', label: '7-30 days', count: 15, share: 6 },
    { key: '30plus', label: '30+ days', count: 4, share: 2 },
  ];

  test('is the running total up to the end of the row', () => {
    expect(closeRowLabel(rows, 0, 240)).toBe('62% within 1 day');
    expect(closeRowLabel(rows, 1, 240)).toBe('81% within 3 days');
    expect(closeRowLabel(rows, 3, 240)).toBe('98% within 30 days');
  });

  test('is the count of the whole on the last row, which has no end', () => {
    expect(closeRowLabel(rows, 4, 240)).toBe('4 of 240');
  });
});

// What the Time to merge card works out from the closed pull requests (#8504):
// only the merged ones have a time, the rest are counted beside them.
describe('timeToMerge', () => {
  // A pull request merged (or only closed) `agoHours` before NOW, open for `hours`.
  const pull = (hours: number, merged = true, agoHours = 1) => {
    const closedAt = new Date(NOW - agoHours * HOUR).toISOString();
    return {
      createdAt: new Date(NOW - (agoHours + hours) * HOUR).toISOString(),
      closedAt,
      mergedAt: merged ? closedAt : null,
    };
  };

  test('times and ranges are the merged ones; the others are counted apart', () => {
    const result = timeToMerge(
      [pull(2), pull(4), pull(10 * 24), pull(500, false)],
      30,
      NOW,
      'UTC',
    );
    expect(result.total).toBe(3);
    expect(result.unmerged).toBe(1);
    expect(result.median).toBe(4 * HOUR);
    expect(result.p85).toBe(10 * DAY);
    expect(result.rows.reduce((sum, row) => sum + row.count, 0)).toBe(3);
    expect(result.rows.reduce((sum, row) => sum + row.share, 0)).toBe(100);
  });

  test('the window is on the merge for merged ones and the close for others', () => {
    const old = 40 * 24;
    const result = timeToMerge(
      [pull(2, true, old), pull(2, false, old), pull(2), pull(2, false)],
      30,
      NOW,
      'UTC',
    );
    expect(result.total).toBe(1);
    expect(result.unmerged).toBe(1);
  });

  test('nothing merged has no times, and still counts the closed ones', () => {
    const result = timeToMerge([pull(2, false)], 30, NOW, 'UTC');
    expect(result).toMatchObject({
      total: 0,
      unmerged: 1,
      median: null,
      p85: null,
      maxCount: 0,
    });
  });

  test('a merge stamped before the creation takes no time', () => {
    const result = timeToMerge([pull(-5)], 30, NOW, 'UTC');
    expect(result.median).toBe(0);
  });

  test('the hint names the period and what is left out', () => {
    expect(mergeHint(7)).toBe(
      'How long pull requests merged in the last 7 days had been open. Leaves out ones closed without merging.',
    );
  });
});

describe('times as numbers', () => {
  // A closed row from the compact reply carries milliseconds (#8710).
  const asNumbers = (item: Closed) => ({
    ...item,
    createdAt: Date.parse(item.createdAt),
    closedAt: Date.parse(item.closedAt),
  });

  test('gives the same figures as date text', () => {
    const items = [closed(2), closed(50), closed(400)];
    expect(timeToClose(items.map(asNumbers), 30, NOW, 'UTC')).toEqual(
      take(items),
    );
  });

  test('gives the same merge figures, merged or not', () => {
    const items = [
      { ...closed(2), mergedAt: closed(2).closedAt },
      { ...closed(5), mergedAt: null },
    ];
    const numbers = items.map((i) => ({
      ...asNumbers(i),
      mergedAt: i.mergedAt === null ? null : Date.parse(i.mergedAt),
    }));
    expect(timeToMerge(numbers, 30, NOW, 'UTC')).toEqual(
      timeToMerge(items, 30, NOW, 'UTC'),
    );
  });
});
