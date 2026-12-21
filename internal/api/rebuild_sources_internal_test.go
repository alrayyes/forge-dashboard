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

func rebuildFixture(t *testing.T) (Deps, *atomic.Pointer[settings.Credentials]) {
	t.Helper()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "settings.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	cipher, err := settings.NewCipher(base64.StdEncoding.EncodeToString(make([]byte, 32)))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	require.NoError(t, store.Set(t.Context(), settings.Credentials{ForgejoURL: "https://saved.test"}))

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

	return deps, &built
}

// rebuildSources keeps the caller's deadline: a disconnect bounds the removal
// and its rebuild together, and the rebuild holds the service's lock while it
// reads.
func TestRebuildSources_ACallersDeadlineThatHasPassed_StopsTheRead(t *testing.T) {
	t.Parallel()

	deps, built := rebuildFixture(t)
	late, stop := context.WithDeadline(t.Context(), time.Now().Add(-time.Second))
	defer stop()

	require.Error(t, rebuildSources(late, deps))

	assert.Nil(t, built.Load())
}

// The sign-in callbacks and the Setup URL rebuild after a save, when nothing
// else will. A browser that has left by then mustn't stop it, so they detach
// the request's context.
func TestRebuildSources_ADetachedRequestThatHasLeft_StillBuildsFromWhatWasSaved(t *testing.T) {
	t.Parallel()

	deps, built := rebuildFixture(t)
	gone, leave := context.WithCancel(t.Context())
	leave()

	require.NoError(t, rebuildSources(context.WithoutCancel(gone), deps))

	got := built.Load()
	require.NotNil(t, got, "the sources weren't rebuilt")
	assert.Equal(t, "https://saved.test", got.ForgejoURL)
}
