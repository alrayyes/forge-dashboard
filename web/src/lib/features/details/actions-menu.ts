// The ⋯ menu beside the dialog's Close button (#7282). The page still builds
// each action as a button, with its handler, id and pending state; the menu
// lists those buttons by label and presses them, so nothing is wired twice.

import type { ActionsMenu } from '#lib/ui/actions-menu-types.js';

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
