//go:build integration

package integration

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Closing and reopening must leave the title, description and due date alone:
// the SDK sends the other fields empty, which only a real Forgejo can show is
// read as "leave it".
func TestForgejoClient_MilestoneState_AgainstARealInstance(t *testing.T) {
	ctx := t.Context()

	baseURL, container := startForgejo(t)
	token := createAdminToken(t, container)
	fixture := &forgejoFixture{baseURL: baseURL, token: token}
	fixture.createRepo(t, "widgets")
	made := fixture.request(t, http.MethodPost, "/repos/testadmin/widgets/milestones", map[string]any{
		"title": "v1", "description": "The first.", "due_on": "2027-03-04T12:00:00Z",
	})
	id, ok := made["id"].(float64)
	require.True(t, ok, "expected a milestone id: %+v", made)
	client := forgejo.NewClient(baseURL, token)

	for _, state := range []dashboard.MilestoneState{dashboard.MilestoneClosed, dashboard.MilestoneOpen} {
		require.NoError(t, client.SetMilestoneState(ctx, "testadmin", "widgets", int(id), state))

		got := fixture.request(t, http.MethodGet, fmt.Sprintf("/repos/testadmin/widgets/milestones/%d", int(id)), nil)
		assert.Equal(t, string(state), got["state"])
		assert.Equal(t, "v1", got["title"])
		assert.Equal(t, "The first.", got["description"])
		assert.Equal(t, made["due_on"], got["due_on"])
	}
}
