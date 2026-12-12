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
