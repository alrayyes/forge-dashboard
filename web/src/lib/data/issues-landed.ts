// The issues of the newest snapshot, for what is drawn outside the page that
// holds the board: a dialog opened from a row has no parent to hand them down.

type Landed = {
  forge: string;
  repo: string;
  number: number;
  updatedAt: string;
  milestone?: { number: number } | null;
};

let latest: readonly Landed[] = [];
const listeners = new Set<(issues: readonly Landed[]) => void>();

export function issuesLanded(issues: readonly Landed[]) {
  latest = issues;
  for (const listener of listeners) listener(issues);
}

export const latestIssues = () => latest;

export function onIssuesLanded(listener: (issues: readonly Landed[]) => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
