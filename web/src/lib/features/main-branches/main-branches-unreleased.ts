// The "Unreleased" line under a row (#8046): merged work on the default branch
// that no release holds yet. The server says how many commits and how old the
// oldest is; what to show of that is decided here.

import type { Schema } from '../../data/api.js';
import { ago, httpHref, type MainBranch } from '../../main-branches';

// Past this the age of the oldest commit says nothing a reader can act on, so
// only the count shows.
const AGE_SHOWN_UP_TO = 250;

export type UnreleasedPull = Pick<
  Schema<'PullRequest'>,
  'repo' | 'number' | 'url' | 'kind'
> & { forge: string };

export type UnreleasedLine = {
  count: string;
  tag: string;
  oldest: { iso: string; age: string } | null;
  // The repo's open release pull request, the newest when there are several.
  release: { number: number; url: string } | null;
};

function releasePull(b: MainBranch, pulls: readonly UnreleasedPull[]) {
  const [newest] = pulls
    .filter(
      (p) =>
        p.kind === 'release' &&
        p.forge === b.forge &&
        p.repo === b.fullName &&
        httpHref(p.url),
    )
    .sort((a, z) => z.number - a.number);
  return newest ? { number: newest.number, url: newest.url } : null;
}

export function unreleasedLine(
  b: MainBranch,
  pulls: readonly UnreleasedPull[],
  now: number = Date.now(),
): UnreleasedLine | null {
  const work = b.unreleased;
  const tag = b.latestRelease?.tag;
  if (!work || !tag) return null;
  const { commits, oldestCommittedAt: since } = work;
  if (work.unknown) {
    return {
      count: "couldn't be counted since",
      tag,
      oldest: null,
      release: releasePull(b, pulls),
    };
  }
  return {
    count: `${commits} ${commits === 1 ? 'commit' : 'commits'} since`,
    tag,
    oldest:
      commits <= AGE_SHOWN_UP_TO && since
        ? { iso: since, age: ago(since, now) }
        : null,
    release: releasePull(b, pulls),
  };
}
