package settings_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A write that reads first in a deferred transaction fails at once with
// SQLITE_BUSY while another connection holds the write lock: SQLite does not
// call the busy handler for that upgrade (#82).
func TestStore_ReadThenWrite_WaitsForAConcurrentWriter(t *testing.T) {
	t.Parallel()

	linked := func(s *settings.Store) error {
		return s.SaveOAuthAccount(context.Background(), "github", "https://github.example", 4242, "", sampleToken())
	}

	writes := map[string]struct {
		seed  func(*settings.Store) error
		write func(context.Context, *settings.Store) error
	}{
		"sign-in opt-in": {
			seed: linked,
			write: func(ctx context.Context, s *settings.Store) error {
				return s.SetSignIn(ctx, "github", true)
			},
		},
		"oauth account id": {
			seed: func(s *settings.Store) error {
				return s.SaveOAuthToken(context.Background(), "github", "https://github.example", sampleToken())
			},
			write: func(ctx context.Context, s *settings.Store) error {
				return s.RecordOAuthAccount(ctx, "github", "https://github.example", 4242, "")
			},
		},
		"oauth token": {
			seed: linked,
			write: func(ctx context.Context, s *settings.Store) error {
				return s.SaveOAuthToken(ctx, "github", "https://github.example", sampleToken())
			},
		},
		"cache prune": {
			seed: func(s *settings.Store) error {
				return s.SaveWebhookSeen(context.Background(), dashboard.ForgeGitHub, "cred",
					dashboard.SeenRecord{Repo: "o/gone", Class: "push", At: time.Now()})
			},
			write: func(ctx context.Context, s *settings.Store) error {
				return s.PruneUntracked(ctx, dashboard.ForgeGitHub, "cred", []string{"o/kept"})
			},
		},
	}

	for name, tc := range writes {
		t.Run(name, func(t *testing.T) {
			t.Parallel()

			db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "settings.db")))
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			cipher, err := settings.NewCipher(randomKey(t))
			require.NoError(t, err)
			store := settings.NewStore(db, cipher)
			require.NoError(t, store.Init(t.Context()))
			require.NoError(t, tc.seed(store))

			other, err := db.Conn(t.Context())
			require.NoError(t, err)
			defer func() { _ = other.Close() }()
			_, err = other.ExecContext(t.Context(), `BEGIN IMMEDIATE`)
			require.NoError(t, err)

			done := make(chan error, 1)
			go func() { done <- tc.write(t.Context(), store) }()

			select {
			case err := <-done:
				require.NoError(t, err, "while another writer held the lock")
				assert.Fail(t, "the write finished while another writer held the lock")

				return
			case <-time.After(250 * time.Millisecond):
			}

			_, err = other.ExecContext(t.Context(), `COMMIT`)
			require.NoError(t, err)
			require.NoError(t, <-done)
		})
	}
}
