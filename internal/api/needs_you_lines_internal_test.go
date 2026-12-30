package api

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
	_ "modernc.org/sqlite"
)

func TestNeedsTally_AFailedAccessReadChangesNoLine(t *testing.T) {
	t.Parallel()
	db, err := sql.Open("sqlite", dbdsn.For(filepath.Join(t.TempDir(), "app.db")))
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	store := settings.NewStore(db, nil)
	require.NoError(t, store.Init(t.Context()))
	require.NoError(t, store.RecordAccessChange(t.Context(), dashboard.AccessChange{
		ID: "demo-change", Forge: dashboard.ForgeForgejo, Repo: "o/r", Kind: dashboard.AccessDeployKey,
		Subject: "demo key", At: time.Now(),
	}))
	n, deps := &needsTally{}, Deps{SettingsStore: store}
	gaveUp, cancel := context.WithCancel(t.Context())
	cancel()

	n.readAccess(t.Context(), deps)
	before := n.lines()
	failed := n.readAccess(gaveUp, deps)

	assert.Contains(t, before, "demo-change")
	require.Error(t, failed.err)
	assert.Equal(t, before, n.lines())
}
