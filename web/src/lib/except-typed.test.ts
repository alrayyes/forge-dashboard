import { describe, expect, test } from 'bun:test';
import { exceptTyped } from './except-typed';

const sent = {
  githubUsername: 'first',
  githubToken: 'not-a-real-token',
  hideDependencyDashboard: false,
  ignoredTitles: ['^Weekly report'],
};

describe('exceptTyped', () => {
  test('a field left as it was sent takes the answer', () => {
    const answer = {
      githubUsername: '',
      githubToken: '',
      hideDependencyDashboard: true,
      ignoredTitles: [],
    };
    expect(exceptTyped(answer, sent, { ...sent })).toEqual(answer);
  });

  test('a field edited since it was sent is left alone', () => {
    const now = {
      githubUsername: 'first-more',
      githubToken: 'not-a-real-token-either',
      hideDependencyDashboard: true,
      ignoredTitles: ['^Weekly report', 'chore'],
    };
    const answer = {
      githubUsername: 'first',
      githubToken: '',
      hideDependencyDashboard: false,
      ignoredTitles: ['^Weekly report'],
    };
    expect(exceptTyped(answer, sent, now)).toEqual({});
  });

  test('each field is judged on its own', () => {
    const now = { ...sent, githubUsername: 'first-more' };
    const answer = { githubUsername: 'first', githubToken: '' };
    expect(exceptTyped(answer, sent, now)).toEqual({ githubToken: '' });
  });

  test('a field the answer says nothing about stays out', () => {
    expect(exceptTyped({}, sent, { ...sent })).toEqual({});
  });

  // A list is the same when its entries are, whichever array holds them.
  test.each([
    ['the same entries in a new list', ['^Weekly report'], true],
    ['an entry replaced', ['chore'], false],
    ['an entry removed', [], false],
  ])('%s', (_, ignoredTitles, takes) => {
    const answer = { ignoredTitles: ['answered'] };
    expect(exceptTyped(answer, sent, { ...sent, ignoredTitles })).toEqual(
      takes ? answer : {},
    );
  });

  test('a list in another order counts as edited', () => {
    const two = { ignoredTitles: ['a', 'b'] };
    const swapped = { ignoredTitles: ['b', 'a'] };
    expect(exceptTyped({ ignoredTitles: [] }, two, swapped)).toEqual({});
  });
});
