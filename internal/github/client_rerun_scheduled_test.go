package github_test

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.ScheduledRunRerunner = (*github.Client)(nil)

// refusingRerun answers every rerun with a 403 carrying message, as GitHub does.
func refusingRerun(t *testing.T, message string) *github.Client {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		writeJSON(t, w, map[string]any{"message": message})
	}))
	t.Cleanup(srv.Close)

	return github.NewClient("test-token", srv.URL)
}

// GitHub answers 403 for a run it won't rerun as it is, which is not a missing
// permission.
func TestRerunScheduledRun_A403IsReadByWhatItSays(t *testing.T) {
	t.Parallel()
	for message, kind := range map[string]dashboard.ForgeErrorKind{
		"This workflow run is already running":                                      dashboard.ForgeErrorConflict,
		"This workflow is already running":                                          dashboard.ForgeErrorConflict,
		"Unable to retry this workflow run because it was created over a month ago": dashboard.ForgeErrorConflict,
		"Resource not accessible by integration":                                    dashboard.ForgeErrorUnauthorized,
		"Resource not accessible by personal access token":                          dashboard.ForgeErrorUnauthorized,
	} {
		t.Run(message, func(t *testing.T) {
			t.Parallel()

			err := refusingRerun(t, message).RerunScheduledRun(t.Context(), "alrayyes", "a", 41)

			clientErr, ok := errors.AsType[*dashboard.ClientError](err)
			require.True(t, ok, "want a ClientError, got %v", err)
			assert.Equal(t, kind, clientErr.Kind)
			assert.Contains(t, clientErr.Error(), message)
		})
	}
}

func TestRerunScheduledRun_AsksForTheFailedJobsOfThatRun(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{}

	require.NoError(t, s.start(t).RerunScheduledRun(t.Context(), "alrayyes", "a", 41))

	assert.Equal(t, []string{"41"}, s.reruns)
}
