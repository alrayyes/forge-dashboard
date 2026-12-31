// Reads the release history the build wrote (scripts/changelog-json.ts). The
// newest releases and their total are in one file and the rest in another,
// read only when something needs them (#8706).

import { goToSignIn } from '#lib/data/sign-in.js';
import { changesBetween } from './changelog-range.js';

// One entry per release in CHANGELOG.md.
export type Release = {
  version: string;
  date: string;
  url: string;
  notes: string;
};

export type ReleaseFile = '/changelog.json' | '/changelog-older.json';

/** The session ended, and the page is already on its way to sign in. */
export class SignedOut extends Error {
  override name = 'SignedOut';
}

// The files are behind the session, so a signed-out read is redirected to the
// sign-in page, which fetch follows to a 200.
const signedOut = (res: Response) =>
  res.status === 401 ||
  (res.redirected && new URL(res.url).pathname === '/login.html');

export async function readReleases(
  file: ReleaseFile,
  init?: RequestInit,
): Promise<{ releases: Release[]; total: number; projectRelease?: string }> {
  const res = await fetch(file, {
    headers: { Accept: 'application/json' },
    ...init,
  });
  if (signedOut(res)) {
    goToSignIn();
    throw new SignedOut('signed out');
  }
  if (!res.ok) throw new Error(`changelog answered ${res.status}`);
  const answer = (await res.json()) as {
    releases?: Release[];
    total?: number;
    projectRelease?: string;
  };
  const releases = answer.releases ?? [];
  const { projectRelease } = answer;
  return {
    releases,
    total: answer.total ?? releases.length,
    ...(projectRelease ? { projectRelease } : {}),
  };
}

// Adds what follows the oldest release held. A newer build's older file starts
// with releases already held or, after enough of them, ones newer than all of
// those; appending these would break the newest-first order. A reload shows
// them.
export function withOlder(held: Release[], older: Release[]): Release[] {
  const oldest = held.at(-1)?.version;
  const at = older.findIndex((r) => r.version === oldest);
  return [...held, ...older.slice(at + 1)];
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
