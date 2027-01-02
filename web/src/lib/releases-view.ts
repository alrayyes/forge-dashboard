import { pillLabel } from '#lib/data/pill-groups.js';
import type { FilterRow } from './data/filterable-item';
import { isKnownForge } from './data/forges';
import {
  matchesFilters,
  parseAddressFilters,
} from './features/filters/index.js';

// What the Releases page does with its filters (#8065): what it asks the server
// for, what the address keeps, which tab it opens, and which open release pull
// requests stay. The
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
  /** What a count link from another page narrowed to, as a query; '' if not. */
  link: string;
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
  link: '',
});

export function activeCount(f: ReleaseFilters): number {
  return [
    f.status !== 'all',
    f.forge !== '',
    f.versions !== 'all',
    f.repository !== '',
    f.published !== '',
    f.search.trim() !== '',
    f.link !== '',
  ].filter(Boolean).length;
}

export const isFiltered = (f: ReleaseFilters) => activeCount(f) > 0;

// The filters of an Insights count that only a pull request can match, so no
// published release was counted under them. Forge is this page's own filter.
const NARROWING = ['title', 'repo', 'author', 'label', 'from', 'ci'];

// What of them an address carries. Drafts were left out of the count (#6197),
// which matters only beside them: alone, the page stays as it always was.
function linkQuery(query: URLSearchParams): string {
  const kept = new URLSearchParams(
    [...query].filter(([name]) => NARROWING.includes(name)),
  );
  if (!parseAddressFilters(kept.toString())) return '';
  if (query.get('drafts') === 'no') kept.set('drafts', 'no');
  return kept.toString();
}

/** What a count link narrowed to, in words. */
export function linkNote(link: string): string {
  const query = new URLSearchParams(link);
  const named = (name: string, words: (value: string) => string) =>
    query.getAll(name).map((value) => `${name} ${words(value)}`);
  const unforged = (value: string) => value.slice(value.indexOf(':') + 1);
  return [
    ...named('title', (value) => `“${value}”`),
    ...named('repo', unforged),
    ...named('author', unforged),
    ...named('label', (value) => value),
    // The only From pick an address takes.
    ...named('from', () => 'outside contributors'),
    ...query
      .getAll('ci')
      .map((value) => `CI ${pillLabel(value).toLowerCase()}`),
  ].join(', ');
}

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
  const text = [query.toString(), f.link].filter(Boolean).join('&');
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
    link: linkQuery(query),
  };
  return {
    filters,
    sort: query.get('sort') === 'repository' ? 'repository' : 'newest',
  };
}

export type ReleaseTab = 'waiting' | 'published';

/**
 * The tab an address opens (#9158). Without a fragment it is an address of the
 * single list the page once had: one that asks something only a published
 * release can answer opens Published.
 */
export function releaseTab(search: string, hash: string): ReleaseTab {
  if (hash === '#published') return 'published';
  if (hash === '#waiting') return 'waiting';
  const { filters, sort } = filtersFromAddress(search);
  const published =
    filters.status === 'published' ||
    filters.status === 'prerelease' ||
    filters.versions !== 'all' ||
    filters.published !== '' ||
    sort !== 'newest';
  return published ? 'published' : 'waiting';
}

/** The filters a tab has a control or a note for; the rest are left unset. */
export function tabFilters(f: ReleaseFilters, tab: ReleaseTab): ReleaseFilters {
  if (tab === 'published')
    return {
      ...f,
      status: f.status === 'waiting' ? 'all' : f.status,
      link: '',
    };
  return { ...f, status: 'all', versions: 'all', published: '' };
}

export type WaitingRow = Partial<FilterRow> & {
  forge: string;
  repo: string;
  number: number;
  title: string;
};

function linkMatches(row: WaitingRow, link: string): boolean {
  const picks = parseAddressFilters(link);
  if (!picks || (row.draft && picks.view.drafts === '')) return false;
  // A link never picks by date, the one thing a waiting row may lack here.
  return matchesFilters(row as FilterRow, true, picks.shared, picks.pr);
}

/**
 * Whether an open release pull request stays on the page. Saved Pull requests
 * picks have no say here: only this page's own filters and its link do.
 */
export function waitingMatches(row: WaitingRow, f: ReleaseFilters): boolean {
  if (f.link && !linkMatches(row, f.link)) return false;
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
