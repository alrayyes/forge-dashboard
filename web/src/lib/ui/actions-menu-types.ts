// What the ⋯ menu (ActionsMenu.svelte) lists.
export type ActionsMenuItem = {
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
