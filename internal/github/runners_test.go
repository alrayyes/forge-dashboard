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

// runnerRoutes serves each path with its handler. A path nobody registered is a
// 404, as the forge answers it.
func runnerRoutes(t *testing.T, routes map[string]http.HandlerFunc) *github.Client {
	t.Helper()
	mux := http.NewServeMux()
	for path, h := range routes {
		mux.HandleFunc(path, h)
	}
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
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
		"/users/alrayyes":                   respond(t, map[string]any{"login": "alrayyes", "type": "Organization"}),
		"/orgs/alrayyes/actions/runners": respond(t, map[string]any{"total_count": 2, "runners": []map[string]any{
			{"id": 8, "name": "org-down", "status": "offline"},
			{"id": 9, "name": "org-up", "status": "online"},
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
		"/users/alrayyes":                   respond(t, map[string]any{"login": "alrayyes", "type": "User"}),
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
		"/users/alrayyes": func(http.ResponseWriter, *http.Request) {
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
		"token may not": http.StatusForbidden,
		"no credential": http.StatusUnauthorized,
		"not available": http.StatusNotFound,
		"forge is down": http.StatusBadGateway,
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			client := runnerRoutes(t, map[string]http.HandlerFunc{
				"/repos/alrayyes/a/actions/runners": offlineOnly(t),
				"/users/alrayyes":                   respond(t, map[string]any{"login": "alrayyes", "type": "Organization"}),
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
		"/users/alrayyes":                   func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadGateway) },
	})

	got, err := client.ReadRunners(t.Context(), "alrayyes", "a")

	require.ErrorIs(t, err, dashboard.ErrOrgRunnersUnknown)
	assert.Len(t, got, 1)
}
