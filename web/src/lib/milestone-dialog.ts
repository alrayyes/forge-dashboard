import { flushSync } from 'svelte';
import type { MilestoneHandlers } from '#lib/features/milestones/index.js';
import type { createRowCells } from './features/rows/index.js';
import type { MilestoneIssue, MilestoneTarget } from './milestone-issues.js';

/** What the milestone chip hands the dialog to open it. */
export type MilestoneDialogTarget = {
  /** The milestone's title, shown before the first read arrives. */
  title: string;
  /** One repository each: the dialog makes one call for every one. */
  targets: MilestoneTarget[];
  /** The control to give focus back to when the dialog closes. */
  opener?: HTMLElement | null;
  /** Its id: the control may be drawn again while the dialog is open. */
  openerId?: string;
  /**
   * Asks the page that owns the issue and pull request pop-ups to open one,
   * as its own rows do. The dialog closes first, so the pop-up replaces it
   * and Escape or Close ends the chain, with focus going back to the control
   * that opened this dialog. `triggerId` is that control's id.
   */
  onOpenIssue: (item: MilestoneIssue, triggerId: string) => void;
  onOpenLinked: MilestoneHandlers['openLinked'];
};

/** The rows the dialog draws its lists with. */
export type MilestoneRowCells = typeof createRowCells;

// Opens the milestone dialog from anywhere, a row's chip included. The rows
// are drawn by their own lists, with no parent to hold a dialog, so the first
// call mounts one on the page and every later call opens that one. Imported
// when first needed, so a page that draws chips doesn't load it (#8706).

type Dialog = { open: (target: MilestoneDialogTarget) => void };

let dialog: Promise<Dialog> | undefined;

export async function openMilestone(target: MilestoneDialogTarget) {
  dialog ??= import('./milestone-dialog-mount.js')
    .then(({ mountMilestoneDialog }) => {
      // mount() leaves its effects pending, and the dialog element is bound in one.
      const mounted = mountMilestoneDialog();
      flushSync();
      return mounted;
    })
    .catch((error: unknown) => {
      // The next open tries again. Rethrown for the chunk-reload guard.
      dialog = undefined;
      throw error;
    });
  (await dialog).open(target);
}
