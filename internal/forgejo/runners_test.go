package forgejo_test

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func runnersServer(t *testing.T, handler http.HandlerFunc) *forgejo.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/version", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]string{"version": "15.0.0"})
	})
	mux.HandleFunc("/api/v1/repos/alrayyes/a/actions/runners", handler)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token")
}

func TestReadRunners_NamesEachRunnerWhetherItIsOnlineAndEphemeral(t *testing.T) {
	t.Parallel()

	client := runnersServer(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("page") > "1" {
			writeJSON(t, w, map[string]any{"runners": []map[string]any{}, "total_count": 3})

			return
		}
		writeJSON(t, w, map[string]any{"total_count": 3, "runners": []map[string]any{
			{"id": 1, "name": "demo-runner-1", "status": "offline"},
			{"id": 2, "name": "up", "status": "online"},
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

func TestReadRunners_WhereTheAccountMayNotListThemTheForgeRefuses(t *testing.T) {
	t.Parallel()

	for name, status := range map[string]int{
		"not the owner": http.StatusForbidden,
		"no credential": http.StatusUnauthorized,
		"not available": http.StatusNotFound,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			client := runnersServer(t, func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(status)
				writeJSON(t, w, map[string]any{"message": "no"})
			})

			got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

			require.ErrorIs(t, err, dashboard.ErrRunnersRefused)
			assert.Empty(t, got)
		})
	}
}

func TestReadRunners_AFailedReadIsAnError(t *testing.T) {
	t.Parallel()

	client := runnersServer(t, func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) })

	_, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.Error(t, err)
}

func TestReadRunners_StopsAtTenPagesWhateverTheForgeSays(t *testing.T) {
	t.Parallel()

	var asked atomic.Int32
	client := runnersServer(t, func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		w.Header().Set("Link", fmt.Sprintf("<http://%s%s?page=%d>; rel=\"next\"", r.Host, r.URL.Path, page+2))
		writeJSON(t, w, map[string]any{"total_count": 999, "runners": []map[string]any{{"id": page + 1, "name": "r", "status": "online"}}})
	})

	_, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, int32(10), asked.Load())
}
