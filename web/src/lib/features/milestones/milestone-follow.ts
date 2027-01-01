import type { MilestoneTarget } from '../../milestone-issues.js';

// Tells an open milestone dialog its list is out of step with the board. The
// snapshot's open issues say which are in the milestone and when each last
// changed, so a difference from what the dialog was opened on means one was
// added, changed or taken out, and the dialog reads the milestone again. So
// does a pull request that starts or stops closing or referencing one of them.

type Row = {
  forge: string;
  repo: string;
  number: number;
  updatedAt: string;
  milestone?: { number: number } | null;
  linkedPullRequests?: unknown[];
  referencedByPullRequests?: unknown[];
};

type Linked = { forge: string; repo: string; number: number };

export function milestoneSignature(
  targets: readonly MilestoneTarget[],
  issues: readonly Row[],
): string {
  const key = (t: { forge: string; repo: string; number: number }) =>
    `${t.forge}/${t.repo}#${t.number}`;
  const wanted = new Set(targets.map(key));
  return issues
    .filter(
      (i) =>
        i.milestone &&
        wanted.has(
          key({ forge: i.forge, repo: i.repo, number: i.milestone.number }),
        ),
    )
    .map((i) => {
      const prs = (list: unknown[] = []) =>
        (list as Linked[]).map(key).sort().join(' ');
      return `${key(i)}@${i.updatedAt} ${prs(i.linkedPullRequests)}|${prs(i.referencedByPullRequests)}`;
    })
    .sort()
    .join('\n');
}

export function createMilestoneFollow(reload: () => void) {
  let targets: readonly MilestoneTarget[] = [];
  let seen = '';
  return {
    opened(next: readonly MilestoneTarget[], issues: readonly Row[]) {
      targets = next;
      seen = milestoneSignature(next, issues);
    },
    follow(issues: readonly Row[]) {
      const now = milestoneSignature(targets, issues);
      if (now === seen) return;
      seen = now;
      reload();
    },
  };
}
