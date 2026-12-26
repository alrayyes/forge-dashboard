package settings_test

import (
	"database/sql"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// bothForgesSaved is a store with everything either forge can have saved.
func bothForgesSaved(t *testing.T) (*settings.Store, *sql.DB) {
	t.Helper()

	store, db := newTokenStore(t)
	creds := settings.Credentials{
		ForgejoURL: "https://git.example.com", ForgejoAccount: "alice",
		RenovateRebaseLabel: "kept",
	}
	require.NoError(t, store.SaveOAuthToken(t.Context(), "github", "https://github.com", sampleToken()))
	require.NoError(t, store.SaveForgejoLink(t.Context(), settings.ForgejoLink{
		Instance: "https://git.example.com", Account: "alice", ClientID: "client-1", Token: sampleToken(),
	}))
	require.NoError(t, store.Set(t.Context(), creds))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 1, AccountLogin: "octocat"}))
	require.NoError(t, store.SaveInstallation(t.Context(), settings.Installation{ID: 2, AccountLogin: "acme"}))
	require.NoError(t, store.SetInstallationSuspended(t.Context(), 2, true))
	_, err := db.ExecContext(t.Context(),
		`UPDATE settings SET webhook_token = 'hook-token', webhook_secret = 'hook-secret'`)
	require.NoError(t, err)

	return store, db
}

func TestStore_DisconnectForge_GitHub_UnlinksTheAccount(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.False(t, linked)
}

func TestStore_DisconnectForge_GitHub_KeepsTheInstallations(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	before, err := store.Installations(t.Context())
	require.NoError(t, err)

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	after, err := store.Installations(t.Context())
	require.NoError(t, err)
	assert.Equal(t, before, after, "suspended and show-on-board state too")
}

// The board goes on reading through the installations, so what was read stays.
func TestStore_DisconnectForge_GitHub_KeepsWhatWasReadThroughInstallations(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	ref := settings.DetailsRef{Forge: "github", Kind: "issue", Repo: "a/b", ID: "1"}
	require.NoError(t, store.SaveDetails(t.Context(), ref, []byte(`{}`), time.Now()))

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	_, _, ok, err := store.LoadDetails(t.Context(), ref)
	require.NoError(t, err)
	assert.True(t, ok)
}

// With no installation saved, only the account could have read anything.
func TestStore_DisconnectForge_GitHub_WithNoInstallation_RemovesWhatWasRead(t *testing.T) {
	t.Parallel()
	store, db := newTokenStore(t)
	require.NoError(t, store.SaveOAuthToken(t.Context(), "github", "https://github.com", sampleToken()))
	require.NoError(t, store.RecordListedInstallations(t.Context(), []int64{7}))
	ref := settings.DetailsRef{Forge: "github", Kind: "issue", Repo: "a/b", ID: "1"}
	require.NoError(t, store.SaveDetails(t.Context(), ref, []byte(`{}`), time.Now()))

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	_, _, ok, err := store.LoadDetails(t.Context(), ref)
	require.NoError(t, err)
	assert.False(t, ok, "the dialog read")
	var listed int
	require.NoError(t, db.QueryRowContext(t.Context(),
		`SELECT (SELECT COUNT(*) FROM github_app_known_installations) + (SELECT COUNT(*) FROM github_app_listing)`).Scan(&listed))
	assert.Zero(t, listed, "the next sign-in starts over")
}

func TestStore_DisconnectForge_GitHub_LeavesForgejoAndTheRestAlone(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, [2]string{"https://git.example.com", "alice"},
		[2]string{got.ForgejoURL, got.ForgejoAccount})
	assert.Equal(t, [2]string{"hook-token", "hook-secret"}, [2]string{got.WebhookToken, got.WebhookSecret})
	assert.Equal(t, "kept", got.RenovateRebaseLabel)

	linked, err := store.HasOAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.True(t, linked, "Forgejo's sign-in")

	id, err := store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Equal(t, "client-1", id)
}

func TestStore_DisconnectForge_Forgejo_RemovesEverythingSavedForIt(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Empty(t, got.ForgejoAccount)

	linked, err := store.HasOAuthToken(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.False(t, linked, "the sign-in")
}

// failedScheduledForges records a failed scheduled run for each forge, then
// runs act and names the forges that still have one.
func failedScheduledForges(t *testing.T, store *settings.Store, act func() error) []dashboard.Forge {
	t.Helper()
	for _, forge := range []dashboard.Forge{dashboard.ForgeForgejo, dashboard.ForgeGitHub} {
		run := scheduledRun(1, true, time.Now())
		run.Forge = forge
		require.NoError(t, store.RecordScheduledRun(t.Context(), run))
	}

	require.NoError(t, act())

	runs, err := store.FailedScheduledRuns(t.Context())
	require.NoError(t, err)
	var forges []dashboard.Forge
	for _, run := range runs {
		forges = append(forges, run.Forge)
	}

	return forges
}

func TestStore_DisconnectForge_Forgejo_ForgetsItsScheduledRuns(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	left := failedScheduledForges(t, store, func() error { return store.DisconnectForge(t.Context(), "forgejo") })

	assert.Equal(t, []dashboard.Forge{dashboard.ForgeGitHub}, left)
}

// The owner typed both, so signing in again needs neither a second time.
func TestStore_DisconnectForge_Forgejo_KeepsTheAddressAndTheClientID(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, "https://git.example.com", got.ForgejoURL)

	id, err := store.OAuthClientID(t.Context(), "forgejo")
	require.NoError(t, err)
	assert.Equal(t, "client-1", id)
}

func TestStore_DisconnectForge_Forgejo_LeavesGitHubAlone(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))

	got, err := store.Get(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []int64{1}, got.GitHubAppInstallationIDs)
	assert.Equal(t, "hook-token", got.WebhookToken)

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, linked)
}

func TestStore_DisconnectForge_WithNothingSaved_CreatesNoSettings(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))

	_, err := store.Get(t.Context())
	assert.ErrorIs(t, err, settings.ErrNotFound)
}

func TestStore_DisconnectForge_AnUnknownForge_IsRefusedAndRemovesNothing(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)

	require.Error(t, store.DisconnectForge(t.Context(), "gitlab"))

	linked, err := store.HasOAuthToken(t.Context(), "github")
	require.NoError(t, err)
	assert.True(t, linked)
}
