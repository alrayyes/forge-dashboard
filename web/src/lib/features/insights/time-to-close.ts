// What the Time to close card works out from the closed issues the API gives
// (`GET /api/v1/issues/closed`): the window, the three figures and the five
// ranges. Pure, so it is tested without a browser (time-to-close.test.ts); the
// card only draws the answers (#7420).

import type { Retyped, Schema } from '#lib/data/api.js';
import type { Instant } from '#lib/data/instant.js';
import { AGE_BUCKETS, bucketForAge } from './insights.js';

type ClosedIssue = Schema<'ClosedIssue'>;

// What the cards read of a closed issue or a closed pull request.
type ClosedTimes = { createdAt: Instant; closedAt: Instant };
export type ClosedItem = Retyped<
  'ClosedIssue',
  ClosedTimes & { closeReason?: ClosedIssue['closeReason'] }
> &
  Retyped<
    'ClosedPullRequest',
    // Pull requests only: null for one closed without merging.
    ClosedTimes & { mergedAt?: Instant | null }
  >;

// The pills, longest last. The API keeps 90 days (`windowDays`), so 90 is the
// most it can show.
export const CLOSE_PERIODS = [7, 30, 90] as const;
export type ClosePeriod = (typeof CLOSE_PERIODS)[number];
export const DEFAULT_CLOSE_PERIOD: ClosePeriod = 30;

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

// One formatter per zone: building one costs far more than using it, and
// backlog asks once per issue (#7900).
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

// The calendar date, and the clock, the zone shows at an instant.
export function zoneClock(ms: number, zone: string) {
  const parts = formatterFor(zone).formatToParts(ms);
  const at = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value);
  return {
    year: at('year'),
    month: at('month'),
    day: at('day'),
    // The same clock read as if it were UTC, to subtract the instant from.
    asUtc: Date.UTC(
      at('year'),
      at('month') - 1,
      at('day'),
      at('hour'),
      at('minute'),
      at('second'),
    ),
  };
}

// How far the zone's clock is ahead of UTC at an instant.
function zoneOffset(ms: number, zone: string): number {
  return zoneClock(ms, zone).asUtc - Math.floor(ms / 1000) * 1000;
}

// The start of the first of `days` whole calendar days in the zone, with
// today the last of them (#7420). Not `now - days * 24h`: a day with a clock
// change is not 24 hours long. Where the clocks skip midnight, the day starts
// at the first time it has.
export function windowStart(now: number, days: number, zone: string): number {
  const { year, month, day } = zoneClock(now, zone);
  const midnight = Date.UTC(year, month - 1, day - (days - 1));
  // Midnight as each side of a nearby clock change would put it. The day starts
  // at the earliest of the two that the zone already shows as that day.
  const [first, second] = [midnight - DAY, midnight + DAY]
    .map((near) => midnight - zoneOffset(near, zone))
    .sort((a, b) => a - b);
  return zoneClock(first, zone).asUtc >= midnight ? first : second;
}

type CloseRow = {
  key: string;
  label: string;
  count: number;
  // Whole percent of the total. The rows add up to 100, or are all 0.
  share: number;
};

export type TimeToClose = {
  total: number;
  // Milliseconds; null with nothing closed.
  median: number | null;
  p85: number | null;
  rows: CloseRow[];
  maxCount: number;
  // Whether a counted issue is one the forge can't say why it closed.
  reasonUnknown: boolean;
  // Pull requests only: closed without merging, so in none of the above.
  unmerged: number;
};

// The nearest-rank percentile of an ascending list.
function percentile(sorted: number[], fraction: number): number {
  return sorted[Math.ceil(fraction * sorted.length) - 1];
}

