package github

import (
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// After a rate limit stop a line comes from what is kept, with nothing asked.
func TestDeploymentApprovals_AfterARateLimitStopNothingIsRead(t *testing.T) {
	t.Parallel()
	var requests atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		w.WriteHeader(http.StatusForbidden)
	}))
	t.Cleanup(srv.Close)
	c := NewClient("test-token", srv.URL)
	c.requiredChecks.storeReview("o/a", 9, "sha", dashboard.ReviewWait{
		Environments: []dashboard.ReviewEnvironment{{ID: 1, Name: "production", CanApprove: true}},
	}, time.Now())
	var stop atomic.Bool
	stop.Store(true)

	lines := c.deploymentApprovals(t.Context(), "o", "a", []waitingDeployment{{runID: 9, sha: "sha", url: "u"}}, &stop)

	require.Len(t, lines, 1)
	assert.Zero(t, requests.Load())
}
