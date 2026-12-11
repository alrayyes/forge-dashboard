package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

func logOf(forge dashboard.Forge, c dashboard.Check) dashboard.Check {
	return dashboard.WithLog(dashboard.LogSource{Forge: forge, FullName: "o/r"}, []dashboard.Check{c})[0]
}

func TestWithLog_SaysWhetherTheLogCanBeReadNow(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		forge dashboard.Forge
		check dashboard.Check
		want  dashboard.LogAvailability
	}{
		{"finished job", dashboard.ForgeGitHub, dashboard.Check{State: dashboard.CheckSuccess, JobID: 1}, dashboard.LogIsAvailable},
		{"failed job", dashboard.ForgeForgejo, dashboard.Check{State: dashboard.CheckFailure, JobID: 1}, dashboard.LogIsAvailable},
		{"running on a forge that serves it", dashboard.ForgeForgejo, dashboard.Check{State: dashboard.CheckRunning, JobID: 1}, dashboard.LogIsAvailable},
		{"running on a forge that doesn't", dashboard.ForgeGitHub, dashboard.Check{State: dashboard.CheckRunning, JobID: 1}, dashboard.LogIsUnavailable},
		{"queued", dashboard.ForgeForgejo, dashboard.Check{State: dashboard.CheckQueued, JobID: 1}, dashboard.LogIsUnavailable},
		{"skipped", dashboard.ForgeForgejo, dashboard.Check{State: dashboard.CheckSkipped, JobID: 1}, dashboard.LogIsUnavailable},
		{"no job to read", dashboard.ForgeGitHub, dashboard.Check{State: dashboard.CheckSuccess}, dashboard.LogIsUnavailable},
		{"held for approval", dashboard.ForgeGitHub, dashboard.Check{State: dashboard.CheckAwaitingApproval, JobID: 1}, dashboard.LogIsUnavailable},
		{"a state nobody can grade", dashboard.ForgeGitHub, dashboard.Check{State: dashboard.CheckUnknown, JobID: 1}, dashboard.LogUnknown},
		{"a state added after this build", dashboard.ForgeGitHub, dashboard.Check{State: dashboard.CheckState("made_up"), JobID: 1}, dashboard.LogUnknown},
		{"a forge this build doesn't know", dashboard.Forge("future"), dashboard.Check{State: dashboard.CheckRunning, JobID: 1}, dashboard.LogUnknown},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()

			assert.Equal(t, c.want, logOf(c.forge, c.check).LogAvailable)
		})
	}
}

func TestWithLog_GivesAFailedChecksExcerptAddressWhereTheListHasNone(t *testing.T) {
	t.Parallel()

	done := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	failed := dashboard.Check{State: dashboard.CheckFailure, JobID: 7, JobAttempt: 2, CompletedAt: &done}

	got := logOf(dashboard.ForgeForgejo, failed)
	assert.Equal(t, "/api/v1/checks/log?attempt=2&excerpt=true&finishedAt=2026-01-02T03%3A04%3A05Z&forge=forgejo&fullName=o%2Fr&jobId=7", got.ExcerptURL)

	assert.Empty(t, logOf(dashboard.ForgeGitHub, failed).ExcerptURL, "GitHub's list carries the excerpt")

	failed.Excerpt = "boom"
	assert.Empty(t, logOf(dashboard.ForgeForgejo, failed).ExcerptURL, "already carried")

	assert.Empty(t, logOf(dashboard.ForgeForgejo, dashboard.Check{State: dashboard.CheckSuccess, JobID: 7}).ExcerptURL)
	assert.Empty(t, logOf(dashboard.ForgeForgejo, dashboard.Check{State: dashboard.CheckFailure}).ExcerptURL, "no job")
}

func TestWithLog_KeepsTheSubSecondPartOfWhenTheJobFinished(t *testing.T) {
	t.Parallel()

	done := time.Date(2026, 1, 2, 3, 4, 5, 123456789, time.UTC)
	failed := dashboard.Check{State: dashboard.CheckFailure, JobID: 7, CompletedAt: &done}

	assert.Contains(t, logOf(dashboard.ForgeForgejo, failed).ExcerptURL, "finishedAt=2026-01-02T03%3A04%3A05.123456789Z")
}

func TestWithLog_LeavesTheSourcesListAlone(t *testing.T) {
	t.Parallel()

	in := []dashboard.Check{{State: dashboard.CheckSuccess, JobID: 1}}
	dashboard.WithLog(dashboard.LogSource{Forge: dashboard.ForgeGitHub, FullName: "o/r"}, in)

	assert.Empty(t, in[0].LogAvailable)
	assert.Nil(t, dashboard.WithLog(dashboard.LogSource{}, nil))
}
