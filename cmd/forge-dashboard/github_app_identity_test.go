package main

import (
	"context"
	"errors"
	"fmt"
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

var otherIdentity = githubAppIdentity{ID: 1, PrivateKeyPEM: []byte("other-key"), Slug: "other", ClientID: "c1", ClientSecret: "s1"}

func TestLoadGitHubApp_ReadsTheSavedApp(t *testing.T) {
	t.Parallel()

	store := fakeAppStore{found: true, app: settings.GitHubApp{ID: 2, PrivateKeyPEM: "saved-key", Slug: "saved", ClientID: "c2", ClientSecret: "s2"}}

	got, err := loadGitHubApp(t.Context(), store)

	require.NoError(t, err)
	assert.Equal(t, githubAppIdentity{ID: 2, PrivateKeyPEM: []byte("saved-key"), Slug: "saved", ClientID: "c2", ClientSecret: "s2"}, got)
}

func TestLoadGitHubApp_NothingSavedMeansNone(t *testing.T) {
	t.Parallel()

	got, err := loadGitHubApp(t.Context(), fakeAppStore{})

	require.NoError(t, err)
	assert.Equal(t, githubAppIdentity{}, got)
}

func TestLoadGitHubApp_AReplacedAppThatIsGoneMeansNone(t *testing.T) {
	t.Parallel()

	got, err := loadGitHubApp(t.Context(), fakeAppStore{app: settings.GitHubApp{ID: 5, Replacing: settings.ReplacingOldAppGone}, found: true})

	require.NoError(t, err)
	assert.Equal(t, githubAppIdentity{}, got)
}

func TestLoadGitHubApp_UnreadableSavedAppStartsWithNone(t *testing.T) {
	t.Parallel()

	for name, cause := range map[string]error{
		"no key":    settings.ErrEncryptionKeyMissing,
		"other key": errors.New("message authentication failed"),
	} {
		store := fakeAppStore{err: fmt.Errorf("%w: %w", settings.ErrGitHubAppUnreadable, cause)}

		got, err := loadGitHubApp(t.Context(), store)

		require.NoError(t, err, name)
		assert.Equal(t, githubAppIdentity{SavedUnreadable: true}, got, name)
	}
}

func TestLoadGitHubApp_AnyOtherReadFailureStopsStart(t *testing.T) {
	t.Parallel()

	_, err := loadGitHubApp(t.Context(), fakeAppStore{err: errors.New("database is locked")})

	require.Error(t, err)
	assert.Contains(t, err.Error(), "database is locked")
}
