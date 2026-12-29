package api

import (
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/cronschedule"
	"github.com/alrayyes/forge-dashboard/internal/dashboard"
)

const (
	// missedAfter is how late a run may be: both forges start some late.
	missedAfter = 2 * time.Hour
	// missedDueLimit is where the counting of due times stops.
	missedDueLimit = 1000
)

// missedSchedule is what a schedule has been due to run since it last did.
type missedSchedule struct {
	LastRunAt  *time.Time `json:"lastRunAt"`
	FirstDueAt time.Time  `json:"firstDueAt"`
	DueCount   int        `json:"dueCount"`
}

// missedRunOf says a schedule has stopped starting runs, nil when it hasn't or
// that can't be told. Due times are counted up to the last read of the run, not
// up to now: a run made after that read would not be known about.
func missedRunOf(stored dashboard.StoredSchedule) *missedSchedule {
	if stored.RunReason != "" || turnedOff(stored.State) {
		return nil
	}
	from := stored.Since
	var last time.Time
	if run := stored.LastRun; run != nil {
		// When it was made, not when it started: a rerun moves the start.
		last = run.CreatedAt
		if last.IsZero() {
			last = run.StartedAt
		}
		if run.Status == dashboard.ScheduleRunAwaitingApproval || last.IsZero() {
			return nil
		}
		if last.After(from) {
			from = last
		}
	}
	due, ok := dueBetween(stored, from, stored.RunReadAt)
	if !ok || len(due) == 0 || stored.RunReadAt.Sub(due[0]) <= missedAfter {
		return nil
	}

	return &missedSchedule{LastRunAt: timeOrNil(last), FirstDueAt: due[0].UTC(), DueCount: len(due)}
}

// dueBetween merges the due times of every line, oldest first. It reports false
// when a line's can't be worked out: the count would be short.
func dueBetween(stored dashboard.StoredSchedule, after, until time.Time) ([]time.Time, bool) {
	var due []time.Time
	for _, l := range stored.Schedules {
		schedule, err := cronschedule.Parse(l.Cron, l.Timezone, dialectOf(stored.Forge))
		if err != nil {
			return nil, false
		}
		due = append(due, schedule.Between(after, until, missedDueLimit)...)
	}
	slices.SortFunc(due, time.Time.Compare)
	due = slices.CompactFunc(due, time.Time.Equal)

	return due[:min(len(due), missedDueLimit)], true
}
