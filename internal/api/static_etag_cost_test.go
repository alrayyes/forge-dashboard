package api_test

import (
	"runtime"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/api"
	"github.com/stretchr/testify/assert"
)

// The frontend is embedded, so its ETags are the same for every mux of one
// process. Hashing the bundle for each took most of this package's test time and
// pushed it over go test's 10 minute limit under the race detector (#8858).
//
// Not parallel: TotalAlloc counts every goroutine of the process.
func TestNewMux_DoesNotReadTheBundleAgain(t *testing.T) {
	// Under the frontend's own size, over what a mux allocates under -race.
	const limit = 10 << 20

	api.NewMux(api.Deps{})

	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	api.NewMux(api.Deps{})
	runtime.ReadMemStats(&after)

	assert.Less(t, after.TotalAlloc-before.TotalAlloc, uint64(limit),
		"bytes allocated by a second mux")
}
