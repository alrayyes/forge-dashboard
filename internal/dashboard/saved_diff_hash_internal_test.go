package dashboard

import (
	"bytes"
	"runtime"
	"strconv"
	"testing"

	"github.com/stretchr/testify/assert"
)

func payloadRows(n, size int) []CachedRepo {
	rows := make([]CachedRepo, n)
	for i := range rows {
		rows[i] = CachedRepo{Repo: "o/r" + strconv.Itoa(i), Payload: bytes.Repeat([]byte{'x'}, size)}
	}

	return rows
}

// The diff state is what lets a refresh skip an unchanged repo. It needs a
// fingerprint of each payload, never the payload: the board already holds the
// rows once.
func TestSavedDiff_KeepsAHashPerRepoAndNoPayloadBytes(t *testing.T) {
	t.Parallel()

	a := NewAggregator(nil)
	a.rememberSaved(ForgeGitHub, payloadRows(3, 4096))

	for _, o := range a.MemoryOwners() {
		if o.Name != "snapshot_saved" {
			continue
		}
		assert.Equal(t, 3, o.Entries)
		assert.Equal(t, int64(3*8), o.Bytes, "eight bytes of hash per repo, none of the 4096-byte payload")

		return
	}
	t.Fatal("no snapshot_saved owner")
}

func TestSavedDiff_SkipsAnUnchangedRepoAndWritesAChangedOne(t *testing.T) {
	t.Parallel()

	a := NewAggregator(nil)
	rows := payloadRows(2, 64)
	a.rememberSaved(ForgeGitHub, rows)

	changed, removed := a.savedDiff(ForgeGitHub, payloadRows(2, 64))
	assert.Empty(t, changed)
	assert.Empty(t, removed)

	next := payloadRows(2, 64)
	next[1].Payload[63] = 'y'
	changed, _ = a.savedDiff(ForgeGitHub, next)
	if assert.Len(t, changed, 1) {
		assert.Equal(t, "o/r1", changed[0].Repo)
	}
}

// BenchmarkSavedDiff_Remember reports the heap the diff state keeps for a
// board of 2000 repos with 24 KiB of JSON each.
func BenchmarkSavedDiff_Remember(b *testing.B) {
	for range b.N {
		a := NewAggregator(nil)
		var before runtime.MemStats
		runtime.GC()
		runtime.ReadMemStats(&before)
		rows := payloadRows(2000, 24<<10)
		a.rememberSaved(ForgeGitHub, rows)
		rows = nil //nolint:ineffassign,wastedassign // the board's rows go; only the diff state stays
		runtime.GC()
		var after runtime.MemStats
		runtime.ReadMemStats(&after)
		b.ReportMetric(float64(after.HeapAlloc-before.HeapAlloc), "retained-B")
		runtime.KeepAlive(a)
	}
}
