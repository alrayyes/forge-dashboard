package settings_test

import (
	"database/sql"
	"path/filepath"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func sampleApp() settings.GitHubApp {
	return settings.GitHubApp{ //nolint:gosec // fake values the test looks for in the store
		ID: 4242, ClientID: "Iv1.public", Slug: "my-board", Name: "My board", Owner: "octo",
		ClientSecret:  "client-secret-VALUE",
		PrivateKeyPEM: "-----BEGIN RSA PRIVATE KEY-----\nKEY-BODY-VALUE\n-----END RSA PRIVATE KEY-----\n",
		WebhookSecret: "webhook-secret-VALUE",
	}
}

func TestStore_GitHubApp_RoundTripsAndForgets(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)

	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found, "nothing saved yet")

	require.NoError(t, store.SaveGitHubApp(t.Context(), sampleApp()))

	got, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.True(t, found)
	assert.Equal(t, sampleApp(), got)

	require.NoError(t, store.DeleteGitHubApp(t.Context()))

	_, found, err = store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found)
}

func TestStore_GitHubApp_SavingAgainReplacesTheApp(t *testing.T) {
	t.Parallel()

	store, _ := newTokenStore(t)
	require.NoError(t, store.SaveGitHubApp(t.Context(), sampleApp()))

	next := sampleApp()
	next.ID = 99
	next.WebhookSecret = ""
	require.NoError(t, store.SaveGitHubApp(t.Context(), next))

	got, _, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.Equal(t, next, got)
}

func TestStore_GitHubApp_SecretsAreCiphertextInTheDatabase(t *testing.T) {
	t.Parallel()

	store, db := newTokenStore(t)
	require.NoError(t, store.SaveGitHubApp(t.Context(), sampleApp()))

	rows, err := db.QueryContext(t.Context(), `SELECT client_secret, private_key, webhook_secret FROM github_app`)
	require.NoError(t, err)
	defer func() { _ = rows.Close() }()

	require.True(t, rows.Next())

	var secret, key, hook string
	require.NoError(t, rows.Scan(&secret, &key, &hook))

	for name, stored := range map[string]string{"client secret": secret, "private key": key, "webhook secret": hook} {
		assert.NotEmpty(t, stored, name)
		assert.NotContains(t, stored, "VALUE", name)
	}
}

func TestStore_GitHubApp_WithoutAnEncryptionKey_RefusesToSaveAndSaysWhatToSet(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "settings.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })

	store := settings.NewStore(db, nil)
	require.NoError(t, store.Init(t.Context()))

	assert.False(t, store.CanSealSecrets())

	err = store.SaveGitHubApp(t.Context(), sampleApp())
	require.ErrorIs(t, err, settings.ErrEncryptionKeyMissing)
	assert.Contains(t, err.Error(), "ENCRYPTION_KEY")

	_, found, err := store.GitHubApp(t.Context())
	require.NoError(t, err)
	assert.False(t, found, "nothing was stored")
}
