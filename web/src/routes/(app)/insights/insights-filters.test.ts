/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import type { Schema } from '#lib/data/api.js';
import { insightsIssueFilters } from '#lib/features/insights/index.js';
import { matchesFilters } from '#lib/filters.js';

// The issue board's own rules as the Insights charts apply them (#7597). The
// page has no control for the references pick or the title-hide rule, so a
// value saved on the Issues page must not narrow what the charts count.

type Closed = Schema<'ClosedIssue'>;

const closed: Closed = {
  forge: 'github',
  repo: 'alrayyes/app',
  number: 1,
  title: 'An issue',
  url: 'https://example.test/1',
  author: 'someone',
  authorAvatarUrl: '',
  labels: [],
  createdAt: '2026-01-01T00:00:00Z',
  closedAt: '2026-12-19T10:00:00Z',
  closeReason: 'completed',
};

const passes = (issue: Record<string, string>) =>
  matchesFilters(
    { ...closed, updatedAt: closed.closedAt },
    false,
    {},
    insightsIssueFilters(issue),
  );

describe('insightsIssueFilters', () => {
  test('a saved "has a referencing pull request" pick does not drop a closed issue', () => {
    expect(passes({ refBy: 'yes' })).toBe(true);
  });

  test('a saved title-hide rule does not drop an issue', () => {
    expect(passes({ hideTitleRegex: 'issue' })).toBe(true);
  });

  test('a saved Blocked pick does not drop a closed issue', () => {
    expect(passes({ blocked: 'blocked' })).toBe(true);
    expect(passes({ blocked: 'can-start' })).toBe(true);
  });

  test('keeps the Dependency Dashboard choice the page does show', () => {
    expect(insightsIssueFilters({ hideDependencyDashboard: '1' })).toEqual({
      hideDependencyDashboard: '1',
      refBy: '',
      blocked: '',
      hideTitleRegex: '',
    });
  });
});
