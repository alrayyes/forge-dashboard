// The Merge a confirm press sends (#5182): the row's state while it runs, the
// feedback line, and what follows an answer. The page passes the state it
// already walks for locks, and what only it can answer.
import { type ActionRequestError, NETWORK_FAILURE } from '#lib/action-error.js';
import { prKey } from '#lib/data/pull-key.js';
import type {
  ActionState,
  DashboardSnapshot,
  PullRequestItem,
} from '#lib/data/wire.js';
import { failureDetails } from '#lib/failure-details.js';
import type { FailureDetails, FeedbackStore } from '#lib/feedback.js';
import { markPending } from '#lib/ui/dom.js';
import { postMerge } from './merge-request.js';
import { actionRef, detailsContext } from './row-state.js';

export function createMergeRun(page: {
  /** The state of each pull request's Merge, by its key. */
  states: Record<string, ActionState>;
  feedback: FeedbackStore;
  failAction: (
    actionKey: string,
    what: string,
    reason: string,
    canRetry: boolean,
    transient: boolean,
    details: FailureDetails,
  ) => void;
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
  /** Draws the rows again. */
  redraw: () => void;
  closeDialogOf: (key: string) => void;
  /** Takes a pull request that has left off the board at once. */
  drop: (key: string) => void;
  refreshBoard: () => Promise<void>;
  /** The address of a forced re-read, with the page's own query. */
  refreshUrl: () => string;
  applySnapshot: (data: DashboardSnapshot, fresh: boolean) => void;
}) {
  // Nothing has merged yet, so the row stays until the queue merges it.
  function queued(key: string, fkey: string): Promise<void> {
    delete page.states[key];
    page.closeDialogOf(key);
    page.feedback.update(fkey, {
      phase: 'done',
      message: 'Added to the merge queue.',
      toast: true,
      announce: 'Added to the merge queue.',
    });
    return page.refreshBoard();
  }

  // `draw` puts the board that shows it in place before it is said.
  function merged(key: string, fkey: string, draw?: () => void) {
    delete page.states[key];
    page.closeDialogOf(key);
    draw?.();
    page.feedback.update(fkey, {
      phase: 'done',
      message: 'Merged.',
      toast: true,
      announce: 'Merged.',
    });
  }

  // A raw network failure (no HTTP status at all — the fetch itself rejected,
  // not just a non-204 response) is genuinely ambiguous: the request might
  // have reached the backend and the merge might have gone through even though
  // no response ever made it back to this tab. Reported live: forge-dashboard's
  // own backend can restart mid-request (a redeploy the merge itself can
  // trigger) and the browser sees exactly this. Verify against a fresh refresh
  // before declaring failure, rather than trusting an ambiguous error at face
  // value — the same resilience doUpdateBranch's own fix (#447) already
  // applies to its own ambiguous-outcome case.
  function verify(
    item: PullRequestItem,
    err: ActionRequestError,
    fkey: string,
  ): Promise<void> {
    const key = prKey(item);
    const fail = () =>
      page.failAction(
        fkey,
        'merge',
        NETWORK_FAILURE,
        true,
        true,
        failureDetails(err, detailsContext(item, fkey)),
      );
    return fetch(page.refreshUrl(), {
      method: 'POST',
      headers: { Accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DashboardSnapshot | null) => {
        const stillThere = (data?.pullRequests || []).some(
          (p: PullRequestItem) => prKey(p) === key,
        );
        if (data && !stillThere) {
          // Gone from the board — the merge almost certainly went through
          // despite the network error, so this reports as the same success
          // the happy path does rather than a false failure.
          merged(key, fkey, () => page.applySnapshot(data, true));
          return;
        }
        page.states[key] = { phase: 'idle' };
        if (data) page.applySnapshot(data, true);
        else page.redraw();
        fail();
      })
      .catch(() => {
        page.states[key] = { phase: 'idle' };
        fail();
        page.redraw();
      });
  }

  function doMerge(
    item: PullRequestItem,
    // A button the pop-up built, which this marks pending; the row's marks
    // itself.
    confirmButton: HTMLButtonElement | null,
  ): void {
    const key = prKey(item);
    const shownHead = page.states[key]?.headSha;
    page.states[key] = { phase: 'merging' };
    if (confirmButton) {
      markPending(confirmButton, true);
      confirmButton.textContent = 'Merging…';
    }
    const fkey = `merge:${key}`;
    page.feedback.start({
      actionKey: fkey,
      ref: actionRef(item),
      label: 'Merge',
      kind: 'merge',
      phase: 'working',
      inline: 'Merging…',
      message: 'Merging…',
      announce: 'Merging…',
      // A merge is never re-sent without the confirm step.
      retry: () => {
        page.feedback.drop(fkey);
        page.rearm(item);
      },
    });
    // The row's auto-merge switch goes inert for the merge (#6509).
    page.redraw();

    void postMerge(item, shownHead)
      .then((outcome) => {
        if (outcome === 'queued') return queued(key, fkey);
        merged(key, fkey);
        // The row leaves now; the snapshot that follows can be slow to answer
        // (#6431). A refresh that fails is not a failed action.
        page.drop(key);
        return page.refreshBoard();
      })
      .catch((err: ActionRequestError) => {
        if (err.status === undefined) return verify(item, err, fkey);
        page.refusal(item, err, fkey, 'merge', (next) => {
          page.states[key] = next;
        });
        // The row still shows the old head: read it again.
        if (err.code === 'head_moved') void page.refreshBoard();
      });
  }

  return doMerge;
}