function median(sorted: number[]): number {
  const mid = sorted.length / 2;
  return sorted.length % 2
    ? sorted[Math.floor(mid)]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

// Whole percents by largest remainder, so that they add up to 100 and not 99.
function shares(counts: number[], total: number): number[] {
  if (total === 0) return counts.map(() => 0);
  const exact = counts.map((count) => (count / total) * 100);
  const result = exact.map(Math.floor);
  let left = 100 - result.reduce((a, b) => a + b, 0);
  const byRemainder = exact
    .map((value, index) => ({ index, rest: value - Math.floor(value) }))
    .sort((a, b) => b.rest - a.rest || a.index - b.index);
  for (const { index } of byRemainder) {
    if (left-- <= 0) break;
    result[index]++;
  }
  return result;
}

// The figures and ranges of how long each counted item was open, from
// [opened, ended] pairs.
function spread(counted: [Instant, Instant][]) {
  // An end stamped before its creation is clock skew: no time at all.
  const times = counted
    .map(([from, to]) =>
      Math.max(0, new Date(to).getTime() - new Date(from).getTime()),
    )
    .sort((a, b) => a - b);

  const counts = AGE_BUCKETS.map(() => 0);
  for (const time of times)
    counts[AGE_BUCKETS.findIndex((b) => b.key === bucketForAge(time / HOUR))]++;
  const percents = shares(counts, times.length);

  return {
    total: times.length,
    median: times.length ? median(times) : null,
    p85: times.length ? percentile(times, 0.85) : null,
    rows: AGE_BUCKETS.map((bucket, i) => ({
      key: bucket.key,
      label: bucket.label,
      count: counts[i],
      share: percents[i],
    })),
    maxCount: Math.max(...counts),
  };
}

// The issues closed in the last `days` whole days in the zone, minus those
// closed as not planned. One closed with no reason (a forge that can't say) is
// counted: the server doesn't guess, so neither does this.
export function timeToClose(
  items: ClosedItem[],
  days: number,
  now: number,
  zone: string,
): TimeToClose {
  const start = windowStart(now, days, zone);
  const counted = items.filter(
    (item) =>
      item.closeReason !== 'not_planned' &&
      new Date(item.closedAt).getTime() >= start,
  );
  return {
    ...spread(counted.map((item) => [item.createdAt, item.closedAt])),
    reasonUnknown: counted.some((item) => item.closeReason === 'unknown'),
    unmerged: 0,
  };
}

// The same for pull requests (#8504): the times are of those merged in the
// window, and those closed in it without merging are only counted.
export function timeToMerge(
  items: ClosedItem[],
  days: number,
  now: number,
  zone: string,
): TimeToClose {
  const start = windowStart(now, days, zone);
  const merged: [Instant, Instant][] = [];
  let unmerged = 0;
  for (const item of items) {
    if (new Date(item.mergedAt ?? item.closedAt).getTime() < start) continue;
    if (item.mergedAt) merged.push([item.createdAt, item.mergedAt]);
    else unmerged++;
  }
  return { ...spread(merged), reasonUnknown: false, unmerged };
}

// What a row's hover label adds (#7422): the running total up to where the row
// ends, as the rows' own whole percents add up. The last row has no end to
// speak of, so it says its count of the whole.
export function closeRowLabel(
  rows: CloseRow[],
  index: number,
  total: number,
): string {
  if (index === rows.length - 1) return `${rows[index].count} of ${total}`;
  const running = rows
    .slice(0, index + 1)
    .reduce((sum, row) => sum + row.share, 0);
  const days = AGE_BUCKETS[index].maxHours / 24;
  return `${running}% within ${days} ${days === 1 ? 'day' : 'days'}`;
}

// "14 hours" up to two days, "4 days" after, as the figures read.
export function formatSpan(ms: number | null): string {
  if (ms === null) return 'None';
  const unit = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
  if (ms < HOUR) return 'Under 1 hour';
  if (ms < 2 * DAY) return unit(Math.round(ms / HOUR), 'hour');
  return unit(Math.round(ms / DAY), 'day');
}

// What the card is of, following the pill. Where the forge can't report why an
// issue closed, it says those are counted, so a not-planned close still shows.
export function closeHint(days: number, reasonUnknown: boolean): string {
  const base = `How long issues closed in the last ${days} days had been open. Leaves out issues closed as not planned.`;
  return reasonUnknown
    ? `${base} Where a forge can't say why an issue closed, those closes are counted, so a not-planned close there still shows.`
    : base;
}

export function mergeHint(days: number): string {
  return `How long pull requests merged in the last ${days} days had been open. Leaves out ones closed without merging.`;
}
