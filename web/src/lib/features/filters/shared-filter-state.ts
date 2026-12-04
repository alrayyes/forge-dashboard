// The filter state the pages share: the shared, pull request, issue, view and
// Branches groups of picks (#5182).

export interface SharedFilterState {
  shared: Record<string, string>;
  pr: Record<string, string>;
  issue: Record<string, string>;
  // How the pull request list is shown rather than what it's filtered
  // by (#710): sort ('' = last activity, the server's own order) and
  // paused ('1' = hold live updates). Kept apart from shared/pr/issue so
  // "Clear filters" never resets them.
  view: Record<string, string>;
  // The Branches page's status, forge, advisories and search (#1620). Optional so a
  // state built without it, or a saved copy from before it existed, still
  // reads as "nothing set".
  branches?: Record<string, string>;
}
