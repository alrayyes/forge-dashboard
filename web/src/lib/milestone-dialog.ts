import { mount } from 'svelte';
import MilestoneDialog, {
  type MilestoneDialogTarget,
} from './MilestoneDialog.svelte';

// Opens the milestone dialog from anywhere, a row's chip included. The rows
// are drawn by their own lists, with no parent to hold a dialog, so the first
// call mounts one on the page and every later call opens that one.

let dialog: { open: (target: MilestoneDialogTarget) => void } | undefined;

export function openMilestone(target: MilestoneDialogTarget) {
  dialog ??= mount(MilestoneDialog, { target: document.body });
  dialog.open(target);
}
