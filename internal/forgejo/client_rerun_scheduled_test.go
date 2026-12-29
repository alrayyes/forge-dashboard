package forgejo_test

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/forgejo"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.ScheduledRunRerunner = (*forgejo.Client)(nil)

// startRunJobs serves the job routes alone: the rerun of a kept run looks
// nothing else up.
func startRunJobs(t *testing.T, jobs *fakeJobs) *forgejo.Client {
	t.Helper()
	mux := http.NewServeMux()
	jobs.register(t, mux)
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	return forgejo.NewClient(srv.URL, "test-token")
}

func TestRerunScheduledRun_RerunsTheFailedJobsOfThatRun(t *testing.T) {
	t.Parallel()
	jobs := &fakeJobs{jobs: map[int][]map[string]any{41: {job(141, "failure"), job(241, "success")}}}

	require.NoError(t, startRunJobs(t, jobs).RerunScheduledRun(t.Context(), "alrayyes", "a", 41))

	assert.Equal(t, []string{"141"}, jobs.rerunsSeen())
}

func TestRerunScheduledRun_WithNoFailedJobIsAConflict(t *testing.T) {
	t.Parallel()
	jobs := &fakeJobs{jobs: map[int][]map[string]any{41: {job(141, "success")}}}

	err := startRunJobs(t, jobs).RerunScheduledRun(t.Context(), "alrayyes", "a", 41)

	clientErr, ok := errors.AsType[*dashboard.ClientError](err)
	require.True(t, ok, "want a ClientError, got %v", err)
	assert.Equal(t, dashboard.ForgeErrorConflict, clientErr.Kind)
	assert.Equal(t, "no failed job to rerun in this run", dashboard.ForgeMessage(err))
	assert.Empty(t, jobs.rerunsSeen())
}

func TestRerunScheduledRun_OnForgejo16_SaysSoAndPostsNothing(t *testing.T) {
	t.Parallel()
	s := &versionServer{version: "16.0.6+gitea-1.22.0"}

	err := s.start(t).RerunScheduledRun(t.Context(), "alrayyes", "a", 41)

	assert.Equal(t, noRerunReason, dashboard.ForgeMessage(err))
	assert.Empty(t, s.rerunsSeen())
}
