package api_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A queued pull request hasn't merged: its branch stays, since deleting it
// would take it out of the queue.
func TestPullRequestMerge_Queued_Answers202AndKeepsTheBranch(t *testing.T) {
	t.Parallel()

	for _, deleteBranch := range []bool{false, true} {
		source := &fakeBranchDeleterSource{forge: dashboard.ForgeGitHub, mergeErr: dashboard.ErrMergeQueued}
		srvURL, sessionCookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

		resp := postMergeDeletingBranch(t, srvURL, sessionCookie, "github", 42, deleteBranch)
		defer func() { _ = resp.Body.Close() }()

		require.Equal(t, http.StatusAccepted, resp.StatusCode)
		var body map[string]any
		require.NoError(t, readJSON(resp, &body))
		assert.Equal(t, map[string]any{"queued": true}, body)
		assert.Equal(t, 0, source.deleteCalls)
	}
}

func TestPullRequestMerge_EnqueueRefused_SaysGitHubsReason(t *testing.T) {
	t.Parallel()

	source := &fakePullRequestMergerSource{
		forge:    dashboard.ForgeGitHub,
		mergeErr: fmt.Errorf("%w: %w", dashboard.ErrEnqueueRefused, mergeRefusal(dashboard.ForgeErrorKind(""), "github: graphql: Pull request is already in the queue")),
		state:    dashboard.PullRequestState{Blocked: true},
	}
	srvURL, sessionCookie := newTestServerWithForgeSource(t, dashboard.ForgeGitHub, source)

	resp := postMergePullRequest(t, srvURL, sessionCookie, "github", "alrayyes/tempus-fugit", 42)
	defer func() { _ = resp.Body.Close() }()

	var body map[string]any
	require.NoError(t, readJSON(resp, &body))
	assert.Contains(t, fmt.Sprint(body), "Pull request is already in the queue")
}
