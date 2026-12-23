// The bodies a mocked GET /api/v1/milestones/{forge}/{owner}/{repo}/{number}/issues
// answers with, with every field api/openapi.yaml requires (MilestoneIssues,
// MilestoneIssue, LinkedPullRequest) filled in one place. A spec states only
// what it is about; what the spec states wins.

const NOW = Date.now();
/** The forge the helper's issues come from. */
export const FORGE = 'github';

export const minutesAgo = (n: number) =>
  new Date(NOW - n * 60_000).toISOString();

type Over = Record<string, unknown>;

/** An open issue with no pull request linked. */
export function fullMilestoneIssue<T extends Over>(issue: T) {
  const number = (issue.number as number | undefined) ?? 1;
  const repo = (issue.repo as string | undefined) ?? 'alrayyes/app';
  return {
    forge: FORGE,
    repo,
    number,
    title: `Issue ${number}`,
    url: `https://github.com/${repo}/issues/${number}`,
    author: 'claude',
    authorAvatarUrl: '',
    authorUrl: '',
    labels: [],
    milestone: null,
    housekeeping: false,
    linked: [],
    shippedIn: [],
    createdAt: minutesAgo(60 * 24 * 10),
    updatedAt: minutesAgo(90),
    state: 'open',
    closedAt: null,
    closedBy: null,
    ...issue,
  };
}

/** A closed issue, closed three days ago by pull request 30 unless told. */
export function closedMilestoneIssue<T extends Over>(issue: T) {
  const repo = (issue.repo as string | undefined) ?? 'alrayyes/app';
  return fullMilestoneIssue({
    state: 'closed',
    closedAt: minutesAgo(60 * 24 * 3),
    closedBy: {
      repo,
      number: 30,
      url: `https://github.com/${repo}/pull/30`,
    },
    ...issue,
  });
}

/** A pull request an open issue links to, with its pipeline passed. */
export function fullLinkedPullRequest<T extends Over>(pr: T) {
  const number = (pr.number as number | undefined) ?? 20;
  const repo = (pr.repo as string | undefined) ?? 'alrayyes/app';
  return {
    forge: FORGE,
    repo,
    number,
    draft: false,
    pageUrl: `/pull-requests.html?pr=${FORGE}/${repo}/${number}`,
    ci: 'success',
    checks: {
      passed: 3,
      running: 0,
      waiting: 0,
      failed: 0,
      skipped: 0,
      unknown: 0,
    },
    awaitingWorkflowApproval: false,
    checksIncomplete: false,
    ...pr,
  };
}

/** One repository's reply: the milestone, its counts and a page of issues. */
export function fullMilestoneIssues<T extends Over>(reply: T) {
  const repo = (reply.repo as string | undefined) ?? 'alrayyes/app';
  return {
    repo,
    milestone: {
      number: 1,
      title: 'v2.0',
      state: 'open',
      dueOn: null,
      url: `https://github.com/${repo}/milestone/1`,
    },
    openCount: 0,
    closedCount: 0,
    complete: true,
    readAt: minutesAgo(4),
    items: [],
    pullRequests: {},
    nextCursor: null,
    moreUrl: null,
    ...reply,
  };
}
