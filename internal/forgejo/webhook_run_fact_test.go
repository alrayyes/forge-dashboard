package forgejo_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An Actions run delivery is Forgejo's ActionPayload (modules/structs/hook.go):
// it says how a whole run ended, and nothing of its jobs. Its run fact is held
// to be compared with later reads of the run (#8233).

// Forgejo sends the action "failure" for every run that did not succeed, and
// the run's own status says which ending it was.
func TestReadDelivery_ARunsStatusSaysHowItEnded(t *testing.T) {
	t.Parallel()

	const sha = "3333333333333333333333333333333333333333"
	for _, status := range []dashboard.CheckConclusion{
		dashboard.CheckConclusionFailure, dashboard.CheckConclusionCancelled, dashboard.CheckConclusionSkipped,
	} {
		t.Run(string(status), func(t *testing.T) {
			t.Parallel()
			body := `{"action":"failure","prior_status":"running","run":{"id":9,"commit_sha":"` + sha + `","status":"` + string(status) +
				`","repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}}`
			h := http.Header{}
			h.Set("X-Forgejo-Event", "action_run_failure")

			d := forgejo.ReadDelivery(h, []byte(body))

			require.NotNil(t, d.Run)
			assert.Equal(t, status, d.Run.Conclusion)
		})
	}
}

func TestReadDelivery_ARunDeliveryBecomesARunFact(t *testing.T) {
	t.Parallel()

	const sha = "aaaaaaa000000000000000000000000000000000"
	repo := `"repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}`
	body := func(action, run string) string {
		return `{"action":"` + action + `","prior_status":"running","run":{` + run + `}}`
	}
	ok := `"id":9,"commit_sha":"` + sha + `",` + repo
	want := func(conclusion dashboard.CheckConclusion) *dashboard.RunFact {
		return &dashboard.RunFact{
			Forge: dashboard.ForgeForgejo, Repo: "o/r", Commit: sha, RunID: 9,
			Status: dashboard.CheckStatusCompleted, Conclusion: conclusion,
		}
	}
	tests := map[string]struct {
		event, body string
		want        *dashboard.RunFact
	}{
		"success":                    {"action_run_success", body("success", ok), want(dashboard.CheckConclusionSuccess)},
		"failure":                    {"action_run_failure", body("failure", ok), want(dashboard.CheckConclusionFailure)},
		"the body's action decides":  {"action_run_success", body("failure", ok), want(dashboard.CheckConclusionFailure)},
		"an action it doesn't know":  {"action_run_success", body("recovered", ok), nil},
		"no action":                  {"action_run_success", `{"run":{` + ok + `}}`, nil},
		"no run":                     {"action_run_success", `{"action":"success"}`, nil},
		"no run id":                  {"action_run_success", body("success", `"commit_sha":"`+sha+`",`+repo), nil},
		"no commit":                  {"action_run_success", body("success", `"id":9,`+repo), nil},
		"a commit that isn't one":    {"action_run_success", body("success", `"id":9,"commit_sha":"nothex0",`+repo), nil},
		"no repository":              {"action_run_success", body("success", `"id":9,"commit_sha":"`+sha+`"`), nil},
		"an upper case commit":       {"action_run_success", body("success", `"id":9,"commit_sha":"AAAAAAA`+sha[7:]+`",`+repo), want(dashboard.CheckConclusionSuccess)},
		"another event with no run":  {"push", `{"action":"success","ref":"refs/heads/main",` + repo + `}`, nil},
		"a pull request that merged": {"pull_request", `{"action":"success","pull_request":{"number":7},` + repo + `}`, nil},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			h := http.Header{}
			h.Set("X-Forgejo-Delivery", "d1")
			h.Set("X-Forgejo-Event", tt.event)

			got := forgejo.ReadDelivery(h, []byte(tt.body))

			assert.Equal(t, tt.want, got.Run)
		})
	}
}

// What the run fact says is not what a refresh needs: the delivery is still
// fetched as before, and nothing is claimed as a check delivery.
func TestReadDelivery_ARunFactChangesNothingElseAboutTheDelivery(t *testing.T) {
	t.Parallel()

	const sha = "aaaaaaa000000000000000000000000000000000"
	body := `{"action":"success","prior_status":"running","run":{"id":9,"commit_sha":"` + sha +
		`","repository":{"name":"r","full_name":"o/r","owner":{"login":"o"}}}}`
	h := http.Header{}
	h.Set("X-Forgejo-Event", "action_run_success")

	got := forgejo.ReadDelivery(h, []byte(body))

	assert.Equal(t, dashboard.EventClassOther, got.Class)
	assert.Empty(t, got.CheckCommit)
	assert.Empty(t, got.CheckFacts)
	assert.Nil(t, got.Change)
	assert.Equal(t, "o/r", got.FullName)
}
