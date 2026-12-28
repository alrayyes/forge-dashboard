import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { teachForgeLabels } from './forge-labels-fixture';
import { resetForgeCapabilities } from './forges';
import {
  activeCount,
  addressQuery,
  defaultFilters,
  filtersFromAddress,
  isFiltered,
  releasesPath,
  waitingMatches,
  waitingShown,
} from './releases-view';

const NOW = Date.parse('2026-05-10T12:00:00Z');
const path = (change = {}, more = {}) =>
  releasesPath({
    filters: { ...defaultFilters(), ...change },
    sort: 'newest',
    page: 1,
    perPage: 25,
    now: NOW,
    ...more,
  });
const params = (p: string) =>
  Object.fromEntries(new URL(p, 'http://x').searchParams);

// An address is read against the forges the server reports.
beforeEach(teachForgeLabels);
afterEach(resetForgeCapabilities);

describe('releasesPath', () => {
  test('asks for one page and nothing else when no filter is set', () => {
    expect(path()).toBe('/api/v1/releases?sort=newest&page=1&perPage=25');
  });

  test('sends every filter that is set', () => {
    expect(
      params(
        path(
          {
            status: 'prerelease',
            forge: 'github',
            versions: 'latest',
            repository: 'github:acme/api',
            published: '1440',
            search: ' 2.0 ',
          },
          { sort: 'repository', page: 3, perPage: 50 },
        ),
      ),
    ).toEqual({
      status: 'prerelease',
      forge: 'github',
      repository: 'acme/api',
      latest: 'true',
      publishedAfter: '2026-05-09T12:00:00.000Z',
      q: '2.0',
      sort: 'repository',
      page: '3',
      perPage: '50',
    });
  });

  test('takes the forge from a picked repository', () => {
    expect(params(path({ repository: 'forgejo:acme/api' })).forge).toBe(
      'forgejo',
    );
  });

  test('sends no status for the waiting rows, which are not published', () => {
    expect(params(path({ status: 'waiting' })).status).toBeUndefined();
  });
});

describe('the address', () => {
  test('keeps the filters and the sort, and reads them back', () => {
    const filters = {
      status: 'published',
      forge: 'forgejo',
      versions: 'latest',
      repository: 'forgejo:acme/api',
      published: '60',
      search: 'v2',
      link: 'label=kind%2Furgent&drafts=no',
    } as const;
    const query = addressQuery(filters, 'repository');
    expect(filtersFromAddress(query)).toEqual({
      filters,
      sort: 'repository',
    });
  });

  test('is empty when nothing is set', () => {
    expect(addressQuery(defaultFilters(), 'newest')).toBe('');
  });

  test('ignores a value it does not know', () => {
    expect(
      filtersFromAddress(
        '?status=nope&forge=nope&published=7&sort=x&repository=acme',
      ),
    ).toEqual({ filters: defaultFilters(), sort: 'newest' });
  });
});

describe('the waiting rows', () => {
  const row = {
    forge: 'github',
    repo: 'acme/api',
    number: 12,
    title: 'chore(main): release 2.0.0',
  };
  const f = (change = {}) => ({ ...defaultFilters(), ...change });

  test('are hidden by Latest only, a publish date and a published status', () => {
    expect(waitingShown(f())).toBe(true);
    expect(waitingShown(f({ status: 'waiting' }))).toBe(true);
    expect(waitingShown(f({ versions: 'latest' }))).toBe(false);
    expect(waitingShown(f({ published: '60' }))).toBe(false);
    expect(waitingShown(f({ status: 'published' }))).toBe(false);
    expect(waitingShown(f({ status: 'prerelease' }))).toBe(false);
  });

  test('take the repository, forge and search filters', () => {
    expect(waitingMatches(row, f())).toBe(true);
    expect(waitingMatches(row, f({ forge: 'forgejo' }))).toBe(false);
    expect(waitingMatches(row, f({ repository: 'github:acme/web' }))).toBe(
      false,
    );
    expect(waitingMatches(row, f({ repository: 'github:Acme/API' }))).toBe(
      true,
    );
    expect(waitingMatches(row, f({ search: 'RELEASE 2.0' }))).toBe(true);
    expect(waitingMatches(row, f({ search: 'acme/api' }))).toBe(true);
    expect(waitingMatches(row, f({ search: '#12' }))).toBe(true);
    // A version is typed as the row's tag chip shows it.
    expect(waitingMatches(row, f({ search: 'v2.0' }))).toBe(true);
    expect(waitingMatches(row, f({ search: 'nothing' }))).toBe(false);
    expect(waitingMatches(row, f({ versions: 'latest' }))).toBe(false);
  });
});

describe('what counts as a filter', () => {
  test('counts each one that is set, never the sort', () => {
    expect(isFiltered(defaultFilters())).toBe(false);
    expect(activeCount({ ...defaultFilters(), search: '  ' })).toBe(0);
    expect(
      activeCount({ ...defaultFilters(), forge: 'github', versions: 'latest' }),
    ).toBe(2);
  });
});

describe('a count link from Insights', () => {
  const linked = (query: string) => filtersFromAddress(query).filters.link;

  test('keeps what narrowed the count', () => {
    expect(linked('?title=api&repo=github%3Aacme%2Fapi&drafts=no')).toBe(
      'title=api&repo=github%3Aacme%2Fapi&drafts=no',
    );
  });

  test('is nothing without a filter it can apply', () => {
    expect(linked('?forge=github&drafts=no')).toBe('');
    expect(linked('?ci=sideways')).toBe('');
  });
});
