/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import { parseChangelog, splitReleases } from './changelog-json';

const head = (v: string) =>
  `## [${v}](https://github.com/o/r/compare/v0...v${v}) (2026-10-03)`;

describe('parseChangelog', () => {
  test('splits releases at their headings', () => {
    const md = `# Changelog\n\n${head('2.0.0')}\n\n* a\n\n${head('1.0.0')}\n\n* b\n`;
    expect(parseChangelog(md).map((r) => [r.version, r.notes])).toEqual([
      ['2.0.0', '* a'],
      ['1.0.0', '* b'],
    ]);
  });

  test('keeps a "## " line inside the notes that is not a release heading', () => {
    const md = `${head('2.0.0')}\n\n* a\n\n## Upgrading\n\n* b\n\n${head('1.0.0')}\n\n* c\n`;
    const releases = parseChangelog(md);
    expect(releases.map((r) => r.version)).toEqual(['2.0.0', '1.0.0']);
    expect(releases[0].notes).toBe('* a\n\n## Upgrading\n\n* b');
  });
});

describe('splitReleases', () => {
  const releases = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      version: `${n - i}.0.0`,
      date: '2026-10-03',
      url: '',
      notes: '* a',
    }));

  // The page's first file holds only what it first shows (#8706).
  test('puts the newest twenty first, with the total, and the rest apart', () => {
    const all = releases(23);
    const { first, older } = splitReleases(all);
    expect(first).toEqual({ releases: all.slice(0, 20), total: 23 });
    expect(older).toEqual({ releases: all.slice(20) });
  });

  // The page reads the project from a GitHub release, which the newest twenty
  // may not hold.
  test('names an older GitHub release when none of the newest is one', () => {
    const url = 'https://github.com/o/r/releases/tag/v1.0.0';
    const all = releases(23);
    all[22] = { ...all[22], url };
    expect(splitReleases(all).first.projectRelease).toBe(url);
  });

  test('names none when one of the newest is on GitHub', () => {
    const all = releases(23).map((r) => ({
      ...r,
      url: 'https://github.com/o/r/releases/tag/v1.0.0',
    }));
    expect(splitReleases(all).first.projectRelease).toBeUndefined();
  });

  test('leaves the older file empty for a short history', () => {
    const { first, older } = splitReleases(releases(2));
    expect(first.total).toBe(2);
    expect(older.releases).toEqual([]);
  });
});
