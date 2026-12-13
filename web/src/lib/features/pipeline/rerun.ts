import { readActionFailure } from '#lib/action-error.js';
import type { Loose } from '#lib/data/api.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { PullRequestItem } from '#lib/data/wire.js';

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
