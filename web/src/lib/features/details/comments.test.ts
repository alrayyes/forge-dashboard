/// <reference types="bun" />
import { expect, test } from 'bun:test';
import { relativeTime } from './comments.js';

const now = Date.parse('2026-12-04T12:00:00Z');
const ago = (ms: number) => new Date(now - ms).toISOString();
const MIN = 60_000;

test('under a minute reads just now, and so does a clock that runs behind', () => {
  expect(relativeTime(ago(30_000), now)).toBe('just now');
  expect(relativeTime(ago(-5 * MIN), now)).toBe('just now');
});

test('minutes up to the hour', () => {
  expect(relativeTime(ago(MIN), now)).toBe('1m ago');
  expect(relativeTime(ago(59 * MIN), now)).toBe('59m ago');
});

test('hours up to the day, rounded', () => {
  expect(relativeTime(ago(60 * MIN), now)).toBe('1h ago');
  expect(relativeTime(ago(90 * MIN), now)).toBe('2h ago');
  expect(relativeTime(ago(23 * 60 * MIN), now)).toBe('23h ago');
});

test('days after that, rounded', () => {
  expect(relativeTime(ago(47 * 60 * MIN), now)).toBe('47h ago');
  expect(relativeTime(ago(48 * 60 * MIN), now)).toBe('2d ago');
  expect(relativeTime(ago(72 * 60 * MIN), now)).toBe('3d ago');
});

test('a date once it is more than 30 days old', () => {
  expect(relativeTime(ago(30 * 24 * 60 * MIN), now)).toBe('30d ago');
  expect(relativeTime('2023-11-08T12:00:00Z', now)).toBe('8 Nov 2023');
});
