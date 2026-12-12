import { describe, expect, test } from 'bun:test';
import { changesBetween } from './changelog-range.js';

const release = (version: string, notes: string) => ({
  version,
  date: '2026-01-01',
  url: `https://github.com/o/r/releases/tag/v${version}`,
  notes,
});

// Newest first, as changelog.json is.
const releases = [
  release('1.3.0', '### Features\n\n* three\n\n### Bug Fixes\n\n* fix three'),
  release('1.2.1', '### Bug Fixes\n\n* fix two'),
  release(
    '1.2.0',
    '### Performance Improvements\n\n* fast\n\n### Features\n\n* two',
  ),
  release('1.1.0', '### Features\n\n* one, which the page already has'),
];

describe('changesBetween', () => {
  test('merges everything after the loaded release under one heading each', () => {
    expect(changesBetween(releases, '1.1.0', '1.3.0')).toBe(
      [
        '### Features\n\n* three\n* two',
        '### Bug Fixes\n\n* fix three\n* fix two',
        '### Performance Improvements\n\n* fast',
      ].join('\n\n'),
    );
  });

  test('puts breaking changes first, as the changelog does', () => {
    const list = [
      release('3.0.0', '### ⚠ BREAKING CHANGES\n\n* gone'),
      release('2.1.0', '### Features\n\n* new'),
      release('2.0.0', ''),
    ];
    expect(changesBetween(list, '2.0.0', '3.0.0')).toBe(
      '### ⚠ BREAKING CHANGES\n\n* gone\n\n### Features\n\n* new',
    );
  });

  test('stops at the release the server runs', () => {
    expect(changesBetween(releases, '1.2.0', '1.2.1')).toBe(
      '### Bug Fixes\n\n* fix two',
    );
  });

  test('keeps text above the first heading', () => {
    const list = [release('2.0.0', 'Read this first.'), release('1.0.0', '')];
    expect(changesBetween(list, '1.0.0', '2.0.0')).toBe('Read this first.');
  });

  test('says nothing when either release is not listed', () => {
    expect(changesBetween(releases, '0.9.0', '1.3.0')).toBeNull();
    expect(changesBetween(releases, '1.1.0', '9.0.0')).toBeNull();
  });

  test('says nothing for a step back', () => {
    expect(changesBetween(releases, '1.3.0', '1.1.0')).toBeNull();
  });
});
