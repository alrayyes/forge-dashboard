package forgejo_test

import (
	"database/sql"
	"encoding/base64"
	"path/filepath"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dbdsn"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/require"
	"golang.org/x/oauth2"
	_ "modernc.org/sqlite"
)

// newLinkedStore is a settings store with a Forgejo account linked on instance.
func newLinkedStore(t *testing.T, instance string) *settings.Store {
	t.Helper()

	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "settings.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	cipher, err := settings.NewCipher(base64.StdEncoding.EncodeToString(make([]byte, 32)))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	require.NoError(t, store.SaveForgejoLink(t.Context(), settings.ForgejoLink{
		Instance: instance, Account: me, AccountID: 1, ClientID: "client-id",
		Token: &oauth2.Token{AccessToken: "a", RefreshToken: "r"},
	}))

	return store
}
