// Which of an item's authors the rows mark (#8048). The server says whose it
// is and whether a bot wrote it; what that means on screen is decided here.

export type Authorship = {
  /** Absent while the server does not know who is signed in. */
  authorIsMe?: boolean;
  authorIsBot?: boolean;
  /** The forge says this is the author's first contribution. */
  firstContribution?: boolean;
};

/** The words marking someone else's item, or null where it takes no mark. */
export function outsideContributor(item: Authorship): string | null {
  if (item.authorIsMe !== false || item.authorIsBot) return null;
  return item.firstContribution
    ? 'First-time contributor'
    : 'Outside contributor';
}
