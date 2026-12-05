/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { closedCue, isClosedIssue, stateClause } from './issue-state';

// How a pill draws the state the server read for an issue it names. Only a
// closed issue changes the pill. `unknown` means the state was not read, so it
// draws like an open one: plain, never struck.

describe('isClosedIssue', () => {
  test('is true for closed only', () => {
    expect(isClosedIssue('closed')).toBe(true);
    expect(isClosedIssue('open')).toBe(false);
    expect(isClosedIssue('unknown')).toBe(false);
  });

  test('is false for a state an older server did not send', () => {
    expect(isClosedIssue(undefined)).toBe(false);
  });
});

describe('closedCue', () => {
  test('is the visible word for a closed issue and nothing otherwise', () => {
    expect(closedCue('closed')).toBe('closed');
    expect(closedCue('open')).toBeUndefined();
    expect(closedCue('unknown')).toBeUndefined();
    expect(closedCue(undefined)).toBeUndefined();
  });
});

describe('stateClause', () => {
  test('is the clause the accessible name carries for a closed issue', () => {
    expect(stateClause('closed')).toBe(', closed');
  });

  test('is empty for open and unknown, so their names do not change', () => {
    expect(stateClause('open')).toBe('');
    expect(stateClause('unknown')).toBe('');
    expect(stateClause(undefined)).toBe('');
  });
});
