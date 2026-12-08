import { prKey, sameAddress } from './pull-key.js';
import { goToSignIn } from './sign-in.js';
import type { DashboardSnapshot, PullRequestItem } from './wire.js';

export type PullRequestLookup =
  | { found: PullRequestItem }
  | { missing: true }
  | { failed: true };

// The whole board, because nothing narrower can open the pop-up: the
// details endpoint carries no title, author or status. It reads the
// server's cached snapshot, so it costs no forge request, and it only
// runs for a pull request the board leaves out.
export async function lookUpPullRequest(wanted: {
  forge: string;
  repo: string;
  number: number;
}): Promise<PullRequestLookup> {
  const url = '/api/v1/dashboard?includeDrafts=true&includeHidden=true';
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
  }).catch(() => null);
  if (res?.status === 401) {
    goToSignIn();
    return { failed: true };
  }
  const everything: DashboardSnapshot | null = await Promise.resolve(
    res?.ok ? res.json() : null,
  ).catch(() => null);
  if (!everything) return { failed: true };
  const found = everything.pullRequests?.find((p) => sameAddress(wanted, p));
  return found ? { found } : { missing: true };
}

// Whether a snapshot has auto-merge on for one pull request: true, false
// or null (the forge can't say), and undefined when it isn't listed.
export function autoMergeOf(
  data: DashboardSnapshot,
  key: string,
): boolean | null | undefined {
  const found = (data.pullRequests || []).find(
    (p: PullRequestItem) => prKey(p) === key,
  );
  return found ? found.autoMergeEnabled : undefined;
}
