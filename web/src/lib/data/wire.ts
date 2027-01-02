import type { SettledState } from '#lib/action-error.js';
import type { CheckCounts } from '#lib/check-counts.js';
import type { ClosingIssue } from '#lib/closing-issues.js';
import type { AllowedAction } from '#lib/data/allowed-actions.js';
import type { AutoUpdate } from '#lib/data/auto-update.js';
import type { ForgeHealthEntry } from '#lib/data/forge-lock.js';
import type { FilterableItem } from '#lib/filters.js';
import type { LinkedPullRequest } from '#lib/linked-pull-requests.js';
import type { MainBranch } from '#lib/main-branches.js';
import type { MentionedIssue } from '#lib/mentioned-issues.js';
import type { ServerCounts } from '#lib/nav-counts.svelte.js';
import type { Retyped, Schema } from './api.js';
import type * as Filters from './repo-ref.js';

// A safe action queued to run when a rate-limited forge resets (#756). The
// server owns the queue.
export type QueuedActionItem = Omit<Schema<'QueuedAction'>, 'forge'> &
  Retyped<
    'QueuedAction',
    {
      forge: string;
    }
  >;

// The rows, after api/openapi.yaml, which describes each field. The picked
// fields are the contract's own; one is optional when the page also copes
// with a server that doesn't send it. The rest are declared here, looser than
// the contract or through a type of the page's own.
type PullRequestWire = Schema<'PullRequest'>;

export type PullRequestItem = FilterableItem &
  Pick<PullRequestWire, 'number' | 'url' | 'draft' | 'behind' | 'empty'> &
  Partial<
    Pick<
      PullRequestWire,
      | 'authorAvatarUrl'
      | 'authorUrl'
      | 'authorIsBot'
      | 'authorIsMe'
      | 'firstContribution'
      | 'commentCount'
      | 'lastCommentAt'
      | 'lastCommentIsMe'
      | 'baseBranch'
      | 'headBranch'
      | 'crossRepository'
      | 'conflictConfirmed'
      | 'headSha'
      | 'conflictFiles'
      | 'runAwaitingApproval'
      | 'checksIncomplete'
      | 'rechecking'
      | 'pendingChecks'
      | 'status'
      | 'reviewComments'
      | 'conversationComments'
      | 'lastCommentAt'
      | 'unresolvedThreads'
      | 'stack'
      | 'stackedOn'
      | 'stackChildren'
      | 'botRequest'
      | 'autoRebaseRequestedAt'
      | 'shippedIn'
      | 'updateRequest'
      | 'autoMerge'
      | 'mergeQueuePlace'
      | 'conflictNotice'
      | 'mergeMethod'
      | 'mergeDeletesBranch'
      | 'hidden'
      | 'hiddenUntil'
    >
  > &
  Retyped<
    'PullRequest',
    {
      ci: string;
      mergeStatus: string;
      autoMergeEnabled: boolean | null;
      // Omitted means the server doesn't know, and the page doesn't guess
      // (#1596).
      autoMergeHeldBy?: 'dashboard' | 'forge';
      autoMergeManager?: 'dashboard' | 'forge';
      checks?: CheckCounts;
      closesIssues?: ClosingIssue[];
      refsIssues?: ClosingIssue[];
      mentionsIssues?: MentionedIssue[];
      allowedActions?: AllowedAction[];
      queued?: QueuedActionItem | null;
      autoUpdate?: AutoUpdate;
    }
  >;

type ServerAutoMergeStatus = Schema<'AutoMergeStatus'>;

export type ServerAutoMerged = Omit<Schema<'AutoMergedPullRequest'>, 'forge'> &
  Retyped<
    'AutoMergedPullRequest',
    {
      forge: string;
    }
  >;

export type ServerBotRequest = Schema<'BotRequest'>;

export type ServerUpdateRequest = Schema<'UpdateRequest'>;

export type IssueItem = FilterableItem &
  Pick<Schema<'Issue'>, 'number' | 'url'> &
  Partial<
    Pick<
      Schema<'Issue'>,
      | 'authorAvatarUrl'
      | 'authorUrl'
      | 'authorIsBot'
      | 'authorIsMe'
      | 'firstContribution'
      | 'commentCount'
      | 'lastCommentAt'
      | 'lastCommentIsMe'
      | 'dueOn'
      | 'subIssues'
      | 'blockedBy'
      | 'shippedIn'
    >
  > &
  Retyped<
    'Issue',
    {
      linkedPullRequests?: LinkedPullRequest[];
      mentionedByPullRequests?: LinkedPullRequest[];
      referencedByPullRequests?: LinkedPullRequest[];
    }
  >;

