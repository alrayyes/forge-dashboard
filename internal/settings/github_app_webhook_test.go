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

func TestStore_GitHubApp_AnAppSavedBeforeTheWebhookFlagReadsAsNeverAsked(t *testing.T) {
	t.Parallel()

	store, db := newTokenStore(t)
	require.NoError(t, store.SaveGitHubApp(t.Context(), sampleApp()))

	// Back to the schema the board had before the column.
	_, err := db.ExecContext(t.Context(), `ALTER TABLE github_app DROP COLUMN webhook_requested`)
	require.NoError(t, err)

	require.NoError(t, store.Init(t.Context()), "the first start after the upgrade adds the column")
	require.NoError(t, store.Init(t.Context()), "and a second start leaves it alone")

	got, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	require.True(t, found)
	assert.False(t, got.WebhookRequested)
}
