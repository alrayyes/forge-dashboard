// The one entry to the details feature: the pieces of the pull request and
// issue details dialog, which move out of it one by one (#5182). So far that is
// the image viewer, the header, the description, the comments and the board's
// own dialog.

export { default as AutomationCard } from './AutomationCard.svelte';
export { createBoardDialog } from './board-dialog.js';
export { createBoardFooterCells } from './board-footer-cells.js';
export { closeSection } from './close-section.js';
export { default as DetailsComments } from './DetailsComments.svelte';
export { default as DetailsDescription } from './DetailsDescription.svelte';
export { default as DetailsHeader } from './DetailsHeader.svelte';
export {
  addressFocus,
  attributesSignature,
  CLOSED_STATUS,
  dropFromAddress,
  labelsOf,
  noOutgoing,
  type ReadOnlyPull,
  reopenButtonId,
} from './dialog-values.js';
export { createFollowing } from './following.js';
export { STATE_WORDS } from './header.js';
export { default as ImageViewer } from './ImageViewer.svelte';
export { imageOpener } from './image-viewer.js';
