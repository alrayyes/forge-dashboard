package dashboard_test

import (
	"context"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// storedRowSource is a forge whose rows don't bring their latest release.
type storedRowSource struct{ releaseSource }

func (s *storedRowSource) RowsTakeStoredReleases() bool { return true }

func publishedAt(month time.Month, tag string, prerelease bool) dashboard.PublishedRelease {
	return dashboard.PublishedRelease{
		Forge: dashboard.ForgeForgejo, Repo: "o/r", ID: int64(month), Tag: tag, URL: "https://x.test/" + tag,
		PublishedAt: time.Date(2026, month, 1, 0, 0, 0, 0, time.UTC), Prerelease: prerelease,
	}
}

func storedRowFixture(t *testing.T, releases ...dashboard.PublishedRelease) (*dashboard.Aggregator, *storedRowSource, *memoryReleases) {
	t.Helper()

	source := &storedRowSource{releaseSource{releases: releases}}
	source.result = dashboard.Result{
		Health:       dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1},
		Repos:        []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: "o/r"}},
		MainBranches: []dashboard.MainBranch{{Forge: dashboard.ForgeForgejo, FullName: "o/r", Branch: "main"}},
	}
	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())

	return agg, source, &memoryReleases{reads: map[string]dashboard.ReleaseRead{}, saved: map[string][]dashboard.PublishedRelease{}}
}

func latestOnRow(t *testing.T, agg *dashboard.Aggregator) *dashboard.MainBranchRelease {
	t.Helper()

	rows := agg.Get().MainBranches
	require.Len(t, rows, 1)

	return rows[0].LatestRelease
}

func TestStoredReleaseRows_ShowTheNewestPublishedRelease(t *testing.T) {
	t.Parallel()

	agg, _, store := storedRowFixture(t,
		publishedAt(time.January, "v1", false), publishedAt(time.March, "v2", false), publishedAt(time.April, "v3-rc.1", true))

	agg.BackfillReleases(t.Context(), store)

	assert.Equal(t, &dashboard.MainBranchRelease{Tag: "v2", URL: "https://x.test/v2"}, latestOnRow(t, agg))
}

func TestStoredReleaseRows_ShowNoPreRelease(t *testing.T) {
	t.Parallel()

	agg, _, store := storedRowFixture(t, publishedAt(time.April, "v3-rc.1", true))

	agg.BackfillReleases(t.Context(), store)

	assert.Nil(t, latestOnRow(t, agg))
}

func TestStoredReleaseRows_FollowTheStoreWithoutAForgeRead(t *testing.T) {
	t.Parallel()

	agg, source, store := storedRowFixture(t, publishedAt(time.January, "v1", false))
	agg.BackfillReleases(t.Context(), store)
	snapshots, unsubscribe := agg.Subscribe()
	defer unsubscribe()

	store.saved["forgejo/o/r"] = nil
	agg.ShowStoredReleases(t.Context(), store)

	assert.Nil(t, latestOnRow(t, agg))
	assert.Equal(t, 1, source.reads)
	select {
	case snap := <-snapshots:
		assert.Nil(t, snap.MainBranches[0].LatestRelease)
	case <-time.After(5 * time.Second):
		t.Fatal("the change was not published")
	}
}

func TestStoredReleaseRows_KeepTheReleaseThroughALaterRefresh(t *testing.T) {
	t.Parallel()

	agg, source, store := storedRowFixture(t, publishedAt(time.January, "v1", false))
	agg.BackfillReleases(t.Context(), store)

	agg.Refresh(dashboard.BackgroundForTest(t.Context()))
	agg.BackfillReleases(t.Context(), store)

	assert.Equal(t, "v1", latestOnRow(t, agg).Tag)
	assert.Equal(t, 1, source.reads, "an incremental refresh reads no release again")
}

func TestStoredReleaseRows_AreReadAgainAfterAFullCatchUp(t *testing.T) {
	t.Parallel()

	agg, source, store := storedRowFixture(t, publishedAt(time.January, "v1", false))
	agg.BackfillReleases(t.Context(), store)
	source.releases = []dashboard.PublishedRelease{publishedAt(time.March, "v2", false)}

	agg.Refresh(context.WithoutCancel(t.Context()))
	agg.BackfillReleases(t.Context(), store)
	agg.BackfillReleases(t.Context(), store)

	assert.Equal(t, "v2", latestOnRow(t, agg).Tag)
	assert.Equal(t, 2, source.reads)
}
