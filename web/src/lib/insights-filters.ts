// The issue board's own rules as the Insights charts apply them (#7597): the
// Issues page's title-hide rule and references pick have no control here, so a value saved there
// is not applied. A closed issue has no pull request links, so a "has a
// referencing pull request" pick would drop nearly every close it counts.
export function insightsIssueFilters(
  issue: Record<string, string>,
): Record<string, string> {
  return { ...issue, refBy: '', blocked: '', hideTitleRegex: '' };
}
