/// <reference types="bun" />
import { describe, expect, spyOn, test } from 'bun:test';
import type { Schema } from '#lib/data/api.js';
import {
  ageText,
  axisTop,
  backlog,
  backlogHint,
  dayLabel,
  deltaText,
} from './backlog';

// What the Backlog card works out from the open issues and the closed ones the
// API gives (#7665): for each whole calendar day how many opened, how many
// closed and how many were open when it ended, and the two figures above.

type Closed = Schema<'ClosedIssue'>;

const NOW = Date.parse('2026-12-15T12:00:00Z');

function closed(
  closedAt: string,
  createdAt = '2026-01-01T00:00:00Z',
  overrides: Partial<Closed> = {},
): Closed {
  return {
    forge: 'github',
    repo: 'alrayyes/app',
    number: 1,
    title: 'An issue',
    url: 'https://example.test/1',
    author: 'someone',
    authorAvatarUrl: '',
    labels: [],
    createdAt,
    closedAt,
    closeReason: 'completed',
    ...overrides,
  };
}

const open = (createdAt: string) => ({ createdAt });

const take = (
  closedItems: Closed[],
  openItems: { createdAt: string }[] = [],
  days = 7,
  zone = 'UTC',
  now = NOW,
) => backlog(closedItems, openItems, days, now, zone);

describe('days', () => {
  test('are one slot per whole day, oldest first, today last', () => {
    expect(take([]).days.map((d) => d.key)).toEqual([
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
    ]);
  });

  test('count what opened, from open and closed issues alike', () => {
    const { days, opened } = take(
      [closed('2026-12-15T01:00:00Z', '2026-12-10T05:00:00Z')],
      [open('2026-12-10T09:00:00Z'), open('2026-12-12T09:00:00Z')],
    );
    expect(days.map((d) => d.opened)).toEqual([0, 2, 0, 1, 0, 0, 0]);
    expect(opened).toBe(3);
  });

  test('count every close, including one that was not planned', () => {
    const { days, closed: total } = take([
      closed('2026-12-15T01:00:00Z'),
      closed('2026-12-15T02:00:00Z', undefined, { closeReason: 'not_planned' }),
      closed('2026-12-14T02:00:00Z', undefined, { closeReason: 'unknown' }),
    ]);
    expect(days.map((d) => d.closed)).toEqual([0, 0, 0, 0, 0, 1, 2]);
    expect(total).toBe(3);
  });

  test('leave out what opened or closed before the window', () => {
    const result = take(
      [closed('2026-12-08T23:59:59Z', '2026-12-08T10:00:00Z')],
      [open('2026-12-08T23:59:59Z')],
    );
    expect(result.opened).toBe(0);
    expect(result.closed).toBe(0);
  });

  test('put a stamp after now, which is clock skew, on today', () => {
    const { days } = take(
      [closed('2026-12-15T14:00:00Z', '2026-12-15T13:00:00Z')],
      [open('2026-12-15T15:00:00Z')],
    );
    expect(days[6].opened).toBe(2);
    expect(days[6].closed).toBe(1);
  });
});

describe('open issues', () => {
  test('today ends on the number open now', () => {
    const { days, openNow } = take([], [open('2026-12-01T00:00:00Z')]);
    expect(openNow).toBe(1);
    expect(days[6].open).toBe(1);
  });

  test('a past day is today minus what closed since plus what opened since', () => {
    // 5 open now. On the 14th 2 opened and 1 closed, today 1 opened and 3 closed.
    const items = [
      closed('2026-12-14T10:00:00Z', '2026-12-01T00:00:00Z'),
      closed('2026-12-15T01:00:00Z', '2026-12-01T00:00:00Z'),
      closed('2026-12-15T02:00:00Z', '2026-12-01T00:00:00Z'),
      closed('2026-12-15T03:00:00Z', '2026-12-01T00:00:00Z'),
    ];
    const opens = [
      open('2026-12-01T00:00:00Z'),
      open('2026-12-01T00:00:00Z'),
      open('2026-12-01T00:00:00Z'),
      open('2026-12-14T08:00:00Z'),
      open('2026-12-15T08:00:00Z'),
    ];
    const { days, openNow, openBefore } = take(items, opens);
    expect(openNow).toBe(5);
    // End of the 14th: 5 - 1 opened today + 3 closed today = 7.
    expect(days[5].open).toBe(7);
    // End of the 13th: 7 - 1 opened on the 14th + 1 closed on the 14th = 7.
    expect(days[4].open).toBe(7);
    // Before the window starts nothing opened or closed more.
    expect(openBefore).toBe(days[0].open - days[0].opened + days[0].closed);
  });

  test('never goes below zero when the read is short', () => {
    const { days } = take([closed('2026-12-15T01:00:00Z')], [], 3);
    expect(days.every((d) => d.open >= 0)).toBe(true);
  });

  test('the first point against the day before the window', () => {
    const { openNow, openBefore } = take(
      [closed('2026-12-12T10:00:00Z')],
      [open('2026-12-01T00:00:00Z'), open('2026-12-14T00:00:00Z')],
    );
    // 2 open now, 1 opened and 1 closed in the window: 2 before it.
    expect(openNow).toBe(2);
    expect(openBefore).toBe(2);
  });
});

