/// <reference types="bun" />
import { afterEach, describe, expect, setSystemTime, test } from 'bun:test';
import {
  ago,
  elapsed,
  elapsedShort,
  formatDateTime,
  formatWithAge,
  oldDate,
  setTimezoneSetting,
} from '../time.svelte.js';
import { updatedText } from './live-control.js';

// The reader's zone is the saved one, so these don't depend on the machine's.
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-29T12:00:00Z');
const past = (ms: number, now = NOW) => new Date(now - ms).toISOString();

afterEach(() => {
  setTimezoneSetting('');
  setSystemTime();
});

describe('oldDate', () => {
  test('nothing up to 30 days, a date from just past it', () => {
    setTimezoneSetting('UTC');
    expect(oldDate(past(30 * DAY), NOW)).toBeNull();
    expect(oldDate(past(30 * DAY + 1), NOW)).toBe('29 Nov');
  });

  test('the year shows once it is not the reader’s current one', () => {
    setTimezoneSetting('UTC');
    const january = Date.parse('2027-01-05T12:00:00Z');
    expect(oldDate('2026-12-01T12:00:00Z', january)).toBe('1 Dec 2026');
    expect(oldDate('2023-11-08T12:00:00Z', NOW)).toBe('8 Nov 2023');
    expect(oldDate('2026-03-03T12:00:00Z', NOW)).toBe('3 Mar');
  });

  test('the day and the year are the reader’s zone’s', () => {
    const newYearsEve = '2025-12-31T23:30:00Z';
    setTimezoneSetting('UTC');
    expect(oldDate(newYearsEve, NOW)).toBe('31 Dec 2025');
    setTimezoneSetting('Europe/Amsterdam');
    expect(oldDate(newYearsEve, NOW)).toBe('1 Jan');
  });

  test('nothing for a time that is missing, unreadable or ahead', () => {
    expect(oldDate('', NOW)).toBeNull();
    expect(oldDate('soon', NOW)).toBeNull();
    expect(oldDate(past(-90 * DAY), NOW)).toBeNull();
  });
});

describe('ago', () => {
  test('hours under 48 h, days up to 30, then the date', () => {
    setTimezoneSetting('UTC');
    expect(ago(past(5 * HOUR), NOW)).toBe('5 h ago');
    expect(ago(past(47 * HOUR), NOW)).toBe('47 h ago');
    expect(ago(past(48 * HOUR), NOW)).toBe('2 d ago');
    expect(ago(past(30 * DAY), NOW)).toBe('30 d ago');
    expect(ago(past(31 * DAY), NOW)).toBe('28 Nov');
    expect(ago(past(1147 * DAY), NOW)).toBe('8 Nov 2023');
  });

  test('a duration stays a duration', () => {
    expect(elapsed(past(1147 * DAY), NOW)).toBe('1147 d');
    expect(elapsed(null, NOW)).toBe('');
    expect(elapsedShort(past(45 * DAY), NOW)).toBe('45d');
    expect(elapsedShort(past(5 * 60_000), NOW)).toBe('5m');
    expect(elapsedShort(past(20_000), NOW)).toBe('just now');
  });
});

describe('beside the exact time', () => {
  test('a recent one adds its age, an old one does not repeat its date', () => {
    setTimezoneSetting('UTC');
    const recent = past(2 * HOUR);
    const old = past(1147 * DAY);
    expect(formatWithAge(recent, NOW)).toBe(
      `${formatDateTime(recent)} (2 h ago)`,
    );
    expect(formatWithAge(old, NOW)).toBe(formatDateTime(old));
  });
});

describe('the live control', () => {
  test('words an old snapshot as its date', () => {
    setSystemTime(new Date(NOW));
    setTimezoneSetting('UTC');
    expect(updatedText(past(47 * HOUR), NOW)).toBe('47h ago');
    expect(updatedText(past(30 * DAY), NOW)).toBe('30d ago');
    expect(updatedText(past(1147 * DAY), NOW)).toBe('8 Nov 2023');
  });
});
