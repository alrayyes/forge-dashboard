package dashboard_test

import (
	"testing"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func TestMergesInFlight_AMarkedPullRequestIsActive(t *testing.T) {
	t.Parallel()
	var m dashboard.MergesInFlight
	_, ok := m.Begin(dashboard.ForgeGitHub, "o/r", 1)

	assert.True(t, ok)
	assert.True(t, m.Active(dashboard.ForgeGitHub, "o/r", 1))
}

func TestMergesInFlight_ASecondBeginOfTheSamePullRequestIsRefused(t *testing.T) {
	t.Parallel()
	var m dashboard.MergesInFlight
	_, _ = m.Begin(dashboard.ForgeGitHub, "o/r", 1)
	_, ok := m.Begin(dashboard.ForgeGitHub, "o/r", 1)

	assert.False(t, ok)
}

func TestMergesInFlight_AnotherPullRequestIsNotRefused(t *testing.T) {
	t.Parallel()
	var m dashboard.MergesInFlight
	_, _ = m.Begin(dashboard.ForgeGitHub, "o/r", 1)
	_, ok := m.Begin(dashboard.ForgeForgejo, "o/r", 1)

	assert.True(t, ok)
}

func TestMergesInFlight_ReleaseClearsTheMark(t *testing.T) {
	t.Parallel()
	var m dashboard.MergesInFlight
	release, _ := m.Begin(dashboard.ForgeGitHub, "o/r", 1)
	release()

	assert.False(t, m.Active(dashboard.ForgeGitHub, "o/r", 1))
}

func TestMergesInFlight_ANilTrackerNeverRefuses(t *testing.T) {
	t.Parallel()
	var m *dashboard.MergesInFlight
	_, ok := m.Begin(dashboard.ForgeGitHub, "o/r", 1)

	assert.True(t, ok)
}
