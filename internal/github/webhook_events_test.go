package github

import (
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An App is also sent these, whatever it subscribes to.
var appEvents = []string{"installation", "installation_repositories", "installation_target", "github_app_authorization", "ping"}

func TestEveryEventHasADeclaredHandling(t *testing.T) {
	t.Parallel()

	for _, event := range slices.Concat(githubWebhookEvents, appEvents) {
		assert.True(t, slices.ContainsFunc(webhookHandlings, func(h dashboard.EventHandling) bool { return h.Event == event }),
			"%s has no declared handling", event)
	}
}

func TestDeclaredHandlingsAreComplete(t *testing.T) {
	t.Parallel()

	seen := map[string]bool{}
	for _, h := range webhookHandlings {
		switch h.Handling {
		case dashboard.HandlingIgnored:
			assert.NotEmpty(t, h.Reason, "%s %v is ignored without a reason", h.Event, h.Actions)
			assert.Empty(t, h.Reaches, "%s %v is ignored and reaches rows", h.Event, h.Actions)
		case dashboard.HandlingTranslated, dashboard.HandlingRefetched:
			assert.NotEmpty(t, h.Reaches, "%s %v names no rows", h.Event, h.Actions)
		default:
			t.Errorf("%s %v has handling %q", h.Event, h.Actions, h.Handling)
		}
		for _, action := range actionsOf(h) {
			assert.False(t, seen[h.Event+"."+action], "%s %s is declared twice", h.Event, action)
			seen[h.Event+"."+action] = true
		}
	}
}

// declared is every "event.action" with its handling and the rows it reaches,
// the rows sorted so the order they are written in doesn't matter.
func declared() map[string]string {
	got := map[string]string{}
	for _, h := range webhookHandlings {
		kinds := make([]string, 0, len(h.Reaches))
		for _, kind := range h.Reaches {
			kinds = append(kinds, string(kind))
		}
		slices.Sort(kinds)
		for _, action := range actionsOf(h) {
			got[h.Event+"."+action] = strings.TrimSpace(string(h.Handling) + " " + strings.Join(kinds, ","))
		}
	}

	return got
}

// Every event and action GitHub is declared for, spelled out, so losing one,
// adding one or changing what one does fails here. The rows are the design's
// table (openspec/changes/event-driven-snapshot/design.md): a workflow run is a
// check, and one held on a branch of the repository also reaches what a push to
// it does.
func TestDeclaredHandlingsAreExactlyThese(t *testing.T) {
	t.Parallel()

	const (
		pullTitled   = "translated pullRequestChanged,pullRequestTitle"
		issueTitled  = "translated issueChanged,issueTitle"
		changed      = "translated pullRequestChanged"
		closed       = "translated pullRequestClosed,pullRequestMerged"
		reopened     = "translated pullRequestReopened"
		review       = "translated review"
		comment      = "translated comment"
		issue        = "translated issueChanged"
		labelled     = "translated pullRequestChanged,pullRequestLabels"
		issueLabels  = "translated issueChanged,issueLabels"
		issueClosed  = "translated issueClosed"
		issueOpened  = "translated issueReopened"
		check        = "refetched check"
		run          = "translated check,push"
		ignored      = "ignored"
		push         = "translated push"
		release      = "translated release"
		deleted      = "translated release,releaseRemoved"
		advisory     = "translated advisory"
		secretAlert  = "translated secretAlert"
		report       = "translated vulnerabilityReport"
		codeScanning = "translated codeScanningAlert"
		rule         = "translated branchRule"
		repositories = "translated repository"
		everything   = "refetched repository"
		milestoned   = "refetched issueChanged"
		visibility   = "translated visibility"
		accessChange = "translated accessChange"
		packagePill  = "translated package"
		archived     = "translated archived,repository"
		unarchived   = "translated repository,unarchived"
		deployment   = "translated deployment"
	)
	want := map[string]string{
		"issue_dependencies.blocked_by_added":    milestoned,
		"issue_dependencies.blocked_by_removed":  milestoned,
		"issue_dependencies.blocking_added":      milestoned,
		"issue_dependencies.blocking_removed":    milestoned,
		"sub_issues.parent_issue_added":          milestoned,
		"sub_issues.parent_issue_removed":        milestoned,
		"sub_issues.sub_issue_added":             milestoned,
		"sub_issues.sub_issue_removed":           milestoned,
		"star.created":                           repositories,
		"star.deleted":                           repositories,
		"fork.":                                  repositories,
		"milestone.closed":                       issue,
		"milestone.created":                      issue,
		"milestone.deleted":                      issue,
		"milestone.edited":                       issue,
		"milestone.opened":                       issue,
		"pull_request.assigned":                  changed,
		"pull_request.auto_merge_disabled":       changed,
		"pull_request.auto_merge_enabled":        changed,
		"pull_request.converted_to_draft":        changed,
		"pull_request.demilestoned":              changed,
		"pull_request.dequeued":                  changed,
		"pull_request.edited":                    pullTitled,
		"pull_request.enqueued":                  changed,
		"pull_request.labeled":                   labelled,
		"pull_request.locked":                    changed,
		"pull_request.milestoned":                changed,
		"pull_request.opened":                    changed,
		"pull_request.ready_for_review":          changed,
		"pull_request.review_request_removed":    changed,
		"pull_request.review_requested":          changed,
		"pull_request.stacked":                   changed,
		"pull_request.synchronize":               changed,
		"pull_request.unassigned":                changed,
		"pull_request.unlabeled":                 labelled,
		"pull_request.unlocked":                  changed,
		"pull_request.closed":                    closed,
		"pull_request.reopened":                  reopened,
		"pull_request_review.dismissed":          review,
		"pull_request_review.edited":             review,
		"pull_request_review.submitted":          review,
		"pull_request_review_comment.created":    review,
		"pull_request_review_comment.deleted":    review,
		"pull_request_review_comment.edited":     review,
		"pull_request_review_thread.resolved":    review,
		"pull_request_review_thread.unresolved":  review,
		"issue_comment.created":                  comment,
		"issue_comment.deleted":                  comment,
		"issue_comment.edited":                   comment,
		"issue_comment.pinned":                   comment,
		"issue_comment.unpinned":                 comment,
		"issues.assigned":                        issue,
		"issues.closed":                          issueClosed,
		"issues.deleted":                         issueClosed,
		"issues.demilestoned":                    issue,
		"issues.edited":                          issueTitled,
		"issues.field_added":                     issue,
		"issues.field_removed":                   issue,
		"issues.labeled":                         issueLabels,
		"issues.locked":                          issue,
		"issues.milestoned":                      issue,
		"issues.opened":                          issue,
		"issues.pinned":                          issue,
		"issues.reopened":                        issueOpened,
		"issues.status_changed":                  issue,
		"issues.transferred":                     issueClosed,
		"issues.typed":                           issue,
		"issues.unassigned":                      issue,
		"issues.unlabeled":                       issueLabels,
		"issues.unlocked":                        issue,
		"issues.unpinned":                        issue,
		"issues.untyped":                         issue,
		"status.":                                check,
		"check_run.completed":                    check,
		"check_run.created":                      check,
		"check_run.requested_action":             check,
		"check_run.rerequested":                  check,
		"workflow_run.completed":                 run,
		"workflow_run.requested":                 run,
		"workflow_run.in_progress":               ignored,
		"dependabot_alert.assignees_changed":     ignored,
		"secret_scanning_alert.assigned":         ignored,
		"secret_scanning_alert.unassigned":       ignored,
		"secret_scanning_alert.created":          secretAlert,
		"secret_scanning_alert.publicly_leaked":  secretAlert,
		"secret_scanning_alert.reopened":         secretAlert,
		"secret_scanning_alert.resolved":         secretAlert,
		"secret_scanning_alert.validated":        secretAlert,
		"code_scanning_alert.appeared_in_branch": codeScanning,
		"code_scanning_alert.closed_by_user":     codeScanning,
		"code_scanning_alert.created":            codeScanning,
		"code_scanning_alert.fixed":              codeScanning,
		"code_scanning_alert.reopened":           codeScanning,
		"code_scanning_alert.reopened_by_user":   codeScanning,
		"repository_advisory.reported":           report,
		"repository_advisory.published":          report,
		"push.":                                  push,
		"release.created":                        release,
		"release.deleted":                        deleted,
		"release.edited":                         release,
		"release.prereleased":                    release,
		"release.published":                      release,
		"release.released":                       release,
		"release.unpublished":                    release,
		"dependabot_alert.auto_dismissed":        advisory,
		"dependabot_alert.auto_reopened":         advisory,
		"dependabot_alert.created":               advisory,
		"dependabot_alert.dismissed":             advisory,
		"dependabot_alert.fixed":                 advisory,
		"dependabot_alert.reintroduced":          advisory,
		"dependabot_alert.reopened":              advisory,
		"dependabot_alert.withdrawn":             advisory,
		"branch_protection_rule.created":         rule,
		"branch_protection_rule.deleted":         rule,
		"branch_protection_rule.edited":          rule,
		"repository_ruleset.created":             rule,
		"repository_ruleset.deleted":             rule,
		"repository_ruleset.edited":              rule,
		"repository.archived":                    archived,
		"repository.deleted":                     repositories,
		"repository.renamed":                     repositories,
		"repository.transferred":                 repositories,
		"repository.unarchived":                  unarchived,
		"deploy_key.created":                     accessChange,
		"deploy_key.deleted":                     accessChange,
		"package.deleted":                        packagePill,
		"package.published":                      packagePill,
		"package.updated":                        packagePill,
		"member.added":                           accessChange,
		"member.removed":                         accessChange,
		"member.edited":                          ignored,
		"deployment_status.created":              deployment,
		"installation.created":                   repositories,
		"installation.deleted":                   repositories,
		"installation.suspend":                   repositories,
		"installation.unsuspend":                 repositories,
		"installation.new_permissions_accepted":  repositories,
		"installation_repositories.added":        repositories,
		"installation_repositories.removed":      repositories,
		"repository.created":                     everything,
		"repository.edited":                      everything,
		"repository.privatized":                  visibility,
		"repository.publicized":                  visibility,
		"installation_target.renamed":            everything,
		"github_app_authorization.revoked":       everything,
		"ping.":                                  everything,
	}

	assert.Equal(t, want, declared())
}

// sampleBody is a delivery with the keys that tell an event's body apart.
func sampleBody(event, action string) string {
	repo := `"repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"}}`
	if event == "star" || event == "fork" {
		repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"},"stargazers_count":1,"forks_count":1}`
	}
	subject := map[string]string{
		"pull_request":  `"pull_request":{"number":1,"merged":false}`,
		"issues":        `"issue":{"number":1}`,
		"issue_comment": `"issue":{"number":1},"comment":{}`,

		"pull_request_review":         `"pull_request":{"number":1},"review":{}`,
		"pull_request_review_comment": `"pull_request":{"number":1},"comment":{}`,
		"pull_request_review_thread":  `"pull_request":{"number":1},"thread":{}`,
		"push":                        `"ref":"refs/heads/main","before":"a","after":"b"`,
		"release":                     `"release":{"tag_name":"v1"}`,
		"dependabot_alert":            `"alert":{"security_advisory":{}}`,
		"secret_scanning_alert":       `"alert":{"secret_type":"x"}`,
		"code_scanning_alert":         `"alert":{"rule":{"id":"x"}}`,
		"repository_advisory":         `"repository_advisory":{"ghsa_id":"GHSA-x"}`,
		"branch_protection_rule":      `"rule":{"name":"main"}`,
		"repository_ruleset":          `"repository_ruleset":{"target":"branch"}`,
		"milestone":                   `"milestone":{"number":1}`,
		"workflow_run":                `"workflow_run":{"status":"completed","conclusion":"action_required","head_sha":"abcdef1","head_branch":"b","head_repository":{"full_name":"o/r"}}`,
		"repository":                  `"sender":{}`,
		"installation":                `"installation":{"id":1}`,
		"installation_target":         `"account":{}`,
		"star":                        `"starred_at":null`,
		"fork":                        `"forkee":{}`,
		"deploy_key":                  `"key":{"id":1,"title":"x","read_only":true}`,
		"package":                     `"package":{"name":"x","package_type":"NPM","package_version":{"version":"1.0.0"}}`,
		"member":                      `"member":{"login":"x"}`,
		"deployment_status":           `"deployment_status":{"state":"success"}`,
	}[event]
	if event == "workflow_run" && action == "in_progress" {
		subject = `"workflow_run":{"status":"in_progress"}`
	}
	if subject == "" {
		subject = `"` + event + `_subject":{}`
	}

	return `{"action":"` + action + `",` + subject + `,` + repo + `}`
}

func read(event, body string) dashboard.Delivery {
	h := http.Header{}
	h.Set("X-GitHub-Event", event)

	return ReadDelivery(h, []byte(body))
}

func actionsOf(h dashboard.EventHandling) []string {
	if len(h.Actions) == 0 {
		return []string{""}
	}

	return h.Actions
}

// What each declaration says is what reading a delivery of it does.
func TestDeclaredHandlingIsWhatADeliveryDoes(t *testing.T) {
	t.Parallel()

	for _, h := range webhookHandlings {
		for _, action := range actionsOf(h) {
			t.Run(h.Event+" "+action, func(t *testing.T) {
				t.Parallel()

				d := read(h.Event, sampleBody(h.Event, action))

				assert.Nil(t, d.Unknown)
				if d.Installation == nil {
					assertReadAs(t, h, d.Change)
				}
			})
		}
	}
}

func assertReadAs(t *testing.T, h dashboard.EventHandling, change *dashboard.RepoChange) {
	t.Helper()

	if h.Handling == dashboard.HandlingRefetched {
		assert.Nil(t, change)

		return
	}
	require.NotNil(t, change)
	if h.Handling == dashboard.HandlingIgnored {
		assert.Empty(t, change.Facts)
		assert.False(t, change.Relisted)

		return
	}
	assert.True(t, change.Relisted || len(change.Facts) > 0 || change.Counts != nil || change.Milestone != nil)
	for _, fact := range change.Facts {
		assert.Contains(t, h.Reaches, fact.Kind)
	}
}

func TestUndeclaredDeliveryFetchesAsBefore(t *testing.T) {
	t.Parallel()

	t.Run("an unknown event", func(t *testing.T) {
		d := read("deployment", sampleBody("deployment", "created"))

		assert.Equal(t, &dashboard.UnknownEvent{Event: "deployment", Action: "created"}, d.Unknown)
		assert.Nil(t, d.Change)
	})
	t.Run("an unknown action of an event that is filtered", func(t *testing.T) {
		d := read("release", sampleBody("release", "yanked"))

		require.NotNil(t, d.Unknown)
		require.NotNil(t, d.Change)
		assert.True(t, d.Change.Unfiltered)
	})
	t.Run("an unknown action of an event that would be skipped", func(t *testing.T) {
		d := read("workflow_run", `{"action":"paused","workflow_run":{"status":"in_progress"},"repository":{"full_name":"o/r"}}`)

		require.NotNil(t, d.Unknown)
		assert.Nil(t, d.Change)
	})
	t.Run("an unknown event whose body says the repository list changed", func(t *testing.T) {
		d := read("deployment", `{"action":"deleted","repository":{"full_name":"o/r"}}`)

		require.NotNil(t, d.Unknown)
		require.NotNil(t, d.Change)
		assert.True(t, d.Change.Relisted)
	})
	t.Run("an unknown installation action", func(t *testing.T) {
		d := read("installation", sampleBody("installation", "moved"))

		require.NotNil(t, d.Unknown)
		require.NotNil(t, d.Installation)
		assert.Equal(t, dashboard.InstallationUnchanged, d.Installation.Kind)
	})
}

// A hook made before blockers were read lacks the event, so it is repaired.
func TestAHookWithoutTheIssueDependenciesEventIsIncomplete(t *testing.T) {
	t.Parallel()

	require.Contains(t, githubWebhookEvents, "issue_dependencies")
	before := slices.DeleteFunc(slices.Clone(githubWebhookEvents), func(e string) bool { return e == "issue_dependencies" })

	assert.False(t, dashboard.WebhookCoversEvents(before, githubWebhookEvents))
}

// A hook made before sub-issues were read lacks the event, so it is repaired.
func TestAHookWithoutTheSubIssuesEventIsIncomplete(t *testing.T) {
	t.Parallel()

	require.Contains(t, githubWebhookEvents, "sub_issues")
	before := slices.DeleteFunc(slices.Clone(githubWebhookEvents), func(e string) bool { return e == "sub_issues" })

	assert.False(t, dashboard.WebhookCoversEvents(before, githubWebhookEvents))
}

// A hook made before deployments were watched lacks the event, so it is repaired.
func TestAHookWithoutTheDeploymentStatusEventIsIncomplete(t *testing.T) {
	t.Parallel()

	require.Contains(t, githubWebhookEvents, "deployment_status")
	before := slices.DeleteFunc(slices.Clone(githubWebhookEvents), func(e string) bool { return e == "deployment_status" })

	assert.False(t, dashboard.WebhookCoversEvents(before, githubWebhookEvents))
}

// A hook made before milestones were read lacks the event, so it is repaired.
func TestAHookWithoutTheMilestoneEventIsIncomplete(t *testing.T) {
	t.Parallel()

	before := slices.DeleteFunc(slices.Clone(githubWebhookEvents), func(e string) bool { return e == "milestone" })

	assert.False(t, dashboard.WebhookCoversEvents(before, githubWebhookEvents))
}
