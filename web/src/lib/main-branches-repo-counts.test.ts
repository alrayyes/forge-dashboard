import { describe, expect, test } from 'bun:test';
import { repoCounts } from './main-branches';

describe('repoCounts', () => {
  test('a public repository shows both counts, the large one shortened', () => {
    expect(
      repoCounts({ visibility: 'public', stars: 1200, forks: 86 }),
    ).toEqual([
      { icon: 'star', text: '1.2k', label: '1200 stars' },
      { icon: 'fork', text: '86', label: '86 forks' },
    ]);
  });

  test('a count of one is named in the singular', () => {
    expect(
      repoCounts({ visibility: 'public', stars: 1, forks: 1 }).map(
        (c) => c.label,
      ),
    ).toEqual(['1 star', '1 fork']);
  });

  test('a count of zero is left out', () => {
    expect(
      repoCounts({ visibility: 'public', stars: 3 }).map((c) => c.icon),
    ).toEqual(['star']);
    expect(repoCounts({ visibility: 'public' })).toEqual([]);
  });

  test.each(['private', 'internal', undefined] as const)(
    'nothing is shown for a repository whose visibility is %s',
    (visibility) => {
      expect(repoCounts({ visibility, stars: 3, forks: 2 })).toEqual([]);
    },
  );
});
