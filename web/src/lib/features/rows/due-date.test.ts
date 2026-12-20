import { describe, expect, test } from 'bun:test';
import { dueChip } from './due-date.js';

const now = Date.parse('2026-12-20T12:00:00Z');
const chip = (dueOn: string | null | undefined, zone = 'UTC') =>
  dueChip(dueOn, now, zone);

describe('dueChip', () => {
  test('a date to come says when, without this year', () => {
    expect(chip('2026-12-24')).toEqual({
      label: 'Due 24 Dec',
      overdue: false,
    });
  });

  test('a date in another year says which', () => {
    expect(chip('2027-02-02')).toEqual({
      label: 'Due 2 Feb 2027',
      overdue: false,
    });
  });

  test('a date that has passed says since when', () => {
    expect(chip('2026-12-18')).toEqual({
      label: 'Overdue since 18 Dec',
      overdue: true,
    });
    expect(chip('2025-12-18')?.label).toBe('Overdue since 18 Dec 2025');
  });

  test('the due day itself is not overdue', () => {
    expect(chip('2026-12-20')?.overdue).toBe(false);
  });

  test("today is the day in the reader's time zone", () => {
    expect(chip('2026-12-20', 'Pacific/Kiritimati')?.overdue).toBe(true);
    const early = Date.parse('2026-12-20T02:00:00Z');
    expect(dueChip('2026-12-19', early, 'Etc/GMT+8')?.overdue).toBe(false);
  });

  test("New Year's Eve: overdue and the year follow the reader's day", () => {
    const eve = Date.parse('2026-12-31T23:30:00Z');
    const at = (dueOn: string, zone: string) => dueChip(dueOn, eve, zone);
    // Still the old year in UTC, already the new one an hour east.
    expect(at('2026-12-31', 'UTC')?.label).toBe('Due 31 Dec');
    expect(at('2027-01-01', 'UTC')?.label).toBe('Due 1 Jan 2027');
    expect(at('2026-12-31', 'Etc/GMT-1')?.label).toBe(
      'Overdue since 31 Dec 2026',
    );
    expect(at('2027-01-01', 'Etc/GMT-1')?.label).toBe('Due 1 Jan');
  });

  test('no date draws nothing', () => {
    expect(chip(null)).toBeNull();
    expect(chip(undefined)).toBeNull();
    expect(chip('not a date')).toBeNull();
  });
});
