package dashboard

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
)

func owner(t *testing.T, a *Aggregator, name string) (entries int, approximate bool) {
	t.Helper()

	for _, o := range a.MemoryOwners() {
		if o.Name == name {
			return o.Entries, o.Approximate
		}
	}
	t.Fatalf("no owner called %q", name)

	return 0, false
}

func TestMemoryOwners_CountWhatTheWebhookStoresHold(t *testing.T) {
	t.Parallel()

	a := NewAggregator(nil)
	a.checkFacts.held = map[checkFactKey]storedCheckFact{{repo: "o/a", commit: "c1"}: {}, {repo: "o/a", commit: "c2"}: {}}
	a.keptChecks.held = map[keptChecksKey]keptChecksCopy{{repo: "o/a", number: 1}: {checks: make([]Check, 4)}}
	a.heldItems.items = map[heldItemKey]heldItemEntry{{repo: "o/a", number: 1}: {item: HeldItem{Body: "twelve bytes"}}}
	a.heldReleases.releases = map[heldReleaseKey]heldRelease{{repo: "o/a", tag: "v1"}: {}}
	a.seen.last = map[seenKey]time.Time{{repo: "o/a"}: time.Now()}
	a.seen.commits = map[commitKey]time.Time{{repo: "o/a", sha: "c1"}: time.Now()}

	for name, want := range map[string]int{
		"check_facts": 2, "kept_checks": 4, "held_items": 1, "held_releases": 1, "webhook_seen": 2,
	} {
		got, approx := owner(t, a, name)
		assert.Equal(t, want, got, name)
		assert.True(t, approx, name)
	}
}

func snapshotBytes(a *Aggregator) int64 {
	for _, o := range a.MemoryOwners() {
		if o.Name == "snapshot" {
			return o.Bytes
		}
	}

	return -1
}

func TestMemoryOwners_TheSnapshotIsMeasuredAgainOnlyWhenItChanges(t *testing.T) {
	t.Parallel()

	a := NewAggregator(nil)
	at := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	a.snap = Snapshot{GeneratedAt: at, PullRequests: []PullRequest{{Title: "a"}}}
	first := snapshotBytes(a)
	assert.Positive(t, first)

	// Same generation and entry count: the cached figure answers, so a
	// request doesn't encode the whole snapshot again.
	a.snap.PullRequests[0].Title = string(make([]byte, 5000))
	assert.Equal(t, first, snapshotBytes(a), "unchanged snapshot is not measured again")

	a.snap.GeneratedAt = at.Add(time.Minute)
	assert.Greater(t, snapshotBytes(a), first+4000, "a newer snapshot is measured again")
}

func TestMemoryOwners_HeldItemsAddUpTheirBodies(t *testing.T) {
	t.Parallel()

	a := NewAggregator(nil)
	a.heldItems.items = map[heldItemKey]heldItemEntry{{number: 1}: {item: HeldItem{Body: string(make([]byte, 10_000))}}}

	for _, o := range a.MemoryOwners() {
		if o.Name == "held_items" {
			assert.GreaterOrEqual(t, o.Bytes, int64(10_000))
		}
	}
}
