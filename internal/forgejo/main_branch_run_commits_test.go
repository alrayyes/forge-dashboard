package forgejo_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A push to the default branch is checked against the commits the runs list
// names, which costs no request of its own (#8560).
func TestReadMainBranch_RunCommits(t *testing.T) {
	repo := dashboard.RepoRef{FullName: "alrayyes/a", Owner: "alrayyes", Name: "a", DefaultBranch: "main"}
	pullRequestRun := actionRun(4, "#7", "ddd", "success", "2026-01-01T03:00:00Z", "2026-01-01T03:01:00Z")
	pullRequestRun["event"] = "pull_request"
	server := &mainBranchServer{runs: []map[string]any{
		pullRequestRun,
		actionRun(3, "main", "ccc", "success", "2026-01-01T02:00:00Z", "2026-01-01T02:01:00Z"),
		actionRun(2, "other", "bbb", "success", "2026-01-01T01:00:00Z", "2026-01-01T01:01:00Z"),
		actionRun(1, "main", "aaa", "success", "2026-01-01T00:00:00Z", "2026-01-01T00:01:00Z"),
	}}
	client := server.start(t)

	row, err := client.ReadMainBranch(t.Context(), repo)
	require.NoError(t, err)
	assert.Equal(t, []string{"ccc", "aaa"}, row.RunCommits, "the default branch's runs only")

	server.every = nil
	_, err = client.ReadMainBranch(t.Context(), repo)
	require.NoError(t, err)
	for _, path := range server.every {
		assert.NotContains(t, path, "/branches", "no read of the branch")
	}
}
