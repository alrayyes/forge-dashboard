import type { FailureDetails } from '#lib/feedback.js';

// "Rerun failed checks" has no button on the row (it lives in the
// pipeline dialog, next to the checks), so its in-flight
// state is kept outside the footer's DOM, like every other action's.
export type RerunState =
  | { phase: 'requesting' }
  | {
      phase: 'queued';
      // When the forge accepted it, and the pull request's updatedAt
      // then: a hold can't outlive ten minutes or the pull request
      // changing under it (a new commit, a rerun that failed again).
      queuedAt: number;
      updatedAt: string;
    }
  | {
      phase: 'failed';
      message: string;
      // The refusal's code, so a bulk run can tell a rate limit apart.
      code?: string;
      details: FailureDetails;
    };
