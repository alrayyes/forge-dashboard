package forgejo

import "github.com/alrayyes/forge-dashboard/internal/dashboard"

// webhookHandlings declares every event type and action Forgejo sends the
// webhook this dashboard creates: the ones in forgejoWebhookEvents, and the
// ones "issues" and "pull_request" cover. Types and actions are Forgejo's own
// (modules/webhook/type.go, modules/structs/hook.go and
// services/webhook/notifier.go). Only a release, a push, a pull request, an
// issue, a review and a comment are read from the body (WebhookChange). A
// review or comment is read into a fact naming its row, and the repository is
// still fetched: no fact is proven reliable yet. A delivery of anything not
// listed here is fetched as an unread one and counted.
var webhookHandlings = dashboard.EventHandlings{
	{
		Event: "fork", Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactRepository},
		Reason: "Sets the fork count the body states on the repository's row and fetches nothing.",
	},
	{Event: "push", Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPush}},
	// A deleted branch or tag sends this and no push.
	{Event: "delete", Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPush}},
	{
		Event: "pull_request", Actions: []string{"opened"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPullRequestChanged},
	},
	{
		Event: "pull_request", Actions: []string{"edited"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactPullRequestChanged, dashboard.FactPullRequestTitle},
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
		Event: "pull_request_assign", Actions: []string{"assigned", "unassigned"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPullRequestChanged},
	},
	{
		Event: "pull_request_label", Actions: []string{"label_cleared", "label_updated"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactPullRequestChanged, dashboard.FactPullRequestLabels},
	},
	{
		Event: "pull_request_milestone", Actions: []string{"demilestoned", "milestoned"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPullRequestChanged},
	},
	{
		Event: "pull_request_review_request", Actions: []string{"review_request_removed", "review_requested"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPullRequestChanged},
	},
	{
		Event: "pull_request_sync", Actions: []string{"synchronized"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPullRequestChanged},
	},
	{
		Event: "pull_request_review_approved", Actions: []string{"reviewed"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactReview},
	},
	{
		Event: "pull_request_review_rejected", Actions: []string{"reviewed"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactReview},
	},
	{
		Event: "pull_request_review_comment", Actions: []string{"reviewed"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactReview},
	},
	{
		Event: "issues", Actions: []string{"opened"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactIssueChanged},
	},
	{
		Event: "issues", Actions: []string{"edited"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactIssueChanged, dashboard.FactIssueTitle},
	},
	{
		Event: "issues", Actions: []string{"closed"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactIssueClosed},
	},
	{
		Event: "issues", Actions: []string{"reopened"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactIssueReopened},
	},
	{
		Event: "issue_assign", Actions: []string{"assigned", "unassigned"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactIssueChanged},
	},
	{
		Event: "issue_label", Actions: []string{"label_cleared", "label_updated"},
		Handling: dashboard.HandlingTranslated,
		Reaches:  []dashboard.FactKind{dashboard.FactIssueChanged, dashboard.FactIssueLabels},
	},
	{
		Event: "issue_milestone", Actions: []string{"demilestoned", "milestoned"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactIssueChanged},
	},
	{
		Event: "issue_comment", Actions: []string{"created", "deleted", "edited"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactComment},
	},
	{
		Event: "pull_request_comment", Actions: []string{"created", "deleted", "edited"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactComment},
	},
	{
		Event: "action_run_failure", Actions: []string{"failure"},
		Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactCheck},
	},
	{
		Event: "action_run_success", Actions: []string{"success"},
		Handling: dashboard.HandlingRefetched, Reaches: []dashboard.FactKind{dashboard.FactCheck},
	},
	{
		Event: "package", Actions: []string{"created", "deleted"},
		Handling: dashboard.HandlingTranslated, Reaches: []dashboard.FactKind{dashboard.FactPackage},
		Reason: "A package version is shown as a pill beside the release tag of the same version, by its type and name.",
	},
	{
		Event: "release", Actions: []string{"deleted", "published", "updated"},
		Handling: dashboard.HandlingIgnored, Reason: "Nothing to fetch: the releases list takes the release from the delivery, and the row takes it from that list.",
	},
}
