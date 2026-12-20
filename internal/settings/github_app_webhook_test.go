package settings_test

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_GitHubApp_RoundTripsWhetherTheWebhookWasRequested(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	app := sampleApp()
	app.WebhookRequested = true
	require.NoError(t, store.SaveGitHubApp(t.Context(), app))

	got, _, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.True(t, got.WebhookRequested)
}
