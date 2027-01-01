// The one entry to the milestones feature: the Milestones page, the dialog a
// milestone chip opens and what its rows say (#5182).

export { default as MilestoneDialog } from './MilestoneDialog.svelte';
export { default as MilestonesPage } from './MilestonesPage.svelte';
export type { MilestoneHandlers } from './milestone-rows.js';
export { closedByPill, rowKeyOf } from './milestone-rows.js';
export {
  body,
  counts,
  LIST,
  ready,
  server,
} from './milestones-page-fixture.js';
