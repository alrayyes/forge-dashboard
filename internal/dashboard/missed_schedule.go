package dashboard

import (
	"slices"
	"time"

	"github.com/alrayyes/forge-dashboard/internal/cronschedule"
)

const (
	// gitHubMissedAfter is how late a GitHub run may be. GitHub starts
	// scheduled runs hours late and drops some (#9149): daily schedules were
	// seen starting up to nine hours late, and quarter-hourly ones every four
	// to nine hours.
	gitHubMissedAfter = 24 * time.Hour
	// forgejoMissedAfter is the same for Forgejo, whose own scheduler is
	// punctual.
	forgejoMissedAfter = 2 * time.Hour
	// missedDueLimit is where the counting of due times stops.
	missedDueLimit = 1000
)

// MissedSchedule is what a schedule has been due to run since it last did.
type MissedSchedule struct {
	LastRunAt  *time.Time `json:"lastRunAt"`
	FirstDueAt time.Time  `json:"firstDueAt"`
	DueCount   int        `json:"dueCount"`
}

// LastRunURL is the page of the last scheduled run that started, nil when none
// is kept.
func (s StoredSchedule) LastRunURL() *string {
	if s.LastRun == nil || s.LastRun.URL == "" {
		return nil
	}
	url := s.LastRun.URL

	return &url
}

// TurnedOff says the forge will not run a workflow in this state.
func (s WorkflowState) TurnedOff() bool {
	return s == WorkflowDisabledInactivity || s == WorkflowDisabledManually || s == WorkflowDisabledFork
}

// CronDialect is how forge reads a cron line.
func CronDialect(forge Forge) cronschedule.Dialect {
	if forge == ForgeForgejo {
		return cronschedule.Forgejo
	}

	return cronschedule.GitHub
}

func missedAfter(forge Forge) time.Duration {
	if forge == ForgeForgejo {
		return forgejoMissedAfter
	}

	return gitHubMissedAfter
}

// Missed says a schedule has stopped starting runs, nil when it hasn't or that
// can't be told. Due times are counted up to the last read of the run, not up
// to now: a run made after that read would not be known about.
func (s StoredSchedule) Missed() *MissedSchedule {
	if s.RunReason != "" || s.State.TurnedOff() {
		return nil
	}
	from := s.Since
	var last time.Time
	if run := s.LastRun; run != nil {
		// When it was made, not when it started: a rerun moves the start.
		last = run.CreatedAt
		if last.IsZero() {
			last = run.StartedAt
		}
		if run.Status == ScheduleRunAwaitingApproval || last.IsZero() {
			return nil
		}
		if last.After(from) {
			from = last
		}
	}
	due, ok := s.dueBetween(from, s.RunReadAt)
	if !ok || len(due) == 0 || s.RunReadAt.Sub(due[0]) <= missedAfter(s.Forge) {
		return nil
	}
	// A run newer than any read, finished since the schedule fell due, was
	// delivered before the next read: it has started again.
	if s.DeliveredRunID > s.NewestRunID && !s.DeliveredRunFinishedAt.Before(due[0]) {
		return nil
	}
	missed := &MissedSchedule{FirstDueAt: due[0].UTC(), DueCount: len(due)}
	if !last.IsZero() {
		missed.LastRunAt = &last
	}

	return missed
}

// HandRunSince is from when a run by hand counts for a workflow: the first due
// time it missed, or when it was first seen while no schedule has started it.
// False for a workflow that has its scheduled runs, or is turned off.
func (s StoredSchedule) HandRunSince() (time.Time, bool) {
	if s.RunReason != "" || s.State.TurnedOff() {
		return time.Time{}, false
	}
	if missed := s.Missed(); missed != nil {
		return missed.FirstDueAt, true
	}

	return s.Since, s.LastRun == nil && !s.RunReadAt.IsZero()
}

// dueBetween merges the due times of every line, oldest first. It reports false
// when a line's can't be worked out: the count would be short.
func (s StoredSchedule) dueBetween(after, until time.Time) ([]time.Time, bool) {
	var due []time.Time
	for _, l := range s.Schedules {
		schedule, err := cronschedule.Parse(l.Cron, l.Timezone, CronDialect(s.Forge))
		if err != nil {
			return nil, false
		}
		due = append(due, schedule.Between(after, until, missedDueLimit)...)
	}
	slices.SortFunc(due, time.Time.Compare)
	due = slices.CompactFunc(due, time.Time.Equal)

	return due[:min(len(due), missedDueLimit)], true
}
