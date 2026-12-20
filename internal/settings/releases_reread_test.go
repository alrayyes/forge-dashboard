package settings_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func readReleasesInto(t *testing.T, store *settings.Store, releases ...dashboard.PublishedRelease) {
	t.Helper()

	require.NoError(t, store.StartReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.SaveReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r", releases, releaseReadAt))
}

func storedTags(t *testing.T, store *settings.Store) []string {
	t.Helper()

	releases, err := store.Releases(t.Context())
	require.NoError(t, err)
	var tags []string
	for _, r := range releases {
		tags = append(tags, r.Tag)
	}

	return tags
}

func TestReleases_ALaterReadDropsWhatTheForgeNoLongerLists(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	readReleasesInto(t, store, storedRelease(1, "v1"), storedRelease(2, "v2"))

	readReleasesInto(t, store, storedRelease(1, "v1"))

	assert.Equal(t, []string{"v1"}, storedTags(t, store))
}

func TestReleases_ALaterReadBringsBackAReleasePublishedAgainUnheard(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	readReleasesInto(t, store, storedRelease(1, "v1"))
	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), storedRelease(1, "v1"), true, releaseReadAt))

	readReleasesInto(t, store, storedRelease(1, "v1"))

	assert.Equal(t, []string{"v1"}, storedTags(t, store))
}

func TestReleases_ADeliveryDuringALaterReadWins(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	readReleasesInto(t, store, storedRelease(1, "v1"), storedRelease(2, "v2"))
	require.NoError(t, store.StartReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))

	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), storedRelease(2, "v2"), true, releaseReadAt))
	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), storedRelease(3, "v3"), false, releaseReadAt))
	require.NoError(t, store.SaveReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r",
		[]dashboard.PublishedRelease{storedRelease(1, "v1"), storedRelease(2, "v2")}, releaseReadAt))

	assert.ElementsMatch(t, []string{"v1", "v3"}, storedTags(t, store))
}
