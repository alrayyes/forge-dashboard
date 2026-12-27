package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A baseline saved before the notices existed can be any age.
func TestStore_ABaselineFromBeforeTheNoticesIsQuietOnce(t *testing.T) {
	t.Parallel()
	db := openMigratedDB(t)
	_, err := db.ExecContext(t.Context(), `
		DROP TABLE IF EXISTS access_baselines;
		CREATE TABLE access_baselines (
			forge TEXT NOT NULL, repo_full_name TEXT NOT NULL, visibility TEXT NOT NULL,
			key_ids TEXT NOT NULL, collaborators TEXT NOT NULL,
			PRIMARY KEY (forge, repo_full_name)
		);
		INSERT INTO access_baselines VALUES ('forgejo', 'demo-lab/infra', 'private', '["1"]', '[]');`)
	require.NoError(t, err)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	store := settings.NewStore(db, cipher)
	require.NoError(t, store.Init(t.Context()))
	got := announced(store)

	readAccess(t, store, "2")

	assert.Empty(t, *got)

	readAccess(t, store, "3")

	assert.Len(t, *got, 1)
}
