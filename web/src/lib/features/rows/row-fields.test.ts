/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  rowFields,
  showAuthor,
  showForgePill,
  showMilestone,
  showRepo,
} from './row-fields';

const rows = (...forges: string[]) => forges.map((forge) => ({ forge }));

describe('showForgePill', () => {
  test('is off when the rows are of one forge', () => {
    expect(showForgePill(rows('a', 'a', 'a'))).toBe(false);
  });
  test('is on when the rows are of several forges', () => {
    expect(showForgePill(rows('a', 'b'))).toBe(true);
  });
  test('is off for no rows: there is no row to draw it on', () => {
    expect(showForgePill([])).toBe(false);
  });
});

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
  expect(rowFields(rows('a', 'b'), { repo: 'x', author: '' })).toEqual({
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
  expect(rowFields(rows('a'), picked, '', 'pulls', true).logo).toBe(true);
  expect(rowFields(rows('a'), picked, '', 'pulls', true).repo).toBe(false);
});

// A heading already names the repo, with its logo, so the rows leave both.
test('a pull request list grouped by repo leaves the logo to the heading', () => {
  expect(rowFields(rows('a'), {}, 'repo', 'pulls', true).logo).toBe(false);
  expect(rowFields(rows('a'), {}, 'forge', 'pulls', true).logo).toBe(true);
});

test('an issue row leaves its logo off with its name', () => {
  const picked = { repo: 'a:acme/one' };
  expect(rowFields(rows('a'), picked).logo).toBe(false);
  expect(rowFields(rows('a'), {}).logo).toBe(true);
});

test('a list grouped by repo leaves the repo name to the heading', () => {
  expect(showRepo('', 'repo')).toBe(false);
  expect(showRepo('', 'forge')).toBe(true);
  expect(showRepo('a\nb', 'repo')).toBe(false);
  expect(rowFields(rows('a', 'b'), {}, 'repo').repo).toBe(false);
  expect(rowFields(rows('a', 'b'), {}, 'forge').repo).toBe(true);
});

// A bot pull request is often on one forge only, so counting the rows would
// leave off the one thing that says where a merge goes.
// https://github.com/alrayyes/forge-dashboard/issues/6285
test('the Bots page names the forge for rows of one forge', () => {
  expect(rowFields(rows('a', 'a'), {}, '', 'bots').forge).toBe(true);
  expect(rowFields(rows('a', 'a'), {}, '', 'pulls').forge).toBe(false);
});

test('a list grouped by milestone leaves the milestone to the heading', () => {
  expect(showMilestone('milestone')).toBe(false);
  expect(showMilestone('repo')).toBe(true);
  expect(showMilestone('')).toBe(true);
  expect(rowFields(rows('a'), {}, 'milestone').milestone).toBe(false);
});
