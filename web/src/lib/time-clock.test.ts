import { describe, expect, test } from 'bun:test';
import { formatClock } from './time.svelte';

describe('formatClock', () => {
  test('is hours and minutes by default', () => {
    expect(formatClock('2026-12-01T23:30:15.000Z', 'Pacific/Auckland')).toBe(
      '12:30',
    );
  });

  test('adds seconds when asked', () => {
    expect(
      formatClock('2026-12-01T23:30:15.000Z', 'Pacific/Auckland', true),
    ).toBe('12:30:15');
  });

  test('writes midnight as 00, never 24', () => {
    expect(formatClock('2026-12-01T00:05:00.000Z', 'UTC', true)).toBe(
      '00:05:00',
    );
  });
});
