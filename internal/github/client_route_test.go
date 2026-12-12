package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// An installation's client vouches for a repo only once it has listed it: a
// mistyped name or a repo it was never given must not look like one it reads.
func TestAppClient_RouteOf_IsLearnedOnlyForAListedRepo(t *testing.T) {
	t.Parallel()

	srv, _, _ := appInstallationTestServer(t)
	client, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
	require.NoError(t, err)

	_, _, learned := client.RouteOf("alrayyes", "repo-one")
	assert.False(t, learned, "nothing is listed before the first fetch")

	client.Fetch(t.Context())

	id, _, learned := client.RouteOf("Alrayyes", "Repo-One")
	assert.True(t, learned)
	assert.Equal(t, int64(testInstallationID), id)

	_, _, learned = client.RouteOf("alrayyes", "repo-onne")
	assert.False(t, learned)
}

// A client built for one request has never fetched, so it asks the memory it
// shares with the polling one.
func TestAppClient_RouteOf_ReadsTheSharedMemory(t *testing.T) {
	t.Parallel()

	srv, _, _ := appInstallationTestServer(t)
	memory := github.NewRouteMemory()
	build := func() *github.Client {
		client, err := github.NewAppClient(1, testInstallationID, testAppPrivateKeyPEM, srv.URL)
		require.NoError(t, err)
		client.SetRouteMemory(memory)

		return client
	}

	build().Fetch(t.Context())

	_, _, learned := build().RouteOf("alrayyes", "repo-two")
	assert.True(t, learned)
}
