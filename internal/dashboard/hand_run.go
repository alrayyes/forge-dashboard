package dashboard

import "time"

// FailedSince is when the newest scheduled run that passed or failed did fail,
// zero when it passed, none is known, or the forge didn't say when.
func (s StoredSchedule) FailedSince() time.Time {
	// A read can be ahead of the deliveries, or behind them.
	if run := s.LastRun; run != nil && (run.Status == ScheduleRunSuccess || run.Status == ScheduleRunFailure) &&
		(run.ID > s.DeliveredRunID || (run.ID == s.DeliveredRunID && run.FinishedAt.After(s.DeliveredRunFinishedAt))) {
		if run.Status == ScheduleRunSuccess {
			return time.Time{}
		}

		return run.FinishedAt
	}
	if !s.DeliveredRunFailed {
		return time.Time{}
	}

	return s.DeliveredRunFinishedAt
}

// HandRunWanted is from when a run by hand is read for: since HandRunSince, or
// since the failure when that is earlier or the only reason.
func (s StoredSchedule) HandRunWanted() (time.Time, bool) {
	since, ok := s.HandRunSince()
	if failed := s.FailedSince(); !failed.IsZero() && (!ok || failed.Before(since)) {
		return failed, true
	}

	return since, ok
}

// HandRunAfter is the run by hand on the default branch made after a failure
// at failed, nil when there is none.
func (s StoredSchedule) HandRunAfter(failed time.Time) *ScheduledLastRun {
	// One kept without a branch was read before branches were told apart.
	if failed.IsZero() || s.HandRun == nil || s.HandRun.Branch == "" || !s.HandRun.CreatedAt.After(failed) {
		return nil
	}

	return ScheduledLastRunOf(s.HandRun)
}
