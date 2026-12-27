package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_AnAccessChangeIsAnnouncedOnlyWhenItFirstAppears(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	var got []string
	store.OnAccessChange(func(c dashboard.AccessChange) { got = append(got, c.ID) })
	at := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	key := accessKey("k", dashboard.AccessDeployKey, at)

	require.NoError(t, store.RecordAccessChange(t.Context(), key))
	require.NoError(t, store.RecordAccessChange(t.Context(), key))

	assert.Equal(t, []string{"k"}, got)

	require.NoError(t, store.HideNeedsYou(t.Context(), []settings.HiddenItem{{
		Kind: settings.HiddenAccessChange, Forge: "github", FullName: "demo-lab/portal", ID: "k",
	}}, time.Time{}))
	require.NoError(t, store.RecordAccessChange(t.Context(), key))

	assert.Equal(t, []string{"k"}, got, "a hidden one stays quiet")
}
