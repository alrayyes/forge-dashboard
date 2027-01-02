import { expect, test } from 'bun:test';
import { blockedByLabel } from './blocked-by.js';

const repo = 'demo-owner/demo-repo';

test('names a blocker in the same repository by its number', () => {
  expect(
    blockedByLabel({ open: 1, blockers: [{ repo, number: 46 }] }, repo),
  ).toBe('Blocked by #46');
});

test('names a blocker in another repository in full', () => {
  expect(
    blockedByLabel(
      { open: 1, blockers: [{ repo: 'demo-owner/other', number: 9 }] },
      repo,
    ),
  ).toBe('Blocked by demo-owner/other#9');
});

test('counts the blockers it does not name', () => {
  expect(
    blockedByLabel(
      {
        open: 3,
        blockers: [
          { repo, number: 46 },
          { repo, number: 47 },
        ],
      },
      repo,
    ),
  ).toBe('Blocked by #46 and 2 more');
});

test('says how many when none is named', () => {
  expect(blockedByLabel({ open: 2 }, repo)).toBe('Blocked by 2 issues');
  expect(blockedByLabel({ open: 1 }, repo)).toBe('Blocked by 1 issue');
});
