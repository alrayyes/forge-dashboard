/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { refreshCountdown } from './refresh-countdown';

test('counts whole seconds up to the next refresh', () => {
  expect(refreshCountdown(10_000, 8_500)).toBe('Next refresh in 2s');
});

test('a late snapshot reads as refreshing, not as 0s', () => {
  expect(refreshCountdown(1_000, 5_000)).toBe('Refreshing…');
});
