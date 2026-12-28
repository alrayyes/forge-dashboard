import { afterAll, describe, expect, test } from 'bun:test';
import { endOfDay, expiryDateRange } from './token-expiry.js';

const HOUR = 60 * 60 * 1000;
// The server refuses anything further out than this (internal/api/tokens.go).
const LIFETIME = 366 * 24 * HOUR;

const hostZone = process.env.TZ;
afterAll(() => {
  process.env.TZ = hostZone ?? 'UTC';
});

const localDate = (d: Date) =>
  [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');

// West of UTC, east of it, both ends of the range, and UTC itself.
for (const zone of [
  'America/Los_Angeles',
  'Pacific/Auckland',
  'Pacific/Pago_Pago',
  'Pacific/Kiritimati',
  'UTC',
]) {
  describe(zone, () => {
    // Every hour of two days in each half of the year, and of a leap day.
    const moments = () =>
      ['2026-03-07', '2026-09-26', '2028-02-28'].flatMap((day) =>
        Array.from(
          { length: 48 },
          (_, h) => new Date(Date.parse(`${day}T00:00:00Z`) + h * HOUR),
        ),
      );

    test('tomorrow is the first date offered', () => {
      process.env.TZ = zone;
      for (const now of moments()) {
        const tomorrow = new Date(now);
        tomorrow.setDate(tomorrow.getDate() + 1);
        expect(expiryDateRange(now).min).toBe(localDate(tomorrow));
      }
    });

    test('the last date offered is the last one the server accepts', () => {
      process.env.TZ = zone;
      for (const now of moments()) {
        const last = endOfDay(expiryDateRange(now).max);
        const after = new Date(last);
        after.setDate(after.getDate() + 1);
        const limit = now.getTime() + LIFETIME;
        expect(last.getTime()).toBeLessThanOrEqual(limit);
        expect(after.getTime()).toBeGreaterThan(limit);
      }
    });
  });
}
