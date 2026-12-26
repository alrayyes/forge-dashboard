package api_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The queue tools run the handlers of POST /api/v1/queued-actions and DELETE
// /api/v1/queued-actions/{id}; queued_actions_test.go holds the behaviour.

func queueArgs(action string) map[string]any {
	return map[string]any{"action": action, "forge": "github", "fullName": "alrayyes/a", "number": 5}
}

func TestMCP_QueueAction_StoresItAndCancelQueuedActionRemovesIt(t *testing.T) {
	t.Parallel()

	srv, _, cookie := queueBoard(t, true, time.Now().Add(time.Hour))
	session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie))

	queued := callTool(t, session, "queue_action", queueArgs("update_branch"))

	require.False(t, queued.IsError, "%v", queued.Content)
	var item struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	}
	require.NoError(t, json.Unmarshal([]byte(toolText(t, queued)), &item))
	assert.Equal(t, "queued", item.Status)
	assert.Len(t, listQueued(t, srv, cookie), 1)

	cancelled := callTool(t, session, "cancel_queued_action", map[string]any{"id": item.ID})

	require.False(t, cancelled.IsError, "%v", cancelled.Content)
	assert.Empty(t, listQueued(t, srv, cookie))
	assertDestructive(t, session, map[string]bool{"queue_action": false, "cancel_queued_action": true})
}

func TestMCP_QueueTools_RefuseAsTheEndpointDoes(t *testing.T) {
	t.Parallel()

	for _, tc := range []struct {
		name, tool, want string
		args             map[string]any
	}{
		{"the forge isn't limited", "queue_action", "not_rate_limited: ", queueArgs("update_branch")},
		{"merge can't be queued", "queue_action", "merge and close can't be queued", queueArgs("merge")},
		{"no such item", "cancel_queued_action", "no such queued action", map[string]any{"id": "nope"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			srv, _, cookie := queueBoard(t, false, time.Time{})
			session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie))

			result := callTool(t, session, tc.tool, tc.args)

			require.True(t, result.IsError)
			assert.Contains(t, toolText(t, result), tc.want)
			assert.Empty(t, listQueued(t, srv, cookie))
		})
	}
}
