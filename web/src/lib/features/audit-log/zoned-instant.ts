// The instant a datetime-local value means in a named zone. The input has no
// zone of its own, and `new Date("2026-12-01T08:00")` reads it in the
// browser's, which is the wrong one when Settings saved another (#7473).

const PARTS = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

// How far the zone's wall clock is ahead of UTC at an instant, in ms.
function offsetAt(ms: number, zone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date(ms));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(
    n('year'),
    n('month') - 1,
    n('day'),
    n('hour'),
    n('minute'),
    n('second'),
  );
  return wall - Math.floor(ms / 1000) * 1000;
}

// An empty or unreadable value is an invalid Date. A time the clocks skip
// reads as the same wall time after the change, and a time they repeat reads
// as the second time through (the later instant).
export function zonedInstant(local: string, zone: string): Date {
  const m = PARTS.exec(local);
  if (!m) return new Date(Number.NaN);
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const first = guess - offsetAt(guess, zone);
  return new Date(guess - offsetAt(first, zone));
}
