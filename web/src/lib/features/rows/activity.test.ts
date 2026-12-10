import { expect, test } from 'bun:test';
import { activityTip, activityWord, authorParts, datedBy } from './activity.js';

test('the list sorted by Created dates a row by when it was opened', () => {
  expect(datedBy('created')).toBe('created');
});

test('every other sort dates a row by its last activity', () => {
  for (const sort of ['', 'repo', undefined, 'anything'])
    expect(datedBy(sort)).toBe('updated');
});

test('each date has its own word, since the cell has no caption', () => {
  expect(activityWord('updated')).toBe('updated');
  expect(activityWord('created')).toBe('opened');
  expect(activityWord('closed')).toBe('closed');
});

test('the tip gives both exact timestamps, opened first', () => {
  const said = (iso: string) => `at ${iso.slice(0, 10)}`;
  expect(
    activityTip(
      { createdAt: '2026-11-01T10:00:00Z', updatedAt: '2026-12-05T18:30:00Z' },
      said,
    ),
  ).toBe('Opened at 2026-11-01\nUpdated at 2026-12-05');
});

test('a forge name that ends in [bot] is shown as the name and a bot tag', () => {
  expect(authorParts('dependabot[bot]')).toEqual({
    name: 'dependabot',
    bot: true,
  });
  expect(authorParts('github-actions[bot]')).toEqual({
    name: 'github-actions',
    bot: true,
  });
});

test('an ordinary name, an empty one and a lone [bot] are left as they are', () => {
  expect(authorParts('ryan')).toEqual({ name: 'ryan', bot: false });
  expect(authorParts('')).toEqual({ name: '', bot: false });
  expect(authorParts('[bot]')).toEqual({ name: '[bot]', bot: false });
  expect(authorParts('a[bot]b')).toEqual({ name: 'a[bot]b', bot: false });
});
