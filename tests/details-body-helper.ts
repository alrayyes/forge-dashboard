// The bodies a mocked GET /api/v1/pull-requests/details and GET
// /api/v1/issues/details answer with, with the fields api/openapi.yaml
// requires (PullRequestDetails, IssueDetails) filled in one place. What a spec
// states wins.

// No review comments, and none left uncounted. Many specs answer the issue
// endpoint with this body too, so it carries the one field only IssueDetails
// requires.
export const pullRequestDetailsBody = <T extends object>(over: T) => ({
  reviewCommentCount: 0,
  reviewCommentsTruncated: false,
  closeReasonSupported: false,
  shippedIn: [],
  ...over,
});

// An open issue with nothing related to it. A body that carries the
// `pullRequest` the number turned out to be is of kind `pullRequest`.
export const issueDetailsBody = <T extends object>(over: T) => ({
  kind: 'pullRequest' in over ? ('pullRequest' as const) : ('issue' as const),
  state: 'open',
  references: [],
  closeReasonSupported: false,
  shippedIn: [],
  ...over,
});
