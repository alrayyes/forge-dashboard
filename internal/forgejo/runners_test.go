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

// runnerRoutes serves each path under /api/v1 with its handler. A path nobody
// registered is a 404, as the forge answers it.
func runnerRoutes(t *testing.T, routes map[string]http.HandlerFunc) *forgejo.Client {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/version", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(t, w, map[string]string{"version": "15.0.0"})
	})
	for path, h := range routes {
		mux.HandleFunc("/api/v1"+path, h)
	}
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token")
}

func respond(t *testing.T, body any) http.HandlerFunc {
	t.Helper()

	return func(w http.ResponseWriter, _ *http.Request) { writeJSON(t, w, body) }
}

func offlineOnly(t *testing.T) http.HandlerFunc {
	t.Helper()

	return respond(t, map[string]any{"total_count": 1, "runners": []map[string]any{{"id": 1, "name": "demo-runner-1", "status": "offline"}}})
}

func TestReadRunners_AnOnlineRunnerOfTheOrganizationCountsWhenTheRepositorysAreOffline(t *testing.T) {
	t.Parallel()

	client := runnerRoutes(t, map[string]http.HandlerFunc{
		"/repos/alrayyes/a/actions/runners": offlineOnly(t),
		"/orgs/alrayyes":                    respond(t, map[string]any{"id": 5, "username": "alrayyes"}),
		"/orgs/alrayyes/actions/runners": respond(t, map[string]any{"total_count": 3, "runners": []map[string]any{
			{"id": 8, "name": "org-down", "status": "offline"},
			{"id": 9, "name": "org-up", "status": "online"},
			{"id": 10, "name": "org-off", "status": "online", "disabled": true},
		}}),
	})

	got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.Runner{
		{ID: "1", Name: "demo-runner-1"},
		{ID: "9", Name: "org-up", Online: true},
	}, got, "an offline organization runner may belong to another repository, so it is not named")
}

func TestReadRunners_ARepositoryOfAPersonLooksNoFurtherThanItsOwnRunners(t *testing.T) {
	t.Parallel()

	client := runnerRoutes(t, map[string]http.HandlerFunc{
		"/repos/alrayyes/a/actions/runners": offlineOnly(t),
		"/orgs/alrayyes/actions/runners": func(http.ResponseWriter, *http.Request) {
			t.Error("a person has no organization runners to list")
		},
	})

	got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.Runner{{ID: "1", Name: "demo-runner-1"}}, got)
}

func TestReadRunners_ARunnerOnlineInTheRepositoryNeedsNoLookAtTheOrganization(t *testing.T) {
	t.Parallel()

	client := runnerRoutes(t, map[string]http.HandlerFunc{
		"/repos/alrayyes/a/actions/runners": respond(t, map[string]any{"total_count": 1, "runners": []map[string]any{{"id": 2, "name": "up", "status": "online"}}}),
		"/orgs/alrayyes": func(http.ResponseWriter, *http.Request) {
			t.Error("nothing is asked about the owner when a runner is already online")
		},
	})

	got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.NoError(t, err)
	assert.Equal(t, []dashboard.Runner{{ID: "2", Name: "up", Online: true}}, got)
}

func TestReadRunners_WhereTheOrganizationsRunnersCannotBeListedItSaysSoWithWhatItHas(t *testing.T) {
	t.Parallel()

	for name, status := range map[string]int{
		"not a member":  http.StatusForbidden,
		"no credential": http.StatusUnauthorized,
		"not available": http.StatusNotFound,
		"forge is down": http.StatusBadGateway,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			client := runnerRoutes(t, map[string]http.HandlerFunc{
				"/repos/alrayyes/a/actions/runners": offlineOnly(t),
				"/orgs/alrayyes":                    respond(t, map[string]any{"id": 5, "username": "alrayyes"}),
				"/orgs/alrayyes/actions/runners":    func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(status) },
			})

			got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

			require.ErrorIs(t, err, dashboard.ErrOrgRunnersUnknown)
			assert.Equal(t, []dashboard.Runner{{ID: "1", Name: "demo-runner-1"}}, got)
		})
	}
}

func TestReadRunners_AnOwnerThatCannotBeLookedUpIsNotGuessedAt(t *testing.T) {
	t.Parallel()

	client := runnerRoutes(t, map[string]http.HandlerFunc{
		"/repos/alrayyes/a/actions/runners": offlineOnly(t),
		"/orgs/alrayyes":                    func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) },
	})

	got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.ErrorIs(t, err, dashboard.ErrOrgRunnersUnknown)
	assert.Len(t, got, 1)
}
