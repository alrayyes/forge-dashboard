package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func pageAutoUpdate(t *testing.T, s *settings.Store) dashboard.PageAutoUpdate {
	t.Helper()
	got, err := s.PageAutoUpdate(t.Context())
	require.NoError(t, err)

	return got
}

func TestStore_PageAutoUpdate_BothStartOff(t *testing.T) {
	t.Parallel()

	got := pageAutoUpdate(t, newTestStore(t))

	assert.False(t, got.On())
}

func TestStore_PageAutoUpdate_EachPageIsItsOwn(t *testing.T) {
	t.Parallel()
	s := newTestStore(t)

	require.NoError(t, s.SetPageAutoUpdate(t.Context(), dashboard.PageBots, true))
	require.NoError(t, s.SetPageAutoUpdate(t.Context(), dashboard.PageBots, true))

	assert.Equal(t, dashboard.PageAutoUpdate{Bots: true, Ignored: map[string]bool{}}, pageAutoUpdate(t, s))
}

func TestStore_PageAutoUpdate_TurnedOffLeavesRepoChoicesAlone(t *testing.T) {
	t.Parallel()
	s := newTestStore(t)
	require.NoError(t, s.DisableAutoUpdateBranch(t.Context(), "github", "alrayyes/a"))
	require.NoError(t, s.SetPullRequestAutoUpdate(t.Context(), "github", "alrayyes/a", 1, false))
	before, err := s.PullRequestAutoUpdates(t.Context())
	require.NoError(t, err)

	require.NoError(t, s.SetPageAutoUpdate(t.Context(), dashboard.PagePullRequests, true))
	require.NoError(t, s.SetPageAutoUpdate(t.Context(), dashboard.PagePullRequests, false))

	after, err := s.PullRequestAutoUpdates(t.Context())
	require.NoError(t, err)
	assert.Equal(t, before, after)
	assert.False(t, pageAutoUpdate(t, s).On())
}

func TestStore_PageAutoUpdate_NamesTheRepositoriesWithIgnoredPullRequests(t *testing.T) {
	t.Parallel()
	s := newTestStore(t)
	require.NoError(t, s.IgnoreRepo(t.Context(), "github", "alrayyes/a", true, false))
	require.NoError(t, s.IgnoreRepo(t.Context(), "github", "alrayyes/b", false, true))
	require.NoError(t, s.SetPageAutoUpdate(t.Context(), dashboard.PagePullRequests, true))

	assert.Equal(t, map[string]bool{"github/alrayyes/a": true}, pageAutoUpdate(t, s).Ignored)
}
