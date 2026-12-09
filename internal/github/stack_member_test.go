package github_test

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.StackMemberClient = (*github.Client)(nil)

// stackMemberServer plays GitHub holding pull request 5 and the check runs of
// its head commit.
type stackMemberServer struct {
	pr       map[string]any
	runs     []map[string]any
	requests atomic.Int32
}

func (s *stackMemberServer) start(t *testing.T) *github.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/o/r/pulls/5", func(w http.ResponseWriter, _ *http.Request) {
		s.requests.Add(1)
		writeJSON(t, w, s.pr)
	})
	mux.HandleFunc("/repos/o/r/commits/h1/check-runs", func(w http.ResponseWriter, _ *http.Request) {
		s.requests.Add(1)
		writeJSON(t, w, map[string]any{"total_count": len(s.runs), "check_runs": s.runs})
	})
	mux.HandleFunc("/repos/o/r/commits/h1/status", func(w http.ResponseWriter, _ *http.Request) {
		s.requests.Add(1)
		writeJSON(t, w, map[string]any{"state": "pending", "total_count": 0})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", "", srv.URL)
}

func openPR(base string) map[string]any {
	return map[string]any{
		"number": 5, "state": "open", "merged": false,
		"base": map[string]any{"ref": base}, "head": map[string]any{"sha": "h1"},
		"mergeable": true, "mergeable_state": "clean",
	}
}

func runAgainst(conclusion string, number int, base string) map[string]any {
	return map[string]any{
		"id": 1, "name": "ci", "status": "completed", "conclusion": conclusion, "head_sha": "h1",
		"pull_requests": []any{map[string]any{"number": number, "base": map[string]any{"ref": base}}},
	}
}

func TestReadStackMember_ReportsTheBaseAndHeadFromOneRequest(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("feat-1")}
	c := s.start(t)

	st, err := c.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.Equal(t, dashboard.StackMemberState{Base: "feat-1", HeadSHA: "h1"}, st)
	assert.EqualValues(t, 1, s.requests.Load())
}

func TestReadStackMember_ReportsAMergedPullRequest(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("main")}
	s.pr["state"], s.pr["merged"] = "closed", true
	c := s.start(t)

	st, err := c.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.True(t, st.Merged)
	assert.False(t, st.Closed)
}

func TestReadStackMember_ReportsAPullRequestClosedWithoutMerging(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("main")}
	s.pr["state"] = "closed"
	c := s.start(t)

	st, err := c.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.True(t, st.Closed)
}

func TestReadStackMember_ReportsAConfirmedConflict(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("main")}
	s.pr["mergeable"], s.pr["mergeable_state"] = false, "dirty"
	c := s.start(t)

	st, err := c.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.True(t, st.Conflict)
}

func TestReadStackMember_DoesNotCallAnUnknownMergeableAConflict(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("main")}
	s.pr["mergeable"], s.pr["mergeable_state"] = nil, "unknown"
	c := s.start(t)

	st, err := c.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.False(t, st.Conflict)
}

func TestReadStackMember_ReportsAutoMergeArmed(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("main")}
	s.pr["auto_merge"] = map[string]any{"merge_method": "squash"}
	c := s.start(t)

	st, err := c.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.True(t, st.AutoMergeArmed)
}

func TestReadStackMemberChecks_PassingRunsAgainstTheCurrentBaseAreSuccess(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("main"), runs: []map[string]any{runAgainst("success", 5, "main")}}
	c := s.start(t)

	ci, err := c.ReadStackMemberChecks(t.Context(), "o", "r", 5, dashboard.StackMemberState{Base: "main", HeadSHA: "h1"})

	require.NoError(t, err)
	assert.Equal(t, dashboard.CISuccess, ci)
}

// A retarget starts the checks again. Until they have, the runs listed are
// those against the old base, and a green one says nothing about the new.
func TestReadStackMemberChecks_PassingRunsAgainstTheOldBaseArePending(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("main"), runs: []map[string]any{runAgainst("success", 5, "feat-1")}}
	c := s.start(t)

	ci, err := c.ReadStackMemberChecks(t.Context(), "o", "r", 5, dashboard.StackMemberState{Base: "main", HeadSHA: "h1"})

	require.NoError(t, err)
	assert.Equal(t, dashboard.CIPending, ci)
}

func TestReadStackMemberChecks_AFailingRunAgainstTheOldBaseIsPendingToo(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("main"), runs: []map[string]any{runAgainst("failure", 5, "feat-1")}}
	c := s.start(t)

	ci, err := c.ReadStackMemberChecks(t.Context(), "o", "r", 5, dashboard.StackMemberState{Base: "main", HeadSHA: "h1"})

	require.NoError(t, err)
	assert.Equal(t, dashboard.CIPending, ci)
}

func TestReadStackMemberChecks_ARunOfAnotherPullRequestIsNotStale(t *testing.T) {
	t.Parallel()
	s := &stackMemberServer{pr: openPR("main"), runs: []map[string]any{runAgainst("success", 9, "elsewhere")}}
	c := s.start(t)

	ci, err := c.ReadStackMemberChecks(t.Context(), "o", "r", 5, dashboard.StackMemberState{Base: "main", HeadSHA: "h1"})

	require.NoError(t, err)
	assert.Equal(t, dashboard.CISuccess, ci)
}
