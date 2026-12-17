// The ⋯ menu beside the dialog's Close button (#7282). The page still builds
// each action as a button, with its handler, id and pending state; the menu
// lists those buttons by label and presses them, so nothing is wired twice.
type ActionsMenuItem = {
  id: string;
  label: string;
  // Held while the action runs: listed, still focusable, ignored on press.
  // Read from the cell each time, so a hold that starts after the menu was
  // built still counts.
  pending: boolean;
  // Why it is held, when the page prints a reason beside the button.
  reason: string;
  run: () => void;
};

// Groups, drawn with a divider between them.
export type ActionsMenu = ActionsMenuItem[][];

export function menuFromCells(groups: HTMLElement[][]): ActionsMenu {
  return groups.map((group) =>
    group.map((cell) => {
      // A locked action is a wrapper holding the button and its reason.
      const control = cell.querySelector<HTMLElement>('button') ?? cell;
      const label = (control.textContent ?? '').trim();
      return {
        id: cell.id || control.id || label,
        label,
        get pending() {
          return control.getAttribute('aria-disabled') === 'true';
        },
        reason: (
          cell.querySelector(
            '.row-action-note-reason, .row-action-reason, .row-action-reason-text',
          )?.textContent ?? ''
        ).trim(),
        run: () => control.click(),
      };
    }),
  );
}
