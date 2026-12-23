package github

import "github.com/alrayyes/forge-dashboard/internal/dashboard"

// webhookHandlings declares every event and action GitHub sends the webhooks
// this dashboard creates and its App: the ones in githubWebhookEvents, and the
// ones an App is sent whatever it subscribes to. Actions are GitHub's webhook
// descriptions (github.com/github/rest-api-description). What a delivery does
// is read from its body (WebhookChange). A review or comment is read into a
// fact naming its row, and the repository is still fetched: no fact is proven
// reliable yet. A delivery of anything not listed here is fetched as an unread
// one and counted.
var webhookHandlings = dashboard.EventHandlings{
	{
		Event: "pull_request",
		Actions: []string{
			"assigned", "auto_merge_disabled", "auto_merge_enabled", "converted_to_draft", "demilestoned", "dequeued",
			"enqueued", "locked", "milestoned", "opened", "ready_for_review", "review_request_removed",
			"review_requested", "stacked", "synchronize", "unassigned", "unlocked",
		},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPullRequestChanged},
	},
	{
		Event: "pull_request", Actions: []string{"edited"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactPullRequestChanged, dashboard.FactPullRequestTitle},
	},
	{
		Event: "pull_request", Actions: []string{"labeled", "unlabeled"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactPullRequestChanged, dashboard.FactPullRequestLabels},
	},
	{
		Event: "pull_request", Actions: []string{"closed"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactPullRequestMerged, dashboard.FactPullRequestClosed},
	},
	{
		Event: "pull_request", Actions: []string{"reopened"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPullRequestReopened},
	},
	{
		Event: "pull_request_review", Actions: []string{"dismissed", "edited", "submitted"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactReview},
	},
	{
		Event: "pull_request_review_comment", Actions: []string{"created", "deleted", "edited"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactReview},
	},
	{
		Event: "pull_request_review_thread", Actions: []string{"resolved", "unresolved"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactReview},
	},
	{
		Event: "issue_comment", Actions: []string{"created", "deleted", "edited", "pinned", "unpinned"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactComment},
	},
	{
		Event: "issues",
		Actions: []string{
			"assigned", "demilestoned", "field_added", "field_removed", "locked", "milestoned",
			"opened", "pinned", "status_changed", "typed", "unassigned", "unlocked", "unpinned", "untyped",
		},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactIssueChanged},
	},
	{
		Event: "issues", Actions: []string{"edited"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactIssueChanged, dashboard.FactIssueTitle},
	},
	{
		Event: "issues", Actions: []string{"labeled", "unlabeled"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactIssueChanged, dashboard.FactIssueLabels},
	},
	{
		Event: "issues", Actions: []string{"closed", "deleted", "transferred"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactIssueClosed},
	},
	{
		Event: "issues", Actions: []string{"reopened"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactIssueReopened},
	},
	{
		Event: "milestone", Actions: []string{"closed", "created", "deleted", "edited", "opened"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactIssueChanged},
		Reason: "The milestone is kept for the milestones list. The repository is still read, for the rows that show it.",
	},
	// The counts are only in a read of the repository's issues.
	{
		Event: "sub_issues", Actions: []string{"parent_issue_added", "parent_issue_removed", "sub_issue_added", "sub_issue_removed"},
		Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactIssueChanged},
	},
	// The count is only in a read of the repository's issues.
	{
		Event: "issue_dependencies", Actions: []string{"blocked_by_added", "blocked_by_removed", "blocking_added", "blocking_removed"},
		Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactIssueChanged},
	},
	{Event: "status", Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactCheck}},
	{
		Event: "check_run", Actions: []string{"completed", "created", "requested_action", "rerequested"},
		Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactCheck},
	},
	{
		Event: "workflow_run", Actions: []string{"completed", "requested"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactCheck, dashboard.FactPush},
		Reason:   "A run that succeeded, or on a commit and branch no row has, fetches nothing: check runs report the first.",
	},
	{
		Event: "workflow_run", Actions: []string{"in_progress"},
		Handling: dashboard.HandlingIgnored,
		Reason:   "Check runs already report a run that is going.",
	},
	{
		Event: "push", Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPush},
		Reason: "A tag, or a branch that isn't the default and that no row has as base or head, fetches nothing: no row shows it.",
	},
	{
		Event: "release", Actions: []string{"created", "edited", "prereleased", "published", "released", "unpublished"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRelease},
		Reason: "A draft or pre-release fetches nothing unless a row shows its tag: it is never the latest release.",
	},
	{
		Event: "release", Actions: []string{"deleted"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRelease, dashboard.FactReleaseRemoved},
		Reason: "Fetches the default branch row. A deleted full release is compared with the next read, and counts only if it was the latest on the board; a draft or pre-release states nothing.",
	},
	{
		Event: "dependabot_alert",
		Actions: []string{
			"auto_dismissed", "auto_reopened", "created", "dismissed", "fixed", "reintroduced", "reopened", "withdrawn",
		},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactAdvisory},
	},
	{
		Event: "dependabot_alert", Actions: []string{"assignees_changed"},
		Handling: dashboard.HandlingIgnored, Reason: "An alert's assignees show on no row.",
	},
	{
		Event: "secret_scanning_alert", Actions: []string{"created", "publicly_leaked", "reopened", "resolved", "validated"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactSecretAlert},
	},
	{
		Event: "secret_scanning_alert", Actions: []string{"assigned", "unassigned"},
		Handling: dashboard.HandlingIgnored, Reason: "An alert's assignees show on no row.",
	},
	{
		Event:    "code_scanning_alert",
		Actions:  []string{"appeared_in_branch", "closed_by_user", "created", "fixed", "reopened", "reopened_by_user"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactCodeScanningAlert},
	},
	{
		Event: "repository_advisory", Actions: []string{"reported", "published"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactVulnerabilityReport},
	},
	{
		Event: "branch_protection_rule", Actions: []string{"created", "deleted", "edited"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactBranchRule},
		Reason: "A new or deleted rule for one named branch that isn't the default and that no row has as base fetches nothing.",
	},
	{
		Event: "repository_ruleset", Actions: []string{"created", "deleted", "edited"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactBranchRule},
		Reason: "A tag, push or repository ruleset fetches nothing: it rules nothing a row shows.",
	},
	{
		Event: "repository", Actions: []string{"deleted", "renamed", "transferred"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRepository},
	},
	{
		Event: "repository", Actions: []string{"archived"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRepository, dashboard.FactArchived},
	},
	{
		Event: "repository", Actions: []string{"unarchived"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRepository, dashboard.FactUnarchived},
	},
	{
		Event: "repository", Actions: []string{"created", "edited"},
		Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactRepository},
	},
	{
		Event: "repository", Actions: []string{"privatized", "publicized"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactVisibility},
		Reason: "A repository made public is also listed under Needs you, and one made private again drops that line.",
	},
	{
		Event: "deploy_key", Actions: []string{"created", "deleted"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactAccessChange},
		Reason: "A key added is listed under Needs you by its title and whether it can write. The key itself is never read.",
	},
	{
		Event: "member", Actions: []string{"added", "removed"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactAccessChange},
		Reason: "A collaborator added is listed under Needs you. A removed one drops that line.",
	},
	{
		Event: "package", Actions: []string{"published", "updated", "deleted"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPackage},
		Reason: "A package version is shown as a pill beside the release tag of the same version, by its type and name.",
	},
	{
		Event: "deployment_status", Actions: []string{"created"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactDeployment},
		Reason: "Drops the kept deployments of the repository and fetches it. A deployment that is queued, pending or " +
			"running fetches nothing: the Deployed line skips it.",
	},
	{
		Event: "member", Actions: []string{"edited"},
		Handling: dashboard.HandlingIgnored, Reason: "A collaborator's permission changing shows on no row.",
	},
	{
		Event: "installation", Actions: []string{"created", "deleted", "suspend", "unsuspend"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRepository},
	},
	{
		Event: "installation", Actions: []string{"new_permissions_accepted"},
		Handling: dashboard.HandlingIgnored,
		Reason: "The stored installation list holds no permissions, so nothing in it changes. What a new permission lets " +
			"the App read is left to later refreshes.",
	},
	{
		Event: "installation_repositories", Actions: []string{"added", "removed"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRepository},
	},
	{
		Event: "installation_target", Actions: []string{"renamed"},
		Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactRepository},
	},
	{
		Event: "github_app_authorization", Actions: []string{"revoked"},
		Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactRepository},
	},
	{
		Event: "star", Actions: []string{"created", "deleted"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRepository},
		Reason: "Sets the counts the body states on the repository's row and fetches nothing.",
	},
	{
		Event: "fork", Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRepository},
		Reason: "Sets the counts the body states on the repository's row and fetches nothing.",
	},
	{Event: "ping", Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactRepository}},
}
