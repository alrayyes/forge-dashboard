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
	const other = `"repository":{"name":"x","full_name":"o/x","owner":{"login":"o"}}`
	moved := func(kind dashboard.FactKind, number int) *dashboard.RepoChange {
		return &dashboard.RepoChange{
			Forge: dashboard.ForgeForgejo, Repo: "o/r", DefaultBranch: "main",
			Facts: []dashboard.Fact{{Kind: kind, Forge: dashboard.ForgeForgejo, Repo: "o/r", Number: number}},
		}
	}
	closed := dashboard.Delivery{
		ID: "d1", Event: "pull_request", Action: "closed", Owner: "o", Name: "r", FullName: "o/r",
		PullRequest: 7, Closed: true, Class: dashboard.EventClassPullRequest,
		Change: moved(dashboard.FactPullRequestMerged, 7),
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
	reopened.Change = moved(dashboard.FactPullRequestReopened, 7)
	closedIssue := named("issues", "closed")
	closedIssue.Change = moved(dashboard.FactIssueClosed, 3)
	closedIssue.Change.MilestonesStale = true
	reopenedIssue := named("issues", "reopened")
	reopenedIssue.Change = moved(dashboard.FactIssueReopened, 3)
	reopenedIssue.Change.MilestonesStale = true
	checked := func(event, action, commit string) dashboard.Delivery {
		d := named(event, action)
		d.Class, d.CheckCommit = dashboard.EventClassCheck, commit

		return d
	}
	longest := strings.Repeat("a", 64)
	unnamed := func(event string) dashboard.Delivery {
		return dashboard.Delivery{ID: "d1", Event: event, Class: dashboard.EventClassOther}
	}
	// An Actions run delivery is Forgejo's ActionPayload
	// (modules/structs/hook.go, v16): no top-level repository.
	run := func(extra string) string {
		return `"run":{"id":9,"index_in_repo":4,"status":"success","commit_sha":"` + sha + `",` + extra + `}`
	}
	// What such a delivery says of its run is read from the body alone.
	ran := func(d dashboard.Delivery, conclusion dashboard.CheckConclusion) dashboard.Delivery {
		d.Run = &dashboard.RunFact{
			Forge: dashboard.ForgeForgejo, Repo: "o/r", Commit: sha, RunID: 9,
			Status: dashboard.CheckStatusCompleted, Conclusion: conclusion,
		}

		return d
	}
	finished := func(action string) string {
		return `{"action":"` + action + `",` + run(repo) + `,"prior_status":"running","last_run":{` + other + `}}`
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
		"closed issue":          {"X-Forgejo-", "issues", `{"action":"closed","issue":{"number":3},` + repo + `}`, closedIssue},
		"reopened issue":        {"X-Forgejo-", "issues", `{"action":"reopened","issue":{"number":3},` + repo + `}`, reopenedIssue},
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

		"action run succeeded":      {"X-Forgejo-", "action_run_success", finished("success"), ran(named("action_run_success", "success"), dashboard.CheckConclusionSuccess)},
		"action run failed":         {"X-Gitea-", "action_run_failure", strings.Replace(finished("failure"), `"status":"success"`, `"status":"failure"`, 1), ran(named("action_run_failure", "failure"), dashboard.CheckConclusionFailure)},
		"action run, other header":  {"X-Forgejo-", "push", finished("success"), ran(named("push", "success"), dashboard.CheckConclusionSuccess)},
		"action run, status header": {"X-Forgejo-", "status", finished("success"), ran(named("status", "success"), dashboard.CheckConclusionSuccess)},
		"repository beats the run's": {
			"X-Forgejo-", "action_run_success", `{"action":"success","prior_status":"running",` + run(other) + `,` + repo + `}`,
			ran(named("action_run_success", "success"), dashboard.CheckConclusionSuccess),
		},
		"null repository beside a run":  {"X-Forgejo-", "push", `{"repository":null,"prior_status":"running",` + run(repo) + `}`, unnamed("push")},
		"empty repository beside a run": {"X-Forgejo-", "push", `{"repository":{},"prior_status":"running",` + run(repo) + `}`, unnamed("push")},
		"run without a prior status":    {"X-Forgejo-", "push", `{` + run(repo) + `}`, unnamed("push")},
		"run without a repository":      {"X-Forgejo-", "push", `{"prior_status":"running",` + run(`"title":"t"`) + `}`, unnamed("push")},
		"run repository, no owner": {
			"X-Forgejo-", "push", `{"prior_status":"running",` + run(`"repository":{"name":"r","full_name":"o/r"}`) + `}`, unnamed("push"),
		},
		"null run": {"X-Forgejo-", "push", `{"prior_status":"running","run":null}`, unnamed("push")},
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

func TestReadDelivery_InstanceIsTheRepositoryAddressWithoutItsOwnPath(t *testing.T) {
	t.Parallel()

	read := func(body string) string {
		return forgejo.ReadDelivery(http.Header{}, []byte(body)).Instance
	}

	assert.Equal(t, "https://git.example.com",
		read(`{"repository":{"full_name":"me/a","name":"a","owner":{"login":"me"},"html_url":"https://git.example.com/me/a"}}`))
	assert.Equal(t, "https://example.com/forge",
		read(`{"repository":{"full_name":"me/a","name":"a","owner":{"login":"me"},"html_url":"https://example.com/forge/me/a/"}}`), "a path the instance lives under stays")
	assert.Empty(t, read(`{"repository":{"full_name":"me/a","name":"a","owner":{"login":"me"}}}`), "no address says nothing")
	assert.Empty(t, read(`{"repository":{"full_name":"me/a","name":"a","owner":{"login":"me"},"html_url":"https://git.example.com/other"}}`), "an address that isn't the repository's says nothing")
}
