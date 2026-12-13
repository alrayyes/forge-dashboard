import { describe, expect, mock, test } from 'bun:test';
import type { PullRequestItem } from '#lib/data/wire.js';
import { createPullRelated } from './pull-related.js';

const page = () => ({
  trackedRepo: () => true,
  followIssueFromDialog: mock(),
  warm: mock(),
  followReference: mock(() => false),
});

const pull = (extra: Partial<PullRequestItem>) =>
  ({ forge: 'github', repo: 'o/r', number: 7, ...extra }) as PullRequestItem;

const issue = (number: number) => ({
  repo: 'o/r',
  number,
  url: `https://example.test/o/r/issues/${number}`,
  pageUrl: `/issue/${number}`,
  state: 'open' as const,
});

describe('the Related band of a pull request', () => {
  test('is nothing when the pull request names no ticket', () => {
    expect(createPullRelated(page())(pull({}))).toBeUndefined();
  });

  test('has a row for each way a ticket is named, counted once each', () => {
    const band = createPullRelated(page())(
      pull({
        closesIssues: [{ ...issue(1), relation: 'closes' }],
        refsIssues: [{ ...issue(2), relation: 'refs' }],
        mentionsIssues: [{ ...issue(1), relation: 'mentions', tracked: true }],
      } as Partial<PullRequestItem>),
    );
    expect(band?.rows.map((row) => row.relation)).toEqual([
      'closes',
      'refs',
      'mentions',
    ]);
    expect(band?.count).toBe(2);
  });
});
