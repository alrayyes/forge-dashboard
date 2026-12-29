package github_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Only the state goes to GitHub, so the title, description and due date stay.
func TestSetMilestoneState_EditsOnlyTheState(t *testing.T) {
	t.Parallel()

	for _, state := range []dashboard.MilestoneState{dashboard.MilestoneClosed, dashboard.MilestoneOpen} {
		t.Run(string(state), func(t *testing.T) {
			t.Parallel()

			var body map[string]any
			mux := http.NewServeMux()
			mux.HandleFunc("/repos/alrayyes/a/milestones/4", func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, http.MethodPatch, r.Method)
				assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))
				writeJSON(t, w, map[string]any{"number": 4, "state": string(state)})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			err := github.NewClient("test-token", srv.URL).SetMilestoneState(t.Context(), "alrayyes", "a", 4, state)

			require.NoError(t, err)
			assert.Equal(t, map[string]any{"state": string(state)}, body)
		})
	}
}

func TestSetMilestoneState_APermissionRefusalNamesWhatIsMissing(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/milestones/4", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]any{"message": "Resource not accessible by integration"})
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := github.NewClient("test-token", srv.URL).SetMilestoneState(t.Context(), "alrayyes", "a", 4, dashboard.MilestoneClosed)

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorUnauthorized, clientErr.Kind)
	assert.Contains(t, clientErr.PermissionMessage, "Changing a milestone")
	assert.Contains(t, clientErr.PermissionMessage, "Issues")
}
