package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func shippedFixture(t *testing.T, source dashboard.Source) *dashboard.Aggregator {
	t.Helper()

	agg := dashboard.NewAggregator([]dashboard.Source{source})
	agg.Refresh(t.Context())

	return agg
}

func releaseNaming(number int) dashboard.PublishedRelease {
	r := publishedAt(time.February, "v1", false)
	r.Refs = []dashboard.IssueRef{{Repo: "o/r", Number: number}}

	return r
}

func TestShipped_FollowsTheStoreForAForgeWhoseRowsDoNotTakeIt(t *testing.T) {
	t.Parallel()
	source := &releaseSource{releases: []dashboard.PublishedRelease{releaseNaming(12)}}
	source.result = dashboard.Result{
		Health: dashboard.ForgeHealth{Forge: dashboard.ForgeForgejo, Reachable: true, RepoCount: 1},
		Repos:  []dashboard.Repo{{Forge: dashboard.ForgeForgejo, FullName: "o/r"}},
	}
	agg := shippedFixture(t, source)
	store := &memoryReleases{reads: map[string]dashboard.ReleaseRead{}, saved: map[string][]dashboard.PublishedRelease{}}

	agg.BackfillReleases(t.Context(), store)

	got := agg.Shipped().For(dashboard.ForgeForgejo, "o/r", 12)
	if assert.Len(t, got, 1) {
		assert.Equal(t, "v1", got[0].Tag)
	}
}

func TestShipped_DropsWhatTheStoreNoLongerHolds(t *testing.T) {
	t.Parallel()
	agg, _, store := storedRowFixture(t, releaseNaming(12))
	agg.BackfillReleases(t.Context(), store)

	store.saved["forgejo/o/r"] = nil
	agg.ShowStoredReleases(t.Context(), store)

	assert.Empty(t, agg.Shipped().For(dashboard.ForgeForgejo, "o/r", 12))
}

func TestShipped_IsEmptyBeforeTheStoreIsRead(t *testing.T) {
	t.Parallel()

	assert.Empty(t, dashboard.NewAggregator(nil).Shipped().For(dashboard.ForgeForgejo, "o/r", 12))
}
