/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  applyBoardFacts,
  applySubjectEvent,
  type StreamSnapshot,
} from './subject-events';

const pr = (number: number, updatedAt: string, title = `pr ${number}`) => ({
  forge: 'f',
  repo: 'o/r',
  number,
  updatedAt,
  title,
});
const issue = (number: number, updatedAt: string) => ({
  forge: 'f',
  repo: 'o/r',
  number,
  updatedAt,
});
const branch = (name: string, status: string) => ({
  forge: 'f',
  fullName: 'o/r',
  branch: name,
  status,
});

function snapshot(): StreamSnapshot {
  return {
    generatedAt: '2026-12-04T10:00:00Z',
    openIssueCount: 1,
    pullRequests: [
      pr(3, '2026-12-04T09:00:00Z'),
      pr(2, '2026-12-04T08:00:00Z'),
      pr(1, '2026-12-04T07:00:00Z'),
    ],
    issues: [issue(9, '2026-12-04T09:00:00Z')],
    mainBranchPage: { branches: [branch('main', 'success')] },
  };
}

describe('applySubjectEvent', () => {
  test('a changed pull request replaces only its own entry, in place', () => {
    const before = snapshot();
    const next = applySubjectEvent(before, {
      kind: 'pullRequest',
      forge: 'f',
      repo: 'o/r',
      number: 2,
      removed: false,
      pullRequest: pr(2, '2026-12-04T08:00:00Z', 'renamed'),
    });
    expect(next.pullRequests?.map((p) => p.title)).toEqual([
      'pr 3',
      'renamed',
      'pr 1',
    ]);
    // The untouched entries are the very same objects, and the input is kept.
    expect(next.pullRequests?.[0]).toBe(before.pullRequests?.[0]);
    expect(next.issues).toBe(before.issues);
    expect(before.pullRequests?.[1]?.title).toBe('pr 2');
  });

  test('a changed pull request with newer activity moves to its place', () => {
    const next = applySubjectEvent(snapshot(), {
      kind: 'pullRequest',
      forge: 'f',
      repo: 'o/r',
      number: 1,
      removed: false,
      pullRequest: pr(1, '2026-12-04T09:30:00Z'),
    });
    expect(next.pullRequests?.map((p) => p.number)).toEqual([1, 3, 2]);
  });

  test('a new pull request is added by its time', () => {
    const next = applySubjectEvent(snapshot(), {
      kind: 'pullRequest',
      forge: 'f',
      repo: 'o/r',
      number: 4,
      removed: false,
      pullRequest: pr(4, '2026-12-04T07:30:00Z'),
    });
    expect(next.pullRequests?.map((p) => p.number)).toEqual([3, 2, 4, 1]);
  });

  test('a removed pull request is dropped', () => {
    const next = applySubjectEvent(snapshot(), {
      kind: 'pullRequest',
      forge: 'f',
      repo: 'o/r',
      number: 2,
      removed: true,
    });
    expect(next.pullRequests?.map((p) => p.number)).toEqual([3, 1]);
  });

  test('removing a subject the page never had changes nothing', () => {
    const before = snapshot();
    const next = applySubjectEvent(before, {
      kind: 'pullRequest',
      forge: 'f',
      repo: 'o/r',
      number: 77,
      removed: true,
    });
    expect(next.pullRequests).toEqual(before.pullRequests);
  });

  test('the same number in another repo or forge is another subject', () => {
    const before = snapshot();
    before.pullRequests = [
      ...(before.pullRequests ?? []),
      { ...pr(2, '2026-12-04T06:00:00Z'), repo: 'o/other' },
    ];
    const next = applySubjectEvent(before, {
      kind: 'pullRequest',
      forge: 'f',
      repo: 'o/other',
      number: 2,
      removed: true,
    });
    expect(next.pullRequests?.map((p) => `${p.repo}#${p.number}`)).toEqual([
      'o/r#3',
      'o/r#2',
      'o/r#1',
    ]);
  });

  test('issues are applied to the issue list only', () => {
    const next = applySubjectEvent(snapshot(), {
      kind: 'issue',
      forge: 'f',
      repo: 'o/r',
      number: 10,
      removed: false,
      issue: issue(10, '2026-12-04T09:10:00Z'),
    });
    expect(next.issues?.map((i) => i.number)).toEqual([10, 9]);
    expect(next.pullRequests).toHaveLength(3);
  });

  test('a main branch is matched by repository and branch', () => {
    const changed = applySubjectEvent(snapshot(), {
      kind: 'mainBranch',
      forge: 'f',
      repo: 'o/r',
      branch: 'main',
      removed: false,
      mainBranch: branch('main', 'failure'),
    });
    expect(changed.mainBranchPage?.branches).toEqual([
      branch('main', 'failure'),
    ]);
    const added = applySubjectEvent(snapshot(), {
      kind: 'mainBranch',
      forge: 'f',
      repo: 'o/r',
      branch: 'develop',
      removed: false,
      mainBranch: branch('develop', 'success'),
    });
    expect(added.mainBranchPage?.branches).toHaveLength(2);
    const gone = applySubjectEvent(snapshot(), {
      kind: 'mainBranch',
      forge: 'f',
      repo: 'o/r',
      branch: 'main',
      removed: true,
    });
    expect(gone.mainBranchPage?.branches).toEqual([]);
  });

  test('a main branch changes under both names', () => {
    const before = {
      ...snapshot(),
      mainBranches: { branches: [branch('main', 'success')] },
    };
    const changed = applySubjectEvent(before, {
      kind: 'mainBranch',
      forge: 'f',
      repo: 'o/r',
      branch: 'main',
      removed: false,
      mainBranch: branch('main', 'failure'),
    });
    const want = [branch('main', 'failure')];
    expect(changed.mainBranches?.branches).toEqual(want);
    expect(changed.mainBranchPage?.branches).toEqual(want);
  });

  test('an unknown kind, or one with no data, leaves the snapshot as it is', () => {
    const before = snapshot();
    expect(
      applySubjectEvent(before, {
        kind: 'discussion',
        forge: 'f',
        repo: 'o/r',
        number: 1,
        removed: false,
      }),
    ).toBe(before);
    expect(
      applySubjectEvent(before, {
        kind: 'pullRequest',
        forge: 'f',
        repo: 'o/r',
        number: 1,
        removed: false,
      }),
    ).toBe(before);
  });
});

describe('applyBoardFacts', () => {
  test('replaces the facts and leaves every subject alone', () => {
    const before = snapshot();
    const next = applyBoardFacts(before, {
      generatedAt: '2026-12-04T10:05:00Z',
      openIssueCount: 4,
    });
    expect(next.generatedAt).toBe('2026-12-04T10:05:00Z');
    expect(next.openIssueCount).toBe(4);
    expect(next.pullRequests).toBe(before.pullRequests);
    expect(next.issues).toBe(before.issues);
    expect(next.mainBranchPage).toBe(before.mainBranchPage);
  });

  test('a fact the event no longer carries is dropped, not kept', () => {
    const before = { ...snapshot(), sharedFailure: { path: 'error' } };
    const next = applyBoardFacts(before, {
      generatedAt: '2026-12-04T10:05:00Z',
    });
    expect('sharedFailure' in next).toBe(false);
  });
});
