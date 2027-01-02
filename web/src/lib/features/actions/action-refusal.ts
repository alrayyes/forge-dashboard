// The server's answer to a refused action, shown on the row (#751): the same
// for Merge, Close, Update branch, auto-merge and the bot rebases.

import {
  type ActionCode,
  type ActionRequestError,
  failureDetails,
  interpretActionFailure,
  showSettled,
} from '#lib/action-error.js';
import { forgeLabelOf } from '#lib/data/forges.js';
import { prKey } from '#lib/data/pull-key.js';
import { rateLimitReasonText } from '#lib/data/rate-limit.js';
import type { ActionState, PullRequestItem } from '#lib/data/wire.js';
import type { createActionFeedback } from './feedback.js';
import { actionRef, detailsContext } from './row-state.js';

type ActionFeedback = ReturnType<typeof createActionFeedback>;

export function createActionRefusal({
  feedback,
  failAction,
  rateLimitedReason,
  settle,
  closeDialogOf,
  refresh,
  redraw,
}: {
  feedback: ActionFeedback['feedback'];
  failAction: ActionFeedback['failAction'];
  rateLimitedReason: (
    forgeName: string,
    known: undefined,
    budget: 'rest' | 'graphql',
  ) => string;
  // Marks the whole row merged or closed, whichever button found out.
  settle: (key: string, next: ActionState) => void;
  closeDialogOf: (key: string) => void;
  refresh: () => Promise<unknown>;
  // Redraws the list; the pressed button's focus goes with it (#3279).
  redraw: () => void;
}) {
  // The server re-read the pull request and said why (its code); this only
  // shows it. setState stores the action's own locked or idle state;
  // retryable names codes that pass by themselves.
  return function renderActionRefusal(
    item: PullRequestItem,
    err: ActionRequestError,
    fkey: string,
    what: string,
    setState: (next: ActionState) => void,
    {
      retryable,
      actionName,
      // The budget the action spends, for a refusal that names no reset time.
      budget = 'rest',
    }: {
      retryable?: ReadonlySet<ActionCode>;
      actionName?: string;
      budget?: 'rest' | 'graphql';
    } = {},
  ): void {
    // The raw answer for Copy, made once for whichever line this ends in.
    const details = failureDetails(err, detailsContext(item, fkey, actionName));
    const outcome = interpretActionFailure(
      err,
      (resetsAt) =>
        resetsAt
          ? rateLimitReasonText(forgeLabelOf(item.forge), resetsAt)
          : rateLimitedReason(item.forge, undefined, budget),
      retryable,
    );
    if (outcome.kind === 'settled') {
      setState({ phase: 'idle' });
      settle(prKey(item), { phase: outcome.state });
      if (outcome.state === 'merged') closeDialogOf(prKey(item));
      showSettled(feedback, fkey, actionRef(item), outcome);
      // Same immediate refresh the success path makes, so the row
      // drops off the open list as soon as the forge shows it.
      refresh().catch(redraw);
      redraw();
      return;
    }
    if (outcome.kind === 'locked') {
      // A refusal is about this action on this pull request, not every
      // action on the forge: a fine-grained token can lack one permission
      // (Workflows, say) and have the rest (#918). A permission lock is
      // kept, with the line that explains it, until that line is
      // dismissed; see clearStaleLocks.
      setState({
        phase: 'locked',
        reason: outcome.reason,
        code: outcome.code,
        fkey,
      });
      failAction(fkey, what, outcome.reason, false, false, details);
    } else {
      setState({ phase: 'idle' });
      failAction(fkey, what, outcome.reason, true, outcome.transient, details);
    }
    redraw();
  };
}
