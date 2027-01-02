import { readActionFailure } from '#lib/action-error.js';
import type { Loose } from '#lib/data/api.js';
import type { AutoUpdate } from '#lib/data/auto-update.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type { PullRequestItem } from '#lib/data/wire.js';

export function imposeChoice(
  au: AutoUpdate,
  enabled: boolean | null,
): AutoUpdate {
  // The page's own setting outranks the choice until it is turned off.
  if (au.source === 'page') return au;
  return enabled === null
    ? { ...au, source: 'repo' }
    : { ...au, enabled, source: 'pullRequest' };
}

export function postAutoUpdate(
  item: PullRequestItem,
  enabled: boolean | null,
): Promise<boolean> {
  return fetch('/api/v1/pull-requests/auto-update', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      forge: item.forge,
      fullName: item.repo,
      number: item.number,
      enabled,
    } satisfies Loose<'PullRequestAutoUpdateRequest', { forge: string }>),
  })
    .then((res) => {
      if (res.status === 401) {
        goToSignIn();
        return false;
      }
      return res.status === 204;
    })
    .catch(() => false);
}

// Sends a failed automatic update again. 202: the server tries it in the
// background, and the answer arrives with the board.
export const postAutoUpdateRetry = (item: PullRequestItem) =>
  postPullAction('/api/v1/pull-requests/auto-update/retry', item, 202);

export const retryRefresh = () =>
  document.getElementById('force-refresh-button')?.click();

// One action on a pull request. Resolves to the 204 itself (or `ok`); anything
// else rejects with what the server said.
export function postPullAction(
  url: string,
  item: PullRequestItem,
  ok = 204,
): Promise<Response> {
  return fetch(url, {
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
    if (res.status === ok) return res;
    return readActionFailure(res).then((err) => {
      throw err;
    });
  });
}

// Cancel a queued action. A 404 is a yes: it is already gone.
export function deleteQueuedAction(id: string): Promise<void> {
  return fetch(`/api/v1/queued-actions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Accept: 'application/json' },
  }).then((res) => {
    if (res.status === 401) {
      goToSignIn();
      throw new Error('session expired');
    }
    if (!res.ok && res.status !== 404)
      throw new Error(`backend answered ${res.status}`);
  });
}
