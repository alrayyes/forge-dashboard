import { describe, expect, test } from 'bun:test';
import { exceptTyped } from './except-typed';

const sent = {
  forgejoUrl: 'first',
  botRebaseLabel: 'retry',
  hideDependencyDashboard: false,
  ignoredTitles: ['^Weekly report'],
};

describe('exceptTyped', () => {
  test('a field left as it was sent takes the answer', () => {
    const answer = {
      forgejoUrl: '',
      botRebaseLabel: '',
      hideDependencyDashboard: true,
      ignoredTitles: [],
    };
    expect(exceptTyped(answer, sent, { ...sent })).toEqual(answer);
  });

  test('a field edited since it was sent is left alone', () => {
    const now = {
      forgejoUrl: 'first-more',
      botRebaseLabel: 'retry-more',
      hideDependencyDashboard: true,
      ignoredTitles: ['^Weekly report', 'chore'],
    };
    const answer = {
      forgejoUrl: 'first',
      botRebaseLabel: '',
      hideDependencyDashboard: false,
      ignoredTitles: ['^Weekly report'],
    };
    expect(exceptTyped(answer, sent, now)).toEqual({});
  });

  test('each field is judged on its own', () => {
    const now = { ...sent, forgejoUrl: 'first-more' };
    const answer = { forgejoUrl: 'first', botRebaseLabel: '' };
    expect(exceptTyped(answer, sent, now)).toEqual({ botRebaseLabel: '' });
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
