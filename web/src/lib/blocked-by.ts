import type { Schema } from '#lib/data/api.js';

type BlockedBy = Schema<'BlockedBy'>;

/**
 * What the Blocked by chip says. The first open blocker is named, as #46 in the
 * issue's own repository and in full from another; the rest are counted. With
 * none named, the count is all there is.
 */
export function blockedByLabel(blockedBy: BlockedBy, repo: string): string {
  const first = blockedBy.blockers?.[0];
  if (!first) {
    return `Blocked by ${blockedBy.open} ${blockedBy.open === 1 ? 'issue' : 'issues'}`;
  }
  const name =
    first.repo === repo ? `#${first.number}` : `${first.repo}#${first.number}`;
  const more = blockedBy.open - 1;

  return more > 0
    ? `Blocked by ${name} and ${more} more`
    : `Blocked by ${name}`;
}
