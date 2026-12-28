/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { emptyView } from './features/filters/index.js';
import { resetForgeCapabilities } from './forges';
import { teachShippedForges } from './forges-fixture';
import {
  applyFilter,
  chipCounts,
  DEFAULT_FILTER,
  filterFromState,
  filterToState,
  isFiltered,
  type MainBranch,
} from './main-branches';
import { branchCauses } from './main-branches-no-match';
import { unreleasedLine } from './main-branches-unreleased';

// Merged work that is not released yet (#8046).

beforeEach(teachShippedForges);
afterEach(resetForgeCapabilities);

const NOW = Date.parse('2026-05-20T12:00:00Z');

const row = (name: string, commits?: number, forge = 'github'): MainBranch =>
  ({
    forge,
    fullName: name,
    url: `https://example.com/${name}`,
    failingJobs: [],
    status: 'passed',
    latestRelease: {
      tag: 'v2.4.1',
      url: `https://example.com/${name}/releases/tag/v2.4.1`,
    },
    unreleased: commits
      ? { commits, oldestCommittedAt: '2026-05-11T12:00:00Z' }
      : undefined,
  }) as unknown as MainBranch;

const pull = (number: number, extra: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: 'demo/api',
  number,
  url: `https://example.com/demo/api/pull/${number}`,
  kind: 'release' as const,
  ...extra,
});

describe('the row line', () => {
  test('counts the commits, names the release and ages the oldest one', () => {
    expect(unreleasedLine(row('demo/api', 5), [], NOW)).toEqual({
      count: '5 commits since',
      tag: 'v2.4.1',
      oldest: { iso: '2026-05-11T12:00:00Z', age: '9 d ago' },
      release: null,
    });
  });

  test('one commit is singular', () => {
    expect(unreleasedLine(row('demo/api', 1), [], NOW)?.count).toBe(
      '1 commit since',
    );
  });

  test('250 commits still have an age', () => {
    expect(
      unreleasedLine(row('demo/api', 250), [], NOW)?.oldest,
    ).not.toBeNull();
  });

  test('more than 250 commits have only the count', () => {
    const line = unreleasedLine(row('demo/api', 251), [], NOW);

    expect([line?.count, line?.oldest]).toEqual(['251 commits since', null]);
  });

  test('a release the server read no date for has no age', () => {
    const undated = {
      ...row('demo/api', 5),
      unreleased: { commits: 5, oldestCommittedAt: null },
    };

    expect(unreleasedLine(undated, [], NOW)?.oldest).toBeNull();
  });

  test('a comparison that could not be read says so, with no count or age', () => {
    const unread = {
      ...row('demo/api'),
      unreleased: { commits: 0, unknown: true, oldestCommittedAt: null },
    } as unknown as MainBranch;

    expect(unreleasedLine(unread, [], NOW)).toEqual({
      count: "couldn't be counted since",
      tag: 'v2.4.1',
      oldest: null,
      release: null,
    });
  });

  test('nothing unreleased has no line', () => {
    expect(unreleasedLine(row('demo/api'), [], NOW)).toBeNull();
  });

  test('links the open release pull request of that repo, newest first', () => {
    const pulls = [
      pull(52, { repo: 'demo/other' }),
      pull(53, { forge: 'forgejo' }),
      pull(54, { kind: 'regular' }),
      pull(40),
      pull(41),
    ];

    expect(unreleasedLine(row('demo/api', 5), pulls, NOW)?.release).toEqual({
      number: 41,
      url: 'https://example.com/demo/api/pull/41',
    });
  });

  test('a release pull request with no web address is not linked', () => {
    const pulls = [pull(41, { url: 'javascript:alert(1)' })];

    expect(unreleasedLine(row('demo/api', 5), pulls, NOW)?.release).toBeNull();
  });
});

describe('the Unreleased work filter', () => {
  const rows = [row('demo/api', 5), row('demo/web'), row('demo/cli', 300)];
  const unreleased = { ...DEFAULT_FILTER, release: 'unreleased' as const };

  test('keeps the rows with unreleased work', () => {
    expect(applyFilter(rows, unreleased).map((b) => b.fullName)).toEqual([
      'demo/api',
      'demo/cli',
    ]);
  });

  test('leaves out a row whose comparison could not be read', () => {
    const unread = {
      ...row('demo/web'),
      unreleased: { commits: 0, unknown: true, oldestCommittedAt: null },
    } as unknown as MainBranch;

    expect(applyFilter([unread], unreleased)).toEqual([]);
  });

  test('counts as a set filter', () => {
    expect(isFiltered(unreleased)).toBe(true);
  });

  test('its chips count the rows the other filters keep', () => {
    expect(chipCounts(rows, unreleased).release).toEqual({
      all: 3,
      unreleased: 2,
      failed: 0,
    });
  });

  test('is kept with the saved filters, and a stale value reads as any', () => {
    expect([
      filterFromState(filterToState(unreleased)).release,
      filterFromState({ release: 'bogus' }).release,
    ]).toEqual(['unreleased', 'all']);
  });

  test('has its own reset when it leaves nothing', () => {
    const noop = () => {};
    const view = emptyView(
      'branches',
      branchCauses(unreleased, false, {
        status: noop,
        forge: noop,
        needs: noop,
        advisories: noop,
        release: noop,
        query: noop,
        author: noop,
        committed: noop,
        package: noop,
        polling: noop,
      }),
    );

    expect([view.text, view.resets.map((r) => r.reset)]).toEqual([
      'Nothing has unreleased work.',
      ['Show any release state'],
    ]);
  });
});
