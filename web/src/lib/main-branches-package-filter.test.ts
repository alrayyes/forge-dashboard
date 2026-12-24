/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';
import {
  type PublishedPackage,
  withPackageTypes,
} from './main-branch-packages';
import {
  applyFilter,
  chipCounts,
  DEFAULT_FILTER,
  filterFromState,
  filterToState,
  isFiltered,
  type MainBranch,
} from './main-branches';

// Narrowing the Branches page by the package type a release published (#8484).

const row = (name: string, tag?: string, status = 'passed') =>
  ({
    forge: 'github',
    fullName: `acme/${name}`,
    branch: 'main',
    status,
    failingJobs: [],
    latestRelease: tag ? { tag } : undefined,
  }) as unknown as MainBranch;

const pkg = (name: string, type: string, version = '1.0.0') =>
  ({
    forge: 'github',
    fullName: `acme/${name}`,
    type,
    name,
    version,
    url: '',
    at: '2026-12-20T09:00:00Z',
  }) as PublishedPackage;

const rows = [
  row('api', 'v1.0.0'),
  row('web', 'v1.0.0', 'failed'),
  row('old', 'v1.0.0'),
  row('quiet'),
];
const published = [
  pkg('api', 'container'),
  pkg('web', 'npm'),
  pkg('web', 'container'),
  pkg('web', 'pypi'),
  pkg('old', 'npm', '0.9.0'),
];
const typed = withPackageTypes(rows, published);
const names = (list: MainBranch[]) => list.map((b) => b.fullName.slice(5));
const pick = (type: string) => ({ ...DEFAULT_FILTER, package: type });

describe('the package filter', () => {
  test('a type keeps the rows whose release published it, however many types they have', () => {
    expect(names(applyFilter(typed, pick('pypi')))).toEqual(['web']);
    expect(names(applyFilter(typed, pick('container')))).toEqual([
      'api',
      'web',
    ]);
  });

  test('None keeps the rows that draw no package pill', () => {
    expect(names(applyFilter(typed, pick('none')))).toEqual(['old', 'quiet']);
  });

  test('a pick waits for the packages to be read', () => {
    const unread = withPackageTypes(rows, null);

    expect(applyFilter(unread, pick('npm'))).toHaveLength(4);
  });

  test('the counts follow the other filters, not the group itself', () => {
    expect(chipCounts(typed, pick('npm')).package).toEqual({
      all: 4,
      none: 2,
      types: { container: 2, npm: 1, pypi: 1 },
    });
    expect(
      chipCounts(typed, { ...DEFAULT_FILTER, status: 'failed' }).package,
    ).toEqual({ all: 1, none: 0, types: { container: 1, npm: 1, pypi: 1 } });
    expect(chipCounts(typed, pick('npm')).status.total).toBe(1);
  });

  test('a pick is a set filter, and is saved', () => {
    expect(isFiltered(pick('npm'))).toBe(true);
    expect(filterFromState(filterToState(pick('npm'))).package).toBe('npm');
  });

  test('a saved value that is no package type reads as Any', () => {
    expect(filterFromState({ package: 'no such\nthing' }).package).toBe('all');
    expect(filterFromState({}).package).toBe('all');
  });
});
