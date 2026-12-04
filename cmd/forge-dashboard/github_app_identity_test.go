package main

import (
	"context"
	"errors"
	"testing"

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
	assert.Equal(t, githubAppIdentity{ID: 2, PrivateKeyPEM: []byte("saved-key"), Slug: "saved", ClientID: "c2", ClientSecret: "s2"}, got)
}

func TestLoadGitHubApp_NothingSavedUsesServer(t *testing.T) {
	t.Parallel()

	got, err := loadGitHubApp(t.Context(), fakeAppStore{}, serverIdentity)

	require.NoError(t, err)
	assert.Equal(t, serverIdentity, got)
}

func TestLoadGitHubApp_NeitherMeansNone(t *testing.T) {
	t.Parallel()

	got, err := loadGitHubApp(t.Context(), fakeAppStore{}, githubAppIdentity{})

	require.NoError(t, err)
	assert.Zero(t, got.ID)
}

func TestLoadGitHubApp_UnreadableSavedAppStopsStartWithoutNamingSecrets(t *testing.T) {
	t.Parallel()

	_, err := loadGitHubApp(t.Context(), fakeAppStore{err: errors.New("decrypt failed")}, serverIdentity)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "decrypt failed")
}
