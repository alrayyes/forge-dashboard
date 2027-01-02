// Shared filter state and matching, used by both the main dashboard and
// Insights — the one place their filter behavior is implemented instead of
// two independently maintained copies.

// The fields a row is filtered by, and what the quick filters, the auto-merge
// and refs choices and the Blocked chip read from them, live in data/ (#5182).
// Re-exported so callers of this file are unchanged.
import type { FilterableItem } from './data/filterable-item.js';
import {
  ciBucket,
  isFailing,
  matchesAutoMerge,
  matchesBlocked,
  matchesFrom,
  matchesQuickFilter,
  matchesRefs,
  refsChoiceLabel,
  refsChoiceShort,
  showBlockedChip,
} from './data/row-matching.js';

export {
  compileTitleRule,
  MAX_TITLE_REGEX_LENGTH,
  MAX_TITLE_TESTED,
  type TitleRule,
} from '#lib/data/title-rule.js';
export {
  ciBucket,
  type FilterableItem,
  isFailing,
  matchesAutoMerge,
  matchesBlocked,
  matchesFrom,
  matchesQuickFilter,
  matchesRefs,
  refsChoiceLabel,
  refsChoiceShort,
  showBlockedChip,
};

// The Issues page's "Hide titles matching (regex)" rule, the state's shape and
// the quick filter pills with their groups live in the filters feature (#5182).
// Re-exported so callers of this file are unchanged.
import {
  activePill,
  effectiveForge,
  effectivePill,
  PILL_GROUP_LABELS,
  PILL_GROUP_NAMES,
  PILL_GROUPS,
  PILL_LABELS,
  type PillGroup,
  pillGroupOf,
  pillLabel,
  QUICK_FILTERS,
  type QuickFilter,
  setPill,
} from '#lib/data/pill-groups.js';
import type { SharedFilterState } from '#lib/data/shared-filter-state.js';

export {
  activePill,
  effectiveForge,
  effectivePill,
  PILL_GROUP_LABELS,
  PILL_GROUP_NAMES,
  PILL_GROUPS,
  PILL_LABELS,
  type PillGroup,
  pillGroupOf,
  pillLabel,
  QUICK_FILTERS,
  type QuickFilter,
  type SharedFilterState,
  setPill,
};

import { FORGE_LABELS } from './data/forges';

export { groupingFor } from '#lib/data/shared-filter-state.js';
export {
  hostFromUrl,
  type RepoRef,
  type RepoSyncStatus,
  repoKey,
  repoSyncStatus,
} from './data/repo-ref.js';
export {
  diffItems,
  itemKey,
  type ListDiff,
  SORT_OPTIONS,
  sortItems,
} from './data/stable-rows.js';
// What a set of filters lets through, what the filter bar offers over the rows
// in view, and what the filters remember (the cookie, the saved copy, the held
// picks, the touched keys) live in the filters feature (#5182). Re-exported so
// callers of this file are unchanged.
export {
  ageChoices,
  ageRanges,
  applyServerState,
  authorChoices,
  type Choice,
  COOKIE_LIMIT,
  currentPage,
  distinctValues,
  droppedPicksText,
  FILTER_NAMES,
  failingFilters,
  filterBarOffered,
  filtersAreDefault,
  fitToCookie,
  flushPendingSave,
  forgeFilterOffered,
  forgeScope,
  groupChoices,
  groupingOffered,
  type HeldPick,
  hasTouched,
  heldPickClearLabel,
  heldPickIfUnoffered,
  heldPickNote,
  heldPicks,
  holdStale,
  leavePage,
  loadState,
  loadStateFromServer,
  MAX_TITLE,
  matchesFilters,
  matchesTitleTerm,
  milestoneGroupOffered,
  minutesAgo,
  offerAutoMerge,
  offerBlocked,
  offerDrafts,
  offerForges,
  offerFrom,
  offerPills,
  offerRefs,
  optionPool,
  type PoolKey,
  pickGroup,
  pillCount,
  populateChoices,
  populateDatalist,
  populateSelect,
  readCookieState,
  reconcilePick,
  refsKey,
  releaseAllHeld,
  releaseHeld,
  repoChoices,
  resetModuleState,
  resetTouched,
  saveState,
  searchOffered,
  setCookieTrimmedHandler,
  setSaveRefusedHandler,
  sortChoices,
  staleForgePick,
  startFilterVisit,
  takeDroppedPicks,
  touchAll,
  touchKey,
  watchRows,
} from './features/filters/index.js';
export { FORGE_LABELS };
