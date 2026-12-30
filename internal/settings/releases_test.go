package settings_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/settings"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var releaseReadAt = time.Date(2026, 6, 1, 8, 0, 0, 0, time.UTC)

func storedRelease(id int64, tag string) dashboard.PublishedRelease {
	return dashboard.PublishedRelease{
		Forge: dashboard.ForgeGitHub, Repo: "o/r", ID: id, Tag: tag, Name: tag + " title", URL: "https://x.test/" + tag,
		PublishedAt: time.Date(2026, 5, 1, 0, 0, 0, 0, time.UTC), Summary: "first line",
	}
}

// What was read on one Forgejo instance is not what another one publishes, and
// a repository already read is never read again.
func TestReleases_AnotherForgejoInstanceForgetsThem(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	ctx := t.Context()
	require.NoError(t, store.Set(ctx, settings.Credentials{ForgejoURL: "https://one.example"}))
	require.NoError(t, store.StartReleaseRead(ctx, dashboard.ForgeForgejo, "o/r"))
	release := storedRelease(1, "v1")
	release.Forge = dashboard.ForgeForgejo
	require.NoError(t, store.SaveReleaseRead(ctx, dashboard.ForgeForgejo, "o/r", []dashboard.PublishedRelease{release}, releaseReadAt))

	require.NoError(t, store.Set(ctx, settings.Credentials{ForgejoURL: "https://two.example"}))

	got, err := store.Releases(ctx)
	require.NoError(t, err)
	assert.Empty(t, got)
	reads, err := store.ReleaseReads(ctx)
	require.NoError(t, err)
	assert.Empty(t, reads)
}

// countingReleaseSource is a forge with one repository, whose releases it
// counts the reads of.
type countingReleaseSource struct{ reads int }

func (s *countingReleaseSource) Forge() dashboard.Forge { return dashboard.ForgeGitHub }

func (s *countingReleaseSource) Fetch(context.Context) dashboard.Result {
	return dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeGitHub, FullName: "o/r"}},
	}
}

func (s *countingReleaseSource) ReadsReleases() bool { return true }

func (s *countingReleaseSource) ListReleases(context.Context, string, string) ([]dashboard.PublishedRelease, error) {
	s.reads++

	return []dashboard.PublishedRelease{storedRelease(1, "v1")}, nil
}

func TestReleases_ARestartReadsNothingAgain(t *testing.T) {
	t.Parallel()
	db := openMigratedDB(t)
	cipher, err := settings.NewCipher(randomKey(t))
	require.NoError(t, err)
	source := &countingReleaseSource{}
	var store *settings.Store
	for range 2 {
		store = settings.NewStore(db, cipher)
		require.NoError(t, store.Init(t.Context()))
		agg := dashboard.NewAggregator([]dashboard.Source{source})
		agg.Refresh(t.Context())
		agg.BackfillReleases(t.Context(), store)
	}

	got, err := store.Releases(t.Context())

	require.NoError(t, err)
	assert.Len(t, got, 1)
	assert.Equal(t, 1, source.reads)
}

func TestReleases_AFirstReadIsKeptAndRecorded(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.StartReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))

	require.NoError(t, store.SaveReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r", []dashboard.PublishedRelease{storedRelease(1, "v1")}, releaseReadAt))

	got, err := store.Releases(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []dashboard.PublishedRelease{storedRelease(1, "v1")}, got)
	reads, err := store.ReleaseReads(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []dashboard.ReleaseRead{{Forge: dashboard.ForgeGitHub, Repo: "o/r", ReadAt: releaseReadAt, ListedAt: releaseReadAt}}, reads)
}

func TestReleases_AFailedReadIsRecordedAndASuccessClearsIt(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.StartReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))

	require.NoError(t, store.FailReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))
	reads, err := store.ReleaseReads(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []dashboard.ReleaseRead{{Forge: dashboard.ForgeGitHub, Repo: "o/r", Failed: true}}, reads)

	require.NoError(t, store.SaveReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r", nil, releaseReadAt))
	reads, err = store.ReleaseReads(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []dashboard.ReleaseRead{{Forge: dashboard.ForgeGitHub, Repo: "o/r", ReadAt: releaseReadAt, ListedAt: releaseReadAt}}, reads)
}

func TestReleases_DeliveriesChangeTheListByID(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.StartReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.SaveReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r", []dashboard.PublishedRelease{storedRelease(1, "v1"), storedRelease(2, "v2")}, releaseReadAt))

	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), storedRelease(1, "v1.0.1"), false, releaseReadAt.Add(time.Hour)))
	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), storedRelease(2, "v2"), true, releaseReadAt.Add(2*time.Hour)))
	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), storedRelease(3, "v3"), false, releaseReadAt.Add(3*time.Hour)))

	got, err := store.Releases(t.Context())
	require.NoError(t, err)
	assert.ElementsMatch(t, []dashboard.PublishedRelease{storedRelease(1, "v1.0.1"), storedRelease(3, "v3")}, got)
	reads, err := store.ReleaseReads(t.Context())
	require.NoError(t, err)
	assert.Equal(t, releaseReadAt.Add(3*time.Hour), reads[0].ReadAt)
}

// A delivery can land while the first read is in flight, with a newer state
// than the page that read returns.
func TestReleases_AFirstReadNeverOverwritesADelivery(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.StartReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), storedRelease(1, "v1-new"), false, releaseReadAt))
	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), storedRelease(2, "v2"), true, releaseReadAt))

	require.NoError(t, store.SaveReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r", []dashboard.PublishedRelease{storedRelease(1, "v1"), storedRelease(2, "v2")}, releaseReadAt))

	got, err := store.Releases(t.Context())
	require.NoError(t, err)
	assert.Equal(t, []dashboard.PublishedRelease{storedRelease(1, "v1-new")}, got)
}

func TestReleases_ADeliveryForARepositoryNeverStartedIsIgnored(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)

	require.NoError(t, store.ApplyReleaseDelivery(t.Context(), storedRelease(1, "v1"), false, releaseReadAt))

	got, err := store.Releases(t.Context())
	require.NoError(t, err)
	assert.Empty(t, got)
}

func TestDisconnectForge_DropsItsReleasesAndIgnoresALateRead(t *testing.T) {
	t.Parallel()
	store := newTestStore(t)
	require.NoError(t, store.StartReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r"))
	require.NoError(t, store.SaveReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r", []dashboard.PublishedRelease{storedRelease(1, "v1")}, releaseReadAt))

	require.NoError(t, store.DisconnectForge(t.Context(), "github"))
	require.NoError(t, store.SaveReleaseRead(t.Context(), dashboard.ForgeGitHub, "o/r", []dashboard.PublishedRelease{storedRelease(2, "v2")}, releaseReadAt))

	got, err := store.Releases(t.Context())
	require.NoError(t, err)
	assert.Empty(t, got)
	reads, err := store.ReleaseReads(t.Context())
	require.NoError(t, err)
	assert.Empty(t, reads)
}
