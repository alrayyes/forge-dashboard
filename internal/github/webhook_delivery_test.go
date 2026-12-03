package github_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
)

func delivery(event, body string) dashboard.Delivery {
	h := http.Header{}
	h.Set("X-GitHub-Delivery", "d1")
	h.Set("X-GitHub-Event", event)

	return github.ReadDelivery(h, []byte(body))
}

func TestReadDelivery(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}`
	const sha = "aaaaaaa000000000000000000000000000000000"
	named := func(event, action string) dashboard.Delivery {
		return dashboard.Delivery{ID: "d1", Event: event, Action: action, Owner: "o", Name: "r", FullName: "o/r", Class: dashboard.EventClassOther}
	}
	closed := named("pull_request", "closed")
	closed.Class, closed.PullRequest, closed.Closed = dashboard.EventClassPullRequest, 7, true
	reopened := named("pull_request", "reopened")
	reopened.Class, reopened.PullRequest, reopened.Reopened = dashboard.EventClassPullRequest, 7, true
	commented := named("pull_request_review", "closed")
	commented.PullRequest, commented.Closed = 7, true
	run := named("check_run", "completed")
	run.Class, run.CheckCommit = dashboard.EventClassCheck, sha
	status := named("status", "")
	status.Class, status.CheckCommit = dashboard.EventClassCheck, sha
	statusOf := func(commit string) dashboard.Delivery {
		d := named("status", "")
		d.Class, d.CheckCommit = dashboard.EventClassCheck, commit

		return d
	}
	longest := strings.Repeat("a", 64)

	tests := map[string]struct {
		event, body string
		want        dashboard.Delivery
	}{
		"closed pull request":   {"pull_request", `{"action":"closed","pull_request":{"number":7},` + repo + `}`, closed},
		"reopened pull request": {"pull_request", `{"action":"reopened","pull_request":{"number":7},` + repo + `}`, reopened},
		// The body is what is signed, so a close is read from it under any header.
		"close under another header":  {"pull_request_review", `{"action":"closed","pull_request":{"number":7},` + repo + `}`, commented},
		"check run":                   {"check_run", `{"action":"completed","check_run":{"head_sha":"` + sha + `"},` + repo + `}`, run},
		"status":                      {"status", `{"sha":"` + sha + `",` + repo + `}`, status},
		"check header, no check body": {"check_run", `{"action":"created",` + repo + `}`, named("check_run", "created")},
		"no commit id":                {"status", `{"sha":"nope",` + repo + `}`, named("status", "")},
		"check run, top-level commit": {"check_run", `{"sha":"` + sha + `",` + repo + `}`, named("check_run", "")},
		"commit id too short":         {"status", `{"sha":"abcdef",` + repo + `}`, named("status", "")},
		"shortest commit id":          {"status", `{"sha":"abcdeF0",` + repo + `}`, statusOf("abcdeF0")},
		"longest commit id":           {"status", `{"sha":"` + longest + `",` + repo + `}`, statusOf(longest)},
		"commit id too long":          {"status", `{"sha":"` + longest + `a",` + repo + `}`, named("status", "")},
		"check suite":                 {"check_suite", `{"check_suite":{"head_sha":"` + sha + `"},` + repo + `}`, named("check_suite", "")},
		"ping":                        {"ping", `{"zen":"hello"}`, dashboard.Delivery{ID: "d1", Event: "ping", Class: dashboard.EventClassOther}},
		"not JSON":                    {"push", `{`, dashboard.Delivery{ID: "d1", Event: "push", Class: dashboard.EventClassOther}},
		"half a repository":           {"issues", `{"repository":{"full_name":"o/r"}}`, dashboard.Delivery{ID: "d1", Event: "issues", Class: dashboard.EventClassOther}},
		"repository, no owner":        {"issues", `{"repository":{"name":"r","full_name":"o/r"}}`, dashboard.Delivery{ID: "d1", Event: "issues", Class: dashboard.EventClassOther}},
		"closed issue":                {"issues", `{"action":"closed","issue":{"number":3},` + repo + `}`, named("issues", "closed")},
		"reopened issue":              {"issues", `{"action":"reopened","issue":{"number":3},` + repo + `}`, named("issues", "reopened")},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			got := delivery(tt.event, tt.body)
			// What is declared is TestDeclaredHandlingIsWhatADeliveryDoes's.
			got.Unknown = nil
			assert.Equal(t, tt.want, got)
		})
	}
}

func TestReadDelivery_CarriesWhatMoved(t *testing.T) {
	t.Parallel()

	body := `{"action":"published","release":{"tag_name":"v1"},"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}`
	change, ok := github.WebhookChange([]byte(body))

	assert.True(t, ok)
	assert.Equal(t, &change, delivery("release", body).Change)
}

func TestReadDelivery_Installation(t *testing.T) {
	t.Parallel()

	body := func(action string) string { return `{"action":"` + action + `","installation":{"id":42}}` }
	is := func(kind dashboard.InstallationKind) *dashboard.InstallationEvent {
		return &dashboard.InstallationEvent{ID: 42, Kind: kind}
	}
	tests := map[string]struct {
		event, body string
		want        *dashboard.InstallationEvent
	}{
		"created":         {"installation", body("created"), is(dashboard.InstallationCreated)},
		"deleted":         {"installation", body("deleted"), is(dashboard.InstallationDeleted)},
		"suspend":         {"installation", body("suspend"), is(dashboard.InstallationSuspended)},
		"unsuspend":       {"installation", body("unsuspend"), is(dashboard.InstallationUnsuspended)},
		"new permissions": {"installation", body("new_permissions_accepted"), is(dashboard.InstallationUnchanged)},
		"repositories":    {"installation_repositories", body("added"), is(dashboard.InstallationRepositoriesChanged)},
		"unreadable":      {"installation", `{"action":`, &dashboard.InstallationEvent{}},
		"another event":   {"push", body("created"), nil},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			assert.Equal(t, tt.want, delivery(tt.event, tt.body).Installation)
		})
	}
}
