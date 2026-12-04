// The one entry to the filters feature. It starts with the note for saved picks
// the page doesn't offer, the Auto-merge choice and the Issues page's title
// rule (#5182).

export { default as AutoMergeSegment } from './AutoMergeSegment.svelte';
export { default as HeldPicks } from './HeldPicks.svelte';
export {
  compileTitleRule,
  MAX_TITLE_REGEX_LENGTH,
  MAX_TITLE_TESTED,
  type TitleRule,
  titleRuleHides,
} from './title-rule.js';
