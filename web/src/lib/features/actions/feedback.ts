// The feedback a pull request's actions leave (#714, #5182): the store, the
// inline lines, toasts and Activity panel drawn from it, and the failed line
// an action ends on. The page passes what only it can answer.
import {
  createFeedbackStore,
  type EntryStorage,
  type FailureDetails,
  type FeedbackStore,
} from '#lib/feedback.js';
import { type FeedbackUIOptions, mountFeedbackUI } from '#lib/feedback-ui.js';

// This tab's sessionStorage, which keeps finished entries across a reload
// (#724). A blocked one (it throws on access) just means an empty list.
export function tabStorage(): EntryStorage | undefined {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}

// A failed action: the row gets a Failed line (with Retry unless the failure
// locked the button), and an error toast that stays.
export function failActionOn(
  feedback: FeedbackStore,
  actionKey: string,
  what: string,
  reason: string,
  canRetry: boolean,
  transient = false,
  details?: FailureDetails,
) {
  const message = `Couldn't ${what}: ${reason}`;
  feedback.update(actionKey, {
    phase: 'failed',
    inline: reason,
    message,
    toast: true,
    announce: message,
    canRetry,
    // A failure that passes by itself clears its row line after a few
    // seconds (#1206).
    transient,
    // What Copy holds: the server's whole answer (#1323).
    details,
  });
}

export function createActionFeedback(ui: FeedbackUIOptions) {
  const feedback = createFeedbackStore(Date.now, tabStorage());
  const feedbackUI = mountFeedbackUI(feedback, ui);
  return {
    feedback,
    feedbackUI,
    failAction: (
      actionKey: string,
      what: string,
      reason: string,
      canRetry: boolean,
      transient = false,
      details?: FailureDetails,
    ) =>
      failActionOn(
        feedback,
        actionKey,
        what,
        reason,
        canRetry,
        transient,
        details,
      ),
  };
}
