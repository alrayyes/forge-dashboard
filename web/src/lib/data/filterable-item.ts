// The fields a board row is filtered by, shared by the dashboard and Insights.
// Lives in data/ because the row chips and the row actions read the matching
// that goes with it too (#5182).

import type { Retyped } from './api.js';
import type { Instant } from './instant.js';
import type { Authorship } from './outside-contributor.js';

// What every board row has; a pull request and an issue both name these.
type SharedFields<At extends Instant> = Authorship & {
  forge: string;
  repo: string;
  // The ticket number, matched by the title box.
  number?: number;
  title: string;
  author?: string;
  // The author's avatar on their forge, for the Author filter's choices.
  authorAvatarUrl?: string;
  // Date text on an open row, milliseconds on a closed one (#8710).
  createdAt: At;
  updatedAt: At;
  labels?: Retyped<'Label', { name: string; color?: string }>[];
};

type PullRequestFields = {
  ci?: string;
  // The server's answer for the Queued filter and the Insights Queued slice:
  // the pipeline waits for a runner and nothing is running, though some checks
  // may have finished. A missing one reads false, so a row from an older server stays under Running.
  queuedOnly?: boolean;
  // Whether auto-merge is scheduled, as the forge says it. Absent when the
  // forge can't say, which is in neither On nor Off (#1455).
  autoMergeEnabled?: boolean;
  draft?: boolean;
  mergeStatus?: string;
  // The server's answer for the Out of date badge and filter (#4993): behind
  // its base with something left to merge. Absent from an older server.
  outOfDate?: boolean;
  // The server's answer for the behind chip (#4990): a green dependency pull
  // request behind its base with something left to merge, not a draft or
  // hidden. The same rule counts the Bots menu pill.
  greenBehindBase?: boolean;
  review?: Retyped<
    'ReviewState',
    { decision: string; requestedReviewers: number }
  >;
  // What sort of pull request this is, from the server (#716).
  kind?: 'release' | 'dependency' | 'regular';
  // The server's own answers for the Ready and Needs Review quick filters
  // (#807): the page holds no copy of what they mean.
  readyToMerge?: boolean;
  needsReview?: boolean;
  // The server's answer for Failing CI (#1946): not failing when the only
  // trouble is a workflow held for approval. Absent from an older server.
  failingCi?: boolean;
  // Whether this open, non-draft pull request asks the signed-in user to
  // review it (#695), worked out by the server against the account linked on
  // its forge.
  reviewRequestedFromMe?: boolean;
  // The issues a pull request will close. Only their presence is read here;
  // the server joins them.
  closesIssues?: unknown[];
  // The tickets a pull request only references (Refs, Related to, See).
  refsIssues?: unknown[];
};

type IssueFields = {
  // True for a bot's housekeeping issue; the server decides (#980).
  housekeeping?: boolean;
  // The milestone the issue is in, or null for none; the chip shows its title
  // and opens the milestone's dialog by its number.
  // The counts and state are what the Milestone filter offers it by.
  milestone?: Retyped<
    'Milestone',
    {
      number: number;
      title: string;
      state?: 'open' | 'closed';
      openCount?: number;
      closedCount?: number;
    }
  > | null;
  // The pull requests that will close the issue, and those that only
  // reference it.
  linkedPullRequests?: unknown[];
  referencedByPullRequests?: unknown[];
  // What still holds the issue up; only its presence is read here.
  blockedBy?: unknown;
};

// A board row has date text. The filters also read the closed rows, so they
// take `FilterRow`.
export type FilterableItem<At extends Instant = string> = Retyped<
  'PullRequest',
  SharedFields<At>
> &
  Retyped<'Issue', SharedFields<At>> &
  Retyped<'PullRequest', PullRequestFields> &
  Retyped<'Issue', IssueFields>;

// Any row the filters read, closed ones included.
export type FilterRow = FilterableItem<Instant>;
