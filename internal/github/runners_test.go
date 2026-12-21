package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func runnerClient(t *testing.T, handler http.HandlerFunc) *github.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/repos/alrayyes/a/actions/runners", handler)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
}

func TestReadRunners_NamesEachRunnerWhetherItIsOnlineAndEphemeral(t *testing.T) {
	t.Parallel()

	client := runnerClient(t, func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]any{"total_count": 3, "runners": []map[string]any{
			{"id": 1, "name": "demo-runner-1", "status": "offline", "busy": false},
			{"id": 2, "name": "up", "status": "online", "busy": true},
			{"id": 3, "name": "once", "status": "offline", "ephemeral": true},
		}})
	})

	got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.Runner{
		{ID: "1", Name: "demo-runner-1"},
		{ID: "2", Name: "up", Online: true},
		{ID: "3", Name: "once", Ephemeral: true},
	}, got)
}

func TestReadRunners_FollowsEveryPage(t *testing.T) {
	t.Parallel()

	client := runnerClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") == "2" {
			writeJSON(t, w, map[string]any{"total_count": 2, "runners": []map[string]any{{"id": 2, "name": "b", "status": "online"}}})

			return
		}
		w.Header().Set("Link", `<http://`+r.Host+`/repos/alrayyes/a/actions/runners?page=2>; rel="next"`)
		writeJSON(t, w, map[string]any{"total_count": 2, "runners": []map[string]any{{"id": 1, "name": "a", "status": "online"}}})
	})

	got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Len(t, got, 2)
}

func TestReadRunners_WhereTheAccountMayNotListThemTheForgeRefuses(t *testing.T) {
	t.Parallel()

	for name, status := range map[string]int{
		"not an admin of the repository": http.StatusForbidden,
		"no credential":                  http.StatusUnauthorized,
		"not available":                  http.StatusNotFound,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			client := runnerClient(t, func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(status)
				writeJSON(t, w, map[string]any{"message": "no"})
			})

			got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

			require.ErrorIs(t, err, dashboard.ErrRunnersRefused)
			assert.Empty(t, got)
		})
	}
}

func TestReadRunners_AFailedReadIsAnErrorThatSaysNothingOfTheReply(t *testing.T) {
	t.Parallel()

	client := runnerClient(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) })

	_, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.Error(t, err)
	assert.NotContains(t, err.Error(), "502")
}
