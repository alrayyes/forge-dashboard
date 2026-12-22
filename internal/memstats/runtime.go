// Package memstats reports what the process holds in memory: the Go runtime's
// own figures, and the size of each large in-memory structure the app owns, so
// a heap that has grown can be traced to what is in it.
package memstats

import (
	"math"
	"runtime/debug"
	"runtime/metrics"
	"time"
)

// Runtime is the Go runtime's view of memory, read from runtime/metrics. Every
// size is in bytes.
type Runtime struct {
	// HeapLiveBytes is the heap the last collection found reachable. It is the
	// figure to compare the owners against.
	HeapLiveBytes uint64 `json:"heapLiveBytes"`
	// HeapObjects is how many objects are on the heap, live or not yet swept.
	HeapObjects uint64 `json:"heapObjects"`
	// HeapInUseBytes is the heap's spans in use: objects plus the space left in
	// those spans.
	HeapInUseBytes uint64 `json:"heapInUseBytes"`
	// HeapFreeBytes is heap memory the runtime holds and has not returned.
	HeapFreeBytes uint64 `json:"heapFreeBytes"`
	// HeapReleasedBytes is heap memory handed back to the system.
	HeapReleasedBytes uint64 `json:"heapReleasedBytes"`
	// HeapGoalBytes is the size at which the next collection starts.
	HeapGoalBytes uint64 `json:"heapGoalBytes"`
	// HeadroomBytes is HeapInUseBytes less HeapLiveBytes: garbage waiting for a
	// collection and span slack. It is what the heap holds beyond live data.
	HeadroomBytes uint64 `json:"headroomBytes"`
	// StackBytes is memory used by goroutine and thread stacks.
	StackBytes uint64 `json:"stackBytes"`
	// OtherSysBytes is the rest of what the runtime mapped: its own metadata,
	// profiling and other bookkeeping.
	OtherSysBytes uint64 `json:"otherSysBytes"`
	// TotalSysBytes is everything the runtime has mapped, released memory
	// included.
	TotalSysBytes uint64 `json:"totalSysBytes"`
	// ResidentBytes is TotalSysBytes less HeapReleasedBytes: an upper bound on
	// what the runtime keeps in physical memory, to set beside the container's
	// own reading.
	ResidentBytes uint64 `json:"residentBytes"`
	// GCCycles is how many collections have finished.
	GCCycles uint64 `json:"gcCycles"`
	// LastGCPauseSeconds is the stop-the-world time of the latest collection.
	LastGCPauseSeconds float64 `json:"lastGcPauseSeconds"`
	// LastGCAt is when the latest collection finished; zero before the first.
	LastGCAt time.Time `json:"lastGcAt"`
	// SoftLimitBytes is the Go soft memory limit, zero when there is none.
	SoftLimitBytes uint64 `json:"softLimitBytes"`
	// GOGCPercent is the GC target percentage, negative when off.
	GOGCPercent int64 `json:"gogcPercent"`
}

// metric names read, in one batch.
const (
	mHeapLive    = "/gc/heap/live:bytes"
	mHeapObjects = "/gc/heap/objects:objects"
	mHeapGoal    = "/gc/heap/goal:bytes"
	mObjectBytes = "/memory/classes/heap/objects:bytes"
	mUnused      = "/memory/classes/heap/unused:bytes"
	mFree        = "/memory/classes/heap/free:bytes"
	mReleased    = "/memory/classes/heap/released:bytes"
	mHeapStacks  = "/memory/classes/heap/stacks:bytes"
	mOSStacks    = "/memory/classes/os-stacks:bytes"
	mTotal       = "/memory/classes/total:bytes"
	mGCCycles    = "/gc/cycles/total:gc-cycles"
	mMemoryLimit = "/gc/gomemlimit:bytes"
	mGOGCPercent = "/gc/gogc:percent"
)

var names = []string{
	mHeapLive, mHeapObjects, mHeapGoal, mObjectBytes, mUnused, mFree, mReleased,
	mHeapStacks, mOSStacks, mTotal, mGCCycles, mMemoryLimit, mGOGCPercent,
}

// ReadRuntime reads the runtime's memory figures. It is cheap and stops
// nothing, but is meant for a person's request, not for every request. A metric
// this Go version doesn't have reads as zero.
func ReadRuntime() Runtime {
	samples := make([]metrics.Sample, len(names))
	for i, n := range names {
		samples[i].Name = n
	}
	metrics.Read(samples)

	v := make(map[string]uint64, len(samples))
	for _, s := range samples {
		switch s.Value.Kind() {
		case metrics.KindUint64:
			v[s.Name] = s.Value.Uint64()
		case metrics.KindFloat64, metrics.KindFloat64Histogram, metrics.KindBad:
		}
	}

	r := Runtime{
		HeapLiveBytes:     v[mHeapLive],
		HeapObjects:       v[mHeapObjects],
		HeapInUseBytes:    v[mObjectBytes] + v[mUnused],
		HeapFreeBytes:     v[mFree],
		HeapReleasedBytes: v[mReleased],
		HeapGoalBytes:     v[mHeapGoal],
		StackBytes:        v[mHeapStacks] + v[mOSStacks],
		TotalSysBytes:     v[mTotal],
		GCCycles:          v[mGCCycles],
	}
	// The runtime reports GOGC=off as the largest uint64 and a percentage as
	// itself, so anything over MaxInt64 is off, which the spec calls negative.
	r.GOGCPercent = -1
	if pct := v[mGOGCPercent]; pct <= math.MaxInt64 {
		r.GOGCPercent = int64(pct)
	}
	if limit := v[mMemoryLimit]; limit != math.MaxInt64 {
		r.SoftLimitBytes = limit
	}

	r.HeadroomBytes = r.HeapInUseBytes - min(r.HeapInUseBytes, r.HeapLiveBytes)
	r.ResidentBytes = r.TotalSysBytes - min(r.TotalSysBytes, r.HeapReleasedBytes)

	heap := r.HeapInUseBytes + r.HeapFreeBytes + r.HeapReleasedBytes
	r.OtherSysBytes = r.TotalSysBytes - min(r.TotalSysBytes, heap+r.StackBytes)

	// runtime/metrics has the pause times only as a histogram of all of them,
	// so the latest one comes from the GC stats, which stop nothing.
	var gc debug.GCStats
	debug.ReadGCStats(&gc)
	r.LastGCAt = gc.LastGC
	if len(gc.Pause) > 0 {
		r.LastGCPauseSeconds = gc.Pause[0].Seconds()
	}

	return r
}
