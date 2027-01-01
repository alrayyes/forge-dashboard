// The filter state the pages share: the shared, pull request, issue, view and
// Branches groups of picks (#5182).

export interface SharedFilterState {
  shared: Record<string, string>;
  pr: Record<string, string>;
  issue: Record<string, string>;
  // How the pull request list is shown rather than what it's filtered
  // by (#710): sort ('' = last activity, the server's own order) and
  // drafts ('1' = show them). Kept apart from shared/pr/issue so
  // "Clear filters" never resets them. `issueGroup` is the one exception:
  // 'milestone' while the Issues page groups by it (#6248), and Clear filters
  // resets it as it does the other groupings.
  view: Record<string, string>;
  // The Branches page's status, forge, advisories and search (#1620). Optional so a
  // state built without it, or a saved copy from before it existed, still
  // reads as "nothing set".
  branches?: Record<string, string>;
}

/** The saved grouping of a page. Milestone is the Issues page's alone, so it
 * is kept beside the grouping the two pages share, never over it (#6248). */
export function groupingFor(state: SharedFilterState, pulls: boolean): string {
  if (!pulls && state.view.issueGroup === 'milestone') return 'milestone';
  return state.shared.groupBy || '';
}
