package forgejo_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
)

func TestReadDelivery(t *testing.T) {
	t.Parallel()

	const repo = `"repository":{"name":"r","full_name":"o/r","default_branch":"main","owner":{"login":"o"}}`
	closed := dashboard.Delivery{
		ID: "d1", Event: "pull_request", Action: "closed", Owner: "o", Name: "r", FullName: "o/r",
		PullRequest: 7, Closed: true, Class: dashboard.EventClassPullRequest,
	}
	released := dashboard.Delivery{
		ID: "d1", Event: "release", Action: "published", Owner: "o", Name: "r", FullName: "o/r", Class: dashboard.EventClassOther,
		Change: &dashboard.RepoChange{Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main"},
	}
	const sha = "aaaaaaa000000000000000000000000000000000"
	status := dashboard.Delivery{
		ID: "d1", Event: "status", Owner: "o", Name: "r", FullName: "o/r",
		CheckCommit: sha, Class: dashboard.EventClassCheck,
	}
	ping := dashboard.Delivery{ID: "d1", Event: "ping", Class: dashboard.EventClassOther}
	named := func(event, action string) dashboard.Delivery {
		return dashboard.Delivery{ID: "d1", Event: event, Action: action, Owner: "o", Name: "r", FullName: "o/r", Class: dashboard.EventClassOther}
	}
	reopened := named("pull_request", "reopened")
	reopened.Class, reopened.PullRequest, reopened.Reopened = dashboard.EventClassPullRequest, 7, true
	checked := func(event, action, commit string) dashboard.Delivery {
		d := named(event, action)
		d.Class, d.CheckCommit = dashboard.EventClassCheck, commit

		return d
	}
	longest := strings.Repeat("a", 64)
	unnamed := func(event string) dashboard.Delivery {
		return dashboard.Delivery{ID: "d1", Event: event, Class: dashboard.EventClassOther}
	}
	// An installation is a GitHub App's. Forgejo has none, whatever the header says.
	installation := dashboard.Delivery{ID: "d1", Event: "installation", Action: "created", Class: dashboard.EventClassOther}

	tests := map[string]struct {
		prefix, event, body string
		want                dashboard.Delivery
	}{
		"closed pull request": {"X-Forgejo-", "pull_request", `{"action":"closed","pull_request":{"number":7},` + repo + `}`, closed},
		"Gitea headers":       {"X-Gitea-", "pull_request", `{"action":"closed","pull_request":{"number":7},` + repo + `}`, closed},
		"release":             {"X-Forgejo-", "release", `{"action":"published","release":{},` + repo + `}`, released},
		"status":              {"X-Forgejo-", "status", `{"sha":"` + sha + `",` + repo + `}`, status},
		"ping":                {"X-Forgejo-", "ping", `{"zen":"hello"}`, ping},
		"no installations":    {"X-Forgejo-", "installation", `{"action":"created","installation":{"id":42}}`, installation},

		"reopened pull request": {"X-Forgejo-", "pull_request", `{"action":"reopened","pull_request":{"number":7},` + repo + `}`, reopened},
		"closed issue":          {"X-Forgejo-", "issues", `{"action":"closed","issue":{"number":3},` + repo + `}`, named("issues", "closed")},
		"reopened issue":        {"X-Forgejo-", "issues", `{"action":"reopened","issue":{"number":3},` + repo + `}`, named("issues", "reopened")},
		"comment":               {"X-Forgejo-", "issue_comment", `{"action":"created",` + repo + `}`, named("issue_comment", "created")},
		"no event header":       {"X-Forgejo-", "", `{` + repo + `}`, named("", "")},
		"repository, no owner":  {"X-Forgejo-", "issues", `{"repository":{"name":"r","full_name":"o/r"}}`, unnamed("issues")},

		"check run":                   {"X-Forgejo-", "check_run", `{"action":"completed","check_run":{"head_sha":"` + sha + `"},` + repo + `}`, checked("check_run", "completed", sha)},
		"check header, no check body": {"X-Forgejo-", "check_run", `{"action":"created",` + repo + `}`, named("check_run", "created")},
		"check run, top-level commit": {"X-Forgejo-", "check_run", `{"sha":"` + sha + `",` + repo + `}`, named("check_run", "")},
		"check suite":                 {"X-Forgejo-", "check_suite", `{"check_suite":{"head_sha":"` + sha + `"},` + repo + `}`, named("check_suite", "")},
		"commit id not hex":           {"X-Forgejo-", "status", `{"sha":"nothex0",` + repo + `}`, named("status", "")},
		"commit id too short":         {"X-Forgejo-", "status", `{"sha":"abcdef",` + repo + `}`, named("status", "")},
		"shortest commit id":          {"X-Forgejo-", "status", `{"sha":"abcdeF0",` + repo + `}`, checked("status", "", "abcdeF0")},
		"longest commit id":           {"X-Forgejo-", "status", `{"sha":"` + longest + `",` + repo + `}`, checked("status", "", longest)},
		"commit id too long":          {"X-Forgejo-", "status", `{"sha":"` + longest + `a",` + repo + `}`, named("status", "")},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			h := http.Header{}
			h.Set(tt.prefix+"Delivery", "d1")
			h.Set(tt.prefix+"Event", tt.event)

			got := forgejo.ReadDelivery(h, []byte(tt.body))
			// What is declared is TestDeclaredHandlingIsWhatADeliveryDoes's.
			got.Unknown = nil
			assert.Equal(t, tt.want, got)
		})
	}
}
