// Merge as a request. `headSha` is the commit the page showed when Merge was
// pressed: the server merges that commit or nothing.
import { readActionFailure } from '#lib/action-error.js';
import type { Loose } from '#lib/data/api.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { PullRequestItem } from '#lib/data/wire.js';

/**
 * Resolves 'merged', or 'queued' when the base branch merges through a queue
 * and the pull request is only in it; anything else rejects with what the
 * server said.
 */
export async function postMerge(
  item: PullRequestItem,
  headSha: string | undefined,
): Promise<'merged' | 'queued'> {
  const res = await fetch('/api/v1/pull-requests/merge', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      forge: item.forge,
      fullName: item.repo,
      number: item.number,
      expectedHeadSha: headSha || undefined,
      // deleteBranch is left to the server's default.
    } satisfies Omit<
      Loose<'PullRequestMergeRequest', { forge: string }>,
      'deleteBranch'
    >),
  });
  if (res.status === 401) {
    goToSignIn();
    throw new Error('session expired');
  }
  if (res.status === 202) return 'queued';
  if (res.status !== 204) throw await readActionFailure(res);
  return 'merged';
}
