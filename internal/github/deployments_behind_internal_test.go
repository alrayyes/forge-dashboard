package github

import (
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// A rate limit on one repository's comparison ends the sweep's comparisons, so
// the next repository asks nothing.
func TestWithBehind_ARateLimitEndsTheSweep(t *testing.T) {
	t.Parallel()

	var mu sync.Mutex
	var asked []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		asked = append(asked, r.URL.Path)
		w.Header().Set("X-RateLimit-Remaining", "0")
		w.Header().Set("X-RateLimit-Reset", strconv.FormatInt(time.Now().Add(time.Hour).Unix(), 10))
		w.WriteHeader(http.StatusForbidden)
	}))
	t.Cleanup(srv.Close)
	c := NewClient("test-token", srv.URL)

	ref := &graphqlBranchRef{Name: "main", Target: graphqlCommit{OID: "0123456789abcdef0123456789abcdef01234567"}}
	live := []dashboard.MainBranchDeployment{{Environment: "production", State: dashboard.DeploymentSucceeded, LiveOID: "d98f3c2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}
	var stop atomic.Bool

	first := c.withBehind(t.Context(), "alrayyes", "a", ref, live, nil, &stop)
	second := c.withBehind(t.Context(), "alrayyes", "b", ref, live, nil, &stop)

	require.Len(t, first, 1)
	require.Len(t, second, 1)
	assert.Zero(t, first[0].Behind)
	assert.Zero(t, second[0].Behind)
	assert.True(t, stop.Load(), "the rate limit ends the sweep")
	mu.Lock()
	defer mu.Unlock()
	assert.Len(t, asked, 1, "the second repository asks nothing")
}

// Once a sweep is told to stop, nothing more is asked, whatever the client
// would have let through.
func TestWithBehind_AStoppedSweepAsksNothing(t *testing.T) {
	t.Parallel()

	var asked atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		asked.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	t.Cleanup(srv.Close)
	c := NewClient("test-token", srv.URL)
	ref := &graphqlBranchRef{Name: "main", Target: graphqlCommit{OID: "0123456789abcdef0123456789abcdef01234567"}}
	live := []dashboard.MainBranchDeployment{{Environment: "production", State: dashboard.DeploymentSucceeded, LiveOID: "d98f3c2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}
	var stop atomic.Bool
	stop.Store(true)

	got := c.withBehind(t.Context(), "alrayyes", "a", ref, live, nil, &stop)

	require.Len(t, got, 1)
	assert.Zero(t, got[0].Behind)
	assert.Zero(t, asked.Load())
}

// A read of one repository has no sweep to stop, and still compares.
func TestWithBehind_ASweepOfOneCompares(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ahead_by": 4, "commits": []}`))
	}))
	t.Cleanup(srv.Close)
	c := NewClient("test-token", srv.URL)
	ref := &graphqlBranchRef{Name: "main", Target: graphqlCommit{OID: "0123456789abcdef0123456789abcdef01234567"}}
	live := []dashboard.MainBranchDeployment{{Environment: "production", State: dashboard.DeploymentSucceeded, LiveOID: "d98f3c2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}

	got := c.withBehind(t.Context(), "alrayyes", "a", ref, live, nil, nil)

	require.Len(t, got, 1)
	assert.Equal(t, 4, got[0].Behind)
	assert.Zero(t, live[0].Behind, "the kept list is left as it was")
}
