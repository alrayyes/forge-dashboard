// The live fold of the jobs the page watches, by pull request key, held where
// every reader of a pull request's CI can reach it (#8114). The
// menu counts and the filters read the fold from here, through
// effectiveCiOf, so none of them applies it by itself. The page that
// reads live job lists says what they fold to, all of them each time, and an
// empty map once it reads none (a dropped stream deletes the fold, and every
// reader falls back to the snapshot together). No DOM here.

import { prKey } from './data/pull-key';
import {
  type EffectiveCi,
  effectiveCi,
  type SnapshotCi,
  standingFold,
} from './effective-ci';
import type { PullRequestFold } from './pr-fold';

let held: ReadonlyMap<string, PullRequestFold> = new Map();

export function setLiveFolds(folds: ReadonlyMap<string, PullRequestFold>) {
  held = folds;
}

export function liveFolds(): ReadonlyMap<string, PullRequestFold> {
  return held;
}

export type Keyed = SnapshotCi & {
  forge: string;
  repo: string;
  number?: number;
};

// What a pull request's CI is now: the fold held for its row where one stands,
// else the snapshot.
export function effectiveCiOf(item: Keyed): EffectiveCi {
  const key = prKey({
    forge: item.forge,
    repo: item.repo,
    number: item.number as number,
  });

  return effectiveCi(item, standingFold(item, null, held.get(key)));
}
