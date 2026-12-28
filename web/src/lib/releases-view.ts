import { isKnownForge } from './forges';

// What the Releases page does with its filters (#8065): what it asks the server
// for, what the address keeps, and which open release pull requests stay. The
// server picks, sorts, pages and counts the published releases.

type ReleaseStatus = 'all' | 'waiting' | 'published' | 'prerelease';
export type ReleaseSort = 'newest' | 'repository';

export type ReleaseFilters = Readonly<{
  status: ReleaseStatus;
  /** A forge's name, or '' for all of them. */
  forge: string;
  versions: 'all' | 'latest';
  /** "forge:owner/name", or '' for every repository. */
  repository: string;
  /** Published within this many minutes, or '' for any time. */
  published: string;
  search: string;
}>;

export const PAGE_SIZES = [10, 25, 50, 100] as const;

const STATUSES: readonly ReleaseStatus[] = [
  'all',
  'waiting',
  'published',
  'prerelease',
];
export const AGES: readonly (readonly [string, string])[] = [
  ['60', '< 1 hour'],
  ['1440', '< 24 hours'],
  ['10080', '< 7 days'],
  ['43200', '< 30 days'],
];

export const defaultFilters = (): ReleaseFilters => ({
  status: 'all',
  forge: '',
  versions: 'all',
  repository: '',
  published: '',
  search: '',
});

export function activeCount(f: ReleaseFilters): number {
  return [
    f.status !== 'all',
    f.forge !== '',
    f.versions !== 'all',
    f.repository !== '',
    f.published !== '',
    f.search.trim() !== '',
  ].filter(Boolean).length;
}

export const isFiltered = (f: ReleaseFilters) => activeCount(f) > 0;

/** "forge:owner/name" as its two halves. */
export function splitRepository(picked: string) {
  const colon = picked.indexOf(':');
  return {
    forge: picked.slice(0, colon),
    repo: picked.slice(colon + 1),
  };
}

function isRepository(picked: string) {
  const { forge, repo } = splitRepository(picked);
  return (
    picked.includes(':') && isKnownForge(forge) && /^[^/]+\/.+$/.test(repo)
  );
}

export type ReleaseQuery = {
  filters: ReleaseFilters;
  sort: ReleaseSort;
  page: number;
  perPage: number;
  /** When a publish date is counted back from. */
  now: number;
};

/** The address of one page of published releases. */
export function releasesPath({
  filters,
  sort,
  page,
  perPage,
  now,
}: ReleaseQuery): string {
  const query = new URLSearchParams();
  const { status, versions, repository, published } = filters;
  if (status === 'published' || status === 'prerelease')
    query.set('status', status);
  const picked = repository ? splitRepository(repository) : null;
  const forge = picked?.forge ?? filters.forge;
  if (forge) query.set('forge', forge);
  if (picked) query.set('repository', picked.repo);
  if (versions === 'latest') query.set('latest', 'true');
  if (published) {
    const after = now - Number(published) * 60_000;
    query.set('publishedAfter', new Date(after).toISOString());
  }
  const search = filters.search.trim();
  if (search) query.set('q', search);
  query.set('sort', sort);
  query.set('page', String(page));
  query.set('perPage', String(perPage));
  return `/api/v1/releases?${query}`;
}

/** The query the page's address keeps, "?" and all; '' with nothing set. */
export function addressQuery(f: ReleaseFilters, sort: ReleaseSort): string {
  const query = new URLSearchParams();
  const set = (name: string, value: string, unset: string) => {
    if (value !== unset) query.set(name, value);
  };
  set('status', f.status, 'all');
  set('forge', f.forge, '');
  set('versions', f.versions, 'all');
  set('repository', f.repository, '');
  set('published', f.published, '');
  set('q', f.search.trim(), '');
  set('sort', sort, 'newest');
  const text = query.toString();
  return text ? `?${text}` : '';
}

/** The filters and sort an address names; a value not known is left unset. */
export function filtersFromAddress(search: string): {
  filters: ReleaseFilters;
  sort: ReleaseSort;
} {
  const query = new URLSearchParams(search);
  const one = (name: string, known: (value: string) => boolean) => {
    const value = query.get(name);
    return value !== null && known(value) ? value : undefined;
  };
  const filters: ReleaseFilters = {
    status:
      (one('status', (v) => STATUSES.includes(v as ReleaseStatus)) as
        | ReleaseStatus
        | undefined) ?? 'all',
    forge: one('forge', isKnownForge) ?? '',
    versions: one('versions', (v) => v === 'latest') ? 'latest' : 'all',
    repository: one('repository', isRepository) ?? '',
    published: one('published', (v) => AGES.some(([age]) => age === v)) ?? '',
    search: query.get('q') ?? '',
  };
  return {
    filters,
    sort: query.get('sort') === 'repository' ? 'repository' : 'newest',
  };
}

/** A publish date, Latest only and the published statuses leave no open one. */
export const waitingShown = (f: ReleaseFilters) =>
  (f.status === 'all' || f.status === 'waiting') &&
  f.versions === 'all' &&
  f.published === '';

export type WaitingRow = {
  forge: string;
  repo: string;
  number: number;
  title: string;
};

/**
 * Whether an open release pull request stays on the page. Saved Pull requests
 * picks have no say here: only this page's own filters do.
 */
export function waitingMatches(row: WaitingRow, f: ReleaseFilters): boolean {
  if (!waitingShown(f)) return false;
  if (f.forge && row.forge !== f.forge) return false;
  const picked = f.repository.toLowerCase();
  if (picked && `${row.forge}:${row.repo}`.toLowerCase() !== picked)
    return false;
  const search = f.search.trim().toLowerCase();
  if (!search) return true;
  const text = `${row.repo} ${row.title} #${row.number}`.toLowerCase();
  // The row's tag chip says "v2.0.0" where its title says "2.0.0".
  return text.includes(search) || text.includes(search.replace(/^v(?=\d)/, ''));
}
