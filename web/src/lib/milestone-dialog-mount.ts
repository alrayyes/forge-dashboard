import { mount } from 'svelte';
import { MilestoneDialog } from '#lib/features/milestones/index.js';
import { createRowCells, relativeTime } from './features/rows/index.js';

// The dialog and what it is handed, in one module so that openMilestone loads
// both when first needed.
export const mountMilestoneDialog = () =>
  mount(MilestoneDialog, {
    target: document.body,
    props: { createRowCells, ago: relativeTime },
  });
