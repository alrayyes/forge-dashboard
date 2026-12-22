package api_test

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/imagecache"
	"github.com/alrayyes/forge-dashboard/internal/serverevent"
	settingspkg "github.com/alrayyes/forge-dashboard/internal/settings"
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

func TestMemoryStats_ReportsTheThumbnailDiskCacheApartFromTheOwners(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	disk := imagecache.Open(imagecache.Config{Dir: dir, MaxBytes: 1 << 20, TTL: time.Hour})
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(settingspkg.Credentials) []dashboard.Source { return nil },
		false, 0, func(d *api.Deps) { d.ImageDiskCache = disk })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	disk.Put(imagecache.Key{Forge: "github", URL: "https://x/a", Width: "320"}, "image/png", []byte("thumb"))
	_, _, _ = disk.Get(imagecache.Key{Forge: "github", URL: "https://x/a", Width: "320"})
	_, _, _ = disk.Get(imagecache.Key{Forge: "github", URL: "https://x/none", Width: "320"})

	req, got := record(t, http.MethodGet, srv.URL+"/api/v1/stats/memory", cookie)
	require.Equal(t, http.StatusOK, got.status, string(got.body))
	validateAgainstSpec(t, req, got)
	var body struct {
		DiskCaches []struct {
			Name     string `json:"name"`
			Enabled  bool   `json:"enabled"`
			Entries  int    `json:"entries"`
			Bytes    int64  `json:"bytes"`
			MaxBytes int64  `json:"maxBytes"`
			Hits     uint64 `json:"hits"`
			Misses   uint64 `json:"misses"`
		} `json:"diskCaches"`
		Owners []struct {
			Name string `json:"name"`
		} `json:"owners"`
	}
	require.NoError(t, json.Unmarshal(got.body, &body))

	require.Len(t, body.DiskCaches, 1)
	c := body.DiskCaches[0]
	assert.Equal(t, "thumbnails", c.Name)
	assert.True(t, c.Enabled)
	assert.Equal(t, 1, c.Entries)
	assert.Positive(t, c.Bytes)
	assert.EqualValues(t, 1<<20, c.MaxBytes)
	assert.EqualValues(t, 1, c.Hits)
	assert.EqualValues(t, 1, c.Misses)
	for _, o := range body.Owners {
		assert.NotEqual(t, "thumbnails", o.Name, "disk bytes are not memory")
	}
}

func TestMemoryStats_WithNoDiskCacheListsNone(t *testing.T) {
	t.Parallel()

	srv, cookie := statsServerWithoutCounts(t)

	_, got := record(t, http.MethodGet, srv.URL+"/api/v1/stats/memory", cookie)

	assert.Contains(t, string(got.body), `"diskCaches":[]`)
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

// The snapshot and the event buffer reach the report through the wiring NewMux
// does, not through a stub: a real Service with a configured source, and the
// real serverevent buffer as the recorder.
func TestMemoryStats_TheSnapshotAndTheEventBufferAreOwners(t *testing.T) {
	t.Parallel()

	buf := serverevent.NewBuffer(t.Context(), &eventSink{}, 16)
	src := &fakeConfiguredSource{health: dashboard.ForgeHealth{Forge: dashboard.ForgeGitHub, Reachable: true}}
	srv, _, _, _ := newTestServerWithSettingsStore(t, func(c settingspkg.Credentials) []dashboard.Source {
		if c.ForgejoURL != "https://"+statsToken+".test" {
			return nil
		}

		return []dashboard.Source{src}
	}, false, 0, func(d *api.Deps) { d.ServerEvents = buf })
	cookie, _, _ := registerViaRealCeremony(t, srv)
	resp := doJSON(t, http.MethodPut, srv.URL+"/api/v1/settings", `{"forgejoUrl":"https://`+statsToken+`.test"}`, cookie)
	_ = resp.Body.Close()
	require.Equal(t, http.StatusOK, resp.StatusCode)

	var names []string
	require.Eventually(t, func() bool {
		_, got := record(t, http.MethodGet, srv.URL+"/api/v1/stats/memory", cookie)
		var body memoryStatsBody
		if json.Unmarshal(got.body, &body) != nil {
			return false
		}
		names = names[:0]
		for _, o := range body.Owners {
			names = append(names, o.Name)
		}

		return slices.Contains(names, "snapshot") && slices.Contains(names, "event_buffer")
	}, 5*time.Second, 20*time.Millisecond, "owners %v", names)
}
