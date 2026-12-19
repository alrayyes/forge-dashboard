// The Close a confirm press sends (#5182): the row's state while it runs, the
// feedback line, and what follows an answer.
import {
  type ActionRequestError,
  readActionFailure,
} from '#lib/action-error.js';
import { readAmbiguousOutcome } from '#lib/ambiguous-outcome.js';
import type { Loose } from '#lib/data/api.js';
import { prKey } from '#lib/data/pull-key.js';
import { goToSignIn } from '#lib/data/sign-in.js';
import type {
  ActionState,
  DashboardSnapshot,
  PullRequestItem,
} from '#lib/data/wire.js';
import type { FeedbackStore } from '#lib/feedback.js';
import { markPending } from '#lib/ui/dom.js';
import { actionRef } from './row-state.js';

export function createCloseRun(page: {
  /** The state of each pull request's Close, by its key. */
  states: Record<string, ActionState>;
  feedback: FeedbackStore;
  /** Shows why the forge refused, and stores the state the action ends in. */
  refusal: (
    item: PullRequestItem,
    err: ActionRequestError,
    fkey: string,
    what: string,
    setState: (next: ActionState) => void,
  ) => void;
  /** Arms the confirm step again, draws it and takes the focus to it. */
  rearm: (item: PullRequestItem) => void;
  /** Drops what was read of a pull request's details. */
  forget: (item: PullRequestItem) => void;
  /** Whether the dialog is showing this pull request. */
  inDialog: (key: string) => boolean;
  /** Turns the dialog to its closed state, with the way back. */
  showClosedInDialog: (item: PullRequestItem) => void;
  /** What the dialog says of a close, announced once. */
  closedStatus: string;
  /** Takes a pull request that has left off the board at once. */
  drop: (key: string) => void;
  refreshBoard: () => Promise<void>;
  refreshSnapshot: () => Promise<DashboardSnapshot | null>;
  applySnapshot: (data: DashboardSnapshot, fresh: boolean) => void;
}) {
  async function send(item: PullRequestItem): Promise<void> {
    const res = await fetch('/api/v1/pull-requests/close', {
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
    });
    if (res.status === 401) {
      goToSignIn();
      throw new Error('session expired');
    }
    if (res.status !== 204) throw await readActionFailure(res);
  }

  function closed(item: PullRequestItem, fkey: string) {
    const key = prKey(item);
    delete page.states[key];
    page.forget(item);
    // From the dialog the close is announced once, with the way back.
    const inDialog = page.inDialog(key);
    page.feedback.update(fkey, {
      phase: 'done',
      message: 'Closed.',
      toast: true,
      announce: inDialog ? page.closedStatus : 'Closed.',
    });
    if (inDialog) page.showClosedInDialog(item);
    // The 204 is the forge's answer: the row leaves now, not when the refresh
    // below has asked every forge again (#3130).
    page.drop(key);
    return page.refreshBoard();
  }

  async function failed(
    item: PullRequestItem,
    err: ActionRequestError,
    fkey: string,
  ): Promise<void> {
    const key = prKey(item);
    // No status: the close may have run. Gone from a fresh snapshot means it
    // did.
    if (err.status === undefined) {
      const outcome = await readAmbiguousOutcome(
        page.refreshSnapshot,
        (data) =>
          !(data.pullRequests || []).some(
            (p: PullRequestItem) => prKey(p) === key,
          ),
      );
      if (outcome.ran && outcome.data) {
        delete page.states[key];
        page.feedback.update(fkey, { phase: 'done', message: 'Closed.' });
        page.applySnapshot(outcome.data, true);
        return;
      }
    }
    page.refusal(item, err, fkey, 'close', (next) => {
      page.states[key] = next;
    });
  }

  function doClose(item: PullRequestItem, confirmButton?: HTMLButtonElement) {
    const key = prKey(item);
    page.states[key] = { phase: 'closing' };
    if (confirmButton) {
      markPending(confirmButton, true);
      confirmButton.textContent = 'Closing…';
    }
    const fkey = `close:${key}`;
    page.feedback.start({
      actionKey: fkey,
      ref: actionRef(item),
      label: 'Close',
      kind: 'close',
      phase: 'working',
      inline: 'Closing…',
      message: 'Closing…',
      announce: 'Closing…',
      // Like merge, a close is never re-sent without its confirm step.
      retry: () => {
        page.feedback.drop(fkey);
        page.rearm(item);
      },
    });

    void send(item)
      .then(() => closed(item, fkey))
      .catch((err: ActionRequestError) => failed(item, err, fkey));
  }

  return doClose;
}
