// What the Backlog card works out from the open issues and the closed issues
// the API gives (`GET /api/v1/issues/closed`, or the pull request one): for each
// whole calendar day in the viewer's zone how many opened, how many closed and how many were open
// when it ended, plus the two figures above the chart. Pure, so it is tested
// without a browser (backlog.test.ts); the card only draws the answers (#7665).

import type { Instant } from '#lib/data/instant.js';
import { type ClosedItem, windowStart, zoneClock } from './time-to-close.js';

type BacklogDay = {
  // The calendar date, `YYYY-MM-DD`.
  key: string;
  opened: number;
  closed: number;
  // How many issues were open when the day ended.
  open: number;
};

export type Backlog = {
  // Oldest first, today last. A quiet day is here with zeros.
  days: BacklogDay[];
  opened: number;
  closed: number;
  openNow: number;
  // Open when the day before the first one ended, for the change over the period.
  openBefore: number;
  // The median age of what is open, in whole days; null with nothing open.
  typicalAge: number | null;
  // The most opened or closed on one day, and the most open at the end of one.
  maxFlow: number;
  maxOpen: number;
};

// Built once: building a formatter costs far more than using it.
const dayFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'UTC',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});

const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (year: number, month: number, day: number) =>
  `${year}-${pad(month)}-${pad(day)}`;
const DAY = 24 * 60 * 60 * 1000;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  return sorted.length % 2
    ? sorted[Math.floor(mid)]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

// One slot for each of the last `days` whole days in the zone, today included,
// cut the same way as Time to close (windowStart). An issue counts as opened
// from `createdAt`, whether it is still open or has closed since, and as
// closed from `closedAt`, whatever the reason. The open line works back from
// the open count today: a day's count is today's, minus what opened and plus
// what closed after that day. A stamp after now is clock skew and lands on today.
export function backlog(
  closedItems: ClosedItem[],
  openItems: { createdAt: Instant }[],
  days: number,
  now: number,
  zone: string,
): Backlog {
  const today = zoneClock(now, zone);
  const slots: BacklogDay[] = [];
  for (let back = days - 1; back >= 0; back--) {
    const d = new Date(Date.UTC(today.year, today.month - 1, today.day - back));
    slots.push({
      key: keyOf(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()),
      opened: 0,
      closed: 0,
      open: 0,
    });
  }
  // Where each day begins, worked out once: reading the zone's clock for every
  // item froze the page on a large board (#8701). A stamp after now is past the
  // last start, so it lands on today.
  const starts = slots.map((_, i) => windowStart(now, days - i, zone));
  const start = starts[0];
  const slotAt = (at: number) => slots[starts.findLastIndex((s) => at >= s)];

  let opened = 0;
  let closed = 0;
  for (const created of [
    ...openItems.map((i) => i.createdAt),
    ...closedItems.map((i) => i.createdAt),
  ]) {
    const at = new Date(created).getTime();
    if (at < start) continue;
    slotAt(at).opened++;
    opened++;
  }
  for (const item of closedItems) {
    const at = new Date(item.closedAt).getTime();
    if (at < start) continue;
    slotAt(at).closed++;
    closed++;
  }

  const openNow = openItems.length;
  let level = openNow;
  for (let i = slots.length - 1; i >= 0; i--) {
    slots[i].open = Math.max(0, level);
    level += slots[i].closed - slots[i].opened;
  }
  const ages = openItems.map((i) =>
    Math.max(0, now - new Date(i.createdAt).getTime()),
  );
  return {
    days: slots,
    opened,
    closed,
    openNow,
    openBefore: Math.max(0, level),
    typicalAge: ages.length ? Math.floor(median(ages) / DAY) : null,
    maxFlow: Math.max(...slots.map((s) => Math.max(s.opened, s.closed))),
    maxOpen: Math.max(openNow, ...slots.map((s) => s.open)),
  };
}

// "Thu 10 Dec" for `YYYY-MM-DD`, in English whatever the viewer's zone.
export function dayLabel(key: string): string {
  return dayFormat.format(new Date(`${key}T00:00:00Z`)).replace(',', '');
}

// What the card is of, following the pill.
export function backlogHint(days: number): string {
  return `Open issues over the last ${days} days, with what opened and closed each day.`;
}

// How the open count moved over the period, with the arrow that goes with it.
export function deltaText(
  now: number,
  before: number,
  days: number,
): { arrow: string; text: string } {
  const diff = now - before;
  if (diff === 0) return { arrow: '', text: `The same as ${days} days ago` };
  return diff < 0
    ? { arrow: '↓', text: `${-diff} fewer than ${days} days ago` }
    : { arrow: '↑', text: `${diff} more than ${days} days ago` };
}

export function ageText(days: number | null): string {
  if (days === null) return 'None open';
  if (days < 1) return 'Under a day';
  return days === 1 ? '1 day' : `${days} days`;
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
