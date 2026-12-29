package github_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/alrayyes/forge-dashboard/internal/github"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ dashboard.ScheduledRunRerunner = (*github.Client)(nil)

func TestRerunScheduledRun_AsksForTheFailedJobsOfThatRun(t *testing.T) {
	t.Parallel()
	s := &branchRerunServer{}

	require.NoError(t, s.start(t).RerunScheduledRun(t.Context(), "alrayyes", "a", 41))

	assert.Equal(t, []string{"41"}, s.reruns)
}
