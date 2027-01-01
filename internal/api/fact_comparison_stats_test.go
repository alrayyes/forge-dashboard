package api_test

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const factStatsPath = "/api/v1/stats/webhook-facts"

// pushableBoard is boardWithChecks whose pull request states the branches a push
// is compared by.
type pushableBoard struct{ boardWithChecks }

func (s *pushableBoard) Fetch(ctx context.Context) dashboard.Result {
	res := s.boardWithChecks.Fetch(ctx)
	res.PullRequests[0].HeadBranch = "feature"
	res.PullRequests[0].BaseBranch = "release"
	res.PullRequests[0].BaseSHA = "bbbbbbb"

	return res
}

func TestFactComparisonStats(t *testing.T) {
	t.Parallel()

	source := &pushableBoard{boardWithChecks{fakeCheckerSource{forge: dashboard.ForgeGitHub}}}
	srvURL, cookie, service := newTestServerWithService(t, source, func(_ time.Duration, f func()) func() bool {
		return time.AfterFunc(time.Hour, f).Stop
	})
	require.Eventually(t, func() bool { return len(service.Get().PullRequests) == 1 }, pollBudget, 5*time.Millisecond)

	req, got := record(t, http.MethodGet, srvURL+factStatsPath, cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	assert.Contains(t, string(got.body), `"comparisons":[]`, "nothing compared is no kind, never agreement")

	service.RecordCheckFacts([]dashboard.CheckFact{{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/tempus-fugit", Commit: headSHA, Source: "workflow",
		Name: "build", RunID: 5, Status: dashboard.CheckStatusCompleted, Conclusion: "failure",
	}})
	// A read is compared only if it began after the fact arrived.
	service.CompareChecks(dashboard.ForgeGitHub, "alrayyes/tempus-fugit", 42,
		[]dashboard.Check{{Name: "build", RunID: 5, Status: dashboard.CheckStatusInProgress}}, time.Now().Add(time.Second))
	// The head push states what the next read lists, the base push doesn't.
	for branch, commit := range map[string]string{"feature": headSHA, "release": "ccccccc"} {
		service.Report(dashboard.Fact{
			Kind: dashboard.FactPush, Forge: dashboard.ForgeGitHub, Repo: "alrayyes/tempus-fugit",
			Branch: branch, Commit: commit,
		})
	}
	require.True(t, service.RefreshNow(t.Context()))

	req, got = record(t, http.MethodGet, srvURL+factStatsPath, cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var body dashboard.FactReport
	require.NoError(t, json.Unmarshal(got.body, &body))
	require.Len(t, body.Comparisons, 2)
	assert.Equal(t, dashboard.FactKindCount{
		Forge: dashboard.ForgeGitHub, Kind: dashboard.FactCheck, Differed: 1,
		DifferedFields: []dashboard.FieldDifference{{Field: "status", Differed: 1}},
	}, body.Comparisons[0])
	// The names are the contract, so they are read as written.
	var raw struct {
		Comparisons []map[string]any `json:"comparisons"`
	}
	require.NoError(t, json.Unmarshal(got.body, &raw))
	assert.Equal(t, "push", raw.Comparisons[1]["kind"])
	assert.Equal(t, map[string]any{"agreed": 1.0, "differed": 0.0}, raw.Comparisons[1]["pullRequestHeads"])
	assert.Equal(t, map[string]any{"agreed": 0.0, "differed": 1.0}, raw.Comparisons[1]["pullRequestBases"])

	session := connectMCP(t, srvURL, createAPIToken(t, srvURL, cookie))
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_webhook_fact_stats"})
	require.NoError(t, err)
	require.False(t, result.IsError)
	var want map[string]any
	require.NoError(t, json.Unmarshal(got.body, &want))
	assert.Equal(t, want, plainStructured(t, result))

	req, got = record(t, http.MethodGet, srvURL+factStatsPath, nil)
	require.Equal(t, http.StatusUnauthorized, got.status, string(got.body))
	validateAgainstSpec(t, req, got)

	// A report that warmed the board up would start it again, and read the forge.
	service.Stop()
	_, got = record(t, http.MethodGet, srvURL+factStatsPath, cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	assert.False(t, service.Running())
}
