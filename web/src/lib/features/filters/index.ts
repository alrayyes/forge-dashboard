// The one entry to the filters feature. It exports the note for saved picks the
// page doesn't offer, the Auto-merge choice, the Issues page's title rule, the
// quick filter pills with their groups, labels and setPill, the
// SharedFilterState type, what a set of filters lets through, and the choices
// the bar offers (#5182).

export { default as AutoMergeSegment } from './AutoMergeSegment.svelte';
export { default as HeldPicks } from './HeldPicks.svelte';
export {
  failingFilters,
  matchesFilters,
  matchesTitleTerm,
  minutesAgo,
  optionPool,
  type PoolKey,
} from './matching.js';
export {
  AGE_RANGES,
  ageChoices,
  authorChoices,
  type Choice,
  dateFilterOffered,
  distinctValues,
  FILTER_NAMES,
  filterBarOffered,
  forgeFilterOffered,
  forgeScope,
  groupChoices,
  groupOffered,
  offerAutoMerge,
  offerDrafts,
  offerFilterBar,
  offerForges,
  offerPills,
  offerRefs,
  pickGroup,
  pillCount,
  populateChoices,
  populateDatalist,
  populateSelect,
  refsKey,
  repoChoices,
  searchOffered,
  sortChoices,
  sortOffered,
  staleForgePick,
} from './offers.js';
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
  setPill,
} from './pill-groups.js';
export type { SharedFilterState } from './shared-filter-state.js';
export {
  compileTitleRule,
  MAX_TITLE_REGEX_LENGTH,
  MAX_TITLE_TESTED,
  type TitleRule,
  titleRuleHides,
} from './title-rule.js';
