package forgejo_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.FailedRunJobsReader = (*forgejo.Client)(nil)

func TestFailedRunJobs_KeepsTheFailedOnes(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/demo-lab/portal/actions/runs/41/jobs", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"total_count":2,"jobs":[`+
			`{"id":1,"name":"lint","status":"success","attempt":1},`+
			`{"id":2,"name":"test","status":"failure","attempt":3,"completed_at":"2026-12-26T02:00:00Z"}]}`)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	got, err := forgejo.NewClient(srv.URL, "test-token").FailedRunJobs(t.Context(), "demo-lab", "portal", 41)

	require.NoError(t, err)
	done := time.Date(2026, 12, 26, 2, 0, 0, 0, time.UTC)
	assert.Equal(t, []dashboard.FailedJob{{JobID: 2, Name: "test", CompletedAt: &done, Attempt: 3}}, got)
}

// A Forgejo with no job list route answers 404.
func TestFailedRunJobs_WithNoSuchRoute_IsANotFoundClientError(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)

	_, err := forgejo.NewClient(srv.URL, "test-token").FailedRunJobs(t.Context(), "demo-lab", "portal", 41)

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}
