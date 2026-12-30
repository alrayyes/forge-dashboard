package api_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// deployingSource is a run checks source whose tracked repository has a
// default branch row with environments.
type deployingSource struct {
	*fakeRunChecksSource
	environments *dashboard.Environments
}

func (f *deployingSource) Fetch(ctx context.Context) dashboard.Result {
	res := f.fakeRunChecksSource.Fetch(ctx)
	res.MainBranches = []dashboard.MainBranch{{
		Forge: f.forge, FullName: "demo-lab/portal", Branch: "main", Status: dashboard.MainBranchPassed,
		Environments: f.environments,
	}}

	return res
}

func deploymentOf(runID int64, commit string) dashboard.Deployment {
	at := runChecksStarted

	return dashboard.Deployment{
		SHA: commit[:7], FullSHA: commit, At: &at, RunID: runID, RunURL: "https://x/runs/deploy",
	}
}

const (
	liveCommit    = "1111111111111111111111111111111111111111"
	failedCommit  = "2222222222222222222222222222222222222222"
	runningCommit = "3333333333333333333333333333333333333333"
)

// newDeployingSource has run 41 live in production, run 42 failed in staging
// and run 43 under way in preview.
func newDeployingSource() *deployingSource {
	live := deploymentOf(41, liveCommit)

	return &deployingSource{
		fakeRunChecksSource: newRunChecksSource(),
		environments: &dashboard.Environments{Total: 3, HistoryComplete: true, Items: []dashboard.Environment{
			{
				Name: "production", Live: &live,
				Finished: &dashboard.FinishedDeployment{State: dashboard.DeploymentSucceeded, Deployment: live},
			},
			{Name: "staging", Finished: &dashboard.FinishedDeployment{
				State: dashboard.DeploymentFailed, Deployment: deploymentOf(42, failedCommit),
			}},
			{Name: "preview", Attempt: &dashboard.DeploymentAttempt{
				State: dashboard.AttemptRunning, Deployment: deploymentOf(43, runningCommit),
			}},
		}},
	}
}

func newDeploymentRunServer(t *testing.T, source dashboard.Source) (string, *http.Cookie) {
	t.Helper()

	return newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source, func(*api.Deps) {})
}

func deploymentRunURL(srvURL, fullName, runID string) string {
	q := url.Values{"forge": {"github"}, "fullName": {fullName}, "runId": {runID}}

	return srvURL + "/api/v1/checks/deployment-run/checks?" + q.Encode()
}

func getDeploymentRun(t *testing.T, srvURL string, cookie *http.Cookie, runID string) runChecksReply {
	t.Helper()
	req, got := record(t, http.MethodGet, deploymentRunURL(srvURL, "demo-lab/portal", runID), cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var reply runChecksReply
	require.NoError(t, json.Unmarshal(got.body, &reply))

	return reply
}

func TestDeploymentRunChecks_ListsTheJobsOfTheRunThatDeployed(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		runID  int64
		id     string
		commit string
	}{
		"what is live": {41, "41", liveCommit},
		"what failed":  {42, "42", failedCommit},
		"what runs":    {43, "43", runningCommit},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newDeployingSource()
			srvURL, cookie := newDeploymentRunServer(t, source)

			reply := getDeploymentRun(t, srvURL, cookie, tc.id)

			require.Len(t, reply.Checks, 3)
			assert.Equal(t, tc.runID, reply.Run.ID)
			assert.Equal(t, tc.commit, reply.Run.Commit)
			require.Len(t, source.runs, 1)
			assert.Equal(t, tc.runID, source.runs[0].ID)
		})
	}
}

func TestDeploymentRunChecks_KeepsAFinishedRunButNotARunningOne(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		id    string
		reads int
	}{
		"finished":             {"41", 1},
		"deployment under way": {"43", 2},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			source := newDeployingSource()
			srvURL, cookie := newDeploymentRunServer(t, source)

			getDeploymentRun(t, srvURL, cookie, tc.id)
			getDeploymentRun(t, srvURL, cookie, tc.id)

			assert.Len(t, source.runs, tc.reads)
		})
	}
}

func TestDeploymentRunChecks_SaysWhyThereIsNothingToList(t *testing.T) {
	t.Parallel()
	source := newDeployingSource()
	source.checks, source.checksErr = nil, &dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: io.EOF}
	srvURL, cookie := newDeploymentRunServer(t, source)

	reply := getDeploymentRun(t, srvURL, cookie, "41")

	assert.Empty(t, reply.Checks)
	assert.Equal(t, "GitHub has no job list for this run. It may have expired.", reply.Reason)
}

func TestDeploymentRunChecks_Refusals(t *testing.T) {
	t.Parallel()
	source := newDeployingSource()
	srvURL, cookie := newDeploymentRunServer(t, source)
	getDeploymentRun(t, srvURL, cookie, "41") // the board is loaded
	source.runs = nil

	for name, tc := range map[string]struct {
		fullName, runID string
		cookie          *http.Cookie
		status          int
	}{
		"signed out":                 {"demo-lab/portal", "41", nil, http.StatusUnauthorized},
		"not on the board":           {"demo-lab/elsewhere", "41", cookie, http.StatusNotFound},
		"a run no environment shows": {"demo-lab/portal", "99", cookie, http.StatusNotFound},
		"no run":                     {"demo-lab/portal", "", cookie, http.StatusBadRequest},
		"a run that isn't a number":  {"demo-lab/portal", "latest", cookie, http.StatusBadRequest},
		"a run below one":            {"demo-lab/portal", "0", cookie, http.StatusBadRequest},
		"no owner":                   {"portal", "41", cookie, http.StatusBadRequest},
	} {
		t.Run(name, func(t *testing.T) {
			req, got := record(t, http.MethodGet, deploymentRunURL(srvURL, tc.fullName, tc.runID), tc.cookie)

			assert.Equal(t, tc.status, got.status, "%s %s", req.URL, got.body)
		})
	}
	assert.Empty(t, source.runs, "no forge was asked")
}

func TestMCP_GetDeploymentRunChecks(t *testing.T) {
	t.Parallel()
	srvURL, cookie := newDeploymentRunServer(t, newDeployingSource())
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	res, err := session.CallTool(t.Context(), &mcp.CallToolParams{
		Name:      "get_deployment_run_checks",
		Arguments: map[string]any{"forge": "github", "fullName": "demo-lab/portal", "runId": 42},
	})

	require.NoError(t, err)
	require.False(t, res.IsError)
	raw, err := json.Marshal(res.StructuredContent)
	require.NoError(t, err)
	var reply runChecksReply
	require.NoError(t, json.Unmarshal(raw, &reply))
	assert.Len(t, reply.Checks, 3)
	assert.EqualValues(t, 42, reply.Run.ID)
}
