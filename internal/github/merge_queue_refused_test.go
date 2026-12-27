package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// refusedAt is GitHub's answer to a field the caller may not read: the data
// with that field null, and an error whose path leads to it.
func refusedAt(path ...any) map[string]any {
	return map[string]any{"type": "FORBIDDEN", "message": "Resource not accessible by integration", "path": path}
}

// A missing permission on the queue entry costs the queue chip, not the read.
func TestFetch_ARefusedQueueEntryStillReadsThePullRequest(t *testing.T) {
	t.Parallel()

	forge := &mergeRepo{
		settings: allMergeSettings(),
		pr:       map[string]any{"isMergeQueueEnabled": true, "mergeQueueEntry": nil},
		errors: []map[string]any{
			refusedAt("viewer", "repositories", "nodes", 0, "pullRequests", "nodes", 0, "mergeQueueEntry"),
		},
	}

	result := github.NewClient("test-token", forge.server(t).URL).Fetch(t.Context())

	require.True(t, result.Health.Reachable, result.Health.Error)
	require.Len(t, result.PullRequests, 1)
	assert.Nil(t, result.PullRequests[0].MergeQueuePlace)
}

// An App installation reads repositories in aliased batches, where an error
// under an alias otherwise fails that whole repository.
func TestFetch_AnAppRefusedTheQueueEntryKeepsTheRepository(t *testing.T) {
	t.Parallel()

	s := newAppIncrementalServer(t, "a")
	s.queueRefused = true

	result := s.client().Fetch(t.Context())

	require.True(t, result.Health.Reachable, result.Health.Error)
	require.Len(t, result.PullRequests, 1)
	assert.Nil(t, result.PullRequests[0].MergeQueuePlace)
	require.Len(t, result.Repos, 1)
	assert.Empty(t, result.FailedRepos)
}

// Only the queue entry may be refused quietly.
func TestFetch_ARefusalOfAnotherFieldStillFails(t *testing.T) {
	t.Parallel()

	forge := &mergeRepo{
		settings: allMergeSettings(),
		errors: []map[string]any{
			refusedAt("viewer", "repositories", "nodes", 0, "pullRequests", "nodes", 0, "title"),
		},
	}

	result := github.NewClient("test-token", forge.server(t).URL).Fetch(t.Context())

	require.False(t, result.Health.Reachable)
}
