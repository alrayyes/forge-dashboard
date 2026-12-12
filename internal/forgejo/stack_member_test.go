package forgejo_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var (
	_ dashboard.StackMemberClient      = (*forgejo.Client)(nil)
	_ dashboard.StackMemberArmedReader = (*forgejo.Client)(nil)
)

func stackServer(t *testing.T, pr map[string]any, timeline []map[string]any) *forgejo.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/version", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"version": "11.0.0+gitea-1.22.0"})
	})
	mux.HandleFunc("/api/v1/repos/o/r/pulls/5", func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPatch {
			pr["base"] = map[string]any{"ref": "main"}
		}
		writeJSON(t, w, pr)
	})
	mux.HandleFunc("/api/v1/repos/o/r/issues/5/timeline", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") != "1" {
			writeJSON(t, w, []any{})

			return
		}
		writeJSON(t, w, timeline)
	})
	mux.HandleFunc("/api/v1/repos/o/r/commits/h1/status", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-Total-Count", "1")
		writeJSON(t, w, map[string]any{"state": "success", "total_count": 1, "statuses": []map[string]any{{"id": 1, "status": "success", "context": "ci"}}})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token", "")
}

func forgejoPR() map[string]any {
	return map[string]any{
		"number": 5, "state": "open", "merged": false, "mergeable": true,
		"base": map[string]any{"ref": "feat-1"}, "head": map[string]any{"sha": "h1"},
	}
}

func TestForgejoReadStackMember_ReportsBaseAndHead(t *testing.T) {
	t.Parallel()
	c := stackServer(t, forgejoPR(), nil)

	st, err := c.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.Equal(t, dashboard.StackMemberState{Base: "feat-1", HeadSHA: "h1"}, st)
}

func TestForgejoReadStackMember_ReportsMerged(t *testing.T) {
	t.Parallel()
	pr := forgejoPR()
	pr["state"], pr["merged"] = "closed", true
	c := stackServer(t, pr, nil)

	st, err := c.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.True(t, st.Merged)
}

func TestForgejoReadStackMember_DoesNotCallAFalseMergeableAConflict(t *testing.T) {
	t.Parallel()
	pr := forgejoPR()
	pr["mergeable"] = false
	c := stackServer(t, pr, nil)

	st, err := c.ReadStackMember(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.False(t, st.Conflict)
}

func TestForgejoReadStackMemberArmed_ReadsTheTimeline(t *testing.T) {
	t.Parallel()
	c := stackServer(t, forgejoPR(), []map[string]any{{"type": "pull_scheduled_merge", "user": map[string]any{"id": 3}}})

	armed, err := c.ReadStackMemberArmed(t.Context(), "o", "r", 5)

	require.NoError(t, err)
	assert.True(t, armed)
}

func TestForgejoReadStackMemberChecks_ReadsTheStatuses(t *testing.T) {
	t.Parallel()
	c := stackServer(t, forgejoPR(), nil)

	ci, err := c.ReadStackMemberChecks(t.Context(), "o", "r", 5, dashboard.StackMemberState{Base: "feat-1", HeadSHA: "h1"})

	require.NoError(t, err)
	assert.Equal(t, dashboard.CISuccess, ci)
}

// The forge may not rerun checks for a base change, so right after a retarget
// the statuses on the head are not taken as the new base's.
func TestForgejoReadStackMemberChecks_IsPendingRightAfterARetarget(t *testing.T) {
	t.Parallel()
	c := stackServer(t, forgejoPR(), nil)
	_, retargetErr := c.RetargetPullRequest(t.Context(), "o", "r", 5, "main")
	require.NoError(t, retargetErr)

	ci, err := c.ReadStackMemberChecks(t.Context(), "o", "r", 5, dashboard.StackMemberState{Base: "main", HeadSHA: "h1"})

	require.NoError(t, err)
	assert.Equal(t, dashboard.CIPending, ci)
}

// The forge may have moved the child itself, which restarts its checks as
// surely as the app's own edit would. Seeing that is the same as doing it.
func TestForgejoReadStackMemberChecks_IsPendingRightAfterTheForgeRetargetedItself(t *testing.T) {
	t.Parallel()
	pr := forgejoPR()
	pr["base"] = map[string]any{"ref": "main"}
	c := stackServer(t, pr, nil)
	_, retargetErr := c.RetargetPullRequest(t.Context(), "o", "r", 5, "main")
	require.NoError(t, retargetErr)

	ci, err := c.ReadStackMemberChecks(t.Context(), "o", "r", 5, dashboard.StackMemberState{Base: "main", HeadSHA: "h1"})

	require.NoError(t, err)
	assert.Equal(t, dashboard.CIPending, ci)
}
