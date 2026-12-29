package forgejo_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// The number is the milestone's id on Forgejo, as ListMilestones reports it.
// Nothing but the state may carry a value, or the edit would overwrite it.
func TestSetMilestoneState_EditsOnlyTheState(t *testing.T) {
	t.Parallel()

	for _, state := range []dashboard.MilestoneState{dashboard.MilestoneClosed, dashboard.MilestoneOpen} {
		t.Run(string(state), func(t *testing.T) {
			t.Parallel()

			var body map[string]any
			mux := http.NewServeMux()
			mux.HandleFunc("/api/v1/repos/alrayyes/a/milestones/31", func(w http.ResponseWriter, r *http.Request) {
				assert.Equal(t, http.MethodPatch, r.Method)
				assert.NoError(t, json.NewDecoder(r.Body).Decode(&body))
				writeJSON(t, w, map[string]any{"id": 31, "state": string(state)})
			})
			srv := httptest.NewServer(mux)
			defer srv.Close()

			err := forgejo.NewClient(srv.URL, "test-token").SetMilestoneState(t.Context(), "alrayyes", "a", 31, state)

			require.NoError(t, err)
			assert.Equal(t, map[string]any{"title": "", "description": nil, "state": string(state), "due_on": nil}, body)
		})
	}
}

func TestSetMilestoneState_TokenWithoutWriteScope_ClassifiesAsUnauthorized(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/alrayyes/a/milestones/31", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	err := forgejo.NewClient(srv.URL, "test-token").SetMilestoneState(t.Context(), "alrayyes", "a", 31, dashboard.MilestoneClosed)

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorUnauthorized, clientErr.Kind)
	assert.Contains(t, clientErr.PermissionMessage, "Changing a milestone")
	assert.Contains(t, clientErr.PermissionMessage, "write:issue")
}
