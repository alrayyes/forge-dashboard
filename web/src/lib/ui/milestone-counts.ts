import type { Retyped } from '../data/api.js';

/** A milestone's issues, pull requests not counted. Absent where the data
 * holds none, as on a pull request's milestone: the pill then draws no fill. */
type CountFields = { openCount?: number; closedCount?: number | null };
export type MilestoneCounts = Retyped<'Milestone', CountFields> &
  Retyped<'PullRequestMilestone', CountFields>;

/**
 * What a milestone pill draws from its counts: how much it fills, the count
 * beside it, and the sentence a screen reader gets. The row's chip and the
 * Issues page's Milestone filter share it, so both read the same.
 */
export function milestoneProgress({ openCount, closedCount }: MilestoneCounts) {
  const total =
    openCount === undefined || closedCount == null
      ? 0
      : openCount + closedCount;
  const done = closedCount ?? 0;
  const started = total > 0;
  /** At least one issue is closed: the pill fills and its outline turns green. */
  const filled = started && done > 0;
  return {
    total,
    done,
    started,
    filled,
    fill: filled ? `${(done / total) * 100}%` : undefined,
    /** Beside the pill; none for no issues, and none once all are closed. */
    count: started && done < total ? `${done}/${total}` : '',
    /** "3 of 8 issues closed", or "" with no issues. */
    closed: started
      ? `${done} of ${total} ${total === 1 ? 'issue' : 'issues'} closed`
      : '',
  };
}
