import { mount } from 'svelte';
import { createRowCells, relativeTime } from './features/rows/index.js';
import MilestoneDialog from './MilestoneDialog.svelte';

// The dialog and what it is handed, in one module so that openMilestone loads
// both when first needed.
export const mountMilestoneDialog = () =>
  mount(MilestoneDialog, {
    target: document.body,
    props: { createRowCells, ago: relativeTime },
  });
