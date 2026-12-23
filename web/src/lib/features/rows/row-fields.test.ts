/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { rowFields, showAuthor, showMilestone, showRepo } from './row-fields';

describe('showRepo', () => {
  test('is off when the filter picks exactly one repo', () => {
    expect(showRepo('a:acme/one')).toBe(false);
  });
  test('is on with no pick', () => {
    expect(showRepo(undefined)).toBe(true);
    expect(showRepo('')).toBe(true);
  });
  test('is on with several repos picked', () => {
    expect(showRepo('a:acme/one\na:acme/two')).toBe(true);
  });
});

describe('showAuthor', () => {
  test('is off when the filter picks exactly one author', () => {
    expect(showAuthor('a:ann')).toBe(false);
  });
  test('is on with none or several picked', () => {
    expect(showAuthor(undefined)).toBe(true);
    expect(showAuthor('a:ann\na:bob')).toBe(true);
  });
});

test('rowFields reads all the decisions at once', () => {
  expect(rowFields({ repo: 'x', author: '' })).toEqual({
    forge: true,
    repo: false,
    logo: false,
    author: true,
    milestone: true,
  });
});

// The name is the redundant part when one repo is picked; the logo is a mark
// of the row, so a pull request row keeps it whatever the filters settle.
test('a pull request row keeps its logo when the name is left off', () => {
  const picked = { repo: 'a:acme/one' };
  expect(rowFields(picked, '', true).logo).toBe(true);
  expect(rowFields(picked, '', true).repo).toBe(false);
});

// A heading already names the repo, with its logo, so the rows leave both.
test('a pull request list grouped by repo leaves the logo to the heading', () => {
  expect(rowFields({}, 'repo', true).logo).toBe(false);
  expect(rowFields({}, 'forge', true).logo).toBe(true);
});

test('an issue row leaves its logo off with its name', () => {
  const picked = { repo: 'a:acme/one' };
  expect(rowFields(picked).logo).toBe(false);
  expect(rowFields({}).logo).toBe(true);
});

test('a list grouped by repo leaves the repo name to the heading', () => {
  expect(showRepo('', 'repo')).toBe(false);
  expect(showRepo('', 'forge')).toBe(true);
  expect(showRepo('a\nb', 'repo')).toBe(false);
  expect(rowFields({}, 'repo').repo).toBe(false);
  expect(rowFields({}, 'forge').repo).toBe(true);
});

// The mark is the row's one forge cue, as on Branches: it does not depend on how
// many forges the rows come from, the filters, the grouping or the page
// (#8382, reversing #5857 and #6285).
test('the forge field is always on', () => {
  for (const groupBy of ['', 'repo', 'forge', 'milestone'] as const)
    for (const pulls of [false, true])
      expect(
        rowFields({ repo: 'a:x/y', author: 'a:z' }, groupBy, pulls).forge,
      ).toBe(true);
});

test('a list grouped by milestone leaves the milestone to the heading', () => {
  expect(showMilestone('milestone')).toBe(false);
  expect(showMilestone('repo')).toBe(true);
  expect(showMilestone('')).toBe(true);
  expect(rowFields({}, 'milestone').milestone).toBe(false);
});
