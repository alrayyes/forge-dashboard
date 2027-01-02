/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { resetForgeCapabilities } from '../../data/forges';
import { teachShippedForges } from '../../data/forges-fixture';
import { listEntries, listGroups, pageHolding } from './list-layout';

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

// What the list holds, in the order it is drawn. The browser tests cover the
// elements the board makes of it.

interface Row {
  forge: string;
  repo: string;
  number: number;
  stack?: { position: number; size: number } | null;
  stackedOn?: { number: number } | null;
}

const row = (number: number, over: Partial<Row> = {}): Row => ({
  forge: 'github',
  repo: 'acme/widgets',
  number,
  ...over,
});

/** A stack of `size` rows numbered from `first`, bottom first. */
const stack = (first: number, size: number): Row[] =>
  Array.from({ length: size }, (_, i) =>
    row(first + i, {
      stack: { position: i + 1, size },
      stackedOn: i === 0 ? null : { number: first + i - 1 },
    }),
  );

describe('listEntries', () => {
  test('keeps rows that are in no stack as they came', () => {
    const rows = [row(2), row(1)];

    expect(listEntries(rows, rows, true)).toEqual([
      { kind: 'single', item: rows[0] },
      { kind: 'single', item: rows[1] },
    ]);
  });

  test('keeps a stack whole, saying which members matched', () => {
    const [bottom, top] = stack(1, 2);

    expect(listEntries([top], [bottom, top], true)).toEqual([
      {
        kind: 'stack',
        members: [
          { item: bottom, matched: false },
          { item: top, matched: true },
        ],
      },
    ]);
  });

  test('does not stack a list that has no stacks, such as issues', () => {
    const rows = stack(1, 2);

    expect(listEntries(rows, rows, false)).toEqual([
      { kind: 'single', item: rows[0] },
      { kind: 'single', item: rows[1] },
    ]);
  });
});

describe('listGroups', () => {
  test('groups by repository, ordered by the name the heading reads', () => {
    const rows = [
      row(1, { forge: 'forgejo', repo: 'zed/last' }),
      row(2, { forge: 'github', repo: 'acme/first' }),
      row(3, { forge: 'forgejo', repo: 'zed/last' }),
    ];

    expect(listGroups(rows, rows, 'repo', true)).toEqual([
      {
        name: 'acme/first',
        forge: 'github',
        repo: 'acme/first',
        count: 1,
        entries: [{ kind: 'single', item: rows[1] }],
      },
      {
        name: 'zed/last',
        forge: 'forgejo',
        repo: 'zed/last',
        count: 2,
        entries: [
          { kind: 'single', item: rows[0] },
          { kind: 'single', item: rows[2] },
        ],
      },
    ]);
  });

  test('keeps a repository of the same name on two forges apart', () => {
    const rows = [row(1, { forge: 'github' }), row(1, { forge: 'forgejo' })];

    expect(
      listGroups(rows, rows, 'repo', true).map((g) => [g.forge, g.count]),
    ).toEqual([
      ['github', 1],
      ['forgejo', 1],
    ]);
  });

  test('groups by forge under the name the forge is shown by', () => {
    const rows = [
      row(1, { forge: 'github' }),
      row(2, { forge: 'forgejo' }),
      row(3, { forge: 'github', repo: 'acme/other' }),
    ];

    expect(
      listGroups(rows, rows, 'forge', true).map((g) => [g.name, g.count]),
    ).toEqual([
      ['Forgejo', 1],
      ['GitHub', 2],
    ]);
  });

  test('counts the rows that matched, not the stack members shown with them', () => {
    const [bottom, top] = stack(1, 2);
    const [group] = listGroups([top], [bottom, top], 'repo', true);

    expect(group.count).toBe(1);
    expect(group.entries.map((e) => e.kind)).toEqual(['stack']);
  });

  test('brings the whole stack into a group, counting only the rows that matched', () => {
    const rows = stack(1, 3);
    const [group] = listGroups([rows[1], rows[2]], rows, 'repo', true);

    expect(group.count).toBe(2);
    expect(group.entries).toEqual([
      {
        kind: 'stack',
        members: [
          { item: rows[0], matched: false },
          { item: rows[1], matched: true },
          { item: rows[2], matched: true },
        ],
      },
    ]);
  });

  test('does not stack the groups of a list that has no stacks', () => {
    const rows = stack(1, 2);
    const [group] = listGroups(rows, rows, 'repo', false);

    expect(group.entries).toEqual([
      { kind: 'single', item: rows[0] },
      { kind: 'single', item: rows[1] },
    ]);
  });

  test('is empty for no rows', () => {
    expect(listGroups([], [], 'repo', true)).toEqual([]);
  });
});

describe('pageHolding', () => {
  const rows = [...stack(1, 2), row(7)];
  const pages = listEntries(rows, rows, true).map((entry) => [entry]);

  test('counts pages from one', () => {
    expect(pageHolding(pages, 'github:acme/widgets#7')).toBe(2);
  });

  test('finds a member inside a stack', () => {
    expect(pageHolding(pages, 'github:acme/widgets#2')).toBe(1);
  });

  test('is zero for a row on no page', () => {
    expect(pageHolding(pages, 'github:acme/widgets#99')).toBe(0);
  });
});

describe('listEntries with same titles', () => {
  const update = (number: number, repo: string) => ({
    ...row(number, { repo }),
    title: 'Bump vite to v8.1.0',
    author: 'renovate[bot]',
  });
  const rows = [update(1, 'acme/api'), update(2, 'acme/web')];

  test('gathers them into one entry only where it is asked to', () => {
    const kinds = (sameTitle: boolean) =>
      listEntries(rows, rows, true, sameTitle).map((entry) => entry.kind);

    expect(kinds(true)).toEqual(['same-title']);
    expect(kinds(false)).toEqual(['single', 'single']);
  });

  test('leaves them in one list per repository when the list is grouped', () => {
    const entries = listGroups(rows, rows, 'forge', true).flatMap(
      (group) => group.entries,
    );

    expect(entries.map((entry) => entry.kind)).toEqual(['single', 'single']);
  });
});
