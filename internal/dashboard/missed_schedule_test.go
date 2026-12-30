package dashboard_test

import (
	"testing"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/dashboard"
	"github.com/stretchr/testify/assert"
)

// GitHub starts scheduled runs hours late and drops some, so a run there is
// missed only after a day (#9149). Forgejo's own scheduler is punctual.
func TestStoredSchedule_MissedAllowsForTheForgesDelay(t *testing.T) {
	t.Parallel()

	day := func(d, hour, minute int) time.Time {
		return time.Date(2026, 12, d, hour, minute, 0, 0, time.UTC)
	}
	cases := []struct {
		name   string
		forge  dashboard.Forge
		cron   string
		last   time.Time
		readAt time.Time
		missed bool
	}{
		{"a daily GitHub run nine hours late", dashboard.ForgeGitHub, "41 5 * * *", day(29, 13, 58), day(30, 14, 41), false},
		{"a quarter-hourly GitHub schedule eight hours quiet", dashboard.ForgeGitHub, "*/15 * * * *", day(30, 2, 53), day(30, 10, 53), false},
		{"GitHub a day past the first due time", dashboard.ForgeGitHub, "41 5 * * *", day(28, 13, 0), day(30, 5, 41), false},
		{"GitHub more than a day past it", dashboard.ForgeGitHub, "41 5 * * *", day(28, 13, 0), day(30, 5, 42), true},
		{"Forgejo two hours late", dashboard.ForgeForgejo, "0 9 * * *", day(29, 9, 0), day(30, 11, 0), false},
		{"Forgejo more than two hours late", dashboard.ForgeForgejo, "0 9 * * *", day(29, 9, 0), day(30, 11, 1), true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			t.Parallel()
			schedule := dashboard.StoredSchedule{
				Forge:     c.forge,
				Since:     day(1, 0, 0),
				RunReadAt: c.readAt,
				LastRun:   &dashboard.ScheduleRun{ID: 1, Status: dashboard.ScheduleRunSuccess, CreatedAt: c.last},
				WorkflowSchedule: dashboard.WorkflowSchedule{
					Schedules: []dashboard.CronLine{{Cron: c.cron}},
				},
			}

			assert.Equal(t, c.missed, schedule.Missed() != nil)
		})
	}
}
