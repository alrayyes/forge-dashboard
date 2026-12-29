package github_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// timelineServer answers the timeline query with one event, or none.
func timelineServer(t *testing.T, event map[string]any) *httptest.Server {
	t.Helper()

	nodes := []any{}
	if event != nil {
		nodes = append(nodes, event)
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		assert.NoError(t, err)
		assert.Contains(t, string(body), "REMOVED_FROM_MERGE_QUEUE_EVENT")
		w.Header().Set("Content-Type", "application/json")
		assert.NoError(t, json.NewEncoder(w).Encode(map[string]any{"data": map[string]any{
			"repository": map[string]any{"pullRequest": map[string]any{
				"timelineItems": map[string]any{"nodes": nodes},
			}},
		}}))
	}))
	t.Cleanup(server.Close)

	return server
}

func removal(reason any) map[string]any {
	return map[string]any{"__typename": "RemovedFromMergeQueueEvent", "reason": reason, "actor": map[string]any{"login": "octocat"}}
}

func TestReadQueueExit(t *testing.T) {
	t.Parallel()

	// The timeline's reason is a free string, so it is read loosely.
	for name, tc := range map[string]struct {
		event map[string]any
		want  dashboard.MergeQueueReason
		found bool
	}{
		"a webhook value":       {removal("CI_FAILURE"), dashboard.MergeQueueChecksFailed, true},
		"in another spelling":   {removal("merge conflict"), dashboard.MergeQueueConflict, true},
		"no reason":             {removal(nil), dashboard.MergeQueueNoReason, true},
		"one with no name here": {removal("the moon was full"), dashboard.MergeQueueOtherReason, true},
		"merged is not a drop":  {removal("merged"), "", false},
		"a queue's failed run":  {removal("failed_checks"), dashboard.MergeQueueChecksFailed, true},
		"removed by hand":       {removal("manual"), dashboard.MergeQueueRemoved, true},
		"queued again since":    {map[string]any{"__typename": "AddedToMergeQueueEvent"}, "", false},
		"never left a queue":    {nil, "", false},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			client := github.NewClient("test-token", timelineServer(t, tc.event).URL)

			exit, found, err := client.ReadQueueExit(t.Context(), "o", "r", 7)

			require.NoError(t, err)
			require.Equal(t, tc.found, found)
			if found {
				assert.Equal(t, dashboard.QueueExit{Number: 7, Reason: tc.want, By: "octocat"}, exit)
			}
		})
	}
}
