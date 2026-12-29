package forgejo_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.RunChecksReader = (*forgejo.Client)(nil)

func TestRunChecks_ListsEveryJobWhateverItsState(t *testing.T) {
	t.Parallel()

	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/repos/demo-lab/portal/actions/runs/41/jobs", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"total_count":4,"jobs":[`+
			`{"id":1,"name":"lint","status":"success","started_at":"2026-12-26T02:00:00Z","completed_at":"2026-12-26T02:01:00Z"},`+
			`{"id":2,"name":"test","status":"failure","completed_at":"2026-12-26T02:02:00Z"},`+
			`{"id":3,"name":"publish","status":"skipped"},`+
			`{"id":4,"name":"deploy","status":"blocked"}]}`)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	run := dashboard.ScheduleRun{ID: 41, Status: dashboard.ScheduleRunFailure, Commit: "abc"}

	got, err := forgejo.NewClient(srv.URL, "test-token").RunChecks(t.Context(), "demo-lab", "portal", run, "nightly.yml")

	require.NoError(t, err)
	require.Len(t, got, 4)
	states := map[string]dashboard.CheckState{}
	for _, check := range got {
		states[check.Name] = check.State
		assert.Equal(t, "nightly", check.Workflow)
		assert.EqualValues(t, 41, check.RunID)
		assert.Equal(t, "abc", check.HeadSHA)
	}
	assert.Equal(t, map[string]dashboard.CheckState{
		"lint": dashboard.CheckSuccess, "test": dashboard.CheckFailure,
		"publish": dashboard.CheckSkipped, "deploy": dashboard.CheckCancelled,
	}, states)
	require.NotNil(t, got[0].StartedAt)
	require.NotNil(t, got[0].CompletedAt)
}

func TestRunChecks_WithNoSuchRoute_IsANotFoundClientError(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)

	_, err := forgejo.NewClient(srv.URL, "test-token").
		RunChecks(t.Context(), "demo-lab", "portal", dashboard.ScheduleRun{ID: 41}, "nightly.yml")

	var clientErr *dashboard.ClientError
	require.ErrorAs(t, err, &clientErr)
	assert.Equal(t, dashboard.ForgeErrorNotFound, clientErr.Kind)
}
