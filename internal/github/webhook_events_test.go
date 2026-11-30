package github

import (
	"maps"
	"net/http"
	"slices"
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
		actions := h.Actions
		if len(actions) == 0 {
			actions = []string{""}
		}
		for _, action := range actions {
			assert.False(t, seen[h.Event+"."+action], "%s %s is declared twice", h.Event, action)
			seen[h.Event+"."+action] = true
		}
	}
}

// The rows each event reaches, as the design's table names them
// (openspec/changes/event-driven-snapshot/design.md). A workflow run is a
// check, and one held on a branch of the repository also reaches what a push to
// it does.
func TestDeclaredRowsMatchTheDesign(t *testing.T) {
	t.Parallel()

	want := map[string][]dashboard.FactKind{
		"check_run":                   {dashboard.FactCheck},
		"status":                      {dashboard.FactCheck},
		"workflow_run":                {dashboard.FactCheck, dashboard.FactPush},
		"push":                        {dashboard.FactPush},
		"pull_request":                {dashboard.FactPullRequestChanged, dashboard.FactPullRequestClosed, dashboard.FactPullRequestMerged, dashboard.FactPullRequestReopened},
		"pull_request_review":         {dashboard.FactReview},
		"pull_request_review_comment": {dashboard.FactReview},
		"pull_request_review_thread":  {dashboard.FactReview},
		"issue_comment":               {dashboard.FactComment},
		"issues":                      {dashboard.FactIssueChanged},
		"release":                     {dashboard.FactRelease},
		"dependabot_alert":            {dashboard.FactAdvisory},
		"branch_protection_rule":      {dashboard.FactBranchRule},
		"repository_ruleset":          {dashboard.FactBranchRule},
		"repository":                  {dashboard.FactRepository},
		"installation":                {dashboard.FactRepository},
		"installation_repositories":   {dashboard.FactRepository},
		"installation_target":         {dashboard.FactRepository},
		"github_app_authorization":    {dashboard.FactRepository},
		"ping":                        {dashboard.FactRepository},
	}

	got := map[string]map[dashboard.FactKind]bool{}
	for _, h := range webhookHandlings {
		if got[h.Event] == nil {
			got[h.Event] = map[dashboard.FactKind]bool{}
		}
		for _, kind := range h.Reaches {
			got[h.Event][kind] = true
		}
	}

	require.ElementsMatch(t, slices.Collect(maps.Keys(want)), slices.Collect(maps.Keys(got)))
	for event, kinds := range want {
		assert.ElementsMatch(t, kinds, slices.Collect(maps.Keys(got[event])), event)
	}
}

// sampleBody is a delivery with the keys that tell an event's body apart.
func sampleBody(event, action string) string {
	const repo = `"repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"}}`
	subject := map[string]string{
		"push":                   `"ref":"refs/heads/main","before":"a","after":"b"`,
		"release":                `"release":{"tag_name":"v1"}`,
		"dependabot_alert":       `"alert":{"security_advisory":{}}`,
		"branch_protection_rule": `"rule":{"name":"main"}`,
		"repository_ruleset":     `"repository_ruleset":{"target":"branch"}`,
		"workflow_run":           `"workflow_run":{"status":"completed","conclusion":"action_required","head_sha":"abcdef1","head_branch":"b","head_repository":{"full_name":"o/r"}}`,
		"repository":             `"sender":{}`,
		"installation":           `"installation":{"id":1}`,
		"installation_target":    `"account":{}`,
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
	assert.True(t, change.Relisted || len(change.Facts) > 0)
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
	t.Run("an unknown installation action", func(t *testing.T) {
		d := read("installation", sampleBody("installation", "moved"))

		require.NotNil(t, d.Unknown)
		require.NotNil(t, d.Installation)
		assert.Equal(t, dashboard.InstallationUnchanged, d.Installation.Kind)
	})
}
