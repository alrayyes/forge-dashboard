package dashboard_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

// unreadInstallationSource lists its repositories, except while one installation fails a
// read: then it answers for o/other only and names the failure.
type unreadInstallationSource struct {
	accessSource
	failing bool
	repos   []string
}

func (s *unreadInstallationSource) Fetch(context.Context) dashboard.Result {
	res := dashboard.Result{Health: dashboard.ForgeHealth{Forge: s.forge, Reachable: true}}
	names := s.repos
	if s.failing {
		res.Health.FailedInstallations = []dashboard.FailedInstallation{{InstallationID: 1}}
		names = []string{"o/other"}
	}
	for _, name := range names {
		res.Repos = append(res.Repos, dashboard.Repo{
			Forge: s.forge, FullName: name, URL: "https://git.example/" + name, Visibility: dashboard.VisibilityPrivate,
		})
	}

	return res
}

func (s *unreadInstallationSource) ReadRepoAccess(_ context.Context, _, name string) (dashboard.RepoAccess, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if name != "r" {
		return dashboard.RepoAccess{}, dashboard.ErrAccessUnavailable
	}

	return s.read, nil
}

func unreadInstallationBoard(t *testing.T, src *unreadInstallationSource, clock *time.Time) (*dashboard.Aggregator, *settings.Store) {
	t.Helper()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	cipher, err := settings.NewCipher("MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=")
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	agg := dashboard.NewAggregator([]dashboard.Source{src},
		dashboard.WithAccessWatch(store), dashboard.WithAccessChangePruner(store),
		dashboard.WithClock(func() time.Time { return *clock }))

	return agg, store
}

func storedRepos(t *testing.T, store *settings.Store) []string {
	t.Helper()
	changes, err := store.AccessChanges(t.Context())
	require.NoError(t, err)
	var out []string
	for _, c := range changes {
		out = append(out, c.Repo)
	}

	return out
}

func TestAggregator_AFailedInstallationKeepsAccessBaselinesSoAChangeMadeMeanwhileShows(t *testing.T) {
	t.Parallel()
	src := &unreadInstallationSource{forge: dashboard.ForgeForgejo, repos: []string{"o/r", "o/other"}}
	clock := accessNow
	agg, store := unreadInstallationBoard(t, src, &clock)
	laterRead(t, agg, &clock)

	src.failing = true
	src.read = dashboard.RepoAccess{Keys: []dashboard.AccessKey{{ID: "2", Title: "deploy"}}}
	laterRead(t, agg, &clock)
	src.failing = false
	laterRead(t, agg, &clock)

	assert.Equal(t, []string{"o/r"}, storedRepos(t, store))
}

func TestAggregator_AccessChangesOfAGoneRepositoryArePrunedOnlyOnceEveryInstallationIsRead(t *testing.T) {
	t.Parallel()
	src := &unreadInstallationSource{forge: dashboard.ForgeGitHub, repos: []string{"o/other"}, failing: true}
	clock := accessNow
	agg, store := unreadInstallationBoard(t, src, &clock)
	require.NoError(t, store.RecordAccessChange(t.Context(), dashboard.AccessChange{
		ID: "a", Forge: dashboard.ForgeGitHub, Repo: "o/r", Kind: dashboard.AccessDeployKey, At: clock,
	}))

	laterRead(t, agg, &clock)
	assert.Equal(t, []string{"o/r"}, storedRepos(t, store), "kept while an installation is unread")

	src.failing = false
	laterRead(t, agg, &clock)
	assert.Empty(t, storedRepos(t, store), "pruned once every installation was read")
}
