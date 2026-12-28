import { describe, expect, test } from 'bun:test';
import {
  applyFilter,
  authorOptions,
  committedOffered,
  DEFAULT_FILTER,
  filterFromState,
  filterToState,
  isFiltered,
  type MainBranch,
  sharedAuthor,
} from './main-branches';

// The author and commit date filters on Main branches (#6163).

const NOW = Date.now();
const before = (minutes: number) =>
  new Date(NOW - minutes * 60_000).toISOString();

const row = (name: string, author: string, committedAt: string | null) =>
  ({
    forge: 'github',
    fullName: `acme/${name}`,
    branch: 'main',
    status: 'passed',
    commit: { sha: 'd98f3c2', subject: 'fix: x', author, committedAt },
    failingJobs: [],
    checks: {},
  }) as unknown as MainBranch;

const ROWS = [
  row('a', 'Ann', before(10)),
  row('b', 'dependabot[bot]', before(600)),
  row('c', 'Ann', before(5000)),
  row('d', 'bo', before(60 * 24 * 90)),
  row('e', '', null),
];

const names = (rows: MainBranch[]) => rows.map((b) => b.fullName.slice(5));
const filtered = (over: Partial<typeof DEFAULT_FILTER>) =>
  names(applyFilter(ROWS, { ...DEFAULT_FILTER, ...over }));

describe('author and commit date', () => {
  test('keeps rows by any picked author', () => {
    expect(filtered({ author: 'github:ann' })).toEqual(['a', 'c']);
    expect(filtered({ author: 'github:ann\ngithub:bo' })).toEqual([
      'a',
      'c',
      'd',
    ]);
  });

  test('keeps rows committed inside the range, never an undated one', () => {
    expect(filtered({ committed: '60' })).toEqual(['a']);
    expect(filtered({ committed: '1440' })).toEqual(['a', 'b']);
    expect(filtered({ committed: '10080' })).toEqual(['a', 'b', 'c']);
    expect(filtered({ committed: '43200' })).toEqual(['a', 'b', 'c']);
  });

  test('either one counts as filtered', () => {
    expect(isFiltered({ ...DEFAULT_FILTER, author: 'github:ann' })).toBe(true);
    expect(isFiltered({ ...DEFAULT_FILTER, committed: '60' })).toBe(true);
  });

  test('offers each author once, counted by the other filters, bots tagged', () => {
    expect(
      authorOptions(ROWS, { ...DEFAULT_FILTER, committed: '10080' }).map(
        (c) => [c.value, c.text, c.detail, c.tag],
      ),
    ).toEqual([
      ['github:ann', 'Ann', '2', undefined],
      ['github:dependabot[bot]', 'dependabot', '1', 'bot'],
    ]);
  });

  test('a picked author nothing matches stays, at zero', () => {
    expect(
      authorOptions(ROWS, {
        ...DEFAULT_FILTER,
        author: 'github:gone',
        committed: '60',
      }).map((c) => [c.value, c.detail]),
    ).toEqual([
      ['github:ann', '1'],
      ['github:gone', '0'],
    ]);
  });

  const at = new Date(NOW).toISOString();
  const only = [row('a', 'Ann', at), row('b', 'Ann', at)];
  const unsigned = row('c', '', at);

  test('names the one author every row left is by, else none', () => {
    expect(sharedAuthor(only, DEFAULT_FILTER)).toBe('github:ann');
    expect(sharedAuthor(ROWS, DEFAULT_FILTER)).toBeUndefined();
    expect(sharedAuthor([...only, unsigned], DEFAULT_FILTER)).toBeUndefined();
    expect(sharedAuthor([], DEFAULT_FILTER)).toBeUndefined();
  });

  test('offers the ranges some row is in, and the picked one', () => {
    expect([...committedOffered(ROWS.slice(1), DEFAULT_FILTER)]).toEqual([
      '1440',
      '10080',
      '43200',
    ]);
    expect([
      ...committedOffered(ROWS.slice(3), {
        ...DEFAULT_FILTER,
        committed: '60',
      }),
    ]).toEqual(['60']);
  });

  test('is saved and read back; a bad value reads as unset', () => {
    const filter = {
      ...DEFAULT_FILTER,
      author: 'github:ann\ngithub:bo',
      committed: '1440',
    };
    expect(filterFromState(filterToState(filter))).toEqual(filter);
    expect(filterFromState({ committed: '7' }).committed).toBe('');
  });
});
