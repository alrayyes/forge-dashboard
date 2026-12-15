// What the Closed per day card works out from the closed issues the API gives
// (`GET /api/v1/issues/closed`): a count for each whole calendar day in the
// viewer's zone and the typical day. Pure, so it is tested without a browser
// (closed-per-day.test.ts); the card only draws the answers (#7421).

import { type ClosedIssue, windowStart, zoneClock } from './time-to-close.js';

type DayCount = {
  // The calendar date, `YYYY-MM-DD`.
  key: string;
  count: number;
};

export type ClosedPerDay = {
  // Oldest first, today last. A day with no closes is here with a 0.
  days: DayCount[];
  total: number;
  // The median of every day shown, zero days included.
  typical: number;
  maxCount: number;
  // Whether a counted issue is one the forge can't say why it closed.
  reasonUnknown: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (year: number, month: number, day: number) =>
  `${year}-${pad(month)}-${pad(day)}`;

function median(sorted: number[]): number {
  const mid = sorted.length / 2;
  return sorted.length % 2
    ? sorted[Math.floor(mid)]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

// One slot for each of the last `days` whole days in the zone, today included,
// cut the same way as Time to close (windowStart), so the counts add up to its
// Closed figure. A close stamped after now is clock skew: it lands on today,
// where Time to close also counts it.
export function closedPerDay(
  items: ClosedIssue[],
  days: number,
  now: number,
  zone: string,
): ClosedPerDay {
  const today = zoneClock(now, zone);
  const slots: DayCount[] = [];
  for (let back = days - 1; back >= 0; back--) {
    const d = new Date(Date.UTC(today.year, today.month - 1, today.day - back));
    slots.push({
      key: keyOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()),
      count: 0,
    });
  }
  const slotOf = new Map(slots.map((slot) => [slot.key, slot]));
  const todaySlot = slots[slots.length - 1];
  const start = windowStart(now, days, zone);

  let total = 0;
  let reasonUnknown = false;
  for (const item of items) {
    const at = Date.parse(item.closedAt);
    if (item.closeReason === 'not_planned' || at < start) continue;
    const clock = zoneClock(at, zone);
    const slot =
      slotOf.get(keyOf(clock.year, clock.month, clock.day)) ?? todaySlot;
    slot.count++;
    total++;
    if (item.closeReason === 'unknown') reasonUnknown = true;
  }

  const counts = slots.map((slot) => slot.count);
  return {
    days: slots,
    total,
    typical: median([...counts].sort((a, b) => a - b)),
    maxCount: Math.max(...counts),
    reasonUnknown,
  };
}

// "Thu 10 Dec" for `YYYY-MM-DD`, in English whatever the viewer's zone.
export function dayLabel(key: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  })
    .format(new Date(`${key}T00:00:00Z`))
    .replace(',', '');
}

// What the card is of, following the pill. Where the forge can't report why an
// issue closed, it says those are counted, so a not-planned close still shows.
export function perDayHint(days: number, reasonUnknown: boolean): string {
  const base = `Issues closed on each of the last ${days} days. Leaves out issues closed as not planned.`;
  return reasonUnknown
    ? `${base} Where a forge can't say why an issue closed, those closes are counted, so a not-planned close there still shows.`
    : base;
}

// The top of the chart's axis, which starts at zero: the next tidy number at
// or above the tallest bar (2, 5, 10, 20, 30, 50, 100, 150, ...), never below
// 2 so the gridlines at half and full height are whole numbers.
export function axisTop(max: number): number {
  for (let scale = 1; ; scale *= 10)
    for (const step of [1, 1.5, 2, 3, 5]) {
      const top = step * scale;
      if (top >= max && top >= 2) return top;
    }
}
