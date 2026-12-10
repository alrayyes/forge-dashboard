import { readActionFailure } from '#lib/action-error.js';
import type { Loose } from '#lib/data/api.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { PullRequestItem } from '#lib/data/wire.js';
import type { FailureDetails } from '#lib/feedback.js';

// "Rerun failed checks" has no button on the row (it lives in the
// pipeline dialog, next to the checks), so Dashboard.svelte keeps its
// in-flight state outside the footer's DOM, like every other action's.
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

export const RERUN_HOLD_MS = 10 * 60 * 1000;

// The one request behind every "Rerun failed checks" button: the pipeline
// dialog's and the details dialog's footer. The forge queues the jobs.
export function postRerunChecks(item: PullRequestItem): Promise<void> {
  return fetch('/api/v1/pull-requests/rerun-checks', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      forge: item.forge,
      fullName: item.repo,
      number: item.number,
    } satisfies Loose<'PullRequestActionRequest', { forge: string }>),
  }).then((res) => {
    if (res.status === 401) {
      goToSignIn();
      throw new Error('session expired');
    }
    if (res.status === 204) return;
    return readActionFailure(res).then((err) => {
      throw err;
    });
  });
}
