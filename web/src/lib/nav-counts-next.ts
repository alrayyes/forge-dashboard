import { firstRefreshPending } from './data/first-refresh';
import {
  branchNavCount,
  countMainBranches,
  type MainBranch,
} from './main-branches';
import type { NavCounts, ServerCounts } from './nav-counts.svelte';

// What the nav counts become when a snapshot arrives (#4318). A snapshot that
// carries counts replaces them. null is the server saying its first refresh is
// still running, so they are unknown again, and so is a snapshot from before
// the first refresh ends, whatever it carries (#4365). undefined is a snapshot that says
// nothing about them, and a link already drawn stays drawn: a count that was
// known is not made unknown by silence.
export function nextNavCounts(
  current: NavCounts | null,
  raw: ServerCounts | undefined | null,
  firstRefreshDone: boolean | undefined | null,
  branchRows: readonly MainBranch[] | undefined,
  pageBranches: NavCounts['branches'] | null,
): NavCounts | null {
  if (firstRefreshPending(firstRefreshDone)) return null;
  if (raw === undefined) return current;
  if (raw === null) return null;
  const branches =
    pageBranches ?? branchNavCount(countMainBranches(branchRows ?? []));
  // The server's count of open leaked secrets (#8321), a fact beside the
  // parts: the key on the Branches link, drawn from the same snapshot.
  const leaked = raw.leakedSecrets ?? 0;
  // Left out until every list has been read once, which is not "nothing".
  const needsYou = raw.needsYou ?? current?.needsYou;
  return {
    ...(needsYou && { needsYou }),
    branches: leaked > 0 ? { ...branches, leakedSecrets: leaked } : branches,
    pullRequests: raw.regular,
    issues: { total: raw.issues.total, failed: 0 },
    releases: raw.release,
    bots: raw.dependency,
    ...(raw.milestones && {
      milestones: { total: raw.milestones.total, failed: 0 },
    }),
  };
}
