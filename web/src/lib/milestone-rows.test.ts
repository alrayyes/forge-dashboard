import { describe, expect, test } from 'bun:test';
import type { LinkedPullRequest } from './linked-pull-requests.js';
import type { MilestoneIssue } from './milestone-issues.js';
import {
  closedByPill,
  groupOf,
  linkedFor,
  rowKeyOf,
} from './milestone-rows.js';

const issue = (over: Record<string, unknown> = {}) =>
  ({
    forge: 'github',
    repo: 'o/api',
    number: 7,
    state: 'open',
    title: 'Search forgets the filter',
    linked: [],
    closedBy: null,
    ...over,
  }) as unknown as MilestoneIssue;

const pr = (number: number, over: Record<string, unknown> = {}) =>
  ({
    forge: 'github',
    repo: 'o/api',
    number,
    draft: false,
    ci: 'success',
    checks: { passed: 2, running: 0, waiting: 0, failed: 0 },
    awaitingWorkflowApproval: false,
    pageUrl: `/pull-requests.html?pr=${number}`,
    ...over,
  }) as unknown as LinkedPullRequest;

describe('rowKeyOf', () => {
  test('is the key the pull request lists use', () => {
    expect(rowKeyOf(issue())).toBe('github:o/api#7');
  });
});

describe('groupOf', () => {
  test('splits the issues by state, in the order they came', () => {
    const items = [
      issue({ number: 1 }),
      issue({ number: 2, state: 'closed' }),
      issue({ number: 3 }),
    ];
    expect(groupOf(items, 'open').map((i) => i.number)).toEqual([1, 3]);
    expect(groupOf(items, 'closed').map((i) => i.number)).toEqual([2]);
  });
});

describe('linkedFor', () => {
  const map = { 'github:o/api#20': pr(20), 'github:o/api#21': pr(21) };
  test('looks each key up in the reply and groups by relation', () => {
    const got = linkedFor(
      issue({
        linked: [
          { key: 'github:o/api#20', relation: 'closes' },
          { key: 'github:o/api#21', relation: 'references' },
        ],
      }),
      map,
    );
    expect(got.closes.map((p) => p.number)).toEqual([20]);
    expect(got.refs.map((p) => p.number)).toEqual([21]);
    expect(got.mentions).toEqual([]);
  });
  test('a key the reply does not hold is left out', () => {
    const got = linkedFor(
      issue({ linked: [{ key: 'github:o/api#99', relation: 'closes' }] }),
      map,
    );
    expect(got.closes).toEqual([]);
  });
});

describe('closedByPill', () => {
  test('a pull request of the same repository reads as its number', () => {
    const pill = closedByPill(
      { repo: 'o/api', number: 30, url: 'https://forge/pull/30' },
      'o/api',
    );
    expect(pill.href).toBe('https://forge/pull/30');
    expect(pill.newTab).toBe(true);
    expect(pill.word).toBe('Closed by');
    expect(pill.name).toBe('Closed by pull request #30');
  });
  test('another repository is named', () => {
    const pill = closedByPill(
      { repo: 'o/web', number: 3, url: 'https://forge/pull/3' },
      'o/api',
    );
    expect(pill.name).toBe('Closed by pull request o/web#3');
    expect(pill.repoRef).toEqual({ repo: 'o/web', number: '#3' });
  });
});
