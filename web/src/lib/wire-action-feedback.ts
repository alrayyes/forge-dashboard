// What the page wires for the feedback its actions leave and the locks that
// keep a row's actions off: the store with its inline lines and toasts, and
// the state maps a lock lives in. It joins features/actions with the forge
// health lock and the open dialog, so the wiring sits here. Dashboard.svelte
// passes in what it has made; what is made after it (the board dialog, the
// reruns and the row reveal) is read when used. Moved out of startDashboard
// (#6994).

import type { DashboardStore } from '#lib/data/dashboard-store.svelte.js';
import type { Forge, IssueItem, PullRequestItem } from '#lib/data/wire.js';
import {
  createActionFeedback,
  createActionLocks,
  createFailedUpdate,
  postAutoUpdateRetry,
  refreshCountdown,
} from '#lib/features/actions/index.js';
import { UPDATING_LOCK } from '#lib/features/forge-health/index.js';
import type { RevealOutcome } from '#lib/feedback-ui.js';

export type ActionFeedbackPage = {
  // Read once, when this is called: the page has made them already.
  dashboard: DashboardStore<Forge, PullRequestItem, IssueItem>;
  // Read when used: the scope, the poll time and the banner change.
  ids: { current(): string };
  feed: { nextPollAt: number };
  updating: { on: boolean };
  reads: { refreshNow(): Promise<unknown> };
  showError: (message: string) => void;
  // Read when used: the page makes them later, or they are its own state.
  boardDialog: () => { key(): string | null };
  liveElement: () => HTMLElement | null;
  reruns: () => { rerunLines(key: string): HTMLElement[] };
  revealRow: (key: string) => RevealOutcome;
};

export function wireActionFeedback(page: ActionFeedbackPage) {
  const failedUpdate = createFailedUpdate({
    pulls: () => page.dashboard.pulls,
    post: postAutoUpdateRetry,
    changed: () => feedbackUI.syncRows(),
    announce: (message) => feedback.announce(message),
  });
  // Per-pull-request action feedback (#714): inline row lines and the
  // toast stack. State lives here, outside the DOM, so it
  // outlasts every redraw and snapshot.
  // Finished entries survive a reload in this tab (#724); a blocked
  // sessionStorage just means nothing is restored.
  const { feedback, feedbackUI, failAction } = createActionFeedback({
    liveTarget: () =>
      page.boardDialog().key() !== null ? page.liveElement() : null,
    countdownText: () => refreshCountdown(page.feed.nextPollAt),
    rowLines: (key) => [
      ...page.reruns().rerunLines(key),
      ...failedUpdate.lines(key),
    ],
    revealRow: (key) => page.revealRow(key),
    // The write may have landed before the connection dropped, so the row
    // is read again from the server before the action is offered anew.
    onTransientFailureCleared: () => {
      page.reads.refreshNow().catch(() => {});
    },
    // A wait that has run two minutes: read the row again (#1229).
    onCheckAgain: () => {
      page.reads.refreshNow().catch((err: Error) => {
        page.showError(`Could not refresh: ${err.message}`);
      });
    },
  });
  const locks = createActionLocks({
    idScope: () => page.ids.current(),
    updatingLock: () => (page.updating.on ? UPDATING_LOCK : null),
    forges: () => page.dashboard.forges,
    failureShown: (actionKey) =>
      feedback
        .entries()
        .some((e) => e.actionKey === actionKey && e.phase === 'failed'),
    refresh: () => page.reads.refreshNow(),
    showError: (message) => page.showError(message),
  });
  return { feedback, feedbackUI, failAction, locks };
}
