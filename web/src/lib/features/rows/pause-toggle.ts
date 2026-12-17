// The live control's toggle: pausing holds updates; resuming restarts what
// was stopped and lets a snapshot held meanwhile land on the view being shown.
// Dashboard.svelte passes in the state and the calls, so this holds the order
// and none of the state.

export type PauseTogglePage = {
  paused: () => boolean;
  setPaused: (paused: boolean) => void;
  say: (message: string) => void;
  // Restarted when updates resume (the stream, the pipeline dialog).
  resume: Array<() => void>;
  view: () => string;
  reconcilePulls: () => unknown;
  reconcileIssues: () => unknown;
};

export function createPauseToggle(page: PauseTogglePage): () => void {
  return () => {
    page.setPaused(!page.paused());
    page.say(page.paused() ? 'Live updates paused' : 'Live updates resumed');
    if (!page.paused()) for (const resume of page.resume) resume();
    if (page.view() === 'issues') page.reconcileIssues();
    else page.reconcilePulls();
  };
}
