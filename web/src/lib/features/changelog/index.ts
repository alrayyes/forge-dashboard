// The one entry to the changelog feature. It exports the card for what changed
// since the loaded release, and what the changelog page and the dashboard read
// releases and their references with (#9269).

// The card's styles, which the changelog page draws with too.
import './changelog-card.css';

export {
  type Release,
  readReleases,
  SignedOut,
  withOlder,
} from './changelog-feed.js';
export {
  createNoteRenderer,
  createPlainNotes,
  demoteHeadings,
  limitEntries,
  moreEntriesLabel,
  pickRendered,
} from './changelog-notes.js';
export { readableNotes, scopeChips } from './changelog-readable.js';
export {
  cachedKind,
  type ProjectReferences,
  projectReferences,
  referenceTitle,
} from './changelog-references.js';
export { default as WhatChanged } from './WhatChanged.svelte';
