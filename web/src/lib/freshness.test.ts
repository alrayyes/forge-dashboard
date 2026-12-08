/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { FRESH, heard, isNotUpdating, streamDown, streamUp } from './freshness';

// #6135: the live control has to notice that nothing arrives any more.
describe('isNotUpdating', () => {
  test('is false before anything was heard', () => {
    expect(isNotUpdating(FRESH, 1_000_000)).toBe(false);
  });

  test('is true once the last answer is older than two read intervals', () => {
    const f = heard(FRESH, 1000);
    expect(isNotUpdating(f, 61_000)).toBe(false);
    expect(isNotUpdating(f, 61_001)).toBe(true);
  });

  test('is false again after the next answer', () => {
    const f = heard(heard(FRESH, 0), 90_000);
    expect(isNotUpdating(f, 90_001)).toBe(false);
  });

  test('is true once the stream is down for longer than one interval', () => {
    // A later error does not restart the wait.
    const f = streamDown(streamDown(heard(FRESH, 40_000), 10_000), 39_000);
    expect(isNotUpdating(f, 40_000)).toBe(false);
    expect(isNotUpdating(f, 40_001)).toBe(true);
    expect(isNotUpdating(streamUp(f), 40_001)).toBe(false);
  });

  // The 2s advice of a first load would call a held first read an outage.
  test('never waits less than the steady read interval', () => {
    expect(isNotUpdating(heard(FRESH, 0, 2), 20_000)).toBe(false);
    expect(isNotUpdating(heard(FRESH, 0, 2), 60_001)).toBe(true);
    expect(isNotUpdating(heard(FRESH, 0, 120), 60_001)).toBe(false);
  });

  // A hidden tab's timers run about once a minute, so the gap between polls
  // says nothing until the tab has been in view again.
  test('counts the silence from when the tab came back into view', () => {
    const f = heard(FRESH, 0);
    expect(isNotUpdating(f, 300_000, 300_000)).toBe(false);
    expect(isNotUpdating(f, 360_001, 300_000)).toBe(true);
    // A stream that is down was down all along.
    expect(isNotUpdating(streamDown(f, 0), 300_000, 300_000)).toBe(true);
  });
});
