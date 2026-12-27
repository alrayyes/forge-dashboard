package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func fetchQueuedRow(t *testing.T, pr map[string]any) (dashboard.PullRequest, *mergeRepo) {
	t.Helper()

	forge := &mergeRepo{settings: allMergeSettings(), pr: pr}
	result := github.NewClient("test-token", forge.server(t).URL).Fetch(t.Context())
	require.Len(t, result.PullRequests, 1)

	return result.PullRequests[0], forge
}

func TestFetch_MapsThePlaceInTheMergeQueue(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name  string
		entry any
		want  *dashboard.MergeQueuePlace
	}{
		{"not queued", nil, nil},
		{
			"queued",
			map[string]any{"position": 3, "state": "AWAITING_CHECKS"},
			&dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: 3},
		},
		{
			"an entry GitHub says it cannot merge",
			map[string]any{"position": 1, "state": "UNMERGEABLE"},
			&dashboard.MergeQueuePlace{State: dashboard.MergeQueueQueued, Position: 1, Unmergeable: true},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			pr, forge := fetchQueuedRow(t, map[string]any{"isMergeQueueEnabled": true, "mergeQueueEntry": tc.entry})

			assert.Equal(t, tc.want, pr.MergeQueuePlace)
			// It comes with the query the row is read by anyway.
			assert.Contains(t, forge.queries[0], "mergeQueueEntry { position state }")
		})
	}
}
