// The confirm dialogs, in one module so `BulkDialogs` can load them for the
// pages that have a bulk button. Every page with a board draws `BulkDialogs`, so
// importing them there puts them in the first load of Issues too (#8830).

export { default as RebaseAllDialog } from './RebaseAllDialog.svelte';
export { default as RerunAllDialog } from './RerunAllDialog.svelte';
export { default as UpdateAllDialog } from './UpdateAllDialog.svelte';
