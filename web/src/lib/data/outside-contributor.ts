import type { Retyped } from './api.js';

// Which of an item's authors the rows mark (#8048). The server says whose it
// is and whether a bot wrote it; what that means on screen is decided here.

type AuthorFields = {
  /** Absent while the server does not know who is signed in. */
  authorIsMe?: boolean;
  authorIsBot?: boolean;
  /** The forge says this is the author's first contribution. */
  firstContribution?: boolean;
};
export type Authorship = Retyped<'PullRequest', AuthorFields> &
  Retyped<'Issue', AuthorFields>;

/** The words marking someone else's item, or null where it takes no mark. */
export function outsideContributor(item: Authorship): string | null {
  if (item.authorIsMe !== false || item.authorIsBot) return null;
  return item.firstContribution
    ? 'First-time contributor'
    : 'Outside contributor';
}

/** What an issue says about its comments, for how long its author has waited. */
type CommentFields = {
  createdAt?: string;
  /** Absent where the forge does not say, which is not the same as none. */
  commentCount?: number;
  lastCommentAt?: string;
  /** Absent with no comment, or with no login to compare. */
  lastCommentIsMe?: boolean;
};
export type Waiting = Authorship &
  Retyped<'PullRequest', CommentFields> &
  Retyped<'Issue', CommentFields>;

const DAY = 24 * 3600_000;

/**
 * Whole days an outside contributor has gone without a reply from me, or null
 * for a day or less, for someone I should not count, for an item I answered
 * last, and for a forge that does not say how many comments there are.
 */
export function waitingDays(
  item: Waiting,
  now: number = Date.now(),
): number | null {
  if (outsideContributor(item) === null) return null;
  if (item.commentCount === undefined || item.lastCommentIsMe === true) {
    return null;
  }
  const since = Date.parse(item.lastCommentAt ?? item.createdAt ?? '');
  if (Number.isNaN(since) || now - since <= DAY) return null;
  return Math.floor((now - since) / DAY);
}
