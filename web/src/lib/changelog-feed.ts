// Reads the release history the build wrote (scripts/changelog-json.ts). The
// newest releases and their total are in one file and the rest in another,
// read only when something needs them (#8706).
import { changesBetween } from './changelog-range.js';

// One entry per release in CHANGELOG.md.
export type Release = {
  version: string;
  date: string;
  url: string;
  notes: string;
};

export type ReleaseFile = '/changelog.json' | '/changelog-older.json';

export async function readReleases(
  file: ReleaseFile,
  init?: RequestInit,
): Promise<{ releases: Release[]; total: number }> {
  const res = await fetch(file, {
    headers: { Accept: 'application/json' },
    ...init,
  });
  if (!res.ok) throw new Error(`changelog answered ${res.status}`);
  const answer = (await res.json()) as {
    releases?: Release[];
    total?: number;
  };
  const releases = answer.releases ?? [];
  return { releases, total: answer.total ?? releases.length };
}

// A newer build's older file can repeat releases already held.
export function withOlder(held: Release[], older: Release[]): Release[] {
  const known = new Set(held.map((r) => r.version));
  return [...held, ...older.filter((r) => !known.has(r.version))];
}

// The notes from `from` to `to`, or null if the history does not name them.
export async function changesSince(
  from: string,
  to: string,
  init?: RequestInit,
): Promise<string | null> {
  const newest = await readReleases('/changelog.json', init);
  let { releases } = newest;
  if (
    releases.length < newest.total &&
    !releases.some((r) => r.version === from)
  ) {
    const older = await readReleases('/changelog-older.json', init);
    releases = withOlder(releases, older.releases);
  }
  return changesBetween(releases, from, to);
}
