package github_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestAppManifests_AHookConfigRefusalNamesTheStatusButNotTheBody(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusUnauthorized, http.StatusNotFound, http.StatusBadGateway} {
		srv := manifestServer(t, status, `{"message":"echo `+string(testAppPrivateKeyPEM)+`"}`)

		err := github.NewAppManifests(srv.URL).SetHookConfig(t.Context(), 333, string(testAppPrivateKeyPEM), "https://x", "s")

		var hookErr *github.HookConfigError
		require.ErrorAs(t, err, &hookErr)
		assert.Equal(t, status, hookErr.Status)
		require.ErrorIs(t, err, github.ErrManifestUnreachable)
		assert.NotContains(t, err.Error(), "echo")
	}
}

func TestAppManifests_AHookConfigThatNeverReachesGitHubHasNoStatus(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()

	err := github.NewAppManifests(url).SetHookConfig(t.Context(), 333, string(testAppPrivateKeyPEM), "https://x", "s")

	var hookErr *github.HookConfigError
	require.ErrorAs(t, err, &hookErr)
	assert.Zero(t, hookErr.Status)
	require.ErrorIs(t, err, github.ErrManifestUnreachable)
}
