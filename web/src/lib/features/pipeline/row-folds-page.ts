import type { PullRequestItem } from '#lib/data/wire.js';

type Inputs = {
  find: (key: string) => PullRequestItem | undefined;
  destroyed: () => boolean;
  view: () => string;
  paused: () => boolean;
  frozen: () => boolean;
  pointerRests: () => boolean;
  keepPlace: (draw: () => void) => void;
  keepFocusAcross: (draw: () => void) => void;
  drawIssues: () => void;
  drawPulls: () => void;
};

// What the page tells the row folds: when a draw must wait, and which list to
// redraw once a fold lands. Moved out of startDashboard (#6994).
export function rowFoldsPage(i: Inputs) {
  return {
    find: i.find,
    held: (): boolean => {
      const view = i.view();
      return (
        i.destroyed() ||
        (view !== 'pulls' && view !== 'issues') ||
        i.paused() ||
        i.frozen() ||
        i.pointerRests()
      );
    },
    draw: (): void => {
      if (i.view() === 'issues') i.keepPlace(i.drawIssues);
      else i.keepFocusAcross(i.drawPulls);
    },
  };
}
