package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeDeploymentHistorySource struct {
	forge   dashboard.Forge
	history dashboard.DeploymentHistory
	err     error
	asked   []string
}

func (f *fakeDeploymentHistorySource) Forge() dashboard.Forge { return f.forge }

// Fetch lists alrayyes/a, so it is the one repository on the board.
func (f *fakeDeploymentHistorySource) Fetch(_ context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: f.forge, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: f.forge, FullName: "alrayyes/a"}},
	}
}

func (f *fakeDeploymentHistorySource) GetDeploymentHistory(_ context.Context, owner, name, environment string) (dashboard.DeploymentHistory, error) {
	f.asked = []string{owner, name, environment}

	return f.history, f.err
}

func sampleDeploymentHistory() dashboard.DeploymentHistory {
	at := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)

	return dashboard.DeploymentHistory{
		Environment: "production",
		HistoryURL:  "https://github.com/alrayyes/a/deployments/production",
		More:        true,
		Items: []dashboard.DeploymentHistoryEntry{{
			State: dashboard.HistorySucceeded,
			Live:  true,
			Tag:   "v1.0.0", SHA: "d98f3c2", FullSHA: "d98f3c2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", At: &at,
			Actor: &dashboard.DeploymentActor{Login: "demo-a"},
			RunID: 9, RunURL: "https://github.com/alrayyes/a/actions/runs/9",
		}},
	}
}

func deploymentHistoryURL(srvURL, forge, fullName, environment string) string {
	q := url.Values{"forge": {forge}, "fullName": {fullName}, "environment": {environment}}

	return srvURL + "/api/v1/environments/deployments?" + q.Encode()
}

func TestContract_DeploymentHistory(t *testing.T) {
	t.Parallel()

	source := &fakeDeploymentHistorySource{forge: dashboard.ForgeGitHub, history: sampleDeploymentHistory()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	req, got := record(t, http.MethodGet, deploymentHistoryURL(srvURL, "github", "alrayyes/a", "production"), cookie)

	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	assert.Equal(t, []string{"alrayyes", "a", "production"}, source.asked)
	assert.Contains(t, string(got.body), `"live":true`)
}

func TestMCP_GetDeploymentHistory_ReturnsTheSameJSONAsTheHTTPEndpoint(t *testing.T) {
	t.Parallel()

	source := &fakeDeploymentHistorySource{forge: dashboard.ForgeGitHub, history: sampleDeploymentHistory()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_deployment_history", Arguments: map[string]any{"forge": "github", "fullName": "alrayyes/a", "environment": "production"}})
	require.NoError(t, err)
	require.False(t, result.IsError)

	_, got := record(t, http.MethodGet, deploymentHistoryURL(srvURL, "github", "alrayyes/a", "production"), cookie)
	var httpContent map[string]any
	require.NoError(t, json.Unmarshal(got.body, &httpContent))
	assert.Equal(t, httpContent, plainStructured(t, result))
}

func TestDeploymentHistory_Refusals(t *testing.T) {
	t.Parallel()

	for name, tc := range map[string]struct {
		forge                 dashboard.Forge
		fullName, environment string
		err                   error
		signedOut             bool
		want                  int
	}{
		"no environment":   {forge: dashboard.ForgeGitHub, fullName: "alrayyes/a", want: http.StatusBadRequest},
		"bad name":         {forge: dashboard.ForgeGitHub, fullName: "a", environment: "production", want: http.StatusBadRequest},
		"not signed in":    {forge: dashboard.ForgeGitHub, fullName: "alrayyes/a", environment: "production", signedOut: true, want: http.StatusUnauthorized},
		"long name":        {forge: dashboard.ForgeGitHub, fullName: "alrayyes/" + strings.Repeat("a", 247), environment: "production", want: http.StatusBadRequest},
		"long environment": {forge: dashboard.ForgeGitHub, fullName: "alrayyes/a", environment: strings.Repeat("e", 256), want: http.StatusBadRequest},
		"forbidden":        {forge: dashboard.ForgeGitHub, fullName: "alrayyes/a", environment: "production", err: &dashboard.ClientError{Kind: dashboard.ForgeErrorUnauthorized, Err: assert.AnError}, want: http.StatusForbidden},
		"not found":        {forge: dashboard.ForgeGitHub, fullName: "alrayyes/a", environment: "production", err: &dashboard.ClientError{Kind: dashboard.ForgeErrorNotFound, Err: assert.AnError}, want: http.StatusNotFound},
		"rate limited":     {forge: dashboard.ForgeGitHub, fullName: "alrayyes/a", environment: "production", err: &dashboard.ClientError{Kind: dashboard.ForgeErrorRateLimited, Err: assert.AnError}, want: http.StatusTooManyRequests},
		"the forge is out": {forge: dashboard.ForgeGitHub, fullName: "alrayyes/a", environment: "production", err: &dashboard.ClientError{Kind: dashboard.ForgeErrorUnreachable, Err: assert.AnError}, want: http.StatusBadGateway},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			source := &fakeDeploymentHistorySource{forge: tc.forge, err: tc.err}
			srvURL, cookie := newTestServerWithForgeSource(t, tc.forge, source)
			if tc.signedOut {
				cookie = nil
			}

			_, got := record(t, http.MethodGet, deploymentHistoryURL(srvURL, string(tc.forge), tc.fullName, tc.environment), cookie)

			assert.Equal(t, tc.want, got.status, string(got.body))
		})
	}
}

func TestDeploymentHistory_ARepositoryNotOnTheBoardIs404AndNeverAsked(t *testing.T) {
	t.Parallel()

	source := &fakeDeploymentHistorySource{forge: dashboard.ForgeGitHub, history: sampleDeploymentHistory()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	req, got := record(t, http.MethodGet, deploymentHistoryURL(srvURL, "github", "alrayyes/other", "production"), cookie)

	assert.Equal(t, http.StatusNotFound, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	assert.Nil(t, source.asked)
}

func TestMCP_GetDeploymentHistory_RefusesARepositoryNotOnTheBoard(t *testing.T) {
	t.Parallel()

	source := &fakeDeploymentHistorySource{forge: dashboard.ForgeGitHub, history: sampleDeploymentHistory()}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)
	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_deployment_history", Arguments: map[string]any{"forge": "github", "fullName": "alrayyes/other", "environment": "production"}})

	require.NoError(t, err)
	assert.True(t, result.IsError)
	assert.Nil(t, source.asked)
}

func TestDeploymentHistory_AForgeWithoutDeploymentsIs400(t *testing.T) {
	t.Parallel()

	source := &fakeReleaseDetailerSource{forge: dashboard.ForgeForgejo}
	srvURL, cookie := newTestServerWithForgeSource(t, dashboard.ForgeForgejo, source)

	_, got := record(t, http.MethodGet, deploymentHistoryURL(srvURL, "forgejo", "alrayyes/a", "production"), cookie)

	assert.Equal(t, http.StatusBadRequest, got.status, string(got.body))
}
