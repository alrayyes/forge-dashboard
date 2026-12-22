package api_test

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

type memoryStatsBody struct {
	GeneratedAt string `json:"generatedAt"`
	Runtime     struct {
		HeapLiveBytes  uint64 `json:"heapLiveBytes"`
		HeapObjects    uint64 `json:"heapObjects"`
		HeapInUseBytes uint64 `json:"heapInUseBytes"`
		TotalSysBytes  uint64 `json:"totalSysBytes"`
		GCCycles       uint64 `json:"gcCycles"`
	} `json:"runtime"`
	Owners []struct {
		Name        string `json:"name"`
		Entries     int    `json:"entries"`
		Bytes       int64  `json:"bytes"`
		Approximate bool   `json:"approximate"`
	} `json:"owners"`
	OwnersBytes int64 `json:"ownersBytes"`
}

func TestContract_MemoryStats(t *testing.T) {
	t.Parallel()

	srv, cookie := statsServerWithoutCounts(t)

	req, got := record(t, http.MethodGet, srv.URL+"/api/v1/stats/memory", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)

	var body memoryStatsBody
	require.NoError(t, json.Unmarshal(got.body, &body))

	t.Run("reads the live heap from the runtime", func(t *testing.T) {
		t.Parallel()

		assert.NotEmpty(t, body.GeneratedAt)
		assert.Positive(t, body.Runtime.HeapLiveBytes)
		assert.Positive(t, body.Runtime.HeapObjects)
		assert.GreaterOrEqual(t, body.Runtime.TotalSysBytes, body.Runtime.HeapInUseBytes)
	})
	t.Run("names the big owners the server holds", func(t *testing.T) {
		t.Parallel()

		var names []string
		for _, o := range body.Owners {
			names = append(names, o.Name)
		}
		for _, want := range []string{"job_logs", "images", "check_streams", "forge_api_counters"} {
			assert.Contains(t, names, want)
		}
	})
	t.Run("ranks them biggest first and totals them", func(t *testing.T) {
		t.Parallel()

		var sum int64
		sizes := make([]int64, 0, len(body.Owners))
		for _, o := range body.Owners {
			sum += o.Bytes
			sizes = append(sizes, o.Bytes)
		}
		assert.True(t, slices.IsSortedFunc(sizes, func(a, b int64) int { return int(b - a) }), "sizes %v", sizes)
		assert.Equal(t, sum, body.OwnersBytes)
	})
	t.Run("without a session", func(t *testing.T) {
		t.Parallel()

		req, got := record(t, http.MethodGet, srv.URL+"/api/v1/stats/memory", nil)
		require.Equal(t, http.StatusUnauthorized, got.status, string(got.body))
		validateAgainstSpec(t, req, got)
	})
}

func TestMCP_GetMemoryStats_ReturnsTheRuntimeAndTheOwners(t *testing.T) {
	t.Parallel()

	srv, cookie := statsServerWithoutCounts(t)
	session := connectMCP(t, srv.URL, createAPIToken(t, srv.URL, cookie))

	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: "get_memory_stats"})
	require.NoError(t, err)
	require.False(t, result.IsError)

	got := plainStructured(t, result)
	assert.Contains(t, got, "runtime")
	assert.Contains(t, got, "owners")
	assert.Contains(t, got, "ownersBytes")
}
