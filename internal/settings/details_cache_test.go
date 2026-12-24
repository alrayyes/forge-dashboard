package settings_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestStore_Details_SavedThenLoaded(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	readAt := time.Date(2026, 3, 4, 15, 30, 0, 0, time.UTC)
	ref := settings.DetailsRef{Forge: "github", Kind: "pull-request", Repo: "a/b", ID: "7"}

	_, _, ok, err := store.LoadDetails(t.Context(), ref)
	require.NoError(t, err)
	assert.False(t, ok)

	require.NoError(t, store.SaveDetails(t.Context(), ref, []byte(`{"x":1}`), readAt))
	require.NoError(t, store.SaveDetails(t.Context(), ref, []byte(`{"x":2}`), readAt.Add(time.Hour)))

	body, at, ok, err := store.LoadDetails(t.Context(), ref)
	require.NoError(t, err)
	require.True(t, ok)
	assert.JSONEq(t, `{"x":2}`, string(body), "a later read replaces the earlier one")
	assert.True(t, at.Equal(readAt.Add(time.Hour)))
}

func TestStore_Details_KeepsTheMostRecentOnes(t *testing.T) {
	t.Parallel()
	store, _ := newTokenStore(t)
	base := time.Date(2026, 3, 4, 0, 0, 0, 0, time.UTC)
	ref := func(id string) settings.DetailsRef {
		return settings.DetailsRef{Forge: "github", Kind: "issue", Repo: "a/b", ID: id}
	}

	for i := range settings.MaxDetails + 1 {
		require.NoError(t, store.SaveDetails(t.Context(), ref(string(rune('a'+i%26))+string(rune('a'+i/26))), []byte(`{}`), base.Add(time.Duration(i)*time.Second)))
	}

	_, _, oldest, err := store.LoadDetails(t.Context(), ref("aa"))
	require.NoError(t, err)
	assert.False(t, oldest, "the oldest read made room")
}

func TestStore_DisconnectForge_RemovesThatForgesDetails(t *testing.T) {
	t.Parallel()
	store, _ := bothForgesSaved(t)
	now := time.Now()
	gh := settings.DetailsRef{Forge: "github", Kind: "issue", Repo: "a/b", ID: "1"}
	fj := settings.DetailsRef{Forge: "forgejo", Kind: "issue", Repo: "a/b", ID: "1"}
	require.NoError(t, store.SaveDetails(t.Context(), gh, []byte(`{}`), now))
	require.NoError(t, store.SaveDetails(t.Context(), fj, []byte(`{}`), now))

	require.NoError(t, store.DisconnectForge(t.Context(), "forgejo"))

	_, _, ok, err := store.LoadDetails(t.Context(), fj)
	require.NoError(t, err)
	assert.False(t, ok)
	_, _, ok, err = store.LoadDetails(t.Context(), gh)
	require.NoError(t, err)
	assert.True(t, ok, "the other forge keeps its own")
}
