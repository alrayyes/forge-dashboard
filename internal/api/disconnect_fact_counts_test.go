package api_test

import (
	"net/http"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type labelledBoard struct{ boardWithChecks }

func (*labelledBoard) CredentialLabel() string { return "token:a" }

// A read still running when a forge is disconnected must not save its count
// again between the removal and the new sources.
func TestConnectionsDelete_GitHubWithAnInstallation_KeepsItsCounts(t *testing.T) {
	t.Parallel()

	var store *settingspkg.Store
	var service *dashboard.Service
	srv, _, _, _, _ := newTestServerWithDatabase(t, func(settingspkg.Credentials) []dashboard.Source {
		return []dashboard.Source{&labelledBoard{boardWithChecks{fakeCheckerSource{forge: dashboard.ForgeGitHub}}}}
	}, false, 0, func(d *api.Deps) {
		service, store = d.Service, d.SettingsStore
		service.SetFactCountStore(store)
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	require.NoError(t, store.SaveInstallation(t.Context(), settingspkg.Installation{ID: 100}))
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://pasted.test"}`, cookie)
	require.Equal(t, http.StatusOK, status)
	require.Eventually(t, func() bool { return len(service.Get().PullRequests) == 1 }, pollBudget, 5*time.Millisecond)
	service.RecordCheckFacts([]dashboard.CheckFact{{
		Forge: dashboard.ForgeGitHub, Repo: "alrayyes/tempus-fugit", Commit: headSHA, Source: "workflow",
		Name: "build", RunID: 1, Status: dashboard.CheckStatusInProgress,
	}})
	service.CompareChecks(dashboard.ForgeGitHub, "alrayyes/tempus-fugit", 42,
		[]dashboard.Check{{Name: "build", RunID: 1, Status: dashboard.CheckStatusInProgress}}, time.Now().Add(time.Second))

	require.Equal(t, http.StatusNoContent, deleteConnection(t, srv, cookie, "github"))

	saved, err := store.LoadFactCounts(t.Context(), dashboard.ForgeGitHub, "token:a")
	require.NoError(t, err)
	assert.Len(t, saved, 1)
}

func TestConnectionsDelete_AComparisonBeforeTheRebuild_SavesNothing(t *testing.T) {
	t.Parallel()

	source := &labelledBoard{boardWithChecks{fakeCheckerSource{forge: dashboard.ForgeGitHub}}}
	compare := func(s *dashboard.Service, run int64) {
		s.RecordCheckFacts([]dashboard.CheckFact{{
			Forge: dashboard.ForgeGitHub, Repo: "alrayyes/tempus-fugit", Commit: headSHA, Source: "workflow",
			Name: "build", RunID: run, Status: dashboard.CheckStatusInProgress,
		}})
		s.CompareChecks(dashboard.ForgeGitHub, "alrayyes/tempus-fugit", 42,
			[]dashboard.Check{{Name: "build", RunID: run, Status: dashboard.CheckStatusInProgress}}, time.Now().Add(time.Second))
	}
	var service *dashboard.Service
	var store *settingspkg.Store
	srv, _, _, _, _ := newTestServerWithDatabase(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL == "" {
			compare(service, 2)

			return nil
		}

		return []dashboard.Source{source}
	}, false, 0, func(d *api.Deps) {
		service, store = d.Service, d.SettingsStore
		service.SetFactCountStore(store)
	})
	cookie, _, _ := registerViaRealCeremony(t, srv)
	status, _ := putSettings(t, srv.URL, `{"forgejoUrl":"https://pasted.test"}`, cookie)
	require.Equal(t, http.StatusOK, status)
	require.Eventually(t, func() bool { return len(service.Get().PullRequests) == 1 }, pollBudget, 5*time.Millisecond)
	compare(service, 1)
	saved, err := store.LoadFactCounts(t.Context(), dashboard.ForgeGitHub, "token:a")
	require.NoError(t, err)
	require.Len(t, saved, 1)

	require.Equal(t, http.StatusNoContent, deleteConnection(t, srv, cookie, "github"))

	saved, err = store.LoadFactCounts(t.Context(), dashboard.ForgeGitHub, "token:a")
	require.NoError(t, err)
	assert.Empty(t, saved)
}
