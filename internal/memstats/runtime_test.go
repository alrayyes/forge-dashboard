package memstats_test

import (
	"runtime"
	"runtime/debug"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/alrayyes/forge-dashboard/internal/memstats"
)

var held [][]byte

func TestReadRuntimeReportsTheLiveHeapAfterACollection(t *testing.T) {
	held = append(held, make([]byte, 8<<20))
	t.Cleanup(func() { held = nil })
	runtime.GC()

	got := memstats.ReadRuntime()

	assert.GreaterOrEqual(t, got.HeapLiveBytes, uint64(8<<20), "the 8 MiB slice is live")
	assert.Positive(t, got.HeapObjects)
	assert.GreaterOrEqual(t, got.HeapInUseBytes, got.HeapLiveBytes)
	assert.Positive(t, got.HeapGoalBytes)
	assert.Positive(t, got.StackBytes)
	assert.GreaterOrEqual(t, got.TotalSysBytes, got.HeapInUseBytes+got.StackBytes)
}

func TestReadRuntimeSplitsTheHeadroomFromTheLiveHeap(t *testing.T) {
	got := memstats.ReadRuntime()

	assert.Equal(t, got.HeapInUseBytes-min(got.HeapInUseBytes, got.HeapLiveBytes), got.HeadroomBytes)
	assert.Equal(t, got.TotalSysBytes-min(got.TotalSysBytes, got.HeapReleasedBytes), got.ResidentBytes)
}

func TestReadRuntimeCountsCollectionsAndDatesTheLastOne(t *testing.T) {
	before := memstats.ReadRuntime()
	started := time.Now()
	runtime.GC()

	got := memstats.ReadRuntime()

	assert.Greater(t, got.GCCycles, before.GCCycles)
	assert.False(t, got.LastGCAt.Before(started.Add(-time.Second)), "the last collection is the one just forced")
	assert.Positive(t, got.LastGCPauseSeconds)
}

func TestReadRuntimeReportsTheSoftLimit(t *testing.T) {
	old := debug.SetMemoryLimit(1 << 30)
	t.Cleanup(func() { debug.SetMemoryLimit(old) })

	require.EqualValues(t, 1<<30, memstats.ReadRuntime().SoftLimitBytes)
}

func TestReadRuntimeReportsNoSoftLimitAsZero(t *testing.T) {
	old := debug.SetMemoryLimit(-1)
	debug.SetMemoryLimit(1<<63 - 1)
	t.Cleanup(func() { debug.SetMemoryLimit(old) })

	assert.Zero(t, memstats.ReadRuntime().SoftLimitBytes)
}
