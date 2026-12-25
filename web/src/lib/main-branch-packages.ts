// The package pill beside a branch row's release tag (#8051). The server says
// which package versions webhooks reported; which of them belong to a row, and
// how many pills fit, is decided here. The Releases page uses the same
// function, so a pill reads alike wherever it shows.

import type { Retyped, Schema } from '#lib/data/api.js';
import { httpHref } from './main-branches';

export type PublishedPackage = Schema<'PublishedPackage'>;

// More types than this show as "+N".
const PILLS_SHOWN = 2;

type PackagePill = {
  type: string;
  // Where the pill goes, or null when the delivery gave no web address.
  href: string | null;
  // What a screen reader says: the pill shows only the type.
  label: string;
};

export type PackagePills = { pills: PackagePill[]; more: number };

type Release = NonNullable<Schema<'MainBranch'>['latestRelease']>;

type Subject = Retyped<
  'MainBranch',
  {
    forge: string;
    fullName: string;
    latestRelease?: Pick<Release, 'tag'> | null;
    // Releases the server infers from deployments to PyPI or Packagist (#8442).
    registryReleases?: readonly PublishedPackage[];
  }
>;

const bare = (v: string) => v.replace(/^v/i, '');

// The packages published under the row's release version.
function releasePackages(
  row: Subject,
  packages: readonly PublishedPackage[],
): PublishedPackage[] {
  const tag = row.latestRelease?.tag;
  if (!tag) return [];
  // A webhook's package comes first, so its link wins over an inferred one.
  return [...packages, ...(row.registryReleases ?? [])].filter(
    (p) =>
      p.forge === row.forge &&
      p.fullName === row.fullName &&
      bare(p.version) === bare(tag),
  );
}

// Each row with every package type its release published, what the Branches
// filter narrows by (#8484). Null packages are not read yet, and say nothing.
export function withPackageTypes<T extends Subject>(
  rows: T[],
  packages: readonly PublishedPackage[] | null,
): (T & { packageTypes?: string[] })[] {
  if (!packages) return rows;
  return rows.map((row) => ({
    ...row,
    packageTypes: [
      ...new Set(releasePackages(row, packages).map((p) => p.type)),
    ],
  }));
}

export function packagePills(
  row: Subject,
  packages: readonly PublishedPackage[],
): PackagePills {
  const byType = new Map<string, PackagePill>();
  for (const p of releasePackages(row, packages)) {
    if (byType.has(p.type)) continue;
    const href = p.url ? httpHref(p.url) : null;
    byType.set(p.type, {
      type: p.type,
      href: href || null,
      // An inferred release may have no name.
      label: `${[p.type, 'package', p.name, p.version].filter(Boolean).join(' ')}${href ? ', open' : ''}`,
    });
  }
  const all = [...byType.values()].sort((a, z) => a.type.localeCompare(z.type));
  return {
    pills: all.slice(0, PILLS_SHOWN),
    more: Math.max(0, all.length - PILLS_SHOWN),
  };
}

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

// Returns a read that hands the list to onRead. A read that fails leaves what
// was shown, and a reply overtaken by a later one is dropped.
export function createPackages(
  onRead: (packages: PublishedPackage[]) => void,
  get: Fetch = (url, init) => fetch(url, init),
): () => Promise<void> {
  let asked = 0;
  let shown = 0;
  return async () => {
    const mine = ++asked;
    try {
      const res = await get('/api/v1/packages', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return;
      const { packages } = (await res.json()) as Schema<'Packages'>;
      if (mine < shown || !Array.isArray(packages)) return;
      shown = mine;
      onRead(packages);
    } catch {
      // The page's own read says when the server can't be reached.
    }
  };
}
