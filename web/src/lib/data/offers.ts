// What a row and the details dialog offer to do, said by features/actions and
// drawn by features/rows.

export type MergeOffer =
  | {
      kind: 'open';
      /** The id the focus finds it by, when the confirm step is cancelled. */
      id: string;
      press(): void;
    }
  | {
      kind: 'confirm';
      /** The confirm button's id. */
      id: string;
      number: number;
      /** What pressing it does, by the repo's method; none where the server
       * doesn't say. */
      action?: string;
      deletesBranch?: boolean;
      armKey: string;
      /** The step's whole time, and how much of it is already gone. */
      timeoutMs: number;
      elapsedMs: number;
      /** Whether the press was a decision: not the second click of a double
       * click, nor a repeated key. */
      confirm(event: MouseEvent): boolean;
      cancel(event: MouseEvent): void;
    }
  /** The request is out. */
  | { kind: 'merging'; id: string }
  | {
      kind: 'locked';
      /** Why it can't be asked for. */
      reason: string;
      /** Where trying again can help. */
      retry?: () => void;
      /** What happens next: printed, with the reason, beside the button.
       * Empty prints the reason alone; none puts it in a tip. */
      note?: string;
      /** An element that already says why, which then needs no words here. */
      describedBy?: string;
    }
  /** A wait the row says in words, with no button. */
  | { kind: 'wait'; words: string };

export type AutoMergeOffer = {
  /** What the switch shows: while the request is out, where it is going. */
  on: boolean;
  /** The request is out. */
  busy: boolean;
  /** Where the forge holds the merge, what turning it off does to it. */
  title?: string;
  /** The id of the words that say why it stopped, read with the switch. */
  describedby?: string;
  /** Why it cannot be used now (a merge is under way). Inert, still focusable. */
  unavailable?: string;
  press(button: HTMLButtonElement): void;
};

/** The row's Auto-update switch (#5886): a setting of the pull request. */
export type AutoUpdateOffer = {
  /** What the switch shows: the saved choice, or the one just pressed. */
  on: boolean;
  /** The words under its name: what it follows, or why it cannot be used. */
  title?: string;
  /** Why it cannot be used now. Inert, still focusable. */
  unavailable?: string;
  /** The id of the line that says why, where one line covers every row. */
  describedBy?: string;
  /** Printed under the switches: why it is on, where auto-merge turned it on. */
  reason?: string;
  /** Sets it to where the press is taking it. */
  press(to: boolean): void;
};

/** The details dialog's switch, with the words it prints under itself: the
 * armed wait in `words` (its first line leads), then `note`. */
export type DialogAutoMergeOffer = AutoMergeOffer & {
  note?: string;
  words?: string[];
};

export type CloseOffer =
  | {
      kind: 'open';
      /** The id the confirm step's focus handoff and the tests find it by. */
      id: string;
      press(button: HTMLButtonElement): void;
    }
  | {
      kind: 'locked';
      /** Why it can't be asked for. */
      reason: string;
      /** Where trying again can help. */
      retry?: () => void;
      /** What happens next: printed, with the reason, beside the button.
       * Empty prints the reason alone; none puts it in a tip. */
      note?: string;
    };

export type UpdateBranchOffer =
  | { kind: 'open'; press(button: HTMLButtonElement): void }
  | {
      kind: 'locked';
      /** Why it can't be asked for. */
      reason: string;
      /** Where trying again can help. */
      retry?: () => void;
    }
  /** Locked, for a reason the row already says. */
  | { kind: 'described'; describedBy: string };

export type DependabotCommand =
  | {
      kind: 'open';
      action: 'rebase' | 'recreate';
      /** The id the board finds the button by to give it focus. */
      id: string;
      label: string;
      /** What it says from the press until the next draw. */
      pressedLabel?: string;
      press(button: HTMLButtonElement): void;
    }
  | {
      kind: 'locked';
      label: string;
      /** Why it can't be asked for. */
      reason: string;
      /** The id of the button, where the board looks for it. */
      id?: string;
      /** Print the reason beside the button, where a bubble would be clipped. */
      printed?: boolean;
      /** The element that already says why: the button prints nothing. */
      describedBy?: string;
    };

export type DependabotOffer =
  | {
      /** One command on its own, as the details dialog's footer lists them. */
      kind: 'single';
      main: DependabotCommand;
      /** Outlined, in the secondary slot beside the toggle (#6380). */
      secondary?: boolean;
    }
  | {
      kind: 'split';
      main: DependabotCommand;
      /** Recreate, in the menu; none leaves the main button alone. */
      recreate: DependabotCommand | null;
      toggleId: string;
      menuId: string;
      open: boolean;
      toggle(): void;
    }
  | {
      kind: 'confirm';
      /** The confirm button's id, where the board moves the focus. */
      id: string;
      noteId: string;
      armKey: string;
      groupLabel: string;
      /** How long the countdown runs, and how much of it has. */
      durationMs: number;
      elapsedMs: number;
      confirm(event: MouseEvent, button: HTMLButtonElement): void;
      cancel(event: MouseEvent): void;
    };

export type RenovateOffer = {
  label: string;
  /** Outlined, in the secondary slot beside the toggle (#6380). */
  secondary?: boolean;
} & (
  | {
      /** Why it can't be asked for. */
      lock: string;
    }
  | {
      /** A request is out. */
      pending: boolean;
      /** What it says from the press until the next draw. */
      pressedLabel?: string;
      press(button: HTMLButtonElement): void;
    }
);
