// The one entry to the Insights feature: the cards and charts the Insights page
// draws, and the counts, buckets and count links behind them (#9269).

export { default as ActionsAllowanceCard } from './ActionsAllowanceCard.svelte';
export { default as AgeChart } from './AgeChart.svelte';
export { default as BacklogCard } from './BacklogCard.svelte';
export { default as CountUp } from './CountUp.svelte';
export { chartMotion } from './chart-motion.svelte.js';
export { readClosedIssues, readClosedPullRequests } from './closed-items.js';
export { closedList } from './closed-list.svelte.js';
export {
  AGE_BUCKETS,
  bucketAges,
  type ChartScope,
  CI_STATES,
  type Counted,
  ciBarOf,
  countByCi,
  filteredOutNote,
  INSIGHTS_TABS,
  type InsightsTab,
  insightsTabFromHash,
  type ListPage,
  linkName,
  listHref,
  rankByRepo,
  splitByList,
} from './insights.js';
export { insightsIssueFilters } from './insights-filters.js';
export {
  ageMotionInput,
  barSize,
  ciMotionInput,
  rankKey,
  rankMotionInput,
} from './insights-motion.js';
export { inOwnTask } from './own-task.js';
export { default as ReservedSpace } from './ReservedSpace.svelte';
export { default as TimeToCloseCard } from './TimeToCloseCard.svelte';
export { type ClosePeriod, DEFAULT_CLOSE_PERIOD } from './time-to-close.js';
