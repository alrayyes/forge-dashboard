package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestMainBranches_AFailedScheduledRunShowsUntilALaterOnePasses(t *testing.T) {
	t.Parallel()

	source := &fakeConfiguredSource{
		health:   dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true},
		branches: []dashboard.MainBranch{{Forge: dashboard.ForgeGitHub, FullName: "demo-lab/portal", Branch: "main", FailingJobs: []string{}}},
	}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	token, secret := webhookCredentials(t, srvURL, cookie)
	deliver := func(id, conclusion string) {
		body := `{"action":"completed","workflow_run":{"id":` + id + `,"event":"schedule","path":".github/workflows/nightly.yml",` +
			`"head_sha":"5555555555555555555555555555555555555555","status":"completed","conclusion":"` + conclusion + `",` +
			`"html_url":"https://github.com/demo-lab/portal/actions/runs/` + id + `","updated_at":"2026-12-26T02:00:00Z"},` + accessRepoBody + `}`
		req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
		require.NoError(t, err)
		req.Header.Set("X-GitHub-Event", "workflow_run")
		req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
		resp, err := testClient(t).Do(req)
		require.NoError(t, err)
		_ = resp.Body.Close()
		require.Equal(t, http.StatusNoContent, resp.StatusCode)
	}
	failures := func() []dashboard.ScheduledFailure {
		status, _, raw := accessCall(t, http.MethodGet, srvURL+"/api/v1/main-branches", cookie, "")
		require.Equal(t, http.StatusOK, status)
		var got struct {
			Branches []dashboard.MainBranch `json:"branches"`
		}
		require.NoError(t, json.Unmarshal([]byte(raw), &got))
		require.Len(t, got.Branches, 1)

		return got.Branches[0].ScheduledFailures
	}
	dashboardFailures := func() []dashboard.ScheduledFailure {
		status, _, raw := accessCall(t, http.MethodGet, srvURL+"/api/v1/dashboard", cookie, "")
		require.Equal(t, http.StatusOK, status)
		var got struct {
			MainBranches struct {
				Branches []dashboard.MainBranch `json:"branches"`
			} `json:"mainBranches"`
		}
		require.NoError(t, json.Unmarshal([]byte(raw), &got))
		require.Len(t, got.MainBranches.Branches, 1)

		return got.MainBranches.Branches[0].ScheduledFailures
	}

	assert.Empty(t, failures())

	deliver("41", "failure")

	got := failures()
	require.Len(t, got, 1)
	assert.Equal(t, "nightly.yml", got[0].Workflow)
	assert.Equal(t, "https://github.com/demo-lab/portal/actions/runs/41", got[0].URL)
	assert.Equal(t, "5555555555555555555555555555555555555555", got[0].Commit)
	require.NotNil(t, got[0].FinishedAt)
	assert.Equal(t, got, dashboardFailures(), "the dashboard carries the same rows")

	deliver("42", "success")

	assert.Empty(t, failures())
}

type recordedScheduledRuns struct{ got chan dashboard.ScheduledRun }

func (r recordedScheduledRuns) RecordScheduledRun(_ context.Context, run dashboard.ScheduledRun) error {
	r.got <- run

	return nil
}

// A delivery's run goes to the recorder the server is given, which is how a
// failure reaches a notification.
func TestWebhook_AScheduledRunGoesToTheRecorderGiven(t *testing.T) {
	t.Parallel()

	recorder := recordedScheduledRuns{got: make(chan dashboard.ScheduledRun, 1)}
	source := &fakeConfiguredSource{health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source,
		func(d *api.Deps) { d.ScheduledRuns = recorder })
	token, secret := webhookCredentials(t, srvURL, cookie)
	body := `{"action":"completed","workflow_run":{"id":41,"event":"schedule","path":".github/workflows/nightly.yml",` +
		`"status":"completed","conclusion":"failure"},` + accessRepoBody + `}`
	req, err := http.NewRequest(http.MethodPost, srvURL+"/api/webhooks/github/"+token, strings.NewReader(body))
	require.NoError(t, err)
	req.Header.Set("X-GitHub-Event", "workflow_run")
	req.Header.Set("X-Hub-Signature-256", "sha256="+hexHMAC([]byte(body), secret))
	resp, err := testClient(t).Do(req)
	require.NoError(t, err)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusNoContent, resp.StatusCode)

	require.Len(t, recorder.got, 1)
	assert.Equal(t, "nightly.yml", (<-recorder.got).Workflow)
}
