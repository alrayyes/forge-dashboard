import { flushSync, mount } from 'svelte';
import type { MilestoneDialogTarget } from './MilestoneDialog.svelte';

// Opens the milestone dialog from anywhere, a row's chip included. The rows
// are drawn by their own lists, with no parent to hold a dialog, so the first
// call mounts one on the page and every later call opens that one. Imported
// when first needed, so a page that draws chips doesn't load it (#8706).

type Dialog = { open: (target: MilestoneDialogTarget) => void };

let dialog: Promise<Dialog> | undefined;

export async function openMilestone(target: MilestoneDialogTarget) {
  dialog ??= import('./MilestoneDialog.svelte')
    .then(({ default: MilestoneDialog }) => {
      // mount() leaves its effects pending, and the dialog element is bound in one.
      const mounted = mount(MilestoneDialog, { target: document.body });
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
