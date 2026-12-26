package github_test

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A repo a restart skips is not read again, so what its saved stamp says about
// the queue is all the new client has.
func TestMergePullRequest_QueueKnownBeforeARestart_Enqueues(t *testing.T) {
	t.Parallel()
	forge := &queueForge{queue: true, mergeStatus: http.StatusMethodNotAllowed, mergeMessage: "Not Allowed"}
	stamps := stampsOf(forge.client(t).Fetch(t.Context()))
	require.NotEmpty(t, stamps)
	after := forge.client(t)
	after.RestoreStamps(stamps)
	forge.requests = nil

	err := after.MergePullRequest(t.Context(), "alrayyes", "a", 5, seenHead)

	require.ErrorIs(t, err, dashboard.ErrMergeQueued)
	assert.NotContains(t, forge.requests, "PUT /repos/alrayyes/a/pulls/5/merge")
}
