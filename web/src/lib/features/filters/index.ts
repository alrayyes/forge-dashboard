// The one entry to the filters feature. It exports the note for saved picks the
// page doesn't offer, the Auto-merge choice, the Issues page's title rule, the
// quick filter pills with their groups, labels and setPill, and the
// SharedFilterState type (#5182).

export { default as AutoMergeSegment } from './AutoMergeSegment.svelte';
export { default as HeldPicks } from './HeldPicks.svelte';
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
