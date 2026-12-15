import { describe, expect, test } from 'bun:test';
import { zonedInstant } from './zoned-instant';

// The wall-clock time typed into a datetime-local input, read in the zone the
// person saved in Settings and not the browser's own (#7473).
describe('zonedInstant', () => {
  test('reads a winter time in Amsterdam as UTC+1', () => {
    expect(
      zonedInstant('2026-12-01T08:00', 'Europe/Amsterdam').toISOString(),
    ).toBe('2026-12-01T07:00:00.000Z');
  });

  test('reads a summer time in Amsterdam as UTC+2', () => {
    expect(
      zonedInstant('2026-07-01T08:00', 'Europe/Amsterdam').toISOString(),
    ).toBe('2026-07-01T06:00:00.000Z');
  });

  test('reads a time in UTC as it is', () => {
    expect(zonedInstant('2026-12-01T08:00', 'UTC').toISOString()).toBe(
      '2026-12-01T08:00:00.000Z',
    );
  });

  test('reads a time west of UTC', () => {
    expect(
      zonedInstant('2026-12-01T08:00', 'America/New_York').toISOString(),
    ).toBe('2026-12-01T13:00:00.000Z');
  });

  test('the day the clocks go forward, a time after the change uses the new offset', () => {
    // Amsterdam, 2026-03-29: 02:00 CET becomes 03:00 CEST.
    expect(
      zonedInstant('2026-03-29T04:00', 'Europe/Amsterdam').toISOString(),
    ).toBe('2026-03-29T02:00:00.000Z');
    expect(
      zonedInstant('2026-03-29T01:30', 'Europe/Amsterdam').toISOString(),
    ).toBe('2026-03-29T00:30:00.000Z');
  });

  test('a time in the hour the clocks skip lands on the same instant as the hour after', () => {
    // 02:30 doesn't exist on 2026-03-29 in Amsterdam; it reads as 03:30 CEST.
    expect(
      zonedInstant('2026-03-29T02:30', 'Europe/Amsterdam').toISOString(),
    ).toBe('2026-03-29T01:30:00.000Z');
  });

  test('the hour the clocks repeat reads as the second time through', () => {
    // 02:30 happens twice on 2026-10-25 in Amsterdam, CEST then CET. The
    // second is the one this module picks.
    expect(
      zonedInstant('2026-10-25T02:30', 'Europe/Amsterdam').toISOString(),
    ).toBe('2026-10-25T01:30:00.000Z');
  });

  test('an empty value is an invalid date', () => {
    expect(Number.isNaN(zonedInstant('', 'UTC').getTime())).toBe(true);
  });

  test('an unreadable value is an invalid date', () => {
    expect(Number.isNaN(zonedInstant('soon', 'UTC').getTime())).toBe(true);
  });
});