describe('typical age', () => {
  test('is the median age of the open issues, in whole days', () => {
    const { typicalAge } = take(
      [],
      [
        open('2026-12-14T12:00:00Z'),
        open('2026-12-05T12:00:00Z'),
        open('2026-11-15T12:00:00Z'),
      ],
    );
    expect(typicalAge).toBe(10);
  });

  test('is the mean of the middle two for an even count', () => {
    const { typicalAge } = take(
      [],
      [open('2026-12-13T12:00:00Z'), open('2026-12-05T12:00:00Z')],
    );
    expect(typicalAge).toBe(6);
  });

  test('is null with nothing open', () => {
    expect(take([]).typicalAge).toBeNull();
  });
});

describe('maxima', () => {
  test('one for the flow, one for the line', () => {
    const { maxFlow, maxOpen } = take(
      [closed('2026-12-15T01:00:00Z'), closed('2026-12-15T02:00:00Z')],
      [open('2026-12-15T03:00:00Z')],
    );
    expect(maxFlow).toBe(2);
    expect(maxOpen).toBeGreaterThanOrEqual(1);
  });
});

describe('time zone', () => {
  test('a close belongs to the day it fell on for the viewer', () => {
    // 23:30 UTC on the 14th is already the 15th in Amsterdam (UTC+1).
    const item = closed('2026-12-14T23:30:00Z');
    expect(take([item], [], 7, 'UTC').days[5].closed).toBe(1);
    expect(take([item], [], 7, 'Europe/Amsterdam').days[6].closed).toBe(1);
  });

  test("today is the viewer's today, set by the clock", () => {
    const now = Date.parse('2026-12-15T23:30:00Z');
    const { days } = take([], [], 3, 'Europe/Amsterdam', now);
    expect(days.map((d) => d.key)).toEqual([
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
    ]);
  });
});

describe('cost', () => {
  // Reading the zone's clock is slow, and a board closes tens of thousands of
  // items in the window (#8701).
  test("reads the zone's clock per day, not per item", () => {
    const reads = spyOn(Intl.DateTimeFormat.prototype, 'formatToParts');
    const clockReads = (count: number) => {
      reads.mockClear();
      take(Array.from({ length: count }, () => closed('2026-12-14T10:00:00Z')));
      return reads.mock.calls.length;
    };
    const few = clockReads(1);
    expect(clockReads(500)).toBe(few);
    reads.mockRestore();
  });

  // The days are cut at each midnight, so a clock change keeps its own.
  test('each side of a midnight lands on its own day across a clock change', () => {
    // Amsterdam went from UTC+2 to UTC+1 on 25 October 2026.
    const now = Date.parse('2026-10-27T12:00:00Z');
    const { days } = take(
      [
        closed('2026-10-24T21:59:59Z'),
        closed('2026-10-24T22:00:00Z'),
        closed('2026-10-25T22:59:59Z'),
        closed('2026-10-25T23:00:00Z'),
      ],
      [],
      4,
      'Europe/Amsterdam',
      now,
    );
    expect(days.map((d) => d.closed)).toEqual([1, 2, 1, 0]);
  });
});

// Where the clocks skip midnight, the day begins at the first hour there is.
describe('skipped midnight', () => {
  test.each([
    ['America/Havana', '2026-03-08T05:00:00Z', '2026-03-09T12:00:00Z'],
    ['America/Santiago', '2026-09-06T04:00:00Z', '2026-09-07T12:00:00Z'],
    ['Atlantic/Azores', '2026-03-29T01:00:00Z', '2026-03-30T12:00:00Z'],
  ])('%s keeps the last hour on its own day', (zone, begins, now) => {
    const before = new Date(Date.parse(begins) - 1000).toISOString();
    const { days } = take(
      [closed(before), closed(begins)],
      [],
      3,
      zone,
      Date.parse(now),
    );
    expect(days.map((d) => d.closed)).toEqual([1, 1, 0]);
  });
});

describe('words', () => {
  test('dayLabel reads like "Thu 10 Dec"', () => {
    expect(dayLabel('2026-12-10')).toBe('Thu 10 Dec');
  });

  test('backlogHint follows the pill', () => {
    expect(backlogHint(7)).toBe(
      'Open issues over the last 7 days, with what opened and closed each day.',
    );
  });

  test('deltaText says which way the open count moved', () => {
    expect(deltaText(62, 75, 30)).toEqual({
      arrow: '↓',
      text: '13 fewer than 30 days ago',
    });
    expect(deltaText(62, 25, 90)).toEqual({
      arrow: '↑',
      text: '37 more than 90 days ago',
    });
    expect(deltaText(5, 5, 7)).toEqual({
      arrow: '',
      text: 'The same as 7 days ago',
    });
    expect(deltaText(1, 2, 7).text).toBe('1 fewer than 7 days ago');
  });

  test('ageText gives whole days', () => {
    expect(ageText(10)).toBe('10 days');
    expect(ageText(1)).toBe('1 day');
    expect(ageText(0)).toBe('Under a day');
    expect(ageText(null)).toBe('None open');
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

describe('times as numbers', () => {
  // A closed row from the compact reply carries milliseconds (#8710).
  test('counts the same days as date text', () => {
    const items = [
      closed('2026-12-15T01:00:00Z', '2026-12-10T05:00:00Z'),
      closed('2026-12-12T09:00:00Z'),
    ];
    const numbers = items.map((i) => ({
      ...i,
      createdAt: Date.parse(i.createdAt),
      closedAt: Date.parse(i.closedAt),
    }));
    const stillOpen = [open('2026-12-11T09:00:00Z')];
    expect(backlog(numbers, stillOpen, 7, NOW, 'UTC')).toEqual(
      take(items, stillOpen),
    );
  });
});
