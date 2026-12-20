// The two redraws every pull request action ends in (#6994). Moved out of
// Dashboard.svelte's startDashboard.

export type BoardRedraw = {
  // Draws the board, but lets a snapshot a hold kept back land first: every
  // merge, update-branch, bot and menu call site comes through here, not
  // through the board's own render, so the snapshot lands the instant the
  // interaction that held it is over. The second pass is for the re-render
  // itself dropping focus from a row the user just left.
  render: () => void;
  // A change the server accepted: the dialog, the board and the dialog again.
  accepted: () => void;
};

export function createBoardRedraw(deps: {
  // Draws what was waiting; true if it did.
  reconcile: () => boolean;
  render: () => void;
  dialog: { redraw: () => void; refresh: () => void };
  keepFocusAcross: (draw: () => void) => void;
}): BoardRedraw {
  function render(): void {
    if (deps.reconcile()) return;
    deps.render();
    deps.reconcile();
  }
  return {
    render,
    accepted: () => {
      deps.dialog.redraw();
      deps.keepFocusAcross(render);
      deps.dialog.refresh();
    },
  };
}
