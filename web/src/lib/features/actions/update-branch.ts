// A pull request's Update branch (#5182): what the row and the dialog offer,
// the request a press sends, and what follows its answer.
import {
  type ActionRequestError,
  readActionFailure,
} from '#lib/action-error.js';
import { findAction } from '#lib/data/allowed-actions.js';
import type { Loose } from '#lib/data/api.js';
import type { LockInfo } from '#lib/data/lock-info.js';
import type { UpdateBranchOffer } from '#lib/data/offers.js';
import { prKey } from '#lib/data/pull-key.js';
import { rowState } from '#lib/data/row-state.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type {
  ActionState,
  DashboardSnapshot,
  PullRequestItem,
} from '#lib/data/wire.js';
import type { FeedbackStore } from '#lib/feedback.js';
import { buttonEl, isPending, markPending } from '#lib/ui/dom.js';
import { requestedAnnouncement } from '#lib/wait-chip.js';
import { readAmbiguousOutcome } from './ambiguous-outcome.js';
import {
  actionRef,
  lockOf,
  readOnlyBecauseRateLimited,
  retryFor,
} from './row-state.js';

export function createUpdateBranch(page: {
  /** The state of each pull request's update, by its key. */
  states: Record<string, ActionState>;
  feedback: FeedbackStore;
  /** Tells a bulk run that this row has been asked for. */
  markSent: (key: string) => void;
  /** What a row's state keeps about a request just sent. */
  queuedInfo: (item: PullRequestItem) => ActionState['queued'];
  /** Records that the server has taken the request. */
  confirm: (key: string) => void;
  redrawButtons: () => void;
  /** Draws the board again, keeping focus where it was. */
  redraw: () => void;
  focusWaitChip: (key: string) => void;
  /** Reads the board again; a failure is not the action's. */
  refresh: () => Promise<unknown>;
  refreshSnapshot: () => Promise<DashboardSnapshot | null>;
  applySnapshot: (data: DashboardSnapshot) => void;
  refusal: (
    item: PullRequestItem,
    err: ActionRequestError,
    fkey: string,
    what: string,
    setState: (next: ActionState) => void,
  ) => void;
  proactiveLock: (item: PullRequestItem) => LockInfo | null;
  /** An action of this pull request waits for the rate-limit reset. */
  heldForReset: (item: PullRequestItem) => boolean;
  retryLockedAction: () => void;
  lockedButton: (
    label: string,
    reason: string,
    retry?: () => void,
    note?: string,
    describedBy?: string,
  ) => HTMLElement;
  /** The id of the printed words that say why a conflict locks a button. */
  conflictReason: (item: PullRequestItem) => string | undefined;
}) {
  // No confirm step, unlike Merge: bringing a branch up to date is routine and
  // reversible in a way completing the pull request isn't. Resolves true once
  // the server took the request, false when it did not. A caller that sends
  // several (Update all) passes `refresh: false` and refreshes the board once
  // itself, so a slow forge holds up no later row.
  function send(
    item: PullRequestItem,
    button: HTMLButtonElement,
    { refresh = true }: { refresh?: boolean } = {},
  ): Promise<boolean> {
    const key = prKey(item);
    page.markSent(key);
    page.states[key] = { phase: 'queued', queued: page.queuedInfo(item) };
    page.redrawButtons();
    const fkey = `update-branch:${key}`;
    page.feedback.start({
      actionKey: fkey,
      ref: actionRef(item),
      label: 'Update branch',
      kind: 'update-branch',
      phase: 'queued',
      inline: 'Branch update requested',
      message: 'Branch update requested.',
      retry: () => send(item, buttonEl('row-action')),
    });

    let requested = false;
    // The server has the request now.
    const taken = () => {
      requested = true;
      page.confirm(key);
      page.feedback.update(fkey, {
        toast: true,
        announce: requestedAnnouncement('update-branch'),
      });
    };
    return fetch('/api/v1/pull-requests/update-branch', {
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
    })
      .then((res) => {
        if (res.status === 401) {
          goToSignIn();
          throw new Error('session expired');
        }
        // 202: the forge scheduled the update as a background job rather
        // than finishing it inline: not a failure, same as 204.
        if (res.status === 204 || res.status === 202) return null;
        return readActionFailure(res).then((err) => {
          throw err;
        });
      })
      .then(() => {
        // The server puts the request on the pull request until a later
        // fetch shows the branch caught up (#982). The row stays "queued"
        // until a snapshot says otherwise, so it doesn't flicker back to a
        // plain button while the forge's background job runs.
        taken();
        // The snapshot that follows carries the server's record of the
        // request, and the row drops the button and the behind message for
        // its chip (#4532). Focus moves to the chip, so a keyboard user
        // keeps their place.
        const hadFocus = document.activeElement === button;
        page.redraw();
        if (hadFocus) page.focusWaitChip(key);
        // The forge already took the action. A refresh that fails is not a
        // failed action: the next poll brings the board up to date.
        if (refresh) return page.refresh();
      })
      .catch((err: ActionRequestError) => failed(item, err, fkey, taken))
      .then(() => requested);
  }

  async function failed(
    item: PullRequestItem,
    err: ActionRequestError,
    fkey: string,
    taken: () => void,
  ): Promise<void> {
    const key = prKey(item);
    // No status: the browser never saw an answer, and the update may have
    // run. Read the pull request again before reporting failure.
    if (err.status === undefined) {
      const outcome = await readAmbiguousOutcome(
        page.refreshSnapshot,
        (data) =>
          !(data.pullRequests || []).some(
            (p: PullRequestItem) => prKey(p) === key && p.behind,
          ),
      );
      if (outcome.ran && outcome.data) {
        taken();
        page.applySnapshot(outcome.data);
        return;
      }
    }
    page.refusal(item, err, fkey, 'update the branch', (next) => {
      page.states[key] = next;
    });
  }

  // The row draws no Update branch: its forge is read-only (budget spent,
  // unreachable, starting) and no click has locked the button with a reason of
  // its own. The row and Update all both ask this, so a count never promises a
  // button the board lacks (#3971).
  function hidden(item: PullRequestItem): boolean {
    return (
      (page.states[prKey(item)]?.phase ?? 'idle') === 'idle' &&
      readOnlyBecauseRateLimited(page.proactiveLock(item))
    );
  }

  function locked(lock: LockInfo): UpdateBranchOffer {
    return {
      kind: 'locked',
      reason: lock.reason,
      retry: retryFor(lock.code, () => page.retryLockedAction()),
    };
  }

  // A conflict's words are printed once, by the block or the pill that already
  // says them; this button is described by them (#4531).
  function blockedOffer(
    item: PullRequestItem,
    reason: string,
  ): UpdateBranchOffer {
    const describedBy = page.conflictReason(item);
    return describedBy
      ? { kind: 'described', describedBy }
      : { kind: 'locked', reason };
  }

  // What the row's own state and the forge's say of a button not blocked.
  function unblockedOffer(
    item: PullRequestItem,
  ): UpdateBranchOffer | 'requested' | null {
    const entry = page.states[prKey(item)] || { phase: 'idle' };
    if (entry.phase === 'queued') return 'requested';
    if (entry.phase === 'locked') return locked(lockOf(entry));

    if (entry.phase === 'idle') {
      const lock = page.proactiveLock(item);
      if (readOnlyBecauseRateLimited(lock)) return null;
      if (lock) return locked(lock);
    }

    return { kind: 'open', press: (button) => void send(item, button) };
  }

  // A queued action brings the branch up to date itself, so no second way to
  // ask is drawn beside it. A stopped auto-merge keeps the button (#8472).
  function underWayByQueue(item: PullRequestItem): boolean {
    return page.heldForReset(item) && rowState(item).chip !== 'stopped';
  }

  // Offered only when the server lists it (#805): behind with something to
  // merge, and not a Dependabot or Renovate pull request, which have their own
  // rebase. A conflicting one is listed blocked, so it shows locked with the
  // reason rather than clickable; derived from each snapshot, so the real
  // button comes back by itself (#701). "requested" while one is on its way.
  function offer(
    item: PullRequestItem,
  ): UpdateBranchOffer | 'requested' | null {
    const updateBranch = findAction(item, 'update_branch');
    if (!updateBranch || hidden(item) || underWayByQueue(item)) return null;
    return updateBranch.blocked
      ? blockedOffer(item, updateBranch.blocked.message)
      : unblockedOffer(item);
  }

  // A request that is on its way is the row's Updating branch chip. No greyed
  // "Queued…" beside it (#4532), on the row or in the pop-up's footer.
  function rowOffer(item: PullRequestItem): UpdateBranchOffer | null {
    const made = offer(item);
    return made === 'requested' ? null : made;
  }

  // The pop-up's button; a row draws its own from the same offer.
  function cell(item: PullRequestItem): HTMLElement | null {
    const made = offer(item);
    if (!made) return null;
    if (made !== 'requested') {
      if (made.kind === 'described')
        return page.lockedButton(
          'Update branch',
          '',
          undefined,
          undefined,
          made.describedBy,
        );
      if (made.kind === 'locked')
        return page.lockedButton('Update branch', made.reason, made.retry);
    }

    const queued = made === 'requested';
    const button = buttonEl(
      'row-action row-action-update',
      queued ? 'Queued…' : 'Update branch',
    );
    button.type = 'button';
    markPending(button, queued);
    button.addEventListener('click', () => {
      if (made === 'requested' || isPending(button)) return;
      markPending(button, true);
      button.textContent = 'Queued…';
      made.press(button);
    });
    return button;
  }

  return { send, hidden, rowOffer, cell };
}
