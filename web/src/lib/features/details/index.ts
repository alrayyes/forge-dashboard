// The one entry to the details feature: the pieces of the pull request and
// issue details dialog, which move out of it one by one (#5182). So far that is
// the image viewer, the header, the description, the comments, the Related
// section and the board's own dialog.

export { default as AutomationCard } from './AutomationCard.svelte';
export { createBoardDialog } from './board-dialog.js';
export { createBoardFooterCells } from './board-footer-cells.js';
export { default as DetailsBlockers } from './DetailsBlockers.svelte';
export { default as DetailsComments } from './DetailsComments.svelte';
export { default as DetailsDescription } from './DetailsDescription.svelte';
export { default as DetailsHeader } from './DetailsHeader.svelte';
export { default as DetailsStatusPill } from './DetailsStatusPill.svelte';
export { default as DetailsSubIssues } from './DetailsSubIssues.svelte';
export { CLOSED_STATUS, dropFromAddress } from './dialog-values.js';
export { createFollowing } from './following.js';
export { STATE_WORDS } from './header.js';
export { default as ImageViewer } from './ImageViewer.svelte';
export { imageOpener } from './image-viewer.js';
export { lineCommentsNote } from './line-comments-note.js';
export { default as RelatedBand } from './RelatedBand.svelte';
export { default as RelatedPills } from './RelatedPills.svelte';
export { withoutMigrationFooter } from './release-notes.js';
export { timeSpentText } from './time-spent.js';
