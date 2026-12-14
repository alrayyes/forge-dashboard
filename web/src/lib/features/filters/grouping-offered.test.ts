/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { groupingOffered } from './offers';

// The saved grouping waits, and the list stays flat, until it would split the
// rows (#4680).

const row = (repo: string, forge = 'github', milestone?: unknown) => ({
  forge,
  repo,
  milestone,
});

describe('groupingOffered', () => {
  test('offers repository grouping over rows from two repositories', () => {
    expect(groupingOffered('repo', [row('a/x'), row('a/y')])).toBe('repo');
  });

  test('keeps the list flat for repository grouping over one repository', () => {
    expect(groupingOffered('repo', [row('a/x'), row('a/x')])).toBe('');
  });

  test('offers forge grouping over rows from two forges', () => {
    expect(groupingOffered('forge', [row('a/x'), row('a/x', 'forgejo')])).toBe(
      'forge',
    );
  });

  test('keeps the list flat for forge grouping over one forge', () => {
    expect(groupingOffered('forge', [row('a/x'), row('a/y')])).toBe('');
  });

  test('offers milestone grouping once one row is in a milestone', () => {
    expect(
      groupingOffered('milestone', [row('a/x'), row('a/x', 'github', {})]),
    ).toBe('milestone');
  });

  test('keeps the list flat for milestone grouping when no row is in one', () => {
    expect(groupingOffered('milestone', [row('a/x'), row('a/y')])).toBe('');
  });

  test('offers nothing when nothing is saved', () => {
    expect(groupingOffered('', [row('a/x'), row('a/y')])).toBe('');
  });
});
