package api

import (
	"context"
	"database/sql"
	"encoding/base64"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	_ "modernc.org/sqlite"
)

// Every caller of rebuildSources (the GitHub and Forgejo sign-in callbacks, the
// GitHub App's Setup URL) runs it after a save, when nothing else will rebuild.
// A browser that has left by then mustn't stop it.
func TestRebuildSources_ARequestThatHasLeft_StillBuildsFromWhatWasSaved(t *testing.T) {
	t.Parallel()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "settings.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	cipher, err := settings.NewCipher(base64.StdEncoding.EncodeToString(make([]byte, 32)))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	require.NoError(t, store.Set(t.Context(), settings.Credentials{GitHubToken: "saved"}))

	var built atomic.Pointer[settings.Credentials]
	service := dashboard.NewService(time.Hour)
	t.Cleanup(service.Stop)
	deps := Deps{
		SettingsStore: store,
		Service:       service,
		AppContext:    t.Context(),
		BuildSources: func(c settings.Credentials) []dashboard.Source {
			built.Store(&c)

			return nil
		},
	}

	gone, leave := context.WithCancel(t.Context())
	leave()
	rebuildSources(gone, deps)

	got := built.Load()
	require.NotNil(t, got, "the sources weren't rebuilt")
	assert.Equal(t, "saved", got.GitHubToken)
}
