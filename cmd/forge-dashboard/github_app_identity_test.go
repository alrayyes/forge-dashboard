package main

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type fakeAppStore struct {
	app   settings.GitHubApp
	found bool
	err   error
}

func (f fakeAppStore) GitHubApp(context.Context) (settings.GitHubApp, bool, error) {
	return f.app, f.found, f.err
}

var serverIdentity = githubAppIdentity{ID: 1, PrivateKeyPEM: []byte("server-key"), Slug: "server", ClientID: "c1", ClientSecret: "s1"}

func TestLoadGitHubApp_SavedWinsOverServer(t *testing.T) {
	t.Parallel()

	store := fakeAppStore{found: true, app: settings.GitHubApp{ID: 2, PrivateKeyPEM: "saved-key", Slug: "saved", ClientID: "c2", ClientSecret: "s2"}}

	got, err := loadGitHubApp(t.Context(), store, serverIdentity)

	require.NoError(t, err)
	assert.Equal(t, githubAppIdentity{ID: 2, PrivateKeyPEM: []byte("saved-key"), Slug: "saved", ClientID: "c2", ClientSecret: "s2", Source: "saved"}, got)
}

func TestLoadGitHubApp_NothingSavedUsesServer(t *testing.T) {
	t.Parallel()

	got, err := loadGitHubApp(t.Context(), fakeAppStore{}, serverIdentity)

	require.NoError(t, err)
	want := serverIdentity
	want.Source = "server"
	assert.Equal(t, want, got)
}

func TestLoadGitHubApp_NeitherMeansNone(t *testing.T) {
	t.Parallel()

	got, err := loadGitHubApp(t.Context(), fakeAppStore{}, githubAppIdentity{})

	require.NoError(t, err)
	assert.Zero(t, got.ID)
}

func TestLoadGitHubApp_UnreadableSavedAppFallsBackToTheServerAndStarts(t *testing.T) {
	t.Parallel()

	for name, cause := range map[string]error{
		"no key":    settings.ErrEncryptionKeyMissing,
		"other key": errors.New("message authentication failed"),
	} {
		store := fakeAppStore{err: fmt.Errorf("%w: %w", settings.ErrGitHubAppUnreadable, cause)}

		got, err := loadGitHubApp(t.Context(), store, serverIdentity)

		require.NoError(t, err, name)
		assert.Equal(t, int64(1), got.ID, name)
		assert.Equal(t, "server", got.Source, name)

		none, err := loadGitHubApp(t.Context(), store, githubAppIdentity{})
		require.NoError(t, err, name)
		assert.Zero(t, none.ID, name)
		assert.Empty(t, none.Source, name)
	}
}

func TestLoadGitHubApp_AnyOtherReadFailureStopsStart(t *testing.T) {
	t.Parallel()

	_, err := loadGitHubApp(t.Context(), fakeAppStore{err: errors.New("database is locked")}, serverIdentity)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "database is locked")
}

func TestApplyGitHubApp_SavedAppFeedsTheSetupPageAndWinsOverServer(t *testing.T) {
	t.Parallel()

	picked := pickGitHubApp(serverIdentity, settings.GitHubApp{ID: 2, Slug: "saved", ClientID: "c2"}, true)

	var deps api.Deps
	applyGitHubApp(&deps, picked, serverIdentity)

	assert.True(t, deps.GitHubAppConfigured)
	assert.Equal(t, "saved", deps.GitHubAppSlug)
	assert.Equal(t, int64(2), deps.GitHubAppID)
	assert.Equal(t, "c2", deps.GitHubAppClientID)
	assert.Equal(t, "saved", deps.GitHubAppSource)
	assert.Equal(t, api.ServerGitHubApp{ID: 1, ClientID: "c1", Slug: "server"}, deps.GitHubServerApp)
}

func TestApplyGitHubApp_SavedAppWithNoServerAppIsConfigured(t *testing.T) {
	t.Parallel()

	picked := pickGitHubApp(githubAppIdentity{}, settings.GitHubApp{ID: 2, Slug: "saved"}, true)

	var deps api.Deps
	applyGitHubApp(&deps, picked, githubAppIdentity{})

	assert.True(t, deps.GitHubAppConfigured)
	assert.Equal(t, "saved", deps.GitHubAppSlug)
	assert.Zero(t, deps.GitHubServerApp.ID)
}

func TestApplyGitHubApp_NoAppIsNotConfigured(t *testing.T) {
	t.Parallel()

	var deps api.Deps
	applyGitHubApp(&deps, pickGitHubApp(githubAppIdentity{}, settings.GitHubApp{}, false), githubAppIdentity{})

	assert.False(t, deps.GitHubAppConfigured)
	assert.Empty(t, deps.GitHubAppSource)
}
