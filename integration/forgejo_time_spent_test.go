//go:build integration

package integration

import (
	"net/http"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The read of the tracked times is made only where the timeline shows time
// logged, so this pins the event names a real Forgejo writes there (#8766).
func TestForgejoClient_TimeSpent_AgainstARealInstance(t *testing.T) {
	baseURL, container := startForgejo(t)
	token := createAdminToken(t, container)
	fixture := &forgejoFixture{baseURL: baseURL, token: token}
	client := forgejo.NewClient(baseURL, token)

	fixture.createRepo(t, "clocks")
	fixture.createIssue(t, "testadmin", "clocks", "Timed")

	spent := func() int64 {
		t.Helper()
		details, err := client.GetIssueDetails(t.Context(), "testadmin", "clocks", 1)
		require.NoError(t, err)

		return details.TimeSpentSeconds
	}
	assert.Zero(t, spent(), "nothing logged yet")

	fixture.request(t, http.MethodPost, "/repos/testadmin/clocks/issues/1/times", map[string]any{"time": 3600})
	assert.EqualValues(t, 3600, spent(), "time added by hand")

	fixture.request(t, http.MethodPost, "/repos/testadmin/clocks/issues/1/times", map[string]any{"time": 60})
	assert.EqualValues(t, 3660, spent(), "entries are added up")

	fixture.request(t, http.MethodPatch, "/repos/testadmin/clocks", map[string]any{
		"has_issues": true, "internal_tracker": map[string]any{"enable_time_tracker": false},
	})
	assert.Zero(t, spent(), "time tracking off")
}
