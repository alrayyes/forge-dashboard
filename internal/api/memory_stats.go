package api

import (
	"net/http"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/memstats"
)

// memoryStatsResponse matches components.schemas.MemoryStats.
type memoryStatsResponse struct {
	GeneratedAt time.Time        `json:"generatedAt"`
	Runtime     memstats.Runtime `json:"runtime"`
	Owners      []memstats.Owner `json:"owners"`
	OwnersBytes int64            `json:"ownersBytes"`
	// DiskCaches are the caches kept on disk. Their bytes are not memory and
	// are not in OwnersBytes.
	DiskCaches []memstats.DiskCache `json:"diskCaches"`
}

// handleMemoryStats serves what the process holds in memory (#8240): the Go
// runtime's figures and each large in-memory store's size, biggest first. It
// reads memory the process already has and calls no forge.
func handleMemoryStats(deps Deps) http.HandlerFunc {
	return func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, resolveMemoryStats(deps))
	}
}

// resolveMemoryStats answers the memory stats. Shared by the HTTP handler and
// the MCP get_memory_stats tool so the two can't drift.
func resolveMemoryStats(deps Deps) memoryStatsResponse {
	owners := deps.memory.Owners()

	return memoryStatsResponse{
		GeneratedAt: time.Now().UTC(),
		Runtime:     memstats.ReadRuntime(),
		Owners:      owners,
		OwnersBytes: memstats.Total(owners),
		DiskCaches:  deps.memory.DiskCaches(),
	}
}

// memorySources is every store the memory stats ask: the ones Deps names, which
// may be nil, and the ones NewMux builds and registers itself.
func memorySources(deps Deps) *memstats.Registry {
	reg := &memstats.Registry{}
	if deps.Service != nil {
		reg.Add(deps.Service)
	}
	reg.Add(deps.ClosedIssues)
	reg.Add(deps.ClosedPullRequests)
	reg.Add(deps.APIStats)
	if src, ok := deps.ServerEvents.(memstats.Source); ok {
		reg.Add(src)
	}

	return reg
}