// What the issue dialog needs of an issue: a listed row, or just the
// reference a pull request's pill carries when the board does not list it.
export type IssueDialogItem = Pick<
  IssueItem,
  'forge' | 'repo' | 'number' | 'title' | 'url'
> &
  Partial<IssueItem>;

// The health fields are shared with the Main branches lock (forge-lock.ts);
// the dashboard adds what only its snapshot carries. `errorKind` stays any
// string: the page words a kind it doesn't know neutrally.
export type Forge = ForgeHealthEntry &
  Pick<Schema<'ForgeHealth'>, 'repoCount'> &
  Partial<
    Pick<
      Schema<'ForgeHealth'>,
      | 'upstreamStatus'
      | 'error'
      | 'staleSince'
      | 'rowsReadAt'
      | 'providerStatus'
    >
  > &
  Retyped<'ForgeHealth', { errorKind?: string }>;

// firstRefreshDone missing counts as loaded (#1672).
export type DashboardSnapshot = Pick<Schema<'Dashboard'>, 'generatedAt'> &
  Partial<
    Pick<
      Schema<'Dashboard'>,
      | 'readIntervalSeconds'
      | 'recentlyStarted'
      | 'sharedFailure'
      | 'openIssueCount'
      | 'firstRefreshDone'
      | 'settingsHiddenIssueCount'
      | 'hiddenDrafts'
      | 'hiddenDraftsByKind'
      | 'hiddenPullRequests'
      | 'hideDependencyDashboard'
      | 'ignoredTitlesSet'
      | 'connectedForges'
    >
  > &
  Retyped<
    'Dashboard',
    {
      forges: Forge[];
      pullRequests: PullRequestItem[];
      issues: IssueItem[];
      countsByKind?: ServerCounts;
      // Only the rows are read, for the Branches nav badge.
      mainBranches?: { branches: MainBranch[] };
      repos?: Filters.RepoRef[];
      autoMerged?: ServerAutoMerged[];
      queuedActions?: QueuedActionItem[];
    }
  >;

type ActionPhase =
  | 'idle'
  | 'confirming'
  | 'merging'
  | 'closing'
  | 'queued'
  // A bot rebase the bot has picked up, until CI restarts (#707).
  | 'rebasing'
  | 'requesting'
  | 'enabling'
  | 'locked'
  // A Renovate rebase the forge cancelled, until a snapshot says so too.
  | 'cancelled'
  // Found already merged or closed on the forge (the row lagged it).
  | SettledState;

export type ActionState = {
  phase: ActionPhase;
  reason?: string;
  // Only on a confirm step: the head the row showed when it was armed.
  headSha?: string;
  // The code of the refusal that locked it (#806): what decides whether
  // Retry is offered, not the words in the reason.
  code?: string;
  // The feedback entry that explains a permission lock (#918): the lock
  // lasts as long as that failure line does.
  fkey?: string;
  // Only on a queued or rebasing request the server tracks (#706, #808,
  // #982): which pull request it is on, and what lets a snapshot without
  // a botRequest or updateRequest end the wait. A snapshot only counts once the server has the request
  // (`posted`) and the fetch started after that (`seq`, #691).
  queued?: {
    prKey: string;
    posted: boolean;
    seq: number;
  };
};

// The pull request just closed from the open dialog. The dialog stays on it
// and offers Reopen as the undo for as long as it is open, with no timer.
// `stuck` is a reopen the forge won't do; `reason` says why in words.
export type ClosedInDialog = {
  key: string;
  item: PullRequestItem;
  phase: 'closed' | 'reopening' | 'stuck';
  reason: string;
  // The snackbar under the pill, until its × is pressed (#7278).
  snack?: { words: string; undo: boolean; error: boolean };
};

// Each board (pull requests, issues) owns its own items, pagination,
// and — for the one field with no equivalent on the other entity
// type — its own extraState (the quick pill and Auto-merge for pull requests,
// hideDependencyDashboard for issues). Everything else it filters
// and groups by comes from the state the page shares between both boards.
export type Board = {
  setItems: (
    items: (PullRequestItem | IssueItem)[],
    keepPage?: boolean,
  ) => void;
  // Swaps the list without rendering: a user-driven change applies the
  // pending snapshot, then renders once itself (#710).
  replaceItems: (items: (PullRequestItem | IssueItem)[]) => void;
  render: () => void;
  resetPage: () => void;
  // Show row (#723): the item with this key, if the board holds it, and
  // a move to the page it sits on under the current filters.
  find: (key: string) => (PullRequestItem | IssueItem) | undefined;
  showPageOf: (key: string) => number | null;
};
